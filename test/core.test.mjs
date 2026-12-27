// 核心路径自动化测试：本地 mock D1/R2，直接跑 _worker.js 路由，不碰线上。
// 运行：node --test test/core.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = mkdtempSync(join(tmpdir(), "imgbed-test-"));
writeFileSync(join(tmp, "worker.mjs"), readFileSync(join(root, "_worker.js"), "utf8"));
const worker = (await import(join(tmp, "worker.mjs"))).default;

// ---------- mock D1（只实现 _worker.js 用到的 SQL 形态） ----------
function mockD1() {
  const db = { settings: new Map(), sessions: new Map(), images: new Map(), tokens: new Map() };
  const like = (name, pat) => {
    const re = new RegExp("^" + pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i");
    return re.test(name);
  };
  function exec(sql, binds) {
    const s = sql.replace(/\s+/g, " ").trim();
    if (/^(CREATE|ALTER) /.test(s)) return { rows: [], changes: 0 };
    if (s.startsWith("SELECT key FROM xm_images WHERE deleted_at IS NOT NULL AND deleted_at<?"))
      return { rows: [...db.images.values()].filter((r) => r.deleted_at && r.deleted_at < binds[0]).map((r) => ({ key: r.key })) };
    if (s.startsWith("SELECT v FROM xm_settings")) { const v = db.settings.get(binds[0]); return { rows: v == null ? [] : [{ v }] }; }
    if (s.startsWith("INSERT INTO xm_settings")) { db.settings.set(binds[0], binds[1]); return { rows: [], changes: 1 }; }
    if (s.startsWith("INSERT INTO xm_sessions")) { db.sessions.set(binds[0], binds[1]); return { rows: [], changes: 1 }; }
    if (s.startsWith("DELETE FROM xm_sessions WHERE expires<?")) {
      let n = 0; for (const [k, exp] of db.sessions) if (exp < binds[0]) { db.sessions.delete(k); n++; }
      return { rows: [], changes: n };
    }
    if (s.startsWith("SELECT expires FROM xm_sessions")) { const e = db.sessions.get(binds[0]); return { rows: e == null ? [] : [{ expires: e }] }; }
    if (s.startsWith("DELETE FROM xm_sessions WHERE token_hash=?")) return { rows: [], changes: db.sessions.delete(binds[0]) ? 1 : 0 };
    if (s.startsWith("SELECT id,name,salt,token_hash,scopes,expires_at,last_source,use_count FROM xm_api_tokens"))
      return { rows: [...db.tokens.values()].filter((t) => t.prefix === binds[0] && !t.revoked)
        .map(({ id, name, salt, token_hash, scopes, expires_at, last_source, use_count }) => ({ id, name, salt, token_hash, scopes, expires_at, last_source, use_count })) };
    if (s.startsWith("UPDATE xm_api_tokens SET last_used")) {
      const t = db.tokens.get(binds[3]);
      if (t) { t.last_used = binds[0]; t.use_count = (t.use_count || 0) + 1; t.last_source = binds[1]; if (binds[2]) t.flag = binds[2]; }
      return { rows: [], changes: t ? 1 : 0 };
    }
    if (s.startsWith("INSERT INTO xm_images")) {
      const [key, name, size, type, created, has_thumb, source] = binds;
      db.images.set(key, { key, name, size, type, created, deleted_at: null, has_thumb, source: source ?? null });
      return { rows: [], changes: 1 };
    }
    if (s.startsWith("SELECT deleted_at FROM xm_images")) { const r = db.images.get(binds[0]); return { rows: r ? [{ deleted_at: r.deleted_at }] : [] }; }
    if (s.startsWith("SELECT key FROM xm_images WHERE key=?")) { const r = db.images.get(binds[0]); return { rows: r ? [{ key: r.key }] : [] }; }
    if (s.startsWith("SELECT key,name,size,type,created,deleted_at,has_thumb,source FROM xm_images ORDER BY"))
      return { rows: [...db.images.values()].sort((a, b) => b.created - a.created) };
    if (s.startsWith("SELECT COUNT(*) AS") || s.startsWith("SELECT key,name,size,type,created,deleted_at,has_thumb,source FROM xm_images")) {
      const trash = s.includes("deleted_at IS NOT NULL");
      let rows = [...db.images.values()].filter((r) => (trash ? r.deleted_at : !r.deleted_at));
      const all_n = rows.length;
      let rest = binds;
      if (s.includes("name LIKE")) { rows = rows.filter((r) => like(r.name, binds[0])); rest = binds.slice(1); }
      if (s.startsWith("SELECT COUNT")) return { rows: [{ n: rows.length, all_n }] };
      rows.sort((a, b) => (trash ? b.deleted_at - a.deleted_at : b.created - a.created));
      const [limit, offset] = rest;
      return { rows: rows.slice(offset, offset + limit) };
    }
    if (s.startsWith("UPDATE xm_images SET has_thumb=1")) { const r = db.images.get(binds[0]); if (r) r.has_thumb = 1; return { rows: [], changes: r ? 1 : 0 }; }
    if (s.startsWith("UPDATE xm_images SET deleted_at=NULL")) { const r = db.images.get(binds[0]); const ok = r && r.deleted_at; if (ok) r.deleted_at = null; return { rows: [], changes: ok ? 1 : 0 }; }
    if (s.startsWith("UPDATE xm_images SET deleted_at=?")) { const r = db.images.get(binds[1]); const ok = r && !r.deleted_at; if (ok) r.deleted_at = binds[0]; return { rows: [], changes: ok ? 1 : 0 }; }
    if (s.startsWith("DELETE FROM xm_images")) return { rows: [], changes: db.images.delete(binds[0]) ? 1 : 0 };
    if (s.startsWith("SELECT id,name,prefix,scopes,created,last_used,revoked,use_count,last_source,expires_at,flag FROM xm_api_tokens"))
      return { rows: [...db.tokens.values()].sort((a, b) => b.created - a.created)
        .map(({ id, name, prefix, scopes, created, last_used, revoked, use_count, last_source, expires_at, flag }) =>
          ({ id, name, prefix, scopes, created, last_used, revoked, use_count, last_source, expires_at, flag })) };
    if (s.startsWith("SELECT key,name,size,type,created,deleted_at,has_thumb,source FROM xm_images ORDER BY"))
      return { rows: [...db.images.values()].sort((a, b) => b.created - a.created) };
    if (s.startsWith("INSERT INTO xm_api_tokens")) {
      const [id, name, prefix, salt, token_hash, scopes, created, expires_at] = binds;
      db.tokens.set(id, { id, name, prefix, salt, token_hash, scopes, created, last_used: null, revoked: 0, use_count: 0, last_source: null, expires_at, flag: null });
      return { rows: [], changes: 1 };
    }
    if (s.startsWith("UPDATE xm_api_tokens SET revoked=1")) { const t = db.tokens.get(binds[0]); const ok = t && !t.revoked; if (ok) t.revoked = 1; return { rows: [], changes: ok ? 1 : 0 }; }
    throw new Error("mock D1 未实现的 SQL: " + s);
  }
  const stmt = (sql, binds = []) => ({
    bind: (...b) => stmt(sql, b),
    first: async () => exec(sql, binds).rows[0] ?? null,
    all: async () => ({ results: exec(sql, binds).rows }),
    run: async () => ({ meta: { changes: exec(sql, binds).changes ?? 0 } }),
  });
  return { db, prepare: (sql) => stmt(sql), batch: async (list) => { for (const st of list) await st.run(); } };
}
function mockR2() {
  const store = new Map();
  return {
    store,
    async put(key, stream, opts) {
      const buf = Buffer.from(await new Response(stream).arrayBuffer());
      store.set(key, { buf, type: opts?.httpMetadata?.contentType });
    },
    async get(key) {
      const o = store.get(key); if (!o) return null;
      return { body: o.buf, writeHttpMetadata(h) { if (o.type) h.set("content-type", o.type); } };
    },
    async delete(key) { store.delete(key); },
  };
}
function makeEnv() {
  return { img_d1: mockD1(), img_r2: mockR2(), ASSETS: { fetch: async () => new Response("webp", { status: 200 }) } };
}
const BASE = "https://imghub.test";
async function call(env, path, opts = {}) {
  const res = await worker.fetch(new Request(BASE + path, opts), env);
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch {}
  return { res, data, text };
}
const post = (body, headers = {}) => ({ method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
async function setupEnv() {
  const env = makeEnv();
  const r = await call(env, "/api/setup", post({ password: "test-pass-123" }));
  assert.equal(r.res.status, 200);
  const cookie = r.res.headers.get("set-cookie").split(";")[0];
  return { env, cookie };
}
async function upload(env, headers, name = "cat.png", type = "image/png", withThumb = false) {
  const form = new FormData();
  form.append("file", new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], name, { type }));
  if (withThumb) form.append("thumb", new File([new Uint8Array([82, 73, 70, 70])], "t.webp", { type: "image/webp" }));
  return call(env, "/api/upload", { method: "POST", headers, body: form });
}

// ---------- 口令 ----------
test("status/setup/login/logout 全流程", async () => {
  const env = makeEnv();
  let r = await call(env, "/api/status");
  assert.deepEqual(r.data, { setup: false, authed: false });
  r = await call(env, "/api/login", post({ password: "whatever1" }));
  assert.equal(r.res.status, 409);
  r = await call(env, "/api/setup", post({ password: "short" }));
  assert.equal(r.res.status, 400);
  r = await call(env, "/api/setup", post({ password: "test-pass-123" }));
  assert.equal(r.res.status, 200);
  const cookie = r.res.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly; Secure/);
  r = await call(env, "/api/setup", post({ password: "another-pass" }));
  assert.equal(r.res.status, 409);
  r = await call(env, "/api/status", { headers: { cookie: cookie.split(";")[0] } });
  assert.deepEqual(r.data, { setup: true, authed: true });
  r = await call(env, "/api/login", post({ password: "wrong-pass" }));
  assert.equal(r.res.status, 401);
  r = await call(env, "/api/login", post({ password: "test-pass-123" }));
  assert.equal(r.res.status, 200);
  const c2 = r.res.headers.get("set-cookie").split(";")[0];
  r = await call(env, "/api/logout", { method: "POST", headers: { cookie: c2 } });
  assert.equal(r.res.status, 200);
  r = await call(env, "/api/list", { headers: { cookie: c2 } });
  assert.equal(r.res.status, 401);
});

