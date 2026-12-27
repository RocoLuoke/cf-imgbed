// ImgBed 图床 · Cloudflare Pages Advanced Mode (_worker.js)
// 自用口令图床：口令哈希存 D1（首次访问设置），图片存 R2，索引存 D1。
const MAX_SIZE = 20 * 1024 * 1024;
const TYPES = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif",
  "image/webp": "webp", "image/avif": "avif", "image/bmp": "bmp",
};
const SESSION_DAYS = 30;
const TRASH_DAYS = 30;
const PAGE_SIZE = 12;
const THUMB_MAX_SIZE = 512 * 1024;
function thumbKey(key) { return "thumb/" + key.slice(4); } // img/<name> -> thumb/<name> 同名对应

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}
function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randHex(n) {
  const a = new Uint8Array(n); crypto.getRandomValues(a); return hex(a.buffer);
}
async function sha256hex(s) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}
async function pbkdf2(password, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  return hex(bits);
}
function timingSafeEq(a, b) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

let migrated = false;
const initPromises = new WeakMap();
function initDb(env) {
  // 每 isolate 只建表/迁移一次，后续请求直接复用；失败清缓存下次重试
  let p = initPromises.get(env.img_d1);
  if (!p) { p = initDbOnce(env).catch((e) => { initPromises.delete(env.img_d1); throw e; }); initPromises.set(env.img_d1, p); }
  return p;
}
async function initDbOnce(env) {
  await env.img_d1.batch([
    env.img_d1.prepare("CREATE TABLE IF NOT EXISTS xm_settings (k TEXT PRIMARY KEY, v TEXT)"),
    env.img_d1.prepare("CREATE TABLE IF NOT EXISTS xm_sessions (token_hash TEXT PRIMARY KEY, expires INTEGER)"),
    env.img_d1.prepare("CREATE TABLE IF NOT EXISTS xm_images (key TEXT PRIMARY KEY, name TEXT, size INTEGER, type TEXT, created INTEGER, deleted_at INTEGER, has_thumb INTEGER, source TEXT)"),
    env.img_d1.prepare("CREATE TABLE IF NOT EXISTS xm_api_tokens (id TEXT PRIMARY KEY, name TEXT, prefix TEXT, salt TEXT, token_hash TEXT, scopes TEXT, created INTEGER, last_used INTEGER, revoked INTEGER)"),
    env.img_d1.prepare("CREATE INDEX IF NOT EXISTS idx_xm_images_created ON xm_images(created)"),
    env.img_d1.prepare("CREATE INDEX IF NOT EXISTS idx_xm_images_deleted ON xm_images(deleted_at)"),
    env.img_d1.prepare("CREATE INDEX IF NOT EXISTS idx_xm_tokens_prefix ON xm_api_tokens(prefix)"),
  ]);
  if (!migrated) {
    // 旧表迁移：补 deleted_at 列（NULL=正常图）；列已存在时报错忽略
    try { await env.img_d1.prepare("ALTER TABLE xm_images ADD COLUMN deleted_at INTEGER").run(); } catch (e) {}
    try { await env.img_d1.prepare("ALTER TABLE xm_images ADD COLUMN has_thumb INTEGER").run(); } catch (e) {}
    // 来源标记（引用保护）：self=站长自传，token:<令牌名>=令牌上传；旧图 NULL=来源未知，前端按可能被引用保护
    try { await env.img_d1.prepare("ALTER TABLE xm_images ADD COLUMN source TEXT").run(); } catch (e) {}
    // 令牌评审版字段：使用次数/最近来源/可选过期/异常标记；旧表逐列补，列已存在忽略。
    // 旧令牌（如 api）新列为 NULL/0，鉴权逻辑对 NULL 按未过期、0 次处理，状态不回退。
    for (const col of ["use_count INTEGER DEFAULT 0", "last_source TEXT", "expires_at INTEGER", "flag TEXT"]) {
      try { await env.img_d1.prepare("ALTER TABLE xm_api_tokens ADD COLUMN " + col).run(); } catch (e) {}
    }
    migrated = true;
  }
}
// 到期清理：打开图库/回收站时顺带真删进回收站超过 30 天的图（R2+索引），不用定时器
async function purgeExpiredTrash(env) {
  const cutoff = Date.now() - TRASH_DAYS * 864e5;
  const { results } = await env.img_d1
    .prepare("SELECT key FROM xm_images WHERE deleted_at IS NOT NULL AND deleted_at<?").bind(cutoff).all();
  for (const row of results || []) {
    await Promise.all([env.img_r2.delete(row.key), env.img_r2.delete(thumbKey(row.key))]);
    await env.img_d1.prepare("DELETE FROM xm_images WHERE key=?").bind(row.key).run();
  }
}
async function getSetting(env, k) {
  const row = await env.img_d1.prepare("SELECT v FROM xm_settings WHERE k=?").bind(k).first();
  return row ? row.v : null;
}
async function setSetting(env, k, v) {
  await env.img_d1.prepare("INSERT INTO xm_settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, v).run();
}
async function makeSession(env) {
  const token = randHex(32);
  const exp = Date.now() + SESSION_DAYS * 864e5;
  await env.img_d1.prepare("INSERT INTO xm_sessions(token_hash,expires) VALUES(?,?)")
    .bind(await sha256hex(token), exp).run();
  await env.img_d1.prepare("DELETE FROM xm_sessions WHERE expires<?").bind(Date.now()).run();
  return "xm_session=" + token + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" + SESSION_DAYS * 86400;
}
async function authed(env, req) {
  const m = (req.headers.get("cookie") || "").match(/xm_session=([0-9a-f]{64})/);
  if (!m) return false;
  const row = await env.img_d1.prepare("SELECT expires FROM xm_sessions WHERE token_hash=?")
    .bind(await sha256hex(m[1])).first();
  return !!row && row.expires > Date.now();
}
// API 令牌：格式 xm_<8位前缀>_<64位随机>，D1 只存盐+SHA-256 哈希，明文仅生成时返回一次。
// 权限范围 scopes 逗号分隔，upload/list/delete（delete 默认不勾、仅软删除）；回收站/彻底删除/令牌管理/改口令不开放给令牌。
const apiFailMap = new Map(); // 单 isolate 内按 IP 限流失败尝试，防爆破噪音
function apiRateLimited(req) {
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  const now = Date.now();
  const rec = apiFailMap.get(ip);
  if (rec && now - rec.start < 60000 && rec.n >= 30) return true;
  return false;
}
function apiNoteFail(req) {
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  const now = Date.now();
  const rec = apiFailMap.get(ip);
  if (!rec || now - rec.start >= 60000) apiFailMap.set(ip, { start: now, n: 1 });
  else rec.n++;
  if (apiFailMap.size > 1000) apiFailMap.clear();
}
// 最近来源：国家 + IP 前三段（不存完整 IP）+ 客户端类型，一眼看出谁在用、从哪来
function tokenSource(req) {
  const ip = req.headers.get("cf-connecting-ip") || "";
  const masked = ip.includes(".") ? ip.split(".").slice(0, 3).join(".") + ".*" : (ip ? ip.slice(0, 12) + "…" : "未知IP");
  const cc = req.headers.get("cf-ipcountry") || "";
  const ua = (req.headers.get("user-agent") || "").toLowerCase();
  const client = ua.includes("curl") ? "curl" : ua.includes("python") ? "python" :
    ua.includes("node") ? "node" : ua.includes("mozilla") ? "浏览器" : "程序";
  return (cc ? cc + " · " : "") + masked + " · " + client;
}
const tokenUseWindow = new Map(); // 单 isolate 内令牌调用时间窗，高频异常检测
function tokenHighFreq(id) {
  const now = Date.now();
  const arr = (tokenUseWindow.get(id) || []).filter((t) => now - t < 60000);
  arr.push(now);
  tokenUseWindow.set(id, arr);
  if (tokenUseWindow.size > 1000) tokenUseWindow.clear();
  return arr.length > 90; // 正常批量上传远低于此；超了标红提醒核查
}
async function apiAuthed(env, req, scope) {
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.match(/^Bearer\s+(.+)$/i);
  const token = (bearer ? bearer[1] : req.headers.get("x-api-key") || "").trim();
  if (!token) return false;
  if (apiRateLimited(req)) return false;
  const m = token.match(/^xm_([0-9a-f]{8})_([0-9a-f]{64})$/);
  if (!m) { apiNoteFail(req); return false; }
  const { results } = await env.img_d1
    .prepare("SELECT id,name,salt,token_hash,scopes,expires_at,last_source,use_count FROM xm_api_tokens WHERE prefix=? AND (revoked IS NULL OR revoked=0)")
    .bind(m[1]).all();
  for (const row of results || []) {
    const calc = await sha256hex(row.salt + ":" + token);
    if (timingSafeEq(calc, row.token_hash)) {
      if (row.expires_at && row.expires_at <= Date.now()) return false; // 已过期（NULL=永不过期，旧令牌不受影响）
      if (!(row.scopes || "").split(",").includes(scope)) return false;
      const src = tokenSource(req);
      // 异常标记：高频调用，或来源国家与上次不同（陌生来源）。只标红提醒，不自动撤销。
      let flag = null;
      if (tokenHighFreq(row.id)) flag = "高频调用";
      else if (row.last_source && row.use_count > 0) {
        const prevCc = row.last_source.split(" · ")[0], curCc = src.split(" · ")[0];
        if (/^[A-Z]{2}$/.test(prevCc) && /^[A-Z]{2}$/.test(curCc) && prevCc !== curCc) flag = "来源国家变化";
      }
      await env.img_d1.prepare("UPDATE xm_api_tokens SET last_used=?,use_count=COALESCE(use_count,0)+1,last_source=?,flag=COALESCE(?,flag) WHERE id=?")
        .bind(Date.now(), src, flag, row.id).run().catch(() => {});
      if (flag) console.log(JSON.stringify({ event: "token_anomaly", id: row.id, flag, source: src }));
      return { id: row.id, name: row.name }; // 真值对象：调用方可取令牌名做来源标记
    }
  }
  apiNoteFail(req);
  return false;
}
async function authedOrApi(env, req, scope) {
  return (await authed(env, req)) || (await apiAuthed(env, req, scope));
}

const HTML = String.raw`<!DOCTYPE html>
<html lang="zh-CN" data-version="v10"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ImgBed 图床</title>
<link rel="icon" href="/assets/mascot-avatar.webp">
<style>
:root{--gold:#d9a441;--gold-d:#916413;--ink:#1c1a17;--paper:#f7f1e3;--card:#fffdf6;--green:#2a7348;--muted:#66552f;--line:#e8dcc0;--font-display:"Songti SC","STSong","SimSun",serif}
/* 设计令牌收编（2026-12-25，）：写死颜色同值搬入语义令牌，视觉零变化。
   组件只引用令牌；新增颜色先在这里登记。爪印 SVG 插画为美术资产，不入令牌。 */
:root{
  --danger:#b3261e;
  --dark:#3d372c;
  --dark-border:#2e2a21;
  --dark-hover:#4a4335;
  --dark-restore-hover:#33302a;
  --focus-ring:#8a5f10;
  --glass-white-90:rgba(255,255,255,.9);
  --gold-deep:#c08f2e;
  --gold-hover:#cf9a38;
  --icon-muted:#8a7f68;
  --ink-a-16:rgba(28,26,23,.16);
  --ink-a-28:rgba(28,26,23,.28);
  --ink-a-55:rgba(28,26,23,.55);
  --ink-a-82:rgba(28,26,23,.82);
  --line-delete:#d8c4bd;
  --line-disabled:#cfc7ae;
  --line-drop:#c9bda0;
  --line-error:#e6cfc2;
  --line-ghost:#cbbd97;
  --line-retry:#e3b7b2;
  --line-selected:#d8c9a3;
  --line-soft:#e3d9c2;
  --line-soft-a90:rgba(227,217,194,.9);
  --line-strong:#cbbfa5;
  --line-token:#e3d5b8;
  --line-urgent:#eec9c5;
  --shadow-card:rgba(120,90,20,.10);
  --shadow-card-soft:rgba(120,90,20,.07);
  --shadow-gold:rgba(150,104,16,.22);
  --shadow-warm-12:rgba(90,75,40,.12);
  --shadow-warm-14:rgba(90,75,40,.14);
  --shadow-warm-20:rgba(90,75,40,.20);
  --surface-badge-on:#e2f0e6;
  --surface-bar:rgba(255,253,246,.80);
  --surface-copy-main:#c9972f;
  --surface-countdown:#f7ecd2;
  --surface-danger-hover:#fbeae8;
  --surface-danger-soft:#fdf1f0;
  --surface-disabled:#d8d2c2;
  --surface-drop-over:#f8ebc9;
  --surface-error:#f7ece4;
  --surface-hover:#f3e9d2;
  --surface-nav:#ece1c9;
  --surface-nav-bottom:#fdf6e3;
  --surface-nav-top:#fffef9;
  --surface-solid:#fff;
  --surface-success:#e9f2ea;
  --surface-tag:#f1e9d6;
  --surface-thumb:#efe9da;
  --surface-token-new:#fffaf0;
  --surface-track:#f3e8c8;
  --text-countdown:#8a6d1f;
  --text-delete:#9c5a50;
  --text-disabled:#7a7261;
  --text-error:#8c3a34;
  --text-nav:#6d6350;
  --text-on-dark:#f3ecda;
  --text-on-gold:#241a05;
  --text-secondary:#554e3d;
  --text-tertiary:#655d4a;
  --text-url:#4c4636;
}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--paper);color:var(--ink);min-height:100vh}
header{max-width:920px;margin:0 auto;padding:24px 16px 8px;display:flex;align-items:center;gap:12px}
header img.avatar{width:46px;height:46px;border-radius:50%;object-fit:cover;border:2px solid var(--line)}
header .brand{font-family:var(--font-display);font-size:26px;font-weight:800;letter-spacing:1px}
header .brand em{font-style:normal;color:var(--ink)}
header .tag{margin-left:auto;font-size:13px;color:var(--text-secondary);background:var(--surface-tag);border-radius:999px;padding:4px 12px;font-weight:600}
main{max-width:920px;margin:16px auto 32px;padding:0 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:20px;overflow:hidden;box-shadow:0 10px 34px var(--shadow-card)}
.gate-img{width:100%;height:148px;object-fit:cover;object-position:center 38%;background:var(--paper);display:block;margin:0}
.gate-body{padding:20px 24px 24px;text-align:center}
body.gate-mode{min-height:100dvh;display:flex;flex-direction:column}
body.gate-mode header,body.gate-mode main{width:min(860px,100%)}
body.gate-mode main{flex:1;display:flex;align-items:center;margin:0 auto;padding:24px 16px}
body.gate-mode #gate{width:100%}
body.gate-mode footer{padding:0 16px 24px}
.gate-body input[type=password]{margin:0 auto}
.gate-body #pw2{margin-top:12px}
#gateErr{min-height:0;margin:0}
#gateErr:not(:empty){margin-top:12px}
@media(min-width:761px){#gate:not(.hidden){display:grid;grid-template-columns:6fr 4fr;align-items:stretch;width:min(860px,100%);margin:0 auto}.gate-img{width:100%;max-width:none;height:100%;min-height:420px;margin:0}.gate-body{display:flex;flex-direction:column;justify-content:center;text-align:left;padding:32px}.gate-body h2{font-size:30px}.gate-body .pw-wrap,.gate-body #gateBtn{margin-left:0;margin-right:0}.gate-body .err{text-align:left}}
.gate-body h2{font-family:var(--font-display);margin:0 0 8px;font-size:26px}
.gate-body p{color:var(--muted);font-size:14px;margin:0 0 24px;line-height:1.7}
input[type=password],input[type=text]{width:100%;max-width:420px;min-height:48px;padding:12px 16px;border:1px solid var(--line);border-radius:12px;font-size:16px;background:var(--surface-solid);margin:0 auto;display:block}
.pw-wrap{position:relative;width:100%;max-width:420px;margin:0 auto}
.pw-wrap+.pw-wrap{margin-top:12px}
.pw-wrap input{padding-right:76px}
.pw-toggle{position:absolute;right:4px;top:50%;transform:translateY(-50%);min-height:48px;min-width:64px;padding:8px 10px;border:0;background:transparent;color:var(--text-secondary);font-size:14px;font-weight:600;border-radius:10px}
.pw-toggle:hover{background:var(--surface-hover)}
.gate-note{font-size:13px;color:var(--muted);margin-top:10px}
button{background:var(--surface-solid);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:12px 24px;font-size:16px;font-weight:700;cursor:pointer}
button:hover{background:var(--surface-hover)}
.primary{background:var(--gold);color:var(--text-on-gold);border:1px solid var(--gold-deep);border-radius:999px;min-height:48px;box-shadow:0 2px 8px var(--shadow-gold);transition:transform .18s cubic-bezier(.34,1.56,.64,1),background .15s}
.primary:hover{background:var(--gold-hover)}
.primary:active{transform:scale(.96,.92);background:var(--gold-deep)}
@media(prefers-reduced-motion:reduce){.primary{transition:none}.primary:active{transform:none}}
button:disabled{opacity:.55;cursor:wait}
#tokenCreate:disabled{background:var(--surface-disabled);color:var(--text-disabled);border-color:var(--line-disabled);box-shadow:none;cursor:not-allowed;opacity:1}
:focus-visible{outline:3px solid var(--focus-ring);outline-offset:2px;border-radius:12px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
#gateBtn{width:100%;max-width:420px;min-height:48px;margin-top:16px}
.err{color:var(--text-error);min-height:20px;font-size:14px;text-align:center;margin-top:8px}
#gateErr:not(:empty){background:var(--surface-error);border:1px solid var(--line-error);border-radius:12px;padding:10px 12px;max-width:420px;margin-left:auto;margin-right:auto}
.bar{position:sticky;top:10px;z-index:50;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 18px;margin:0 0 16px;padding:10px 14px;border-radius:16px;border:1px solid var(--line-soft-a90);background:var(--surface-bar);-webkit-backdrop-filter:blur(16px) saturate(1.05);backdrop-filter:blur(16px) saturate(1.05);box-shadow:0 6px 20px var(--shadow-warm-12)}
body:not(.gate-mode) header{display:none}
.bar-brand{display:flex;align-items:center;gap:9px;font-family:var(--font-display);font-size:21px;font-weight:800;letter-spacing:1px;line-height:1.2}
.bar-brand img{width:36px;height:36px;border-radius:50%;object-fit:cover;border:1px solid var(--line);display:block;flex:none}
.bar-brand svg{color:var(--icon-muted);flex:none}
.bar span{color:var(--green);font-weight:700}
.ghost{background:none;color:var(--ink);border:1px solid var(--line-ghost);min-height:44px;padding:8px 16px;font-size:14px;border-radius:999px}
.ghost:hover{background:var(--surface-hover)}
.drop{border:2px dashed var(--line-drop);border-radius:18px;background:var(--card);cursor:pointer;transition:.15s;display:flex;align-items:center;gap:14px;padding:12px 16px;text-align:left}
.drop.over{background:var(--surface-drop-over);transform:scale(1.005)}
.drop img{width:88px;height:88px;object-fit:cover;border-radius:16px;flex:none}
.drop h2{font-family:var(--font-display);font-size:20px;margin:0 0 2px}
.drop p{color:var(--muted);line-height:1.5;margin:0 0 8px;font-size:13px}
.drop .pick{display:inline-flex;align-items:center;min-height:44px;padding:8px 18px;font-size:15px}
.drop small{display:block;color:var(--muted);margin-top:8px;font-size:12px}
#gallery{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
#gallery.trash-mode{grid-template-columns:repeat(4,1fr);gap:12px}
#gallery .empty,#gallery .skel-wrap{grid-column:1/-1}
.item{position:relative;display:flex;flex-direction:column;border:1px solid var(--line-soft);border-radius:14px;padding:0;margin-top:0;background:var(--card);overflow:hidden}
.thumb-wrap{position:relative;flex:none;line-height:0;aspect-ratio:16/10;background:var(--surface-thumb);overflow:hidden}
.item.trashed .thumb-wrap{aspect-ratio:16/10;width:100%;height:auto;border-radius:0}
.deleted-badge{position:absolute;left:4px;bottom:4px;background:var(--ink-a-82);color:var(--paper);font-size:11px;font-weight:700;line-height:1;padding:4px 7px;border-radius:999px;letter-spacing:.06em}
.card-actions{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:auto;padding-top:4px}
.card-actions .copy,.card-actions .restore{margin-right:auto}
.card-actions .del{margin-left:auto}
.item img{width:100%;height:100%;object-fit:cover;border-radius:0;background:var(--surface-thumb);display:block}
.item .meta{flex:1;min-width:0;padding:10px 12px 12px;display:grid;gap:6px}
.item.trashed{flex-direction:column;align-items:stretch;gap:0;padding:0}
.item.trashed .meta{padding:10px 12px 12px}
.item .name{font-size:13.5px;font-weight:700;word-break:break-all;line-height:1.45}
.item .url{font-size:11.5px;color:var(--text-url);background:var(--paper);border:1px solid var(--line-soft);border-radius:9px;padding:7px 9px;margin-top:0;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;line-height:1.55;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;text-overflow:ellipsis;min-height:52px}
.item .sub{font-size:12px;color:var(--text-tertiary);margin-top:0}
.fmt{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-left:auto}
.fmt .fmt-label{font-size:12.5px;color:var(--text-tertiary);font-weight:700}
.tools{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center;margin-bottom:28px}
.tools .search-wrap{flex:1 1 240px;max-width:380px;margin:0}
.tools #search{border-radius:999px;min-height:46px}
.total-pill{display:inline-block;min-width:86px;text-align:center;background:var(--card);border:1px solid var(--line-soft);border-radius:999px;padding:4px 12px;font-weight:700;color:var(--ink);font-size:13px}
.fmt button{min-height:38px;padding:6px 14px;font-size:13px;font-weight:700;border-radius:999px;background:var(--card);color:var(--text-tertiary);border:1px solid var(--line-soft)}
.fmt button.on{position:relative;background:linear-gradient(180deg,var(--surface-nav-top),var(--surface-nav-bottom));color:var(--ink);border-color:var(--line-selected);box-shadow:0 1px 4px var(--shadow-warm-14)}.fmt button.on::after{content:"";position:absolute;left:50%;bottom:4px;width:14px;height:3px;margin-left:-7px;border-radius:99px;background:var(--ink)}
.copy{min-height:42px;padding:8px 18px;font-size:13.5px;font-weight:800;border-radius:999px;border:1.5px solid var(--ink);background:var(--card);color:var(--ink);flex:none}
.copy:hover{background:var(--paper)}
.copy.done{border-color:var(--green);color:var(--green);background:var(--surface-success)}
h2.sec{font-family:var(--font-display);font-size:20px;margin:32px 0 8px}
.search-wrap{position:relative;margin:8px 0 4px}
#search{width:100%;min-height:48px;padding:12px 52px 12px 16px;border:1px solid var(--line);border-radius:12px;font-size:16px;background:var(--surface-solid);display:block}
#search::-webkit-search-cancel-button,#search::-webkit-search-decoration{-webkit-appearance:none;appearance:none;display:none}
#searchClear{position:absolute;right:4px;top:50%;transform:translateY(-50%);min-width:44px;min-height:44px;padding:6px;border:0;background:transparent;color:var(--text-secondary);font-size:18px;border-radius:999px}
#searchClear:hover{background:var(--surface-hover)}
#resultCount{min-height:20px;font-size:13px;color:var(--muted);margin:6px 0 2px;font-variant-numeric:tabular-nums}
#trashNote{font-size:13px;color:var(--muted);background:var(--surface-tag);border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:8px 0 28px;line-height:1.6}
.empty{display:flex;align-items:center;gap:16px;color:var(--muted);padding:12px 0;flex-wrap:wrap}
.empty-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:10px}
.empty-actions button{min-height:44px;padding:8px 16px;font-size:14px;border-radius:999px}
.empty img{width:120px;height:90px;object-fit:cover;border-radius:12px}
.del{min-height:42px;background:transparent;color:var(--text-delete);border:0;padding:8px 4px;font-size:13px;font-weight:600;border-radius:999px;text-decoration:underline;text-underline-offset:3px;text-decoration-color:var(--line-delete);flex:none;white-space:nowrap}
.del:hover{color:var(--danger);background:transparent}
#upStatus{color:var(--green);font-weight:600;min-height:20px;font-size:14px;margin-top:8px}
#upQueue{margin-top:8px}
#upTotal{font-size:14px;font-weight:600;color:var(--muted);margin-top:8px;min-height:20px}
#upTotal.done{color:var(--green)}
#upTotal:empty{display:none}
.paw-divider{display:flex;align-items:center;gap:16px;margin:20px 0 0}
.paw-divider::before,.paw-divider::after{content:"";flex:1;height:1px;background:var(--line)}
.paw-divider svg{display:block;flex:none}
.paw-divider+h2.sec{margin-top:16px}
.up-item{display:flex;align-items:center;gap:12px;border:1px solid var(--line);border-radius:12px;padding:12px;margin-top:8px;background:var(--surface-solid);font-size:14px}
.up-item .up-name{flex:0 1 220px;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600}
.up-item .up-bar{flex:1;height:8px;border-radius:999px;background:var(--surface-track);overflow:hidden}
.up-item .up-fill{height:100%;width:0;background:var(--green);border-radius:999px;transition:width .2s}
.up-item.done .up-fill{background:var(--green)}
.up-item.fail .up-fill{background:var(--danger)}
.up-item .up-state{flex:none;color:var(--muted);font-size:13px;min-width:88px;text-align:right}
.up-item.done .up-state{color:var(--green);font-weight:600}
.up-item.fail .up-state{color:var(--danger)}
.up-retry{min-height:44px;padding:4px 12px;font-size:13px;border-radius:999px;background:var(--surface-solid);color:var(--danger);border:1px solid var(--line-retry);flex:none}
.skel-wrap{color:var(--muted);font-size:14px;margin-top:12px}
.skel{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:14px;padding:0;margin-top:0;background:var(--card);overflow:hidden}
.skel .sk-img{width:100%;aspect-ratio:16/10;border-radius:0;background:var(--surface-track);flex:none}
.skel .sk-lines{flex:1;padding:10px 12px 12px}
.skel .sk-line{height:14px;border-radius:999px;background:var(--surface-track);margin-top:8px}
.skel .sk-line:first-child{margin-top:0;width:45%}
.skel .sk-line:last-child{width:70%}
@keyframes skpulse{0%,100%{opacity:1}50%{opacity:.45}}
.skel{animation:skpulse 1.2s ease-in-out infinite}
@media(prefers-reduced-motion:reduce){.skel{animation:none}.up-item .up-fill{transition:none}}
#gallery{transition:opacity .2s}
.tabs{display:flex;gap:8px;align-items:center;margin:16px 0 8px;flex-wrap:wrap}
.tabs h2.sec{margin:0 8px 0 0}
.tabs button{min-height:44px;padding:8px 16px;font-size:14px;border-radius:999px;background:var(--surface-solid);color:var(--ink);border:1px solid var(--line)}
.tabs button.on{background:var(--ink);color:var(--surface-solid);border-color:var(--ink)}
.pager{display:flex;gap:12px;align-items:center;justify-content:center;margin-top:24px;flex-wrap:wrap}
.pager button{min-height:44px;padding:8px 16px;font-size:14px;border-radius:999px;background:var(--surface-solid);color:var(--ink);border:1px solid var(--line)}
.pager button:disabled{opacity:.45;cursor:default}
.pager .pinfo{font-size:14px;color:var(--muted)}
.restore{min-height:42px;padding:8px 14px;font-size:13.5px;font-weight:700;border-radius:999px;background:var(--ink);border:1px solid var(--ink);color:var(--paper);white-space:nowrap;flex:none}
.restore:hover{background:var(--dark-restore-hover)}
.particle-canvas{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:999;overflow:hidden}
.item.trashed img{opacity:.62;filter:grayscale(.55)}
.manage-card{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:16px 18px;margin-top:12px;box-shadow:0 6px 22px var(--shadow-card-soft)}
.manage-card h2.sec{margin:0 0 4px;font-size:18px}
.manage-card .card-hint{color:var(--muted);font-size:13.5px;margin:0 0 10px;line-height:1.55}
.token-card{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-top:8px;background:var(--surface-solid)}
.token-head{display:flex;align-items:flex-start;gap:10px}
.token-head .revoke{margin-left:auto;flex:none;min-height:32px;padding:4px 10px;font-size:13px}
details.scope-help{margin-top:8px;color:var(--muted);font-size:13.5px;line-height:1.6}
details.scope-help summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:700;color:var(--ink)}
details.scope-help summary::after{content:"▸ 点击展开";margin-left:8px;font-size:12px;font-weight:600;color:var(--gold-d)}
details.scope-help[open] summary::after{content:"▾ 点击收起"}
.token-card.anomaly{border-color:var(--danger);background:var(--surface-danger-soft)}
.token-card .name{font-weight:700}
.token-card .sub{font-size:12.5px;color:var(--muted);margin-top:2px;line-height:1.55;word-break:break-all}
.badge{display:inline-block;font-size:12px;font-weight:700;border-radius:999px;padding:2px 10px;margin-left:8px;vertical-align:1px}
.badge.on{background:var(--surface-badge-on);color:var(--green)}.badge.off{background:var(--surface-thumb);color:var(--muted)}.badge.bad{background:var(--danger);color:var(--surface-solid)}
.token-form{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.token-form input[type=text]{flex:1;min-width:180px;padding:12px 16px;border:1px solid var(--line);border-radius:12px;font-size:16px;background:var(--surface-solid)}
.token-form select{padding:8px 10px;border:1.5px solid var(--gold);border-radius:12px;font-size:14px;background:var(--card);color:var(--ink);min-height:44px;accent-color:var(--gold)}
.token-form label.scope{font-size:14px;color:var(--ink);display:flex;gap:6px;align-items:center;min-height:44px;padding:4px 10px;border:1px solid var(--line);border-radius:999px;background:var(--card);cursor:pointer}
.token-form input[type=checkbox]{width:20px;height:20px;flex:none;accent-color:var(--gold-d);cursor:pointer}
#tokenNew{margin-top:10px;background:var(--surface-token-new);color:var(--dark);border:1px solid var(--line-token);overflow:hidden;transform-origin:50% 0;border-radius:12px;padding:12px;font-size:14px}
#tokenNew code{display:block;word-break:break-all;background:var(--paper);border:1px solid var(--line-token);color:var(--dark);font-family:ui-monospace,monospace;border-radius:12px;padding:12px;margin:8px 0;font-size:13px}
.token-new-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.token-countdown{flex:none;font-size:12.5px;font-weight:700;color:var(--text-countdown);background:var(--surface-countdown);border:1px solid var(--line-token);border-radius:999px;padding:3px 10px;font-variant-numeric:tabular-nums}
.token-countdown.urgent{color:var(--danger);background:var(--surface-danger-soft);border-color:var(--line-urgent)}
.token-code-row{display:flex;align-items:stretch;gap:8px}
.token-code-row code{flex:1;min-width:0}
.token-eye{flex:none;align-self:center;display:inline-flex;align-items:center;gap:5px;min-height:44px;padding:8px 12px;border-radius:999px;background:transparent;border:1px solid var(--line-strong);color:var(--text-nav);font-size:13px;font-weight:600;cursor:pointer}
.token-eye:hover{background:var(--paper);color:var(--dark)}
.token-eye:disabled{opacity:.5;cursor:default}
.token-mask-hint{font-size:12.5px;color:var(--muted);margin:-2px 0 10px}
details.token-history{margin-top:10px;color:var(--muted);font-size:14px}
details.token-history summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:600}

/* v10 验收落地 */
.main-nav{position:relative;display:flex;width:min(336px,100%);flex:none;margin:0;padding:4px;border-radius:999px;isolation:isolate;border:1px solid var(--line-soft);background:linear-gradient(180deg,var(--surface-nav),var(--surface-tag));box-shadow:inset 0 1px 3px var(--shadow-warm-12)}
.nav-ind{position:absolute;top:4px;left:4px;height:calc(100% - 8px);width:calc((100% - 8px)/3);border-radius:999px;pointer-events:none;background:linear-gradient(180deg,var(--surface-nav-top),var(--surface-nav-bottom));border:1px solid var(--glass-white-90);box-shadow:0 2px 7px var(--shadow-warm-20),inset 0 1px 0 var(--surface-solid);transition:transform .34s cubic-bezier(.3,.9,.3,1)}
@media(prefers-reduced-motion:reduce){.nav-ind{transition:none}}
.main-nav button{position:relative;z-index:1;flex:1;min-height:42px;padding:7px 6px;font-size:14px;font-weight:600;border:0;border-radius:999px;background:transparent;color:var(--text-nav);transition:color .25s}
.main-nav button:hover{background:transparent}
.main-nav button.on{color:var(--ink);font-weight:800}
.main-nav button.on::after{content:"";position:absolute;left:50%;bottom:5px;width:14px;height:3px;margin-left:-7px;border-radius:99px;background:var(--ink)}
#lockBtn{position:relative;display:inline-flex;align-items:center;gap:5px;flex:none;height:34px;min-height:34px;padding:5px 15px 5px 13px;border-radius:9px;border:1px solid var(--dark-border);background:var(--dark);color:var(--text-on-dark);font-size:12.5px;font-weight:700;letter-spacing:.14em;white-space:nowrap;box-shadow:0 1px 3px var(--ink-a-16)}
#lockBtn::after{content:"";position:absolute;inset:-10px -8px}
#lockBtn:hover{background:var(--dark-hover);color:var(--text-on-dark)}
#lockBtn:active{background:var(--dark-border)}
.src-note{display:block;font-size:12px;line-height:1.55;color:var(--text-disabled);font-weight:400;border-top:1px solid var(--line);padding-top:6px;margin-top:4px}
.confirm-img .src-note{border-top:0;padding-top:0;margin-top:4px}
#tokenNew.converge{animation:converge .54s cubic-bezier(.22,.9,.28,1) forwards}
@keyframes converge{0%{opacity:1;transform:translateY(0) scale(1)}55%{opacity:.88;transform:translateY(-10px) scale(.965,.94)}100%{opacity:0;transform:translateY(-24px) scale(.92,.80)}}
@media(prefers-reduced-motion:reduce){#tokenNew.converge{animation:none;opacity:0}}
#tokenSaved{font-size:13px;font-weight:700;color:var(--green);margin-top:12px}
.overlay{position:fixed;inset:0;background:var(--ink-a-55);display:flex;align-items:center;justify-content:center;padding:16px;z-index:1000}
.confirm-card{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:24px;max-width:420px;width:100%;box-shadow:0 18px 48px var(--ink-a-28)}
.confirm-card h2{font-family:var(--font-display);font-size:20px;margin:0 0 16px}
.confirm-card p{color:var(--muted);font-size:14px;line-height:1.7;margin:16px 0 24px}
.confirm-img{display:flex;gap:12px;align-items:center}
.confirm-img img{width:72px;height:72px;object-fit:cover;border-radius:12px;background:var(--surface-track)}
.confirm-img .name{font-weight:600;word-break:break-all;margin-bottom:4px}

.confirm-actions{display:flex;gap:12px;flex-wrap:wrap}
.confirm-actions button{flex:1;min-height:44px;border-radius:999px;font-size:14px}
.danger-outline{background:none;color:var(--danger);border:1px solid var(--danger)}
.danger-outline:hover{background:var(--surface-danger-hover)}
@media(max-width:820px){#gallery,#gallery.trash-mode{grid-template-columns:repeat(3,1fr)}}
@media(max-width:640px){.bar{top:6px;padding:9px 11px;gap:8px 10px}#lockBtn{order:2;margin-left:auto}.main-nav{order:3;width:100%}#gallery,#gallery.trash-mode{grid-template-columns:repeat(2,1fr);gap:10px}.fmt{margin-left:0}.card-actions{gap:4px}.restore{padding:8px 10px;font-size:13px}.del{font-size:12.5px;padding:8px 2px}}
footer{text-align:center;color:var(--muted);font-size:13px;padding-bottom:32px}
.hidden{display:none!important}
@media(max-width:760px){body.gate-mode main{padding:12px 16px}.gate-img{height:148px}.gate-body{padding:16px 16px 20px}}
@media(max-width:640px){.drop{flex-direction:column;text-align:center;padding:14px;gap:10px}.drop img{width:100%;height:84px}.drop h2{font-size:22px}header .tag{display:none}.gate-body{padding:16px 16px 24px}main{padding:0 16px}}
.token-copy-main{background:var(--surface-copy-main)!important;color:var(--surface-solid)!important;border:none!important;font-weight:700}.token-close-sub{background:transparent!important;border:1px solid var(--line-strong)!important;color:var(--text-nav)!important}
</style></head><body class="gate-mode">
<header><img class="avatar" src="/assets/mascot-avatar.webp" alt="吉祥物" width="46" height="46">
<h1 class="brand" style="margin:0">ImgBed <em>图床</em></h1>
<div class="tag">私人图仓</div></header>
<main>
<section id="gate" class="card hidden">
  <img class="gate-img" src="/assets/mascot-guard.webp" alt="守门" width="800" height="800" fetchpriority="high" decoding="async">
  <div class="gate-body">
  <h2 id="gateTitle">口令守仓</h2>
  <p id="gateHint"></p>
  <div class="pw-wrap"><label class="sr" for="pw">口令</label><input id="pw" type="password" placeholder="输入口令（可粘贴）" autocomplete="current-password"><button type="button" class="pw-toggle" id="pwToggle" aria-label="显示口令" aria-pressed="false">显示</button></div>
  <div class="pw-wrap hidden" id="pw2Wrap"><label class="sr" for="pw2">再输入一次确认口令</label><input id="pw2" type="password" placeholder="再输入一次确认（可粘贴）" autocomplete="new-password"><button type="button" class="pw-toggle" id="pw2Toggle" aria-label="显示确认口令" aria-pressed="false">显示</button></div>
  <div class="gate-note">口令可粘贴输入，输完点「进仓」即可。</div>
  <div class="err" id="gateErr" role="alert" aria-live="polite"></div>
  <button id="gateBtn" class="primary">进仓</button>
  </div>
</section>
<section id="app" class="hidden">
  <div class="bar"><div class="bar-brand"><img src="/assets/mascot-avatar.webp" alt="吉祥物头像" width="36" height="36">ImgBed 图床<svg width="19" height="19" viewBox="0 0 48 48" aria-hidden="true"><path d="M24 46V20" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" fill="none"/><g fill="currentColor"><ellipse cx="17" cy="24" rx="4" ry="7" transform="rotate(-32 17 24)"/><ellipse cx="31" cy="24" rx="4" ry="7" transform="rotate(32 31 24)"/><ellipse cx="17.5" cy="15" rx="3.8" ry="6.6" transform="rotate(-28 17.5 15)"/><ellipse cx="30.5" cy="15" rx="3.8" ry="6.6" transform="rotate(28 30.5 15)"/><ellipse cx="24" cy="8" rx="3.8" ry="6.8"/></g></svg></div>
    <nav class="main-nav" role="tablist" aria-label="主视图"><span class="nav-ind" id="navInd" aria-hidden="true"></span>
      <button id="navGallery" class="on" role="tab" aria-selected="true">图库</button>
      <button id="navTrash" role="tab" aria-selected="false">回收站</button>
      <button id="navManage" role="tab" aria-selected="false">管理</button>
    </nav>
    <button id="lockBtn" aria-label="锁定图床"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><rect x="4" y="10" width="16" height="10" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>锁定</button></div>
  <div id="viewGallery">
  <div class="drop" id="drop" role="button" tabindex="0" aria-label="选择或拖放图片上传">
    <img src="/assets/mascot-carry.webp" alt="叼图入仓" width="88" height="88" loading="lazy" decoding="async">
    <div><h2>拖进来，替你守着</h2>
    <p>拖放、粘贴（Ctrl+V）或点选入仓，立刻生成可复制直链。</p>
    <button type="button" class="pick primary" id="pickBtn">点选图片入仓</button>
    <small>png / jpg / gif / webp / avif / bmp · 单张最大 20MB</small></div>
  </div>
  <label class="sr" for="file">选择图片</label><input type="file" id="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp" multiple class="hidden">
  <div id="upTotal" aria-live="polite"></div><div id="upQueue"></div>
  <div class="err" id="upErr" role="alert" aria-live="polite"></div><div id="upStatus" aria-live="polite"></div>
  <div class="paw-divider" id="uploadDivider" aria-hidden="true"><svg width="168" height="30" viewBox="-84 -15 168 30" role="presentation"><defs><g id="pawA"><ellipse cx="0" cy="4" rx="5" ry="4"/><ellipse cx="-6.5" cy="-1.5" rx="2.1" ry="2.8" transform="rotate(-18 -6.5 -1.5)"/><ellipse cx="-2.2" cy="-4" rx="2.1" ry="3" transform="rotate(-6 -2.2 -4)"/><ellipse cx="2.2" cy="-4" rx="2.1" ry="3" transform="rotate(6 2.2 -4)"/><ellipse cx="6.5" cy="-1.5" rx="2.1" ry="2.8" transform="rotate(18 6.5 -1.5)"/></g></defs><use href="#pawA" transform="translate(-58 1) scale(.82)" fill="#d9b96a" opacity=".55"/><use href="#pawA" transform="translate(-30 1) scale(.92)" fill="#c99b3f" opacity=".8"/><g transform="translate(0 2)"><g stroke="var(--gold-d)" stroke-width="1.6" stroke-linecap="round" fill="var(--gold)"><path d="M0 13 V-6" fill="none"/><ellipse cx="-3.4" cy="-8" rx="2.2" ry="4" transform="rotate(-32 -3.4 -8)"/><ellipse cx="3.4" cy="-8" rx="2.2" ry="4" transform="rotate(32 3.4 -8)"/><ellipse cx="-3.6" cy="-2" rx="2.2" ry="4" transform="rotate(-32 -3.6 -2)"/><ellipse cx="3.6" cy="-2" rx="2.2" ry="4" transform="rotate(32 3.6 -2)"/><ellipse cx="0" cy="-11" rx="2.2" ry="4.2"/></g></g><use href="#pawA" transform="translate(30 1) scale(.92)" fill="#c99b3f" opacity=".8"/><use href="#pawA" transform="translate(58 1) scale(.82)" fill="#d9b96a" opacity=".55"/></svg></div>
  <div class="tabs">
    <h2 class="sec" id="galleryTitle">仓里最近的图</h2>
  </div>
  <div class="tools"><div class="search-wrap"><label class="sr" for="search">按文件名搜索</label><input type="search" id="search" placeholder="搜文件名" autocomplete="off"><button type="button" id="searchClear" class="hidden" aria-label="清除搜索">×</button></div>
  <span class="total-pill" id="totalPill" aria-live="polite">共 — 张</span><span id="resultCount" aria-live="polite"></span>
  <div class="fmt" id="fmtBar" role="group" aria-label="复制格式"><span class="fmt-label">复制格式</span><button type="button" data-k="md" class="on" aria-pressed="true">Markdown</button><button type="button" data-k="url" aria-pressed="false">直链</button><button type="button" data-k="html" aria-pressed="false">HTML</button><button type="button" data-k="bb" aria-pressed="false">BBCode</button></div></div>
  <div id="trashNote" class="hidden">回收站里的图保留 30 天，到期自动彻底删除；找回后直链立刻恢复。</div>
  <div id="gallery"></div>
  <nav class="pager hidden" id="pager" aria-label="分页">
    <button id="pagePrev">上一页</button>
    <span class="pinfo" id="pageInfo" aria-live="polite"></span>
    <button id="pageNext">下一页</button>
  </nav>
  <div class="paw-divider" aria-hidden="true"><svg width="168" height="30" viewBox="-84 -15 168 30" role="presentation"><defs><g id="pawB"><ellipse cx="0" cy="4" rx="5" ry="4"/><ellipse cx="-6.5" cy="-1.5" rx="2.1" ry="2.8" transform="rotate(-18 -6.5 -1.5)"/><ellipse cx="-2.2" cy="-4" rx="2.1" ry="3" transform="rotate(-6 -2.2 -4)"/><ellipse cx="2.2" cy="-4" rx="2.1" ry="3" transform="rotate(6 2.2 -4)"/><ellipse cx="6.5" cy="-1.5" rx="2.1" ry="2.8" transform="rotate(18 6.5 -1.5)"/></g></defs><use href="#pawB" transform="translate(-58 1) scale(.82)" fill="#d9b96a" opacity=".55"/><use href="#pawB" transform="translate(-30 1) scale(.92)" fill="#c99b3f" opacity=".8"/><g transform="translate(0 2)"><g stroke="var(--gold-d)" stroke-width="1.6" stroke-linecap="round" fill="var(--gold)"><path d="M0 13 V-6" fill="none"/><ellipse cx="-3.4" cy="-8" rx="2.2" ry="4" transform="rotate(-32 -3.4 -8)"/><ellipse cx="3.4" cy="-8" rx="2.2" ry="4" transform="rotate(32 3.4 -8)"/><ellipse cx="-3.6" cy="-2" rx="2.2" ry="4" transform="rotate(-32 -3.6 -2)"/><ellipse cx="3.6" cy="-2" rx="2.2" ry="4" transform="rotate(32 3.6 -2)"/><ellipse cx="0" cy="-11" rx="2.2" ry="4.2"/></g></g><use href="#pawB" transform="translate(30 1) scale(.92)" fill="#c99b3f" opacity=".8"/><use href="#pawB" transform="translate(58 1) scale(.82)" fill="#d9b96a" opacity=".55"/></svg></div>
  </div>
  <div id="viewManage" class="hidden">
  <section class="manage-card" id="manageCreateCard" aria-label="生成令牌">
  <h2 class="sec">生成令牌</h2>
  <p class="card-hint">给程序用的钥匙，名称要能看出谁在用（如 my-blog）；明文只显示一次。</p>
  <div class="token-form">
    <label class="sr" for="tokenName">令牌名称</label>
    <input id="tokenName" type="text" placeholder="令牌名称，如 my-blog" autocomplete="off">
    <label class="scope"><input type="checkbox" id="scopeUpload" checked> 上传</label>
    <label class="scope"><input type="checkbox" id="scopeList" checked> 列表</label>
    <label class="scope"><input type="checkbox" id="scopeDelete"> 删除</label>
    <label class="sr" for="tokenExpiry">过期时间</label>
    <select id="tokenExpiry"><option value="0">永不过期</option><option value="30">30 天</option><option value="90">90 天</option><option value="365">365 天</option></select>
    <button id="tokenCreate" class="primary" style="padding:8px 20px" disabled>生成令牌</button>
  </div>
  <details class="scope-help"><summary>权限说明</summary>
    <p>上传：可传图并拿到直链。列表：可看图库列表与缩略图。删除：默认不勾；勾选后可把图移到回收站（软删除，30 天内可找回），仍不能彻底删除、看回收站、管理令牌或导出。没把握就别勾删除。</p>
  </details>
  <div class="err" id="tokenErr" role="alert" aria-live="polite" style="text-align:left"></div>
  <div id="tokenNew" class="hidden"></div><div id="tokenSaved" class="hidden" aria-live="polite"></div>
  </section>
  <section class="manage-card" id="manageListCard" aria-label="已有令牌">
  <h2 class="sec">已有令牌</h2>
  <p class="card-hint">撤销在卡片右上角，点下去立刻失效；已传图片与直链不受影响。</p>
  <div id="tokenList"></div>
  </section>
  <section class="manage-card" id="manageExportCard" aria-label="备份导出">
  <h2 class="sec">备份导出</h2>
  <p class="card-hint">导出图片清单与直链（不含口令/令牌哈希），仅口令登录可用。</p>
  <div class="token-form">
    <a href="/api/export?format=json" download><button type="button" class="ghost">导出 JSON</button></a>
    <a href="/api/export?format=csv" download><button type="button" class="ghost">导出 CSV</button></a>
  </div>
  </section>
  </div>
</section>
<div id="confirmOverlay" class="overlay hidden">
  <div class="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle" aria-describedby="confirmText">
    <h2 id="confirmTitle"></h2>
    <div class="confirm-img hidden" id="confirmImgWrap"><img id="confirmImg" alt=""><div><div class="name" id="confirmName"></div><span class="src-note" id="confirmBadge"></span></div></div>
    <p id="confirmText"></p>
    <div class="confirm-actions">
      <button id="confirmCancel" class="primary">先留着</button>
      <button id="confirmOk" class="danger-outline">仍要删除</button>
    </div>
  </div>
</div>
</main>
<footer>ImgBed 图床 · 私人图仓，图片只归你</footer>
<script>
var $=function(id){return document.getElementById(id)};
var setupMode=false;
// 操作提示自动消失：成功约 3 秒、错误约 5 秒后文字粒子消散（约 2 秒）清空；
// 新提示取消旧计时与进行中的消散并恢复。reduced-motion 直接消失。
var noticeTimers={},noticeDissolve={};
function showNotice(id,text,ms){
  var el=$(id);if(!el)return;
  if(noticeTimers[id]){clearTimeout(noticeTimers[id]);noticeTimers[id]=null}
  if(noticeDissolve[id]){noticeDissolve[id].cancel();noticeDissolve[id]=null}
  el.style.visibility="";el.textContent=text||"";
  if(!text)return;
  noticeTimers[id]=setTimeout(function(){
    noticeTimers[id]=null;
    if(el.textContent!==text)return;
    // v8：粒子只归删除，提示安静淡出
    el.style.transition="opacity .4s";el.style.opacity="0";
    setTimeout(function(){el.style.opacity="";el.style.transition="";if(el.textContent===text)el.textContent=""},420);
  },ms);
}
function showStatus(text){showNotice("upStatus",text,3000)}
function showErr(text){showNotice("upErr",text,5000)}
function fmtUrl(kind,url,name){
  if(kind==="md")return "!["+name+"]("+url+")";
  if(kind==="html")return '<img src="'+url+'" alt="'+name+'">';
  if(kind==="bb")return "[img]"+url+"[/img]";
  return url;
}
var view="gallery",curPage=1,totalPages=1,totalCount=0,allTotalCount=null,searchTimer=null;
// 切页不串状态：图库/回收站各自保存搜索词/页码/结果数/全量总数，切换时存旧恢复新
var viewState={gallery:{q:"",page:1,total:0,totalPages:1,allTotal:null},
  trash:{q:"",page:1,total:0,totalPages:1,allTotal:null}};
function saveViewState(){
  if(view!=="gallery"&&view!=="trash")return;
  var s=viewState[view];
  s.q=$("search").value||"";s.page=curPage;s.total=totalCount;s.totalPages=totalPages;s.allTotal=allTotalCount;
}
function restoreViewState(v){
  var s=viewState[v];
  curPage=s.page||1;totalCount=s.total||0;totalPages=s.totalPages||1;allTotalCount=s.allTotal;
  $("search").value=s.q||"";
  $("searchClear").classList.toggle("hidden",!s.q);
}
function syncViewState(){saveViewState()}
function fmtBytes(n){return n>=1048576?(n/1048576).toFixed(1)+" MB":Math.max(1,Math.round((n||0)/1024))+" KB"}

// 引用保护：来源标记 self=自传 / token:<名>=令牌上传 / 空=旧图来源未知（按可能被引用保护）
// v8 注脚信：博客引用按实际直链清单对账（2026-12-22 核对 9 条），不在清单不误标
var BLOG_KEYS={"img/46b0aa7a446c669dffb81c1608eb3a15.webp":1,"img/4aa4bd8621f77cc7226a48ef1cdf151d.webp":1,"img/682ec3d45b9c408e76b4b4f0f515432c.png":1,"img/72afaf96722989d46d63b2e4a7b9cdbc.webp":1,"img/8703e3658db3b6544cd33cae94f92841.png":1,"img/e70ea5edffa10b52a4c433e80c8c34fd.jpg":1,"img/e776da4506cc5af535d608033ece883c.jpg":1,"img/fbd40bdd9f26624798fde5524a434cb7.jpg":1,"img/fde072257830b542f7b6556799a4e3b3.jpg":1};
function srcInfo(img){
  if(BLOG_KEYS[img.key])return{kind:"blog",label:"注 · 来源：博客引用"};
  var s=img.source||"";
  if(s==="self")return{kind:"self",label:"注 · 来源：自传"};
  if(s.indexOf("token:")===0)return{kind:"token",label:"注 · 来源："+s.slice(6)+" 上传"};
  return{kind:"unknown",label:"注 · 来源：未引用，疑似测试图"};
}
function srcBadge(img){
  var info=srcInfo(img),b=document.createElement("span");
  b.className="src-note";b.textContent=info.label;return b;
}
// 美化自定义确认弹窗（替代原生 confirm）：仓黑遮罩+卡片，Esc/点遮罩取消，焦点回还
var confirmCb=null,confirmPrevFocus=null;
function askConfirm(opts,onOk){
  confirmCb=onOk;confirmPrevFocus=document.activeElement;
  $("confirmTitle").textContent=opts.title;
  $("confirmText").textContent=opts.text;
  $("confirmCancel").textContent=opts.cancel||"先留着";
  $("confirmOk").textContent=opts.ok||"仍要删除";
  var wrap=$("confirmImgWrap");
  if(opts.img){wrap.classList.remove("hidden");$("confirmImg").src=opts.thumb||"/api/thumb/"+opts.img.key;
    $("confirmName").textContent=opts.img.name||opts.img.key;
    var info=srcInfo(opts.img),bd=$("confirmBadge");bd.className="src-note";bd.textContent=info.label;}
  else wrap.classList.add("hidden");
  $("confirmOverlay").classList.remove("hidden");
  $("confirmCancel").focus();
}
function closeConfirm(ok){
  $("confirmOverlay").classList.add("hidden");
  var cb=confirmCb;confirmCb=null;
  if(confirmPrevFocus&&confirmPrevFocus.focus)confirmPrevFocus.focus();
  if(ok&&cb)cb();
}
$("confirmCancel").onclick=function(){closeConfirm(false)};
$("confirmOk").onclick=function(){closeConfirm(true)};
$("confirmOverlay").addEventListener("click",function(e){if(e.target===this)closeConfirm(false)});
document.addEventListener("keydown",function(e){
  if(e.key==="Escape"&&!$("confirmOverlay").classList.contains("hidden"))closeConfirm(false);
});
var fmtKind="md";
function addItem(box,img){
  var url=location.origin+"/i/"+img.key;
  var name=(img.name||"image").replace(/[\[\]()<>"]/g,"");
  var div=document.createElement("div");div.className="item";div.dataset.key=img.key;
  var kind=fmtKind;
  var thumbSrc=img.has_thumb?"/api/thumb/"+img.key:url;
  div.dataset.url=url;div.dataset.name=name;
  div.innerHTML='<div class="thumb-wrap"><img src="'+thumbSrc+'" alt="" loading="lazy" decoding="async"></div><div class="meta"><div class="name"></div><div class="sub"></div><div class="url" aria-label="复制内容预览"></div><div class="src-slot"></div>'+
    '<div class="card-actions"><button class="copy">复制</button><button class="del">删除</button></div></div>';
  var urlEl=div.querySelector(".url");urlEl.textContent=fmtUrl(kind,url,name);urlEl.title=fmtUrl(kind,url,name);
  div.querySelector(".name").textContent=img.name||img.key;div.querySelector(".name").title=img.name||img.key;div.querySelector("img").alt=img.name||"已上传图片";
  div.querySelector(".src-slot").appendChild(srcBadge(img));
  div.querySelector("img").onerror=function(){if(this.src!==url)this.src=url};
  var dt=img.created?new Date(img.created).toLocaleString("zh-CN",{hour12:false}):"";
  div.querySelector(".sub").textContent=[dt,fmtBytes(img.size)].filter(Boolean).join(" · ");
  var cp=div.querySelector(".copy");
  cp.onclick=function(){
    var text=fmtUrl(fmtKind,url,name);
    function done(){cp.textContent="已复制✓";cp.classList.add("done");setTimeout(function(){cp.textContent="复制";cp.classList.remove("done")},1500)}
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,function(){fallback()})}
    else fallback();
    function fallback(){var t=document.createElement("textarea");t.value=text;document.body.appendChild(t);t.select();try{document.execCommand("copy");done()}catch(e){showErr("复制没成功，长按直链手动复制")}t.remove()}
  };
  div.querySelector(".del").onclick=function(){
    var doDel=function(){optimisticRemove(div,img.key,function(){return fetch("/api/image/"+img.key,{method:"DELETE"})},
      "已移到回收站，30 天内可找回","删除失败",true)};
    if(srcInfo(img).kind!=="blog"){doDel();return}
    askConfirm({title:"这张图可能正被博客引用",img:img,thumb:thumbSrc,
      text:"删除后直链立刻停用，引用它的页面会出现破图。30 天内可在回收站找回。"},doDel);
  };
  box.appendChild(div);
}
function addTrashItem(box,img){
  var div=document.createElement("div");div.className="item trashed";div.dataset.key=img.key;
  div.innerHTML='<div class="thumb-wrap"><img src="/api/thumb/'+img.key+'" alt="" loading="lazy" decoding="async"><span class="deleted-badge">已删除</span></div><div class="meta"><div class="name"></div><div class="sub"></div><div class="src-slot"></div>'+
    '<div class="card-actions"><button class="restore">找回</button><button class="del">彻底删除</button></div></div>';
  div.querySelector(".name").textContent=img.name||img.key;div.querySelector(".name").title=img.name||img.key;div.querySelector("img").alt=img.name||"回收站图片";
  div.querySelector(".src-slot").appendChild(srcBadge(img));
  var dt=img.deleted_at?new Date(img.deleted_at).toLocaleString("zh-CN",{hour12:false}):"";
  var left=img.deleted_at?Math.max(0,Math.ceil((img.deleted_at+30*864e5-Date.now())/864e5)):30;
  div.querySelector(".sub").textContent="删除于 "+dt+" · "+fmtBytes(img.size)+" · 还剩 "+left+" 天彻底删除";
  div.querySelector(".restore").onclick=function(){
    optimisticRemove(div,img.key,function(){return fetch("/api/image/"+img.key+"/restore",{method:"POST"})},
      "找回啦，直链恢复了","找回失败");
  };
  div.querySelector(".del").onclick=function(){
    askConfirm({title:"彻底删掉这张图？",img:img,ok:"彻底删除",
      text:"文件会真删，不可恢复。"+(srcInfo(img).kind==="blog"?"这张图正被博客引用，删了引用处将永久破图。":"")},
      function(){optimisticRemove(div,img.key,function(){return fetch("/api/trash/"+img.key,{method:"DELETE"})},
        "已彻底删除","彻底删除失败",true)});
  };
  box.appendChild(div);
}
function renderCount(){
  var q=($("search").value||"").trim(),el=$("resultCount");
  // 总数丸固定本视图全量，不随搜索变；搜索结果数单独显示在 resultCount
  $("totalPill").textContent=allTotalCount==null?"共 — 张":"共 "+allTotalCount+" 张";
  el.textContent=q?"找到 "+totalCount+" 张":"全部显示";
}
function renderPager(){
  syncViewState();
  renderCount();
  var p=$("pager");
  if(!totalCount){p.classList.add("hidden");return}
  p.classList.remove("hidden");
  $("pageInfo").textContent="第 "+curPage+" / "+totalPages+" 页";
  $("pagePrev").disabled=curPage<=1;
  $("pageNext").disabled=curPage>=totalPages;
}
var loadSeq=0,pendingRemove={};
function listApi(page){
  var q=encodeURIComponent(($("search").value||"").trim());
  return view==="trash"?"/api/trash?page="+page+"&q="+q:"/api/list?page="+page+"&q="+q;
}
function renderEmpty(g){
  var q=($("search").value||"").trim();
  if(view==="trash"&&q)g.innerHTML='<div class="empty"><img src="/assets/mascot-granary.v2.webp" alt="守仓" width="120" height="90" loading="lazy"><div><p>回收站里没找到叫这个名字的图。</p><div class="empty-actions"><button type="button" class="primary" data-act="clear">清除搜索</button><button type="button" class="ghost" data-act="gallery">回图库看看</button></div></div></div>';
  else if(view==="trash")g.innerHTML='<div class="empty"><img src="/assets/mascot-granary.v2.webp" alt="守仓" width="120" height="90" loading="lazy"><div><p>回收站空空的，没有被丢掉的图。</p><div class="empty-actions"><button type="button" class="primary" data-act="gallery">回图库看看</button><button type="button" class="ghost" data-act="upload">点选图片入仓</button></div></div></div>';
  else if(q)g.innerHTML='<div class="empty"><img src="/assets/mascot-granary.v2.webp" alt="守仓" width="120" height="90" loading="lazy"><div><p>没找到叫这个名字的图，换个词试试。</p><div class="empty-actions"><button type="button" class="primary" data-act="clear">清除搜索看全部</button><button type="button" class="ghost" data-act="upload">点选新图入仓</button></div></div></div>';
  else g.innerHTML='<div class="empty"><img src="/assets/mascot-granary.v2.webp" alt="守仓" width="120" height="90" loading="lazy"><div><p>仓里还空着，麦粒未满。拖第一张图进来吧。</p><div class="empty-actions"><button type="button" class="primary" data-act="upload">点选图片入仓</button><button type="button" class="ghost" data-act="paste">也可以拖放 / 粘贴</button></div></div></div>';
  g.querySelectorAll("[data-act]").forEach(function(b){b.onclick=function(){
    if(b.dataset.act==="clear")clearSearch();
    else if(b.dataset.act==="gallery")switchMain("gallery");
    else if(b.dataset.act==="paste"){var d=$("drop");d.scrollIntoView({behavior:"smooth",block:"center"});d.focus()}
    else $("file").click();
  }});
}
function clearSearch(){
  $("search").value="";$("searchClear").classList.add("hidden");
  viewState[view].q="";viewState[view].page=1;
  loadGallery(1,{skeleton:true});$("search").focus();
}
function renderList(d){
  var list=(d.images||[]).filter(function(img){return !pendingRemove[img.key]});
  totalCount=Math.max(0,(d.total||0)-Object.keys(pendingRemove).length);
  if(d.allTotal!=null)allTotalCount=Math.max(0,d.allTotal-Object.keys(pendingRemove).length);
  else if(!($("search").value||"").trim())allTotalCount=totalCount;
  totalPages=Math.max(1,Math.ceil(totalCount/12));curPage=Math.min(d.page||curPage,totalPages);
  syncViewState();
  var g=$("gallery");g.innerHTML="";g.classList.toggle("trash-mode",view==="trash");$("fmtBar").classList.toggle("hidden",view==="trash");
  if(!list.length)renderEmpty(g);
  else{var frag=document.createDocumentFragment();list.forEach(function(img){if(view==="trash")addTrashItem(frag,img);else addItem(frag,img)});g.appendChild(frag)}
  renderPager();
  scheduleThumbBackfill(list);
}
var listCache={},prefetching={};
function cacheKey(v,page,q){return v+"|"+page+"|"+(q||"")}
function prefetchList(v,page,q){
  var k=cacheKey(v,page,q||"");
  if(listCache[k]&&Date.now()-listCache[k].ts<60000)return;
  if(prefetching[k])return;prefetching[k]=1;
  var api=(v==="trash"?"/api/trash":"/api/list")+"?page="+page+"&q="+encodeURIComponent(q||"");
  fetch(api).then(function(r){return r.json()}).then(function(d){listCache[k]={data:d,ts:Date.now()}}).catch(function(){}).then(function(){delete prefetching[k]});
}
function prefetchNeighbors(){
  var other=view==="trash"?"gallery":"trash";
  var os=viewState[other];
  var run=function(){prefetchList(other,os.page||1,os.q||"");if(curPage<totalPages)prefetchList(view,curPage+1,($("search").value||"").trim())};
  if(window.requestIdleCallback)requestIdleCallback(run,{timeout:1500});else setTimeout(run,300);
}
function loadGallery(page,opts){
  curPage=page||1;
  if(viewState[view])viewState[view].page=curPage;
  var seq=++loadSeq;
  var ck=cacheKey(view,curPage,($("search").value||"").trim());
  var cached=listCache[ck];
  if(cached){renderList(cached.data);prefetchNeighbors()}
  if(opts&&opts.skeleton&&!cached){
    // 骨架屏与正式列表同四列网格（8 张卡骨架=桌面两行），不跳版
    var sk='<div class="skel-wrap" role="status">'+(view==="trash"?"正在看回收站…":"正在清点仓里的图…")+'</div>';
    for(var i=0;i<8;i++)sk+='<div class="skel" aria-hidden="true"><div class="sk-img"></div><div class="sk-lines"><div class="sk-line"></div><div class="sk-line"></div><div class="sk-line"></div></div></div>';
    $("gallery").classList.toggle("trash-mode",view==="trash");
    $("gallery").innerHTML=sk;
    // 总数/分页保持上一次数值不清空，避免闪烁跳变（v9-13）
  }
  fetch(listApi(curPage)).then(function(r){return r.json()}).then(function(d){
    listCache[ck]={data:d,ts:Date.now()};
    if(seq!==loadSeq)return;
    renderList(d);prefetchNeighbors();
  }).catch(function(){
    if(seq!==loadSeq)return;
    if(cached)return;
    if(opts&&opts.skeleton){$("gallery").innerHTML='<p style="color:var(--text-error)">列表没加载出来，刷新试试。</p>'}
    else showErr("列表没刷新出来，再试试");
  });
}
// 删除消散（disintegration effect / Thanos snap dust effect，专业实现）：
// 卡片快照到离屏 canvas（底色/缩略图/文字/按钮近似还原，不引外部库），按 3px 步长
// 采样像素成圆形小粒子（半径约 1.5px，密排相切）；每粒释放时间 = x 位置推进（右先左后）+ 随机噪声，未释放粒子原地
// 绘制保持卡片完整观感；释放后每粒随机方向/速度/湍流相位飘散（仅带轻微风向），呈自然尘散。
// 时序（所有消散统一约 2 秒）：释放推进约 1000ms + 噪声约 400ms，
// 飞行约 700–900ms，整卡约 2 秒化完；飞行粒子带低透明大圆垫底的柔边（便宜 blur）。
// 删除卡片、上传进度区、状态/错误提示文字共用同一套消散（文字用 2px 细步长）。
// 原卡片动画开始即隐藏由 canvas 顶替；共享全屏 canvas，粒子全局封顶，多卡独立消散；
// prefers-reduced-motion 直接消失。
var particleCanvas=null,particleCtx=null,disCards=[],particleRaf=0,particleLast=0,activeDissolves=0;
var DIS_SWEEP=1000,DIS_NOISE=400,DIS_FLIGHT_MIN=700,DIS_FLIGHT_VAR=200,DIS_CAP=30000;
function disRelease(x,width,rand){
  // 释放时刻(ms)：从右到左推进（右缘 x=width 最先、左缘最后），噪声让边缘呈尘化锯齿而非直线
  return (width>0?1-x/width:0)*DIS_SWEEP+rand*DIS_NOISE;
}
function particleLayer(){
  if(particleCanvas)return particleCanvas;
  particleCanvas=document.createElement("canvas");
  particleCanvas.className="particle-canvas";
  particleCanvas.setAttribute("aria-hidden","true");
  document.body.appendChild(particleCanvas);
  particleCtx=particleCanvas.getContext("2d");
  sizeParticleCanvas();
  window.addEventListener("resize",sizeParticleCanvas);
  return particleCanvas;
}
function sizeParticleCanvas(){
  if(!particleCanvas)return;
  var dpr=Math.min(2,window.devicePixelRatio||1);
  particleCanvas.width=Math.round(window.innerWidth*dpr);
  particleCanvas.height=Math.round(window.innerHeight*dpr);
  particleCtx.setTransform(dpr,0,0,dpr,0,0);
}
function roundRectPath(x,px,py,w,h,r){
  r=Math.min(r,w/2,h/2);
  x.beginPath();
  x.moveTo(px+r,py);x.arcTo(px+w,py,px+w,py+h,r);x.arcTo(px+w,py+h,px,py+h,r);
  x.arcTo(px,py+h,px,py,r);x.arcTo(px,py,px+w,py,r);x.closePath();
}
// 把卡片近似绘制到离屏 canvas：底色/边框、缩略图(cover)、文字、按钮色块
function snapshotCard(div,rect){
  var c=document.createElement("canvas");
  c.width=Math.max(1,Math.round(rect.width));c.height=Math.max(1,Math.round(rect.height));
  var x=c.getContext("2d",{willReadFrequently:true});
  var cs=getComputedStyle(div);
  roundRectPath(x,0.5,0.5,c.width-1,c.height-1,parseFloat(cs.borderRadius)||12);
  x.fillStyle=cs.backgroundColor||"#fff";x.fill();
  x.strokeStyle=cs.borderColor||"#e8dcc0";x.lineWidth=1;x.stroke();
  var els=div.querySelectorAll("img,.name,.sub,.url,button,.up-name,.up-state,.up-bar,.up-fill");
  els.forEach(function(el){
    var r=el.getBoundingClientRect();
    if(r.width<2||r.height<2)return;
    var px=r.left-rect.left,py=r.top-rect.top,st=getComputedStyle(el);
    if(el.tagName==="IMG"){
      try{
        if(el.complete&&el.naturalWidth){
          x.save();roundRectPath(x,px,py,r.width,r.height,parseFloat(st.borderRadius)||12);x.clip();
          var sc=Math.max(r.width/el.naturalWidth,r.height/el.naturalHeight);
          var dw=el.naturalWidth*sc,dh=el.naturalHeight*sc;
          x.globalAlpha=parseFloat(st.opacity)||1;
          x.drawImage(el,px+(r.width-dw)/2,py+(r.height-dh)/2,dw,dh);
          x.restore();x.globalAlpha=1;
        }
      }catch(e){}
      return;
    }
    if(el.classList&&(el.classList.contains("up-bar")||el.classList.contains("up-fill"))){
      roundRectPath(x,px,py,r.width,r.height,Math.min(999,r.height/2));
      x.fillStyle=st.backgroundColor;x.fill();return;
    }
    if(el.tagName==="BUTTON"){
      roundRectPath(x,px,py,r.width,r.height,Math.min(999,r.height/2));
      if(st.backgroundColor&&st.backgroundColor!=="rgba(0, 0, 0, 0)"){x.fillStyle=st.backgroundColor;x.fill()}
      x.strokeStyle=st.borderColor;x.lineWidth=1;x.stroke();
    }
    var text=(el.textContent||"").trim();
    if(text){
      x.save();x.beginPath();x.rect(px,py,r.width,r.height);x.clip();
      x.font=st.fontWeight+" "+st.fontSize+" "+st.fontFamily;
      x.fillStyle=st.color;x.textBaseline="middle";
      x.textAlign=el.tagName==="BUTTON"?"center":"left";
      x.fillText(text,el.tagName==="BUTTON"?px+r.width/2:px,py+r.height/2);
      x.restore();
    }
  });
  return c;
}
// 文字快照：透明底，只画文字本身，粒子只来自字形像素（小字细粒子、不吵）
function snapshotText(el,rect){
  var c=document.createElement("canvas");
  c.width=Math.max(1,Math.round(rect.width));c.height=Math.max(1,Math.round(rect.height));
  var x=c.getContext("2d",{willReadFrequently:true});
  var st=getComputedStyle(el);
  x.font=st.fontWeight+" "+st.fontSize+" "+st.fontFamily;
  x.fillStyle=st.color;x.textBaseline="middle";
  x.textAlign=st.textAlign==="center"?"center":"left";
  x.fillText((el.textContent||"").trim(),st.textAlign==="center"?c.width/2:0,c.height/2);
  return c;
}
// 启动消散，返回控制器 {cancel}；reduced-motion/元素太小/快照失败返回 null（调用方立即移除/清空）。
// 动画完调用 onDone（元素仍在 DOM 且隐藏，调用方负责移除/恢复）。
function dissolveSnapshot(div,rect,snap,step,onDone){
  try{
    if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)return null;
    if(rect.width<10||rect.height<4)return null;
    var sctx=snap.getContext("2d",{willReadFrequently:true});
    var data=sctx.getImageData(0,0,snap.width,snap.height).data;
    particleLayer();
    var active=0;disCards.forEach(function(d){active+=d.particles.length});
    while((rect.width/step)*(rect.height/step)+active>DIS_CAP&&step<9)step+=1;
    var particles=[],maxEnd=0;
    for(var gy=step/2;gy<rect.height;gy+=step){
      for(var gx=step/2;gx<rect.width;gx+=step){
        var sx=Math.min(snap.width-1,Math.floor(gx)),sy=Math.min(snap.height-1,Math.floor(gy));
        var o=(sy*snap.width+sx)*4,a=data[o+3];
        if(a<24)continue;
        var release=disRelease(gx,rect.width,Math.random());
        var flight=DIS_FLIGHT_MIN+Math.random()*DIS_FLIGHT_VAR;
        if(release+flight>maxEnd)maxEnd=release+flight;
        // 每粒随机飘散方向/速度/湍流，不整齐朝一个方向；仅叠加轻微风向（见 tickParticles）
        var ang=Math.random()*6.2832,spd=25+Math.pow(Math.random(),1.6)*165;
        particles.push({
          ox:rect.left+gx,oy:rect.top+gy,x:rect.left+gx,y:rect.top+gy,
          vx:0,vy:0,release:release,flight:flight,seed:Math.random()*6.2832,
          tvx:Math.cos(ang)*spd,tvy:Math.sin(ang)*spd,
          ease:0.7+Math.random()*1.8,
          turbAmp:8+Math.random()*30,turbFreq:0.006+Math.random()*0.014,
          color:"rgb("+data[o]+","+data[o+1]+","+data[o+2]+")",alpha:a/255
        });
      }
    }
    if(!particles.length)return null;
    var card={particles:particles,step:step,start:performance.now(),maxEnd:maxEnd,
      scrollY:window.scrollY||0,cancelled:false,finished:false,onDone:onDone,div:div};
    disCards.push(card);activeDissolves++;
    div.style.visibility="hidden";div.style.pointerEvents="none";
    if(!particleRaf){particleLast=performance.now();particleRaf=requestAnimationFrame(tickParticles)}
    return {cancel:function(){
      if(card.cancelled||card.finished)return;
      card.cancelled=true;activeDissolves--;
      disCards=disCards.filter(function(d){return d!==card});
      div.style.visibility="";div.style.pointerEvents="";
    }};
  }catch(e){return null}
}
function dissolveCard(div,onDone){
  try{
    if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)return null;
    var rect=div.getBoundingClientRect();
    if(rect.width<10||rect.height<10)return null;
    return dissolveSnapshot(div,rect,snapshotCard(div,rect),3,onDone);
  }catch(e){return null}
}
// 进度条行消散（快照含进度条色块与文字）
function dissolveBlock(div,onDone){return dissolveCard(div,onDone)}
// 状态/错误提示文字消散：2px 细步长
function dissolveText(el,onDone){
  try{
    if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)return null;
    var rect=el.getBoundingClientRect();
    if(rect.width<10||rect.height<4||!(el.textContent||"").trim())return null;
    return dissolveSnapshot(el,rect,snapshotText(el,rect),2,onDone);
  }catch(e){return null}
}
function tickParticles(now){
  particleRaf=0;
  if(!particleCtx){disCards=[];return}
  var dt=Math.min(0.05,(now-particleLast)/1000||0.016);particleLast=now;
  particleCtx.clearRect(0,0,window.innerWidth,window.innerHeight);
  var still=[];
  disCards.forEach(function(card){
    if(card.cancelled)return;
    var elapsed=now-card.start;
    var dyScroll=(window.scrollY||0)-card.scrollY;
    var radius=card.step/2; // 3px 步长→半径 1.5px 圆粒，密排相切不露大缝
    for(var i=0;i<card.particles.length;i++){
      var p=card.particles[i],age=elapsed-p.release;
      if(age<0){
        // 未释放：原地绘制，卡片保持完整观感
        particleCtx.globalAlpha=p.alpha;
        particleCtx.fillStyle=p.color;
        particleCtx.beginPath();particleCtx.arc(p.ox,p.oy-dyScroll,radius,0,6.2832);particleCtx.fill();
        continue;
      }
      if(age>=p.flight)continue;
      var t=age/p.flight;
      // 随机方向飘散：趋向每粒自己的目标速度，仅叠加轻微风向（左上约 -35/-18）+ 随机湍流
      p.vx+=(p.tvx-35-p.vx)*p.ease*dt;
      p.vy+=(p.tvy-18-p.vy)*p.ease*dt;
      p.x+=p.vx*dt+Math.sin(p.seed+age*p.turbFreq)*p.turbAmp*dt;
      p.y+=p.vy*dt+Math.cos(p.seed*1.7+age*p.turbFreq*0.8)*p.turbAmp*0.75*dt;
      var fade=t<0.55?1:1-(t-0.55)/0.45;
      particleCtx.fillStyle=p.color;
      var r=radius*(1-t*0.45);
      // 柔边（便宜 blur）：飞行粒子先垫一圈低透明大圆再画实芯，隔粒绘制防卡顿
      if(i%2===0){
        particleCtx.globalAlpha=p.alpha*fade*0.16;
        particleCtx.beginPath();particleCtx.arc(p.x,p.y-dyScroll,r*2.4,0,6.2832);particleCtx.fill();
      }
      particleCtx.globalAlpha=p.alpha*fade;
      particleCtx.beginPath();particleCtx.arc(p.x,p.y-dyScroll,r,0,6.2832);particleCtx.fill();
    }
    if(elapsed>=card.maxEnd){
      card.finished=true;activeDissolves--;
      if(card.onDone)card.onDone();
    }else still.push(card);
  });
  disCards=still;
  particleCtx.globalAlpha=1;
  if(disCards.length)particleRaf=requestAnimationFrame(tickParticles);
  else if(particleCanvas){
    window.removeEventListener("resize",sizeParticleCanvas);
    particleCanvas.remove();particleCanvas=null;particleCtx=null;
  }
}
// 乐观更新：请求并行发出；消散动画完才移除卡片并静默补位，失败取消动画恢复原样
function optimisticRemove(div,key,request,okMsg,failMsg,dissolve){listCache={};
  var g=$("gallery"),idx=[].indexOf.call(g.children,div),viewAtStart=view;
  pendingRemove[key]=true;
  var reqDone=false,animDone=true,anim=null,failed=false;
  function maybeRefill(){if(reqDone&&animDone&&!failed&&view===viewAtStart)refillPage()}
  if(dissolve){
    anim=dissolveCard(div,function(){
      animDone=true;
      div.style.visibility="";div.style.pointerEvents="";
      div.remove();
      if(view===viewAtStart&&!totalCount&&!g.querySelector(".item"))renderEmpty(g);
      maybeRefill();
    });
    if(anim)animDone=false;
  }
  if(!anim)div.remove();
  totalCount=Math.max(0,totalCount-1);
  if(allTotalCount!=null)allTotalCount=Math.max(0,allTotalCount-1);
  totalPages=Math.max(1,Math.ceil(totalCount/12));
  if(curPage>totalPages)curPage=totalPages;
  if(!totalCount&&!anim)renderEmpty(g);
  renderPager();
  request().then(function(r){
    if(!r.ok)throw new Error("bad");
    delete pendingRemove[key];
    showStatus(okMsg);showErr("");
    reqDone=true;maybeRefill();
  }).catch(function(){
    failed=true;
    delete pendingRemove[key];
    if(anim)anim.cancel();
    div.style.visibility="";div.style.pointerEvents="";
    if(view!==viewAtStart)return;
    totalCount++;if(allTotalCount!=null)allTotalCount++;
    totalPages=Math.max(1,Math.ceil(totalCount/12));
    if(!g.querySelector(".item"))g.innerHTML="";
    if(!g.contains(div))g.insertBefore(div,g.children[Math.min(idx,g.children.length)]||null);
    renderPager();
    showErr(failMsg+"，已恢复");
  });
}
function refillPage(){
  if(!totalCount)return;
  var seq=++loadSeq,page=curPage;
  fetch(listApi(page)).then(function(r){return r.json()}).then(function(d){
    if(seq!==loadSeq)return;
    var g=$("gallery"),present={};
    g.querySelectorAll(".item").forEach(function(el){present[el.dataset.key]=true});
    var list=d.images||[];
    if(!g.querySelector(".item")&&list.length){renderList(d);return}
    list.forEach(function(img){
      if(present[img.key]||pendingRemove[img.key])return;
      if(view==="trash")addTrashItem(g,img);else addItem(g,img);
    });
    totalCount=Math.max(0,(d.total||0)-Object.keys(pendingRemove).length);
    if(d.allTotal!=null)allTotalCount=Math.max(0,d.allTotal-Object.keys(pendingRemove).length);
    totalPages=Math.max(1,Math.ceil(totalCount/12));curPage=Math.min(d.page||page,totalPages);
    syncViewState();renderPager();
  }).catch(function(){});
}
// v7 三胶囊统一导航：图库/回收站/管理（switchMain 定义在文件末尾，函数声明提升）
function switchView(v){switchMain(v)}
function scrollToListTop(){
  var y=$("galleryTitle").getBoundingClientRect().top+window.scrollY-76;
  window.scrollTo({top:Math.max(0,y),behavior:"smooth"});
}
$("pagePrev").onclick=function(){if(curPage>1){loadGallery(curPage-1);scrollToListTop()}};
$("pageNext").onclick=function(){if(curPage<totalPages){loadGallery(curPage+1);scrollToListTop()}};
$("search").addEventListener("input",function(){
  $("searchClear").classList.toggle("hidden",!this.value);
  if(viewState[view]){viewState[view].q=this.value;viewState[view].page=1}
  clearTimeout(searchTimer);
  searchTimer=setTimeout(function(){loadGallery(1,{skeleton:true})},220);
});
$("searchClear").onclick=function(){clearSearch()};
function showApp(){document.body.classList.remove("gate-mode");$("gate").classList.add("hidden");$("app").classList.remove("hidden");switchMain("gallery")}
function showGate(setup){
  setupMode=setup;document.body.classList.add("gate-mode");$("app").classList.add("hidden");$("gate").classList.remove("hidden");
  $("gateTitle").textContent=setup?"第一次来，先设个口令":"口令守仓";
  $("gateHint").textContent=setup?"这个口令只有你知道，设好后以后凭它进仓（至少 6 位）":"私人图床，仅站长本人使用。输口令，才开门。";
  $("pw2Wrap").classList.toggle("hidden",!setup);$("pw").autocomplete=setup?"new-password":"current-password";$("gateErr").textContent="";
  $("gateBtn").textContent=setup?"设好口令，进仓":"进仓";
  $("pw").focus();
}
$("gateBtn").onclick=function(){
  var pw=$("pw").value;$("gateErr").textContent="";$("gateBtn").disabled=true;
  if(setupMode&&pw!==$("pw2").value){$("gateErr").textContent="两次口令不一样，慢慢再对一下就好";return}
  fetch(setupMode?"/api/setup":"/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({password:pw})})
  .then(function(r){return r.json().then(function(d){return{ok:r.ok,d:d}})})
  .then(function(x){$("gateBtn").disabled=false;if(x.ok){$("pw").value="";$("pw2").value="";showApp()}else{$("gateErr").textContent=x.d.error||"出错了"}})
  .catch(function(){$("gateBtn").disabled=false;$("gateErr").textContent="网络出错，再试一次"});
};
function bindPwToggle(inputId,btnId){
  var inp=$(inputId),btn=$(btnId);
  btn.onclick=function(){
    var show=inp.type==="password";
    inp.type=show?"text":"password";
    btn.textContent=show?"隐藏":"显示";
    btn.setAttribute("aria-pressed",show?"true":"false");
    btn.setAttribute("aria-label",(show?"隐藏":"显示")+(inputId==="pw2"?"确认口令":"口令"));
    inp.focus();
  };
}
bindPwToggle("pw","pwToggle");bindPwToggle("pw2","pw2Toggle");
$("pw").addEventListener("keydown",function(e){if(e.key==="Enter")$("gateBtn").click()});
$("pw2").addEventListener("keydown",function(e){if(e.key==="Enter")$("gateBtn").click()});
$("lockBtn").onclick=function(){fetch("/api/logout",{method:"POST"}).then(function(){showGate(false)})};
function fmtSize(n){return n>=1048576?(n/1048576).toFixed(1)+" MB":Math.max(1,Math.round(n/1024))+" KB"}
function loadBitmap(file){
  if(window.createImageBitmap)return createImageBitmap(file);
  return new Promise(function(res,rej){
    var img=new Image(),u=URL.createObjectURL(file);
    img.onload=function(){URL.revokeObjectURL(u);res(img)};
    img.onerror=function(){URL.revokeObjectURL(u);rej(new Error("decode"))};
    img.src=u;
  });
}
function makeThumbBlob(file){
  return loadBitmap(file).then(function(bmp){
    var w=bmp.width,h=bmp.height,scale=Math.min(1,320/Math.max(w,h));
    var cw=Math.max(1,Math.round(w*scale)),ch=Math.max(1,Math.round(h*scale));
    var cv=document.createElement("canvas");cv.width=cw;cv.height=ch;
    cv.getContext("2d").drawImage(bmp,0,0,cw,ch);
    if(bmp.close)bmp.close();
    return new Promise(function(res){cv.toBlob(function(b){res(b&&b.type==="image/webp"?b:null)},"image/webp",0.75)});
  }).catch(function(){return null});
}
// 老图缩略图后台补齐：只补当前页无缩略图的，逐张限速、不阻塞列表，本次会话试过的失败不重试
var thumbBackfillTried={},thumbBackfillBusy=false,thumbBackfillQueue=[];
function scheduleThumbBackfill(list){
  (list||[]).forEach(function(img){
    if(!img.has_thumb&&!thumbBackfillTried[img.key])thumbBackfillQueue.push(img.key);
  });
  runThumbBackfill();
}
function runThumbBackfill(){
  if(thumbBackfillBusy)return;
  var key=thumbBackfillQueue.shift();
  if(!key)return;
  thumbBackfillBusy=true;thumbBackfillTried[key]=true;
  fetch("/api/thumb/"+key).then(function(r){if(!r.ok)throw new Error("src");return r.blob()})
  .then(function(blob){return makeThumbBlob(blob)})
  .then(function(thumb){
    if(!thumb)throw new Error("thumb");
    var fd=new FormData();fd.append("thumb",thumb,"thumb.webp");
    return fetch("/api/thumb/"+key,{method:"POST",body:fd});
  }).then(function(r){
    if(r&&r.ok){
      document.querySelectorAll('.item[data-key="'+key+'"] img').forEach(function(el){el.src="/api/thumb/"+key});
    }
  }).catch(function(){}).then(function(){
    thumbBackfillBusy=false;
    setTimeout(runThumbBackfill,300);
  });
}
function maybeCompress(file){
  var orig={file:file,note:""};
  if(file.type==="image/gif")return Promise.resolve(orig);
  return loadBitmap(file).then(function(bmp){
    var w=bmp.width,h=bmp.height,long=Math.max(w,h);
    // 小图也走 canvas 重编码剥离 EXIF（定位等元数据不进公开直链）；GIF 除外保动画，
    // API 上传不经此处、保持原图保真。重编码明显变大时才回退原图。
    var small=long<=2560&&file.size<=2*1024*1024;
    var scale=Math.min(1,2560/long);
    var cw=Math.max(1,Math.round(w*scale)),ch=Math.max(1,Math.round(h*scale));
    var cv=document.createElement("canvas");cv.width=cw;cv.height=ch;
    cv.getContext("2d").drawImage(bmp,0,0,cw,ch);
    if(bmp.close)bmp.close();
    function toBlob(type,q){return new Promise(function(res){cv.toBlob(res,type,q)})}
    var encode;
    if(small&&file.type==="image/jpeg")encode=toBlob("image/jpeg",0.92).then(function(b){return{blob:b,ext:"jpg"}});
    else if(small&&file.type==="image/png")encode=toBlob("image/png").then(function(b){return{blob:b,ext:"png"}});
    else if(small&&file.type==="image/webp")encode=toBlob("image/webp",0.92).then(function(b){return{blob:b,ext:"webp"}});
    else encode=toBlob("image/webp",0.82).then(function(blob){
      if(blob&&blob.type==="image/webp")return{blob:blob,ext:"webp"};
      if(file.type==="image/png")return toBlob("image/png").then(function(b){return{blob:b,ext:"png"}});
      return toBlob("image/jpeg",0.85).then(function(b){return{blob:b,ext:"jpg"}});
    });
    return encode.then(function(r){
      if(!r.blob)return orig;
      if(small){if(r.blob.size>Math.max(file.size*1.2,file.size+51200))return orig}
      else if(r.blob.size>=file.size)return orig;
      var base=file.name.replace(/\.[^.]*$/,"")||"image";
      var out=new File([r.blob],base+"."+r.ext,{type:r.blob.type});
      return{file:out,note:small?"已剥离 EXIF":"已压缩 "+fmtSize(file.size)+" → "+fmtSize(out.size)};
    });
  }).catch(function(){return orig});
}
var upQueue=[],upBusy=false,batchTotal=0,batchDone=0,batchFail=0,upFadeTimer=null,batchRefreshed=false,progressDissolves=[];
// 新一批上传/重试：取消等待计时与进行中的进度消散，恢复可见
function cancelFade(){
  if(upFadeTimer){clearTimeout(upFadeTimer);upFadeTimer=null}
  progressDissolves.forEach(function(a){a.cancel()});progressDissolves=[];
  $("upTotal").style.visibility="";
  $("upQueue").querySelectorAll(".up-item").forEach(function(el){el.style.visibility="";el.style.pointerEvents=""});
}
function scheduleFade(){
  if(upFadeTimer||progressDissolves.length||batchFail||!batchTotal||batchDone<batchTotal)return;
  upFadeTimer=setTimeout(function(){
    upFadeTimer=null;
    // 整批完成停留 4 秒后：状态行文字 + 每条进度行粒子消散（约 2 秒），全消完再清空状态行（空闲无文案，不漏在上传卡外）
    var targets=[{el:$("upTotal"),text:true}];
    $("upQueue").querySelectorAll(".up-item").forEach(function(el){targets.push({el:el})});
    var pending=0;
    function oneDone(){
      if(--pending>0)return;
      progressDissolves=[];
      $("upQueue").innerHTML="";upQueue=[];batchTotal=0;batchDone=0;batchFail=0;batchRefreshed=false;
      $("upTotal").style.visibility="";updateTotal();
    }
    // v8：粒子只归删除，上传完成安静淡出收束
    pending=1;
    targets.forEach(function(t){t.el.style.transition="opacity .45s";t.el.style.opacity="0"});
    setTimeout(function(){targets.forEach(function(t){t.el.style.opacity="";t.el.style.transition=""});oneDone()},470);
  },4000);
}
function setState(item,text,pct){
  item.stateEl.textContent=text;
  if(pct!=null)item.fillEl.style.width=Math.min(100,Math.max(0,pct))+"%";
}
function updateTotal(){
  var t=$("upTotal");
  if(!batchTotal){t.textContent="";t.classList.remove("done");return}
  if(batchDone+batchFail<batchTotal){
    t.classList.remove("done");
    t.textContent=batchTotal===1?"上传中…":"上传中… 第 "+Math.min(batchDone+batchFail+1,batchTotal)+"/"+batchTotal+" 张";
  }else if(batchFail){
    t.classList.remove("done");
    t.textContent="这一批入仓 "+batchDone+"/"+batchTotal+" 张，"+batchFail+" 张没成，可重试";
    if(batchDone&&!batchRefreshed){batchRefreshed=true;viewState.gallery.q="";viewState.gallery.page=1;if(view!=="gallery"||mainView!=="gallery")switchView("gallery");else{$("search").value="";$("searchClear").classList.add("hidden");loadGallery(1)}}
  }else{
    t.classList.add("done");
    t.textContent=batchTotal===1?"入仓啦 ✓":"全部入仓啦 ✓";
    if(!batchRefreshed){batchRefreshed=true;viewState.gallery.q="";viewState.gallery.page=1;if(view!=="gallery"||mainView!=="gallery")switchView("gallery");else{$("search").value="";$("searchClear").classList.add("hidden");loadGallery(1)}}
    scheduleFade();
  }
}
function enqueue(files){
  var list=[].slice.call(files||[]).filter(Boolean);
  if(!list.length)return;
  cancelFade();
  if(!upBusy&&batchDone+batchFail>=batchTotal){$("upQueue").innerHTML="";upQueue=[];batchTotal=0;batchDone=0;batchFail=0;batchRefreshed=false}
  list.forEach(function(file){
    if(file.type.indexOf("image/")!==0){showErr("「"+file.name+"」不是图片，没收");return}
    var div=document.createElement("div");div.className="up-item";
    div.innerHTML='<div class="up-name"></div><div class="up-bar"><div class="up-fill"></div></div><div class="up-state">等待</div>';
    div.querySelector(".up-name").textContent=file.name;div.querySelector(".up-name").title=file.name;
    $("upQueue").appendChild(div);
    upQueue.push({file:file,el:div,fillEl:div.querySelector(".up-fill"),stateEl:div.querySelector(".up-state"),status:"pending"});
    batchTotal++;
  });
  updateTotal();processQueue();
}
function processQueue(){
  if(upBusy)return;
  var item=null;
  for(var i=0;i<upQueue.length;i++)if(upQueue[i].status==="pending"){item=upQueue[i];break}
  if(!item){updateTotal();return}
  upBusy=true;item.status="working";item.el.classList.remove("fail","done");
  var old=item.el.querySelector(".up-retry");if(old)old.remove();
  setState(item,"瘦身中…",0);
  maybeCompress(item.file).then(function(r){
    return makeThumbBlob(r.file).then(function(thumb){return{r:r,thumb:thumb}});
  }).then(function(x){
    var r=x.r;
    setState(item,"上传中 0%",0);
    var fd=new FormData();fd.append("file",r.file);
    if(x.thumb)fd.append("thumb",x.thumb,"thumb.webp");
    var xhr=new XMLHttpRequest();
    xhr.open("POST","/api/upload");
    xhr.upload.onprogress=function(e){if(e.lengthComputable)setState(item,"上传中 "+Math.round(e.loaded/e.total*100)+"%",e.loaded/e.total*100)};
    xhr.onload=function(){
      var d={};try{d=JSON.parse(xhr.responseText)}catch(e){}
      upBusy=false;
      if(xhr.status>=200&&xhr.status<300&&d.key){
        item.status="done";batchDone++;item.el.classList.add("done");
        setState(item,"入仓啦 ✓"+(r.note?"（"+r.note+"）":""),100);
      }else failItem(item,d.error||"上传失败");
      updateTotal();processQueue();
    };
    xhr.onerror=function(){upBusy=false;failItem(item,"网络问题");updateTotal();processQueue()};
    xhr.send(fd);
  });
}
function failItem(item,msg){
  item.status="fail";batchFail++;item.el.classList.add("fail");
  setState(item,"失败："+msg);
  var b=document.createElement("button");b.className="up-retry";b.textContent="重试";
  b.onclick=function(){cancelFade();batchRefreshed=false;batchFail--;item.status="pending";setState(item,"等待",0);updateTotal();processQueue()};
  item.el.appendChild(b);
}
var drop=$("drop");
drop.onclick=function(){$("file").click()};
$("pickBtn").onclick=function(e){e.stopPropagation();$("file").click()};
drop.addEventListener("keydown",function(e){if(e.key==="Enter"||e.key===" "){e.preventDefault();$("file").click()}});
$("file").onchange=function(){enqueue(this.files);this.value=""};
["dragenter","dragover"].forEach(function(ev){drop.addEventListener(ev,function(e){e.preventDefault();drop.classList.add("over")})});
["dragleave","drop"].forEach(function(ev){drop.addEventListener(ev,function(e){e.preventDefault();drop.classList.remove("over")})});
drop.addEventListener("drop",function(e){enqueue(e.dataTransfer.files)});
document.addEventListener("paste",function(e){
  if($("app").classList.contains("hidden"))return;
  enqueue(e.clipboardData.files);
});
function fmtTime(t){return t?new Date(t).toLocaleString():"—"}
function tokenCard(t){
  var div=document.createElement("div");
  div.className="token-card"+(t.flag&&t.status==="active"?" anomaly":"");
  var head=document.createElement("div");head.className="token-head";
  var nm=document.createElement("span");nm.className="name";nm.textContent=t.name;head.appendChild(nm);
  var badge=document.createElement("span");
  badge.className="badge "+(t.status==="active"?(t.flag?"bad":"on"):"off");
  badge.textContent=t.status==="active"?(t.flag?"异常："+t.flag:"有效"):t.status==="expired"?"已过期":"已撤销";
  head.appendChild(badge);div.appendChild(head);
  var sub=document.createElement("div");sub.className="sub";
  sub.textContent="使用者 "+t.name+" · xm_"+t.prefix+"_… · 权限 "+t.scopes+
    "\n创建 "+fmtTime(t.created)+" · 过期 "+(t.expires_at?fmtTime(t.expires_at):"永不过期")+
    "\n最近使用 "+(t.last_used?fmtTime(t.last_used):"未使用")+" · 共 "+(t.use_count||0)+" 次"+
    (t.last_source?" · 来源 "+t.last_source:"");
  sub.style.whiteSpace="pre-line";div.appendChild(sub);
  if(t.status==="active"){
    var btn=document.createElement("button");btn.textContent="撤销";btn.className="del revoke";
    btn.onclick=function(){
      askConfirm({title:"撤销令牌「"+t.name+"」？",ok:"撤销令牌",cancel:"先留着",
        text:"撤销后立刻失效，用它的程序将无法再上传和看列表。已上传的图片和直链不受影响。"},function(){
      btn.disabled=true;
      fetch("/api/tokens/"+t.id,{method:"DELETE"}).then(function(r){
        if(!r.ok)throw new Error("revoke");
        // 撤销粒子消散后移出主列表，进折叠历史
        var anim=(typeof dissolveCard==="function")?dissolveCard(div,function(){loadTokens()}):null;
        if(!anim)loadTokens();
      }).catch(function(){btn.disabled=false;$("tokenErr").textContent="撤销没成功，再试一次"});
      });
    };
    head.appendChild(btn);
  }
  return div;
}
function loadTokens(){
  fetch("/api/tokens").then(function(r){return r.json()}).then(function(d){
    var box=$("tokenList");box.innerHTML="";
    var toks=d.tokens||[];
    var active=toks.filter(function(t){return t.status==="active"});
    var history=toks.filter(function(t){return t.status!=="active"});
    active.forEach(function(t){box.appendChild(tokenCard(t))});
    if(!active.length){var p=document.createElement("p");p.style.cssText="color:var(--muted);font-size:14px";p.textContent="没有有效的令牌。";box.appendChild(p)}
    if(history.length){
      var det=document.createElement("details");det.className="token-history";
      var sum=document.createElement("summary");sum.textContent="历史令牌（已撤销/已过期 "+history.length+"）";
      det.appendChild(sum);
      history.forEach(function(t){det.appendChild(tokenCard(t))});
      box.appendChild(det);
    }
  }).catch(function(){});
}
$("tokenCreate").onclick=function(){
  var name=($("tokenName").value||"").trim();
  var scopes=[];
  if($("scopeUpload").checked)scopes.push("upload");
  if($("scopeList").checked)scopes.push("list");
  if($("scopeDelete").checked)scopes.push("delete");
  $("tokenErr").textContent="";
  fetch("/api/tokens",{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({name:name,scopes:scopes,expires_days:Number($("tokenExpiry").value)})})
    .then(function(r){return r.json().then(function(d){return{ok:r.ok,d:d}})})
    .then(function(x){
      if(!x.ok||!x.d.token){$("tokenErr").textContent=x.d.error||"生成没成功";return}
      var el=$("tokenNew");if(el._tokenTick){clearInterval(el._tokenTick);el._tokenTick=null}
      el.classList.remove("hidden");el.innerHTML="";
      var head=document.createElement("div");head.className="token-new-head";
      var title=document.createElement("strong");title.textContent="新令牌只显示这一次，请先复制保存：";head.appendChild(title);
      var countdown=document.createElement("span");countdown.className="token-countdown";countdown.setAttribute("role","timer");
      countdown.textContent="60 秒后自动消失";head.appendChild(countdown);el.appendChild(head);
      var codeRow=document.createElement("div");codeRow.className="token-code-row";
      var masked="•".repeat(Math.min(x.d.token.length,48));
      var code=document.createElement("code");code.textContent=masked;code.setAttribute("aria-label","令牌已隐藏，点小眼睛显示");codeRow.appendChild(code);
      var eyeOpen='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
      var eyeOff='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 3.9M6.6 6.9A16.9 16.9 0 0 0 2 12s3.5 7 10 7c1.5 0 2.9-.4 4.1-1"/></svg>';
      var eye=document.createElement("button");eye.type="button";eye.className="token-eye";
      eye.innerHTML=eyeOff+"<span>显示</span>";eye.setAttribute("aria-label","显示令牌");eye.setAttribute("aria-pressed","false");
      var shown=false;
      eye.onclick=function(){
        shown=!shown;
        code.textContent=shown?x.d.token:masked;
        code.setAttribute("aria-label",shown?"令牌明文":"令牌已隐藏，点小眼睛显示");
        eye.innerHTML=(shown?eyeOpen:eyeOff)+"<span>"+(shown?"隐藏":"显示")+"</span>";
        eye.setAttribute("aria-label",shown?"隐藏令牌":"显示令牌");
        eye.setAttribute("aria-pressed",shown?"true":"false");
      };
      codeRow.appendChild(eye);el.appendChild(codeRow);
      var hint=document.createElement("div");hint.className="token-mask-hint";hint.textContent="默认密文显示，密文状态点「复制令牌」复制的也是完整令牌。";el.appendChild(hint);
      var row=document.createElement("div");row.style.cssText="display:flex;gap:8px;flex-wrap:wrap;align-items:center";
      var copy=document.createElement("button");copy.type="button";copy.className="token-copy-main";copy.textContent="复制令牌";
      copy.onclick=function(){
        var done=function(){copy.textContent="已复制 ✓"};
        if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(x.d.token).then(done).catch(function(){});
        else{var ta=document.createElement("textarea");ta.value=x.d.token;document.body.appendChild(ta);ta.select();try{document.execCommand("copy");done()}catch(e){}ta.remove()}
      };
      var close=document.createElement("button");close.type="button";close.className="token-close-sub";close.textContent="关闭";
      var tokenTimer=null;
      var dismissToken=function(){
        if(tokenTimer){clearInterval(tokenTimer);tokenTimer=null;el._tokenTick=null}
        if(el.classList.contains("hidden"))return;
        close.disabled=true;copy.disabled=true;eye.disabled=true;
        var done=function(){el.classList.add("hidden");el.classList.remove("converge");el.innerHTML="";
          var sv=$("tokenSaved");sv.textContent="令牌框已关闭";sv.classList.remove("hidden");
          setTimeout(function(){sv.classList.add("hidden")},3000)};
        if(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches)done();
        else{el.classList.add("converge");setTimeout(done,560)}
      };
      close.onclick=dismissToken;
      var deadline=Date.now()+60000;
      var tick=function(){
        var remain=Math.max(0,Math.ceil((deadline-Date.now())/1000));
        countdown.textContent=remain+" 秒后自动消失";
        countdown.classList.toggle("urgent",remain<=10);
        if(remain<=0)dismissToken();
      };
      tokenTimer=setInterval(tick,250);el._tokenTick=tokenTimer;tick();
      row.appendChild(copy);row.appendChild(close);el.appendChild(row);
      $("tokenName").value="";syncTokenCreate();loadTokens();
    }).catch(function(){$("tokenErr").textContent="网络出错，再试一次"});
};
function syncTokenCreate(){
  $("tokenCreate").disabled=!($("tokenName").value||"").trim();
}
$("tokenName").addEventListener("input",syncTokenCreate);syncTokenCreate();
var mainView="gallery";
document.querySelectorAll("#fmtBar button").forEach(function(b){b.onclick=function(){
  fmtKind=b.dataset.k;
  document.querySelectorAll("#fmtBar button").forEach(function(x){x.classList.toggle("on",x===b);x.setAttribute("aria-pressed",x===b?"true":"false")});
  document.querySelectorAll("#gallery .item[data-url]").forEach(function(div){
    var u=div.querySelector(".url");u.textContent=fmtUrl(fmtKind,div.dataset.url,div.dataset.name);u.title=u.textContent;
  });
}});
function switchMain(v){var tn=$("tokenNew");if(mainView==="manage"&&v!=="manage"&&tn&&!tn.classList.contains("hidden")){if(tn._tokenTick){clearInterval(tn._tokenTick);tn._tokenTick=null}tn.classList.add("hidden");tn.innerHTML=""}
  // 切页不串状态：离开图库/回收站前保存其搜索/分页，进管理不覆盖
  if(mainView!=="manage")saveViewState();
  clearTimeout(searchTimer);
  mainView=v;
  [["navGallery","gallery"],["navTrash","trash"],["navManage","manage"]].forEach(function(pair,i){
    $(pair[0]).classList.toggle("on",v===pair[1]);
    $(pair[0]).setAttribute("aria-selected",v===pair[1]?"true":"false");
    if(v===pair[1])$("navInd").style.transform="translateX("+(i*100)+"%)";
  });
  $("viewGallery").classList.toggle("hidden",v==="manage");
  $("viewManage").classList.toggle("hidden",v!=="manage");
  if(v==="manage"){loadTokens();return}
  // 图库：上传区在上、网格在下；回收站独立视图不带上传区
  view=v;
  ["drop","upTotal","upQueue","upErr","upStatus","uploadDivider"].forEach(function(id){
    $(id).classList.toggle("hidden",v==="trash");
  });
  $("galleryTitle").textContent=v==="trash"?"回收站":"仓里最近的图";
  $("search").placeholder=v==="trash"?"在回收站按文件名搜索":"按文件名搜索";
  $("trashNote").classList.toggle("hidden",v!=="trash");
  restoreViewState(v);
  renderPager();
  loadGallery(curPage,{skeleton:true});
}
$("navGallery").onclick=function(){if(mainView!=="gallery")switchMain("gallery")};
$("navTrash").onclick=function(){if(mainView!=="trash")switchMain("trash")};
$("navManage").onclick=function(){if(mainView!=="manage")switchMain("manage")};
fetch("/api/status").then(function(r){return r.json()}).then(function(d){
  if(d.authed)showApp();else showGate(!d.setup);
}).catch(function(){$("gateErr").textContent="连不上仓，刷新试试";showGate(false)});
</script></body></html>`;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      // 静态首页/插画不碰数据库，跳过建表直出，首屏更快
      const isStatic = req.method === "GET" && (path === "/" || path.startsWith("/assets/"));
      if (!isStatic) await initDb(env);

      if (path.startsWith("/assets/") && req.method === "GET") {
        if (!/^\/assets\/mascot-(granary(\.v\d+)?|guard|carry|avatar)\.webp$/.test(path)) return json({ error: "not found" }, 404);
        // granary 带版本号破边缘旧缓存（旧版 422KB immutable 残留）；版本 URL 回源到原文件
        const assetReq = path.includes("granary.v")
          ? new Request(new URL("/assets/mascot-granary.webp", url), req) : req;
        const res = await env.ASSETS.fetch(assetReq);
        const h = new Headers(res.headers);
        h.set("cache-control", "public, max-age=31536000, immutable");
        h.set("x-content-type-options", "nosniff");
        return new Response(res.body, { status: res.status, headers: h });
      }

      if (path === "/" && req.method === "GET") {
        return new Response(HTML, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer",
          },
        });
      }

      if (path.startsWith("/i/") && req.method === "GET") {
        const key = decodeURIComponent(path.slice(3));
        if (!/^img\/[0-9a-f]{32}\.[a-z0-9]+$/.test(key)) return json({ error: "not found" }, 404);
        const row = await env.img_d1.prepare("SELECT deleted_at FROM xm_images WHERE key=?").bind(key).first();
        if (row && row.deleted_at) return json({ error: "not found" }, 404); // 回收站图片直链停用
        const obj = await env.img_r2.get(key);
        if (!obj) return json({ error: "not found" }, 404);
        const h = new Headers();
        obj.writeHttpMetadata(h);
        h.set("cache-control", "public, max-age=31536000, immutable");
        h.set("x-content-type-options", "nosniff");
        h.set("content-security-policy", "sandbox");
        return new Response(obj.body, { headers: h });
      }

      if (path === "/api/status") {
        const setup = !!(await getSetting(env, "pw_hash"));
        return json({ setup, authed: setup && (await authed(env, req)) });
      }

      if (path === "/api/setup" && req.method === "POST") {
        if (await getSetting(env, "pw_hash")) return json({ error: "口令已经设过了" }, 409);
        const { password } = await req.json().catch(() => ({}));
        if (!password || password.length < 6) return json({ error: "口令至少 6 位" }, 400);
        const salt = randHex(16);
        await setSetting(env, "pw_salt", salt);
        await setSetting(env, "pw_hash", await pbkdf2(password, salt));
        return json({ ok: true }, 200, { "set-cookie": await makeSession(env) });
      }

      if (path === "/api/login" && req.method === "POST") {
        const hash = await getSetting(env, "pw_hash");
        if (!hash) return json({ error: "还没设口令，先设置" }, 409);
        const lockUntil = parseInt((await getSetting(env, "lock_until")) || "0", 10);
        if (Date.now() < lockUntil) return json({ error: "试太多次了，歇 10 分钟再来" }, 429);
        const { password } = await req.json().catch(() => ({}));
        const calc = await pbkdf2(password || "", await getSetting(env, "pw_salt"));
        if (!timingSafeEq(calc, hash)) {
          const fails = parseInt((await getSetting(env, "login_fails")) || "0", 10) + 1;
          await setSetting(env, "login_fails", String(fails));
          if (fails >= 10) {
            await setSetting(env, "lock_until", String(Date.now() + 600000));
            await setSetting(env, "login_fails", "0");
          }
          return json({ error: "口令不对，不放行" }, 401);
        }
        await setSetting(env, "login_fails", "0");
        return json({ ok: true }, 200, { "set-cookie": await makeSession(env) });
      }

      if (path === "/api/logout" && req.method === "POST") {
        const m = (req.headers.get("cookie") || "").match(/xm_session=([0-9a-f]{64})/);
        if (m) await env.img_d1.prepare("DELETE FROM xm_sessions WHERE token_hash=?").bind(await sha256hex(m[1])).run();
        return json({ ok: true }, 200, { "set-cookie": "xm_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0" });
      }

      if (path === "/api/upload" && req.method === "POST") {
        const selfUp = await authed(env, req);
        const tokenUp = selfUp ? null : await apiAuthed(env, req, "upload");
        if (!selfUp && !tokenUp) return json({ error: "先报口令进仓" }, 401);
        const source = selfUp ? "self" : "token:" + (tokenUp.name || "unknown");
        const form = await req.formData().catch(() => null);
        const file = form && form.get("file");
        if (!file || typeof file === "string") return json({ error: "没收到图片" }, 400);
        const ext = TYPES[file.type];
        if (!ext) return json({ error: "只收图片（png/jpg/gif/webp/avif/bmp）" }, 400);
        if (file.size > MAX_SIZE) return json({ error: "太大了，单张最大 20MB" }, 400);
        if (file.size === 0) return json({ error: "文件是空的" }, 400);
        const key = "img/" + randHex(16) + "." + ext;
        await env.img_r2.put(key, file.stream(), {
          httpMetadata: { contentType: file.type, cacheControl: "public, max-age=31536000, immutable" },
        });
        // 缩略图存 thumb/<同名>；校验或存储失败不拖垮原图上传，has_thumb=0 待后台补齐
        let hasThumb = 0;
        const thumb = form.get("thumb");
        if (thumb && typeof thumb !== "string" && thumb.type === "image/webp" &&
            thumb.size > 0 && thumb.size <= THUMB_MAX_SIZE) {
          try {
            await env.img_r2.put(thumbKey(key), thumb.stream(), {
              httpMetadata: { contentType: "image/webp", cacheControl: "private, max-age=31536000, immutable" },
            });
            hasThumb = 1;
          } catch (e) {}
        }
        const name = (file.name || "image." + ext).slice(0, 120);
        await env.img_d1.prepare("INSERT INTO xm_images(key,name,size,type,created,has_thumb,source) VALUES(?,?,?,?,?,?,?)")
          .bind(key, name, file.size, file.type, Date.now(), hasThumb, source).run();
        return json({ ok: true, key, name, size: file.size, has_thumb: hasThumb, source, url: url.origin + "/i/" + key });
      }

      if ((path === "/api/list" || path === "/api/trash") && req.method === "GET") {
        // 令牌只能看图库列表，回收站仅口令登录
        const okList = path === "/api/list" ? await authedOrApi(env, req, "list") : await authed(env, req);
        if (!okList) return json({ error: "先报口令进仓" }, 401);
        await purgeExpiredTrash(env);
        const trash = path === "/api/trash";
        const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
        const like = "%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
        const baseWhere = trash ? "deleted_at IS NOT NULL" : "deleted_at IS NULL";
        const where = baseWhere + (q ? " AND name LIKE ? ESCAPE '\\'" : "");
        const binds = q ? [like] : [];
        // 一次查询同时拿搜索结果数 total 与本视图全量 allTotal（总数丸固定显示后者）
        const cnt = q
          ? await env.img_d1.prepare("SELECT COUNT(*) AS all_n, SUM(CASE WHEN name LIKE ? ESCAPE '\\' THEN 1 ELSE 0 END) AS n FROM xm_images WHERE " + baseWhere).bind(like).first()
          : await env.img_d1.prepare("SELECT COUNT(*) AS n, COUNT(*) AS all_n FROM xm_images WHERE " + baseWhere).first();
        const total = cnt ? cnt.n || 0 : 0;
        const allTotal = cnt ? cnt.all_n || 0 : total;
        const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
        let page = parseInt(url.searchParams.get("page") || "1", 10);
        if (!page || page < 1) page = 1;
        if (page > totalPages) page = totalPages; // 本页删空时自动回退到最后一页
        const order = trash ? "deleted_at DESC" : "created DESC";
        const { results } = await env.img_d1
          .prepare("SELECT key,name,size,type,created,deleted_at,has_thumb,source FROM xm_images WHERE " + where +
            " ORDER BY " + order + " LIMIT ? OFFSET ?")
          .bind(...binds, PAGE_SIZE, (page - 1) * PAGE_SIZE).all();
        return json({ images: results || [], total, allTotal, page, pageSize: PAGE_SIZE, totalPages });
      }

      if (path.startsWith("/api/thumb/") && req.method === "GET") {
        // 缩略图接口（登录后）：优先 thumb/<同名> 小图，无缩略图回退原图；
        // 回收站直链已停用，也经此接口看图。缩略图可私有长缓存，回退原图不缓存以免补齐后仍命中旧图。
        if (!(await authedOrApi(env, req, "list"))) return json({ error: "先报口令进仓" }, 401);
        const key = decodeURIComponent(path.slice(11));
        if (!/^img\/[0-9a-f]{32}\.[a-z0-9]+$/.test(key)) return json({ error: "not found" }, 404);
        let obj = await env.img_r2.get(thumbKey(key));
        const isThumb = !!obj;
        if (!obj) obj = await env.img_r2.get(key);
        if (!obj) return json({ error: "not found" }, 404);
        const h = new Headers();
        obj.writeHttpMetadata(h);
        h.set("cache-control", isThumb ? "private, max-age=31536000, immutable" : "private, no-store");
        h.set("x-content-type-options", "nosniff");
        h.set("content-security-policy", "sandbox");
        return new Response(obj.body, { headers: h });
      }

      if (path.startsWith("/api/thumb/") && req.method === "POST") {
        // 老图缩略图后台补齐：浏览器生成后上传，存 thumb/<同名> 并标记 has_thumb
        if (!(await authed(env, req))) return json({ error: "先报口令进仓" }, 401);
        const key = decodeURIComponent(path.slice(11));
        if (!/^img\/[0-9a-f]{32}\.[a-z0-9]+$/.test(key)) return json({ error: "not found" }, 404);
        const row = await env.img_d1.prepare("SELECT key FROM xm_images WHERE key=?").bind(key).first();
        if (!row) return json({ error: "not found" }, 404);
        const form = await req.formData().catch(() => null);
        const thumb = form && form.get("thumb");
        if (!thumb || typeof thumb === "string" || thumb.type !== "image/webp" ||
            thumb.size === 0 || thumb.size > THUMB_MAX_SIZE) return json({ error: "缩略图不对" }, 400);
        await env.img_r2.put(thumbKey(key), thumb.stream(), {
          httpMetadata: { contentType: "image/webp", cacheControl: "private, max-age=31536000, immutable" },
        });
        await env.img_d1.prepare("UPDATE xm_images SET has_thumb=1 WHERE key=?").bind(key).run();
        return json({ ok: true });
      }

      if (path.startsWith("/api/image/") && path.endsWith("/restore") && req.method === "POST") {
        if (!(await authed(env, req))) return json({ error: "先报口令进仓" }, 401);
        const key = decodeURIComponent(path.slice(11, -8));
        if (!/^img\/[0-9a-f]{32}\.[a-z0-9]+$/.test(key)) return json({ error: "not found" }, 404);
        const r = await env.img_d1.prepare("UPDATE xm_images SET deleted_at=NULL WHERE key=? AND deleted_at IS NOT NULL").bind(key).run();
        if (!r.meta || !r.meta.changes) return json({ error: "not found" }, 404);
        return json({ ok: true });
      }

      if (path.startsWith("/api/trash/") && req.method === "DELETE") {
        // 彻底删除：只允许删回收站里的图，真删 R2+索引
        if (!(await authed(env, req))) return json({ error: "先报口令进仓" }, 401);
        const key = decodeURIComponent(path.slice(11));
        if (!/^img\/[0-9a-f]{32}\.[a-z0-9]+$/.test(key)) return json({ error: "not found" }, 404);
        const row = await env.img_d1.prepare("SELECT deleted_at FROM xm_images WHERE key=?").bind(key).first();
        if (!row || !row.deleted_at) return json({ error: "not found" }, 404);
        await Promise.all([env.img_r2.delete(key), env.img_r2.delete(thumbKey(key))]);
        await env.img_d1.prepare("DELETE FROM xm_images WHERE key=?").bind(key).run();
        return json({ ok: true });
      }

      if (path.startsWith("/api/image/") && req.method === "DELETE") {
        // 软删除：进回收站，直链停用，30 天内可找回。口令登录，或带 delete 权限的令牌（默认不勾）。
        if (!(await authedOrApi(env, req, "delete"))) return json({ error: "先报口令进仓" }, 401);
        const key = decodeURIComponent(path.slice(11));
        if (!/^img\/[0-9a-f]{32}\.[a-z0-9]+$/.test(key)) return json({ error: "not found" }, 404);
        const r = await env.img_d1.prepare("UPDATE xm_images SET deleted_at=? WHERE key=? AND deleted_at IS NULL")
          .bind(Date.now(), key).run();
        if (!r.meta || !r.meta.changes) return json({ error: "not found" }, 404);
        return json({ ok: true, trashed: true });
      }

      if (path === "/api/export" && req.method === "GET") {
        // 备份/导出：仅口令登录（令牌不可）。不含口令哈希、令牌哈希/盐。
        if (!(await authed(env, req))) return json({ error: "先报口令进仓" }, 401);
        const format = (url.searchParams.get("format") || "json").toLowerCase();
        const { results: imgs } = await env.img_d1
          .prepare("SELECT key,name,size,type,created,deleted_at,has_thumb,source FROM xm_images ORDER BY created DESC").all();
        const stamp = new Date().toISOString().slice(0, 10);
        if (format === "csv") {
          const esc = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
          const lines = ["key,name,size,type,created_iso,deleted_at_iso,has_thumb,source,url"];
          for (const r of imgs || []) lines.push([r.key, r.name, r.size, r.type,
            new Date(r.created).toISOString(), r.deleted_at ? new Date(r.deleted_at).toISOString() : "",
            r.has_thumb ? 1 : 0, r.source || "", url.origin + "/i/" + r.key].map(esc).join(","));
          return new Response("\ufeff" + lines.join("\n"), { headers: {
            "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
            "content-disposition": 'attachment; filename="imgbed-' + stamp + '.csv"' } });
        }
        const { results: toks } = await env.img_d1
          .prepare("SELECT id,name,prefix,scopes,created,last_used,revoked,use_count,last_source,expires_at,flag FROM xm_api_tokens ORDER BY created DESC").all();
        const payload = {
          exported_at: new Date().toISOString(), origin: url.origin,
          note: "ImgBed 图床备份清单：图片本体在 R2（img/ 原图、thumb/ 缩略图），直链 /i/<key>；不含口令与令牌哈希",
          counts: { images: (imgs || []).length, tokens: (toks || []).length },
          images: (imgs || []).map((r) => ({ ...r, url: url.origin + "/i/" + r.key })),
          tokens: toks || [],
        };
        return new Response(JSON.stringify(payload, null, 2), { headers: {
          "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
          "content-disposition": 'attachment; filename="imgbed-' + stamp + '.json"' } });
      }

      if (path === "/api/tokens" && req.method === "GET") {
        if (!(await authed(env, req))) return json({ error: "先报口令进仓" }, 401);
        const { results } = await env.img_d1
          .prepare("SELECT id,name,prefix,scopes,created,last_used,revoked,use_count,last_source,expires_at,flag FROM xm_api_tokens ORDER BY created DESC").all();
        const now = Date.now();
        const tokens = (results || []).map((t) => ({ ...t, use_count: t.use_count || 0,
          status: t.revoked ? "revoked" : (t.expires_at && t.expires_at <= now ? "expired" : "active") }));
        return json({ tokens });
      }
      if (path === "/api/tokens" && req.method === "POST") {
        if (!(await authed(env, req))) return json({ error: "先报口令进仓" }, 401);
        const body = await req.json().catch(() => ({}));
        const name = String(body.name || "").trim();
        // 强制可区分命名：拒绝 api/token 等通用名，要求能看出谁在用（如 my-blog）
        const generic = ["api", "token", "key", "test", "default", "admin", "user", "令牌", "测试"];
        if (!/^[A-Za-z0-9\u4e00-\u9fa5][A-Za-z0-9\u4e00-\u9fa5_-]{2,39}$/.test(name) ||
            generic.includes(name.toLowerCase()) || (!/[-_]/.test(name) && name.length < 6))
          return json({ error: "令牌名要能区分谁在用，如 my-blog（3-40 位，含 -/_ 或至少 6 位）" }, 400);
        // 权限三档：upload/list/delete，可单选；delete 默认不勾，仅软删除，不开放彻底删除/回收站/管理
        let scopes = Array.isArray(body.scopes) ? body.scopes : String(body.scopes || "upload,list").split(",");
        scopes = [...new Set(scopes.map((x) => String(x).trim()).filter(Boolean))];
        if (!scopes.length || scopes.some((x) => !["upload", "list", "delete"].includes(x)))
          return json({ error: "权限只能选 upload / list / delete" }, 400);
        const days = body.expires_days == null ? 0 : Number(body.expires_days);
        if (!Number.isFinite(days) || days < 0 || days > 3650)
          return json({ error: "过期天数不对（0=永不过期，最多 3650）" }, 400);
        const expiresAt = days > 0 ? Date.now() + days * 864e5 : null;
        const prefix = randHex(4);
        const token = "xm_" + prefix + "_" + randHex(32);
        const salt = randHex(16);
        const id = randHex(8);
        await env.img_d1.prepare("INSERT INTO xm_api_tokens(id,name,prefix,salt,token_hash,scopes,created,revoked,use_count,expires_at) VALUES(?,?,?,?,?,?,?,0,0,?)")
          .bind(id, name, prefix, salt, await sha256hex(salt + ":" + token), scopes.join(","), Date.now(), expiresAt).run();
        return json({ ok: true, id, name, prefix, scopes: scopes.join(","), expires_at: expiresAt, token });
      }
      if (path.startsWith("/api/tokens/") && req.method === "DELETE") {
        if (!(await authed(env, req))) return json({ error: "先报口令进仓" }, 401);
        const id = decodeURIComponent(path.slice(12));
        if (!/^[0-9a-f]{16}$/.test(id)) return json({ error: "not found" }, 404);
        const r = await env.img_d1.prepare("UPDATE xm_api_tokens SET revoked=1 WHERE id=? AND (revoked IS NULL OR revoked=0)").bind(id).run();
        if (!r.meta || !r.meta.changes) return json({ error: "not found" }, 404);
        return json({ ok: true, revoked: true });
      }

      return json({ error: "not found" }, 404);
    } catch (e) {
      console.log(JSON.stringify({ event: "error", path, message: String(e && e.message || e).slice(0, 200) }));
      return json({ error: "仓里出错了，稍后再试" }, 500);
    }
  },
};
