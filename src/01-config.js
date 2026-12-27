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