test("登录失败 10 次锁定", async () => {
  const { env } = await setupEnv();
  for (let i = 0; i < 10; i++) await call(env, "/api/login", post({ password: "wrong-" + i }));
  const r = await call(env, "/api/login", post({ password: "test-pass-123" }));
  assert.equal(r.res.status, 429);
});

// ---------- 上传/直链/分页/搜索 ----------
test("上传校验与直链", async () => {
  const { env, cookie } = await setupEnv();
  let r = await upload(env, {});
  assert.equal(r.res.status, 401);
  r = await upload(env, { cookie }, "evil.svg", "image/svg+xml");
  assert.equal(r.res.status, 400);
  r = await upload(env, { cookie }, "cat.png", "image/png", true);
  assert.equal(r.res.status, 200);
  assert.match(r.data.key, /^img\/[0-9a-f]{32}\.png$/);
  assert.equal(r.data.has_thumb, 1);
  assert.equal(r.data.url, BASE + "/i/" + r.data.key);
  const direct = await call(env, "/i/" + r.data.key);
  assert.equal(direct.res.status, 200);
  assert.match(direct.res.headers.get("cache-control"), /immutable/);
  assert.equal((await call(env, "/i/img/" + "0".repeat(32) + ".png")).res.status, 404);
  assert.equal((await call(env, "/i/../etc")).res.status, 404);
  // 缩略图需登录
  assert.equal((await call(env, "/api/thumb/" + r.data.key)).res.status, 401);
  assert.equal((await call(env, "/api/thumb/" + r.data.key, { headers: { cookie } })).res.status, 200);
});

