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
