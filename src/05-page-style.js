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