test("分页 12/页与搜索", async () => {
  const { env, cookie } = await setupEnv();
  for (let i = 0; i < 14; i++) await upload(env, { cookie }, (i < 3 ? "dog-" : "cat-") + i + ".png");
  let r = await call(env, "/api/list", { headers: { cookie } });
  assert.equal(r.data.total, 14); assert.equal(r.data.allTotal, 14); assert.equal(r.data.images.length, 12); assert.equal(r.data.totalPages, 2);
  r = await call(env, "/api/list?page=2", { headers: { cookie } });
  assert.equal(r.data.images.length, 2);
  r = await call(env, "/api/list?page=99", { headers: { cookie } });
  assert.equal(r.data.page, 2);
  r = await call(env, "/api/list?q=dog", { headers: { cookie } });
  assert.equal(r.data.total, 3); assert.equal(r.data.allTotal, 14); // 总数不随搜索变
  assert.equal((await call(env, "/api/list")).res.status, 401);
});

// ---------- 回收站 ----------
test("软删/恢复/彻底删/过期清理", async () => {
  const { env, cookie } = await setupEnv();
  const up = await upload(env, { cookie });
  const key = up.data.key;
  let r = await call(env, "/api/image/" + key, { method: "DELETE", headers: { cookie } });
  assert.equal(r.res.status, 200); assert.equal(r.data.trashed, true);
  assert.equal((await call(env, "/i/" + key)).res.status, 404); // 直链停用
  r = await call(env, "/api/trash", { headers: { cookie } });
  assert.equal(r.data.total, 1);
  r = await call(env, "/api/list", { headers: { cookie } });
  assert.equal(r.data.total, 0);
  r = await call(env, "/api/image/" + key + "/restore", { method: "POST", headers: { cookie } });
  assert.equal(r.res.status, 200);
  assert.equal((await call(env, "/i/" + key)).res.status, 200);
  // 彻底删只能删回收站里的
  r = await call(env, "/api/trash/" + key, { method: "DELETE", headers: { cookie } });
  assert.equal(r.res.status, 404);
  await call(env, "/api/image/" + key, { method: "DELETE", headers: { cookie } });
  // 过期清理：把 deleted_at 改到 31 天前，开图库触发 purge
  env.img_d1.db.images.get(key).deleted_at = Date.now() - 31 * 864e5;
  await call(env, "/api/list", { headers: { cookie } });
  assert.equal(env.img_d1.db.images.has(key), false);
  assert.equal(env.img_r2.store.has(key), false);
});

