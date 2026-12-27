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
