# ImgBed — 私人图床 / Self-hosted Image Hosting

一个单人自用的私人图床，跑在 Cloudflare Pages + R2 + D1 上：口令门守仓、无广告、不开放公开上传，图片只归站长本人。前端原生 JavaScript/CSS 无框架，后端是 Pages Advanced Mode 单文件 `_worker.js`（由 `src/` 8 个模块拼接构建）。

A single-user, self-hosted image host on Cloudflare Pages + R2 + D1. Passphrase-gated, ad-free, no public uploads. Vanilla JS/CSS frontend; the backend is a single `_worker.js` (Pages Advanced Mode) built by concatenating the 8 modules in `src/`.

![ImgBed gallery with fictional demo data](docs/demo.svg)

*Gallery layout with fictional demo data. 图库布局，虚构演示数据。*

## 目录 / Table of Contents

- [功能 / Features](#功能--features)
- [架构 / Architecture](#架构--architecture)
- [部署 / Deployment](#部署--deployment)
- [配置 / Configuration](#配置--configuration)
- [API](#api)
- [安全说明 / Security](#安全说明--security)
- [故障排查 / Troubleshooting](#故障排查--troubleshooting)
- [已知限制 / Limitations](#已知限制--limitations)
- [运维 / Operations](docs/OPERATIONS.md)
- [License](#license)

## 架构 / Architecture

```
Browser ──► Cloudflare Pages (_worker.js, Advanced Mode)
              ├─ R2 bucket  (image bytes + thumbnails)
              └─ D1 database (metadata, passphrase/token hashes)
```

前端原生 JavaScript/CSS 无框架；后端由 `src/` 8 个模块经
`node build.mjs` 拼接为单文件 `_worker.js`。表结构首次访问自动创建。
Vanilla JS/CSS frontend; the backend is the 8 modules in `src/`
concatenated by `node build.mjs` into a single `_worker.js`.
Tables auto-create on first visit.

## 功能 / Features

- **口令门 / Passphrase gate**：首次访问设置口令（≥6 位），PBKDF2-SHA256 10 万轮加盐存 D1，服务端校验；HttpOnly+Secure 30 天会话 Cookie；连续失败 10 次锁定 10 分钟。未登录的上传/列表/删除接口一律 401。
- **上传 / Upload**：拖拽、粘贴（Ctrl+V）、点选，多文件批量，逐张进度与失败重试。
- **智能压缩 / Smart compression**：长边 >2560 或 >2MB 时浏览器端缩到长边 2560 转 WebP（质量 0.82），重编码剥离 EXIF；GIF 不压保动画；服务端校验类型白名单（png/jpg/gif/webp/avif/bmp，无 svg）、单张 ≤20MB、随机 32 位十六进制文件名。
- **缩略图 / Thumbnails**：上传时生成长边 320px WebP 存 `thumb/`，列表只加载小图。
- **图库 / Gallery**：响应式网格（桌面四列/平板三列/手机两列）、每页 12 张、服务端搜索、直链/Markdown/HTML/BBCode 四种复制格式。
- **回收站 / Trash**：软删除保留 30 天，可找回或彻底删除，到期自动清理。
- **API 令牌 / API tokens**：程序化上传令牌，upload/list/delete 三档权限、可选过期、只存盐+哈希、明文只显示一次。
- **备份导出 / Export**：登录后导出 JSON/CSV 图片清单与直链（不含口令/令牌哈希）。
- **测试 / Tests**：`node --test test/core.test.mjs`，本地 mock D1/R2。

## 部署 / Deployment

前置：一个 Cloudflare 账号。以下 `<...>` 均为占位符，替换成你自己的值；仓库里不含任何真实域名、账号或密钥。

Prerequisites: a Cloudflare account. Replace every `<...>` placeholder with your own values; this repo contains no real domains, accounts, or secrets.

1. **建 R2 存储桶 / Create an R2 bucket**：Cloudflare 控制台 → R2 → 创建存储桶，名字如 `<your-bucket>`。
2. **建 D1 数据库 / Create a D1 database**：控制台 → Workers & Pages → D1 → 创建数据库，名字如 `<your-database>`。表结构由程序首次访问时自动创建，无需手动建表。
3. **建 Pages 项目 / Create a Pages project**：Workers & Pages → 创建 → Pages → 连接你的 Git 仓库（或 Direct Upload）。生产分支 `main`。
4. **构建设置 / Build settings**：
   - 构建命令 / Build command: `mkdir -p assets && cp assets-opt/*.webp assets/`
   - 构建输出目录 / Build output directory: `/`（仓库根目录，`_worker.js` 在根目录走 Advanced Mode）
   - 改 `src/` 后先本地跑 `node build.mjs` 重新生成 `_worker.js` 再推送。
5. **绑定 / Bindings**（Pages 项目 → Settings → Bindings，production 与 preview 都要绑）：
   - R2 bucket：变量名 `img_r2` → `<your-bucket>`
   - D1 database：变量名 `img_d1` → `<your-database>`
   - 注意：仓库根目录不要放 `wrangler.toml`，它会成为绑定配置的事实来源，可能顶掉控制台里绑好的 R2/D1。
6. **自定义域名（可选）/ Custom domain (optional)**：Pages 项目 → Custom domains → 添加 `<your-domain>` 并按提示配 DNS。
7. **首次访问 / First visit**：打开站点，设置你的口令（至少 6 位，建议用记得住的长口令）。之后凭口令登录。

## 配置 / Configuration

| 绑定/设置 Binding | 说明 Description |
|---|---|
| R2 bucket `img_r2` | 图片与缩略图存储 / image + thumbnail storage |
| D1 database `img_d1` | 元数据、口令与令牌哈希 / metadata, passphrase & token hashes |
| Build command | `mkdir -p assets && cp assets-opt/*.webp assets/` |
| Build output | `/`（仓库根目录 / repo root） |

口令首次访问时设置（≥6 位），只以盐+哈希存 D1；API 令牌在管理视图
生成，明文只显示一次。仓库根目录不要放 `wrangler.toml`，以免顶掉
控制台绑定。Passphrase is set on first visit and stored only as a
salted hash; API tokens are created in the admin view and shown once.
Do not add `wrangler.toml` at the repo root; it can override console
bindings.

## API

在管理视图生成令牌后（名称要能区分用途，如 `my-blog`）：

```bash
# 上传 / Upload (returns JSON with the direct URL)
curl -X POST https://<your-domain>/api/upload \
  -H "Authorization: Bearer <your-token>" \
  -F "file=@photo.png"

# 列表 / List (12 per page; supports page / q)
curl "https://<your-domain>/api/list?page=1" \
  -H "X-API-Key: <your-token>"
```

直链格式 / Direct URL: `https://<your-domain>/i/img/<32-hex-random>.<ext>`，公开可访问、不可猜。单张最大 20MB。

## 安全说明 / Security

- 仓库不含任何密钥、令牌、口令；口令与令牌只以盐+哈希存 D1，服务端校验。
- 不开放公开上传：所有写接口与列表接口未登录返回 401；原图直链为随机不可猜文件名，软删除后直链停用（404）。
- 上传服务端校验类型与大小；图片响应带 `nosniff` 与 CSP sandbox；网页上传重编码剥离 EXIF（GIF 除外）；API 上传原图保真、不剥离。
- 请勿把真实口令、令牌、Cloudflare API Token 提交进仓库；部署凭据只放在 Cloudflare 控制台与本地环境里。

No secrets in this repo: passphrases and tokens are stored only as salted hashes in D1 and verified server-side. Write/list endpoints return 401 when unauthenticated. Direct URLs use unguessable random names and stop working after soft-delete. Never commit real credentials.

## 故障排查 / Troubleshooting

- **部署后打开是空白/404**：确认构建输出目录为 `/`、`_worker.js`
  在仓库根目录，R2/D1 绑定在 production 与 preview 都已绑。
  Blank page/404: check output directory `/`, root `_worker.js`,
  and bindings on both production and preview.
- **上传返回 401**：未登录或令牌权限不足（upload/list/delete 分级）；
  重新登录或换对应权限令牌。401 on upload: log in again or use a
  token with the right scope.
- **改了 src/ 没生效**：先本地 `node build.mjs` 重新生成
  `_worker.js` 再推送；`node build.mjs --check` 可校验一致性。
  Source change not live: rebuild `_worker.js` before pushing.
- **直链打不开**：图片可能已软删除进回收站（直链停用 404），
  恢复或重新上传。Dead direct URL: the image may be soft-deleted.

## 已知限制 / Limitations

- 智能压缩始终默认开启，无保留原图入口（网页上传）；大图长边压到 2560。
- 回收站到期清理在打开图库时顺带执行，无人访问时不清理。
- 单人自用设计：只有一个口令、一个站长，不支持多用户。

## License

MIT © 2026 GingSoek — see [LICENSE](LICENSE).