// ---------- 令牌 ----------
test("令牌鉴权：upload/list 可用，删除/回收站/管理不可用，撤销即失效", async () => {
  const { env, cookie } = await setupEnv();
  assert.equal((await call(env, "/api/tokens", post({ name: "x" }))).res.status, 401);
  let r = await call(env, "/api/tokens", post({ name: "my-blog" }, { cookie }));
  assert.equal(r.res.status, 200);
  assert.match(r.data.token, /^xm_[0-9a-f]{8}_[0-9a-f]{64}$/);
  const token = r.data.token, id = r.data.id;
  const bearer = { authorization: "Bearer " + token };
  const up = await upload(env, bearer, "cover.webp", "image/webp");
  assert.equal(up.res.status, 200);
  assert.equal((await call(env, "/api/list", { headers: bearer })).res.status, 200);
  assert.equal((await call(env, "/api/list", { headers: { "x-api-key": token } })).res.status, 200);
  assert.equal((await call(env, "/api/trash", { headers: bearer })).res.status, 401);
  assert.equal((await call(env, "/api/image/" + up.data.key, { method: "DELETE", headers: bearer })).res.status, 401);
  assert.equal((await call(env, "/api/tokens", { headers: bearer })).res.status, 401);
  assert.equal((await call(env, "/api/list", { headers: { authorization: "Bearer xm_00000000_" + "0".repeat(64) } })).res.status, 401);
  // 列表不回明文/哈希
  r = await call(env, "/api/tokens", { headers: { cookie } });
  assert.equal(r.data.tokens.length, 1);
  assert.equal(r.data.tokens[0].token_hash, undefined);
  assert.ok(r.data.tokens[0].last_used > 0);
  assert.equal(r.data.tokens[0].status, "active");
  assert.ok(r.data.tokens[0].use_count >= 3);
  assert.ok(r.data.tokens[0].last_source);
  // 撤销
  r = await call(env, "/api/tokens/" + id, { method: "DELETE", headers: { cookie } });
  assert.equal(r.res.status, 200);
  assert.equal((await call(env, "/api/list", { headers: bearer })).res.status, 401);
  r = await call(env, "/api/tokens/" + id, { method: "DELETE", headers: { cookie } });
  assert.equal(r.res.status, 404);
});

test("令牌命名校验/权限三档/过期", async () => {
  const { env, cookie } = await setupEnv();
  for (const bad of ["api", "token", "ab", "", "my blog!"])
    assert.equal((await call(env, "/api/tokens", post({ name: bad }, { cookie }))).res.status, 400, bad);
  assert.equal((await call(env, "/api/tokens", post({ name: "my-blog", scopes: ["admin"] }, { cookie }))).res.status, 400);
  assert.equal((await call(env, "/api/tokens", post({ name: "my-blog", scopes: [] }, { cookie }))).res.status, 400);
  // 只给 list：能看列表不能上传
  let r = await call(env, "/api/tokens", post({ name: "reader-only", scopes: ["list"] }, { cookie }));
  assert.equal(r.res.status, 200); assert.equal(r.data.scopes, "list");
  const bearer = { authorization: "Bearer " + r.data.token };
  assert.equal((await call(env, "/api/list", { headers: bearer })).res.status, 200);
  assert.equal((await upload(env, bearer)).res.status, 401);
  // 过期令牌失效
  r = await call(env, "/api/tokens", post({ name: "short-lived", expires_days: 1 }, { cookie }));
  assert.ok(r.data.expires_at > Date.now());
  env.img_d1.db.tokens.get(r.data.id).expires_at = Date.now() - 1000;
  assert.equal((await call(env, "/api/list", { headers: { authorization: "Bearer " + r.data.token } })).res.status, 401);
  r = await call(env, "/api/tokens", { headers: { cookie } });
  assert.equal(r.data.tokens.find((t) => t.name === "short-lived").status, "expired");
});

test("备份导出 JSON/CSV 不含哈希，令牌不可导出", async () => {
  const { env, cookie } = await setupEnv();
  const up = await upload(env, { cookie }, "cover.webp", "image/webp");
  const tk = await call(env, "/api/tokens", post({ name: "my-blog" }, { cookie }));
  assert.equal((await call(env, "/api/export")).res.status, 401);
  assert.equal((await call(env, "/api/export", { headers: { authorization: "Bearer " + tk.data.token } })).res.status, 401);
  let r = await call(env, "/api/export?format=json", { headers: { cookie } });
  assert.equal(r.res.status, 200);
  assert.match(r.res.headers.get("content-disposition"), /attachment/);
  assert.equal(r.data.counts.images, 1);
  assert.equal(r.data.images[0].url, BASE + "/i/" + up.data.key);
  assert.ok(!r.text.includes("token_hash") && !r.text.includes("pw_hash") && !r.text.includes(tk.data.token));
  r = await call(env, "/api/export?format=csv", { headers: { cookie } });
  assert.equal(r.res.status, 200);
  assert.match(r.text, /key,name,size/);
  assert.ok(r.text.includes(up.data.key));
});


