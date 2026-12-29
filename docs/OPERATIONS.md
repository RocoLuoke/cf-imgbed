# Operations Guide / 运维指南

Day-to-day operation of a cf-imgbed deployment.
cf-imgbed 部署的日常运维。

## Health checks / 健康检查

- Open the site: the passphrase gate should appear; wrong or missing
  login must not expose the gallery or list API (401).
  打开站点应出现口令门；未登录不得看到图库或列表接口（401）。
- Upload a small test image, open its direct URL, then soft-delete
  it and confirm the direct URL stops working (404).
  上传一张小测试图，打开直链，再软删除并确认直链停用（404）。
- Check Cloudflare Pages deployment status and D1/R2 usage in the
  dashboard after upgrades. 升级后在控制台核对 Pages 部署状态
  与 D1/R2 用量。

## Backup / 备份

- Export the image list (JSON/CSV) from the admin view regularly;
  it contains direct URLs but no passphrase/token hashes.
  定期在管理视图导出图片清单（JSON/CSV），含直链、
  不含口令/令牌哈希。
- R2 objects are the source of truth for image bytes; D1 holds
  metadata. Back up both if the gallery matters.
  图片字节以 R2 为准，元数据在 D1；图库重要时两者都备份。
- Keep your passphrase and API tokens in a password manager,
  never in the repo. 口令与令牌放密码管理器，绝不进仓库。

## Upgrades / 升级

1. Pull the new version, run `node build.mjs --check` and
   `node --test test/core.test.mjs` locally.
   拉取新版，本地跑构建校验与测试。
2. Deploy, then re-run the health checks above, including
   unauthenticated blocking. 部署后重跑健康检查，含未登录拦截。
3. Confirm existing images, passphrase and tokens still work
   before announcing the upgrade done.
   确认已有图片、口令、令牌都正常再宣布升级完成。

## Cost guardrails / 费用护栏

- Designed for Cloudflare free tiers; watch R2 storage and
  Class A/B operations plus D1 rows read/written.
  按 Cloudflare 免费额度设计；留意 R2 存储与操作次数、
  D1 读写行数。
- Set Cloudflare usage alerts; the app itself does not cap billing.
  设置 Cloudflare 用量告警；应用本身不封顶账单。
