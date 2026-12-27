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