test("来源标记：自传/令牌/旧图未知，管理视图与确认弹窗在页面", async () => {
  const { env, cookie } = await setupEnv();
  const self = await upload(env, { cookie }, "mine.png");
  assert.equal(self.data.source, "self");
  const tk = await call(env, "/api/tokens", post({ name: "my-blog" }, { cookie }));
  const up = await upload(env, { authorization: "Bearer " + tk.data.token }, "cover.webp", "image/webp");
  assert.equal(up.data.source, "token:my-blog");
  // 旧图：source 置 NULL 兼容
  env.img_d1.db.images.get(self.data.key).source = null;
  let r = await call(env, "/api/list", { headers: { cookie } });
  const byKey = Object.fromEntries(r.data.images.map((i) => [i.key, i.source]));
  assert.equal(byKey[up.data.key], "token:my-blog");
  assert.equal(byKey[self.data.key], null);
  // 导出带 source
  r = await call(env, "/api/export?format=csv", { headers: { cookie } });
  assert.match(r.text, /has_thumb,source,url/);
  assert.ok(r.text.includes("token:my-blog"));
  // 页面：图库/管理切换、管理视图、确认弹窗、无原生 confirm
  r = await call(env, "/");
  assert.match(r.text, /id="navManage"/);
  assert.match(r.text, /id="viewManage"/);
  assert.match(r.text, /id="confirmOverlay"/);
  assert.match(r.text, /这张图可能正被博客引用/);
  assert.ok(!/[^A-Za-z]confirm\(/.test(r.text));
  // v7：三胶囊统一导航、锁定在导航栏、无第二套图库/回收站按钮、令牌保存粒子消散
  assert.match(r.text, /id="navGallery"[^>]*>图库</);
  assert.match(r.text, /id="navTrash"[^>]*>回收站</);
  assert.match(r.text, /id="navManage"[^>]*>管理</);
  assert.ok(r.text.indexOf('id="navManage"') < r.text.indexOf('id="lockBtn"'));
  assert.ok(!r.text.includes('id="tabGallery"') && !r.text.includes('id="tabTrash"'));
  assert.match(r.text, /令牌框已关闭/);
  assert.match(r.text, /id="navInd"/);
  assert.match(r.text, /注 · 来源：博客引用/);
  assert.ok(!r.text.includes("src-badge"));
});

// ---------- 页面/资产 ----------
test("首页与资产白名单", async () => {
  const env = makeEnv();
  const r = await call(env, "/");
  assert.equal(r.res.status, 200);
  assert.match(r.text, /ImgBed 图床/);
  assert.equal((await call(env, "/assets/mascot-guard.webp")).res.status, 200);
  assert.equal((await call(env, "/assets/mascot-granary.v2.webp")).res.status, 200);
  assert.match(r.text, /mascot-granary\.v2\.webp/);
  assert.equal((await call(env, "/assets/evil.webp")).res.status, 404);
  assert.equal((await call(env, "/nope")).res.status, 404);
});

// ---------- v9/v10 验收项 ----------
test("v10 页面标记与保留结构/样式", async () => {
  const env = makeEnv();
  const r = await call(env, "/");
  const h = r.text;
  assert.match(h, /data-version="v10"/);
  // 1 导航吸顶磨砂
  assert.match(h, /\.bar\{position:sticky;top:10px;[^}]*backdrop-filter:blur\(16px\)/);
  // 2 选中可读 + 胶囊封顶
  assert.match(h, /\.main-nav\{[^}]*width:min\(336px,100%\)/);
  assert.match(h, /\.nav-ind\{[^}]*background:linear-gradient\(180deg,var\(--surface-nav-top\),var\(--surface-nav-bottom\)\)/);
  assert.match(h, /\.main-nav button\.on\{color:var\(--ink\);font-weight:800\}/);
  assert.match(h, /\.main-nav button\.on::after\{[^}]*width:14px;height:3px/);
  assert.match(h, /class="bar-brand"/);
  // 样机对齐 锁定墨印明确：34px 暖墨实底（隐形触控区保留）
  assert.match(h, /#lockBtn\{[^}]*height:34px;min-height:34px[^}]*background:var\(--dark\);color:var\(--text-on-dark\)/);
  assert.match(h, /#lockBtn::after\{[^}]*inset:-10px -8px/);
  assert.ok(h.includes("background:var(--dark)") && h.includes("--dark:#3d372c"));
  // 4 麦金主按钮写明点选与入仓结果
  assert.match(h, /id="pickBtn"[^>]*>点选图片入仓</);
  assert.match(h, /class="pick primary"/);
  assert.match(h, /拖放、粘贴（Ctrl\+V）或点选入仓，立刻生成可复制直链/);
  // v10-8 上传卡外不漏空闲文案：状态行空闲为空并隐藏
  assert.ok(!h.includes("拖进来就行"));
  // CSS 不得漏在 </style> 之后当原始文本显示（令牌按钮样式回归）
  assert.ok(h.indexOf(".token-copy-main{") < h.indexOf("</style>"));
  assert.ok(!h.slice(h.indexOf("</style>")).includes(".token-copy-main{"));
  assert.match(h, /<div id="upTotal" aria-live="polite"><\/div>/);
  assert.match(h, /#upTotal:empty\{display:none\}/);
  // 5 Markdown 全格式预览可切直链/HTML（默认 md 预览，非裸 URL）
  assert.match(h, /var fmtKind="md"/);
  assert.match(h, /data-k="md" class="on" aria-pressed="true">Markdown</);
  assert.match(h, /id="fmtBar"/);
  assert.match(h, /\.card-actions\{display:flex;justify-content:space-between;[^}]*gap:8px/);
  assert.match(h, /class="card-actions"><button class="copy">复制<\/button><button class="del">删除/);
  assert.match(h, /\.copy\{[^}]*border:1\.5px solid var\(--ink\)/);
  assert.match(h, /\.del\{[^}]*border:0[^}]*text-decoration:underline/);
  assert.match(h, /class="card-actions"><button class="restore">找回<\/button><button class="del">彻底删除/);
  assert.match(h, /这张图可能正被博客引用/);
  assert.match(h, /srcInfo\(img\)\.kind!=="blog"/);
  // v10-1 桌面四列网格（平板三列/手机两列），骨架同网格 8 卡
  assert.match(h, /#gallery\{display:grid;grid-template-columns:repeat\(4,1fr\);gap:12px\}/);
  assert.match(h, /@media\(max-width:820px\)\{#gallery,#gallery\.trash-mode\{grid-template-columns:repeat\(3,1fr\)\}\}/);
  assert.match(h, /#gallery,#gallery\.trash-mode\{grid-template-columns:repeat\(2,1fr\);gap:10px\}/);
  assert.ok(!h.includes("auto-fill"));
  assert.match(h, /for\(var i=0;i<8;i\+\+\)sk\+=/);
  assert.match(h, /\.skel\{display:flex;flex-direction:column/);
  assert.match(h, /\.skel \.sk-img\{width:100%;aspect-ratio:16\/10/);
  assert.ok(!/#gallery \.skel\{grid-column/.test(h));
  assert.match(h, /\.item\{[^}]*flex-direction:column[^}]*border-radius:14px/);
  assert.match(h, /\.thumb-wrap\{[^}]*aspect-ratio:16\/10/);
  // 8 输入即搜功能保留、提示行已删（图库/回收站共用一处+占位文案）9 清除钮 10 结果数
  assert.ok(!h.includes("输入即搜"));
  assert.ok(!h.includes("search-hint"));
  // 搜索框下方留约一行字距离，不与卡片紧挨
  assert.match(h, /\.tools\{[^}]*margin-bottom:28px/);
  assert.match(h, /#trashNote\{[^}]*margin:8px 0 28px/);
  assert.match(h, /placeholder="搜文件名"/);
  // 性能：静态跳过建表、initDb 缓存、计数合并、片段批量渲染
  const src = readFileSync(join(root, "_worker.js"), "utf8");
  assert.match(src, /isStatic/);
  assert.match(src, /initPromises = new WeakMap/);
  assert.match(src, /SUM\(CASE WHEN name LIKE/);
  assert.match(h, /createDocumentFragment/);
  assert.match(h, /\$\("search"\)\.addEventListener\("input"/);
  assert.match(h, /id="searchClear"/);
  assert.match(h, /id="resultCount"/);
  assert.match(h, /找到 "\+totalCount\+" 张/);
  // 11 空状态双引导
  assert.match(h, /清除搜索看全部/);
  assert.match(h, /点选新图入仓/);
  assert.match(h, /也可以拖放 \/ 粘贴/);
  // 12 分页回顶
  assert.match(h, /scrollToListTop/);
  assert.match(h, /pageNext.*scrollToListTop/s);
  // 13 总数稳定不闪烁：骨架不清总数/分页
  assert.match(h, /总数\/分页保持上一次数值不清空/);
  assert.ok(!h.includes('$("pager").classList.add("hidden")'));
  // 14 回收站已删除缩略图状态
  assert.match(h, /deleted-badge">已删除</);
  assert.match(h, /\.item\.trashed img\{opacity:\.62;filter:grayscale/);
  // 15 回收站搜索 16 总数+30天说明
  assert.match(h, /"\/api\/trash\?page="\+page\+"&q="/);
  assert.match(h, /id="trashNote"[^>]*>回收站里的图保留 30 天/);
  assert.match(h, /totalPill"\)\.textContent=allTotalCount==null\?"共 — 张":"共 "\+allTotalCount\+" 张"/);
  assert.ok(!h.includes('$("totalPill").textContent="共 "+totalCount'));
  // 18 管理三卡容器
  for (const id of ["manageCreateCard", "manageListCard", "manageExportCard"])
    assert.match(h, new RegExp('class="manage-card" id="' + id + '"'));
  // 19 复选/下拉麦金墨色、delete 默认未勾
  assert.match(h, /accent-color:var\(--gold-d\)/);
  assert.match(h, /\.token-form select\{[^}]*border:1\.5px solid var\(--gold\)/);
  assert.match(h, /<input type="checkbox" id="scopeDelete"> 删除/);
  assert.ok(!/id="scopeDelete" checked/.test(h));
  // 20 空名禁用灰、填名亮麦金
  assert.match(h, /id="tokenCreate"[^>]*disabled>生成令牌</);
  assert.match(h, /#tokenCreate:disabled\{background:var\(--surface-disabled\)/);
  assert.match(h, /syncTokenCreate/);
  // 21 撤销右上角、权限说明展开暗示、保存收束保留
  assert.match(h, /className="del revoke"/);
  assert.match(h, /\.token-head \.revoke\{margin-left:auto/);
  assert.match(h, /details class="scope-help"><summary>权限说明<\/summary>/);
  assert.match(h, /点击展开/);
  assert.match(h, /令牌框已关闭/);
  assert.match(h, /#tokenNew\.converge/);
  // 令牌框无复选框无二次确认，60秒自动消失
  assert.ok(!h.includes("我已保存"));
  assert.ok(!h.includes("关闭新令牌？"));assert.match(h,/Date\.now\(\)\+60000/);assert.match(h,/60 秒后自动消失/);
  assert.ok(!h.includes("已保存，关闭"));assert.match(h,/listCache/);assert.match(h,/prefetchNeighbors/);assert.match(h,/loading="lazy"/);
  assert.ok(!h.includes("先不关"));
  assert.match(h, /已复制 ✓/);
  // 令牌框：60秒可见倒计时、默认密文、小眼睛切换、密文可复制完整令牌
  assert.match(h, /token-countdown/);assert.match(h, /remain\+" 秒后自动消失"/);
  assert.match(h, /setInterval\(tick,250\)/);assert.match(h, /countdown\.classList\.toggle\("urgent",remain<=10\)/);
  assert.match(h, /"•"\.repeat\(Math\.min\(x\.d\.token\.length,48\)\)/);
  assert.match(h, /code\.textContent=masked/);assert.ok(!h.includes("code.textContent=x.d.token;el.appendChild(code)"));
  assert.match(h, /token-eye/);assert.match(h, /aria-label","显示令牌"/);assert.match(h, /aria-pressed/);
  assert.match(h, /code\.textContent=shown\?x\.d\.token:masked/);
  assert.match(h, /密文状态点「复制令牌」复制的也是完整令牌/);
  assert.match(h, /navigator\.clipboard\.writeText\(x\.d\.token\)/);
  assert.ok(!h.includes("chk.checked"));
  // 22 口令门：六四开、148 横幅、显示/隐藏、可粘贴、触控48/输入16
  assert.match(h, /grid-template-columns:6fr 4fr/);
  assert.match(h, /\.gate-img\{width:100%;height:148px/);
  assert.match(h, /id="pwToggle"[^>]*>显示</);
  assert.match(h, /bindPwToggle\("pw","pwToggle"\)/);
  assert.match(h, /输入口令（可粘贴）/);
  assert.ok(!/onpaste|preventDefault\(\).*paste/i.test(h.split("document.addEventListener(\"paste\"")[0].slice(-2000)));
  assert.match(h, /input\[type=password\][^}]*min-height:48px[^}]*font-size:16px/);
  assert.match(h, /\.pw-toggle\{[^}]*min-height:48px/);
  // 保留：来源精准标注 9 直链、粒子只归删除
  assert.equal((h.match(/img\/[0-9a-f]{32}\.(webp|png|jpg)/g) || []).length >= 9, true);
  assert.match(h, /注 · 来源：博客引用/);
});

test("v9 回收站搜索服务端按文件名过滤", async () => {
  const { env, cookie } = await setupEnv();
  const a = await upload(env, { cookie }, "apple-cover.png");
  const b = await upload(env, { cookie }, "banana.png");
  await call(env, "/api/image/" + a.data.key, { method: "DELETE", headers: { cookie } });
  await call(env, "/api/image/" + b.data.key, { method: "DELETE", headers: { cookie } });
  let r = await call(env, "/api/trash?q=apple", { headers: { cookie } });
  assert.equal(r.data.total, 1); assert.equal(r.data.allTotal, 2);
  assert.equal(r.data.images[0].name, "apple-cover.png");
  r = await call(env, "/api/trash?q=zzz", { headers: { cookie } });
  assert.equal(r.data.total, 0); assert.equal(r.data.allTotal, 2);
  assert.equal((await call(env, "/api/trash?q=apple")).res.status, 401);
});

test("v9 delete 权限档：默认令牌不能删，勾选后仅软删不能彻底删/看回收站", async () => {
  const { env, cookie } = await setupEnv();
  const up = await upload(env, { cookie }, "victim.png");
  const plain = await call(env, "/api/tokens", post({ name: "plain-token" }, { cookie }));
  assert.equal(plain.data.scopes, "upload,list");
  assert.equal((await call(env, "/api/image/" + up.data.key, { method: "DELETE", headers: { authorization: "Bearer " + plain.data.token } })).res.status, 401);
  const del = await call(env, "/api/tokens", post({ name: "deleter-token", scopes: ["upload", "list", "delete"] }, { cookie }));
  assert.equal(del.res.status, 200);
  const bearer = { authorization: "Bearer " + del.data.token };
  assert.equal((await call(env, "/api/image/" + up.data.key, { method: "DELETE", headers: bearer })).res.status, 200);
  assert.equal((await call(env, "/i/" + up.data.key)).res.status, 404);
  assert.equal((await call(env, "/api/trash", { headers: bearer })).res.status, 401);
  assert.equal((await call(env, "/api/trash/" + up.data.key, { method: "DELETE", headers: bearer })).res.status, 401);
  assert.equal((await call(env, "/api/export", { headers: bearer })).res.status, 401);
});

test("v10 验收 1-9：总数固定/原生叉/状态隔离/Markdown 截断/回收站网格/文案与令牌收紧", async () => {
  const env = makeEnv();
  const h = (await call(env, "/")).text;
  // 3 总数丸固定全量、搜索结果数单独
  assert.match(h, /id="totalPill"[^>]*>共 — 张</);
  assert.match(h, /el\.textContent=q\?"找到 "\+totalCount\+" 张":"全部显示"/);
  assert.match(h, /d\.allTotal!=null/);
  // 4 原生清除叉隐藏，只留自定义清除
  assert.match(h, /#search::-webkit-search-cancel-button,#search::-webkit-search-decoration\{-webkit-appearance:none;appearance:none;display:none\}/);
  assert.match(h, /id="searchClear"[^>]*aria-label="清除搜索"/);
  // 5 切页不串状态：图库/回收站各自存搜索/分页，进管理不覆盖，切换取消搜索防抖
  assert.match(h, /var viewState=\{gallery:\{q:"",page:1/);
  assert.match(h, /trash:\{q:"",page:1/);
  assert.match(h, /function saveViewState\(\)/);
  assert.match(h, /function restoreViewState\(v\)/);
  assert.match(h, /if\(mainView!=="manage"\)saveViewState\(\);\s*clearTimeout\(searchTimer\);/);
  assert.match(h, /restoreViewState\(v\);\s*renderPager\(\);\s*loadGallery\(curPage,\{skeleton:true\}\)/);
  assert.match(h, /viewState\[view\]\.q=this\.value/);
  assert.match(h, /viewState\.gallery\.q="";viewState\.gallery\.page=1/);
  // 6 Markdown 预览两行截断省略，不撑卡，全文进 title
  assert.match(h, /\.item \.url\{[^}]*display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;text-overflow:ellipsis;min-height:52px/);
  assert.match(h, /urlEl\.title=fmtUrl\(kind,url,name\)/);
  // 7 回收站网格卡，删除文案完整不截断，来源注脚在操作行之前
  assert.match(h, /#gallery\.trash-mode\{grid-template-columns:repeat\(4,1fr\);gap:12px\}/);
  assert.ok(!h.includes("#gallery.trash-mode{grid-template-columns:1fr"));
  assert.match(h, /\.item\.trashed\{flex-direction:column;align-items:stretch;gap:0;padding:0\}/);
  assert.match(h, /\.item\.trashed \.thumb-wrap\{aspect-ratio:16\/10;width:100%/);
  assert.match(h, /class="card-actions"><button class="restore">找回<\/button><button class="del">彻底删除<\/button>/);
  assert.match(h, /\.del\{[^}]*white-space:nowrap/);
  assert.match(h, /\.restore\{[^}]*white-space:nowrap/);
  assert.ok(h.indexOf('class="src-slot"></div>\'+') >= 0 || h.includes("src-slot"));
  // 8 上传文案收进：图 112、标题 24、说明 14/1.55、按钮 44
  assert.match(h, /\.drop\{[^}]*gap:14px;padding:12px 16px/);
  assert.match(h, /\.drop img\{width:88px;height:88px/);
  assert.match(h, /\.drop h2\{[^}]*font-size:20px;margin:0 0 2px\}/);
  assert.match(h, /\.drop p\{[^}]*line-height:1\.5;margin:0 0 8px;font-size:13px\}/);
  assert.match(h, /\.drop \.pick\{[^}]*min-height:44px;padding:8px 18px/);
  // 9 令牌卡收紧
  assert.match(h, /\.manage-card\{[^}]*padding:16px 18px;margin-top:12px/);
  assert.match(h, /\.token-card\{[^}]*padding:10px 12px;margin-top:8px/);
  assert.match(h, /\.token-card \.sub\{font-size:12\.5px[^}]*line-height:1\.55/);
  assert.match(h, /\.manage-card \.card-hint\{[^}]*font-size:13\.5px;margin:0 0 10px;line-height:1\.55\}/);
  // 样机骨架对齐：Markdown 黑胶囊降权、锁定墨印明确、插画保留
  assert.ok(!h.includes(".fmt button.on{background:var(--ink)"));
  assert.match(h, /\.fmt button\.on\{[^}]*linear-gradient\(180deg,var\(--surface-nav-top\),var\(--surface-nav-bottom\)\)/);
  assert.match(h, /#lockBtn\{[^}]*height:34px[^}]*background:var\(--dark\);color:var\(--text-on-dark\)/);
  assert.ok(h.includes("/assets/mascot-carry.webp"));
  // 保留：五句、来源精准、delete 档默认未勾、粒子只归删除
  assert.match(h, /v10 验收落地/);
  assert.match(h, /注 · 来源：博客引用/);
  assert.ok(!/id="scopeDelete" checked/.test(h));
  assert.match(h, /令牌框已关闭/);
});

// 设计令牌守门（2026-12-25 收编）：<style> 内 :root 与注释之外不许再写死颜色。
// 爪印 SVG 插画在标记区、Canvas 兜底色在脚本区，均不在 <style> 内，不受此门约束。
test("设计令牌守门：样式区无写死颜色", async () => {
  const env = makeEnv();
  const h = (await call(env, "/")).text;
  const css = h.match(/<style>([\s\S]*?)<\/style>/)[1]
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/:root\{[^}]*\}/g, "");
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), "样式区出现写死十六进制颜色，先登记语义令牌");
  assert.ok(!/rgba?\(/.test(css), "样式区出现写死 rgba 颜色，先登记语义令牌");
  assert.ok(h.includes("--surface-copy-main:#c9972f")); // 已知对比度遗留，值不变
});
