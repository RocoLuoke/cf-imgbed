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

