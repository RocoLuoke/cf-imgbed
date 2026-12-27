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
