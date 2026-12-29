# Security Policy / 安全政策

## Reporting a vulnerability / 报告漏洞

Please do not open a public issue for security problems.
安全问题请不要开公开 Issue。

Use GitHub's private vulnerability reporting for this repository
(Security tab → Report a vulnerability) if available; otherwise
contact the maintainer through their GitHub profile without
including exploit details in public.
请优先使用本仓库 GitHub 私下漏洞报告（Security 页签 →
Report a vulnerability）；不可用时通过维护者 GitHub 主页联系，
不要在公开渠道贴利用细节。

Include: affected version/commit, impact, and minimal reproduction
with placeholders only. We aim to acknowledge within a few days.
请附：受影响版本/提交、影响范围、用占位符写的最小复现。
我们会尽量在数天内确认收到。

## Security baseline / 安全基线

- Passphrase and API tokens are stored only as salted hashes in D1
  and verified server-side; write/list endpoints return 401 when
  unauthenticated. 口令与 API 令牌只以盐+哈希存 D1、服务端校验；
  未登录的写/列表接口一律 401。
- Uploads are type-allowlisted and size-capped server-side; image
  responses carry `nosniff` and a CSP sandbox; web uploads are
  re-encoded to strip EXIF (GIF excepted).
  上传服务端校验类型白名单与大小；图片响应带 `nosniff` 与
  CSP sandbox；网页上传重编码剥离 EXIF（GIF 除外）。
- Direct URLs use unguessable random filenames and stop working
  after soft-delete. 直链为随机不可猜文件名，软删除后停用。

- Never commit real passphrases, tokens, or Cloudflare API tokens.
  绝不把真实口令、令牌或 Cloudflare API Token 提交进仓库。
- Use placeholders in docs, issues and screenshots; demo data must
  be fictional. 文档、Issue、截图只用占位符，演示数据必须虚构。
