'use strict';
/* Page coordinates are normalized against the original, rotated PDF.js viewport. */
window.PageEdit = (() => {
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const fullCrop = () => ({x:0,y:0,w:1,h:1});
  function crop(item) {return item.edits?.crop || fullCrop();}
  function normalizeCrop(value) {
    const x=clamp(Number(value.x)||0,0,.97),y=clamp(Number(value.y)||0,0,.97);
    return {x,y,w:clamp(Number(value.w)||.03,.03,1-x),h:clamp(Number(value.h)||.03,.03,1-y)};
  }
  function orientation(item) {return {rotation:0,flipX:false,flipY:false,...item.orientation};}
  function dimensions(item) {const c=crop(item),o=orientation(item),swap=o.rotation%180!==0;return {width:(swap?item.height*c.h:item.width*c.w),height:(swap?item.width*c.w:item.height*c.h)};}
  function orientCanvas(base,item) {
    const o=orientation(item);if (!o.rotation&&!o.flipX&&!o.flipY) return base;
    const canvas=document.createElement('canvas'),swap=o.rotation%180!==0;
    canvas.width=swap?base.height:base.width;canvas.height=swap?base.width:base.height;
    try {const ctx=canvas.getContext('2d');ctx.translate(canvas.width/2,canvas.height/2);ctx.scale(o.flipX?-1:1,o.flipY?-1:1);ctx.rotate(o.rotation*Math.PI/180);ctx.drawImage(base,-base.width/2,-base.height/2);return canvas;}
    catch(error){canvas.width=canvas.height=1;throw error;}
    finally {base.width=base.height=1;}
  }
  function contentChanged(item) {const c=crop(item);return c.x>.00001||c.y>.00001||c.w<.99999||c.h<.99999||!!item.edits?.overlays?.length;}
  function changed(item) {const o=orientation(item);return contentChanged(item)||!!(o.rotation||o.flipX||o.flipY);}
  function image(url) {return new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('图片无法读取'));im.src=url;});}
  async function render(item, original, width, maxHeight) {
    const c=crop(item),d=dimensions(item),scale=Math.min(width/d.width,maxHeight/d.height),base=await original(item,item.width*scale,item.height*scale);
    if (!contentChanged(item)) return orientCanvas(base,item);
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(base.width*c.w));canvas.height=Math.max(1,Math.round(base.height*c.h));
    try {
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(base,c.x*base.width,c.y*base.height,c.w*base.width,c.h*base.height,0,0,canvas.width,canvas.height);
      for (const overlay of item.edits?.overlays || []) {
        const im=await image(overlay.url);
        ctx.drawImage(im,(overlay.x-c.x)*base.width,(overlay.y-c.y)*base.height,overlay.w*base.width,overlay.h*base.height);
      }
      return orientCanvas(canvas,item);
    } catch(error) {canvas.width=canvas.height=1;throw error;}
    finally {base.width=base.height=1;}
  }
  function pdfGeometry(viewport, rect) {
    const point=(x,y)=>viewport.convertToPdfPoint(x*viewport.width,y*viewport.height);
    const a=point(rect.x,rect.y),b=point(rect.x+rect.w,rect.y+rect.h),bl=point(rect.x,rect.y+rect.h),br=point(rect.x+rect.w,rect.y+rect.h),tl=point(rect.x,rect.y);
    return {x:Math.min(a[0],b[0]),y:Math.min(a[1],b[1]),width:Math.abs(a[0]-b[0]),height:Math.abs(a[1]-b[1]),imageX:bl[0],imageY:bl[1],imageWidth:Math.hypot(br[0]-bl[0],br[1]-bl[1]),imageHeight:Math.hypot(tl[0]-bl[0],tl[1]-bl[1]),angle:Math.atan2(br[1]-bl[1],br[0]-bl[0])*180/Math.PI};
  }
  const $=id=>document.getElementById(id);
  const cloneState=s=>({crop:{...s.crop},overlays:s.overlays.map(o=>({...o})),orientation:{...s.orientation}});
  const originalState=()=>({crop:fullCrop(),overlays:[],orientation:{rotation:0,flipX:false,flipY:false}});
  const snapshot=item=>({crop:{...crop(item)},overlays:(item.edits?.overlays||[]).map(o=>({...o})),orientation:orientation(item)});
  const key=s=>JSON.stringify(s);
  function historyFor(item) {
    if (item.editHistory) return {states:item.editHistory.states.map(cloneState),index:item.editHistory.index};
    const initial=originalState(),current=snapshot(item),states=key(initial)===key(current)?[current]:[initial,current];
    return {states,index:states.length-1};
  }
  function appendHistory(history,state) {
    if (key(history.states[history.index])===key(state)) return;
    history.states=history.states.slice(0,history.index+1);history.states.push(cloneState(state));history.index++;
  }
  function overlayUrls(item) {return new Set([...(item.edits?.overlays||[]),...(item.editHistory?.states||[]).flatMap(s=>s.overlays)].map(o=>o.url));}
  function applyCrop(item,value) {const history=historyFor(item),state=snapshot(item);state.crop={...value};appendHistory(history,state);item.edits={crop:state.crop,overlays:state.overlays};item.editHistory=history;}
  let options,session=null,nextOverlay=0,gesture=null,draggedPage=null,pageDropTarget=null;
  const selected=()=>session?.draft.overlays.find(o=>o.id===session.selectedId);
  const field=(id,n)=>{if (document.activeElement!==$(id)) $(id).value=Math.round(n*1000)/10;};
  function checkpoint(){if(session&&!session.working){const before=key(session.history.states[session.history.index]);appendHistory(session.history,session.draft);if(session.file.entries.length>1&&before!==key(session.draft))renderPages();}}
  function stashCurrent(){if(!session)return;const entry=session.file.entries[session.file.activeIndex];entry.draft=session.draft;entry.history=session.history;}
  function fileChanged(file) {
    if(!file.entries)return false;
    return file.entries.some(entry=>key(entry.draft)!==entry.savedKey||entry.selected!==entry.savedSelected)
      || file.entries.map(entry=>entry.item.id).join()!==file.initialOrder;
  }
  function updateMaterialNavigation() {
    const {files,fileIndex,working}=session;
    $('editor-material-nav').hidden=files.length<2;
    $('editor-material-count').textContent='材料 '+(fileIndex+1)+' / '+files.length;
    $('editor-material-count').setAttribute('aria-label','第 '+(fileIndex+1)+' 份，共 '+files.length+' 份材料');
    $('editor-prev-material').disabled=working||fileIndex===0;
    $('editor-next-material').disabled=working||fileIndex===files.length-1;
  }
  function updatePageNavigation(){
    if(!session)return;
    const {entries}=session.file,multi=entries.length>1,selectedCount=entries.filter(entry=>entry.selected).length;
    $('editor-pages').hidden=!multi;$('page-editor').classList.toggle('has-pages',multi);
    $('editor-pages-count').textContent='已选 '+selectedCount+' / '+entries.length+' 页';
    const selectAll=$('editor-select-all-pages');
    selectAll.checked=selectedCount===entries.length;
    selectAll.indeterminate=selectedCount>0&&selectedCount<entries.length;
    selectAll.disabled=session.working||!multi;
    $('editor-apply-crop-all').disabled=session.working||!multi;
    $('editor-apply-all-row').hidden=!multi;
  }
  function renderPages(){
    if(!session)return;const current=session;stashCurrent();clearPageDrag();current.pageObserver?.disconnect();const list=$('editor-page-list'),scrollTop=list.scrollTop,scrollLeft=list.scrollLeft;list.replaceChildren();
    current.file.entries.forEach((entry,index)=>{
      const tile=document.createElement('div');tile.className='editor-page-tile'+(index===current.file.activeIndex?' active':'')+(!entry.selected?' excluded':'');
      tile.dataset.pageIndex=index;
      const check=document.createElement('input');check.type='checkbox';check.checked=entry.selected;check.disabled=current.working;check.setAttribute('aria-label','导出第 '+entry.item.page+' 页');check.onchange=()=>{setPageSelected(entry,tile,check.checked);updateHistoryControls();updatePageNavigation();};
      const grip=document.createElement('span');grip.className='editor-page-grip';grip.append(UIIcons.svg('grip'));
      grip.draggable=!current.working;grip.title='拖动调整页序';grip.setAttribute('aria-hidden','true');
      grip.ondragstart=event=>{
        if(session!==current||current.working){event.preventDefault();return;}
        clearPageDrag();
        event.dataTransfer.effectAllowed='move';
        event.dataTransfer.setData('application/x-material-page',entry.item.id);
        event.dataTransfer.setDragImage(tile,tile.offsetWidth/2,20);
        draggedPage=tile;
        tile.classList.add('dragging');
      };
      grip.ondragend=clearPageDrag;
      const choose=document.createElement('button');choose.type='button';choose.className='editor-page-pick';choose.dataset.entryId=entry.item.id;choose.setAttribute('aria-label','编辑第 '+entry.item.page+' 页');choose.setAttribute('aria-current',String(index===current.file.activeIndex));choose.disabled=current.working;
      if(current.file.entries.length>1){
        choose.title='Alt + ↑ / ↓ 调整页序';
        choose.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
        choose.onkeydown=event=>{
          if(!event.altKey||event.ctrlKey||event.metaKey||!['ArrowUp','ArrowDown'].includes(event.key))return;
          event.preventDefault();
          const to=index+(event.key==='ArrowUp'?-1:1);
          if(reorderPages(index,to))list.children[to].querySelector('.editor-page-pick').focus();
        };
      }
      const stamp=key(entry.draft),cached=current.navUrls.get(entry.item.id);
      if(cached&&cached.key===stamp){const im=new Image();im.src=cached.url;im.alt='第 '+entry.item.page+' 页';choose.append(im);}else choose.append(UIIcons.svg('file'));
      choose.append(Object.assign(document.createElement('span'),{textContent:'第 '+entry.item.page+' 页'}));choose.onclick=()=>switchPage(index);
      tile.append(check,grip,choose);list.append(tile);
    });updatePageNavigation();list.scrollTop=scrollTop;list.scrollLeft=scrollLeft;
    const active=list.querySelector('[aria-current="true"]');if(active&&current.file.entries.length>1){const a=active.getBoundingClientRect(),r=list.getBoundingClientRect();if(a.top<r.top)list.scrollTop-=r.top-a.top;else if(a.bottom>r.bottom)list.scrollTop+=a.bottom-r.bottom;if(a.left<r.left)list.scrollLeft-=r.left-a.left;else if(a.right>r.right)list.scrollLeft+=a.right-r.right;}
    if(current.file.entries.length<2)return;
    const file=current.file,observer=new IntersectionObserver(entries=>{
      if(session!==current||current.pageObserver!==observer)return;
      for(const target of entries){if(!target.isIntersecting)continue;observer.unobserve(target.target);const entry=file.entries.find(e=>e.item.id===target.target.dataset.entryId);if(!entry)continue;
        const stamp=key(entry.draft),cached=current.navUrls.get(entry.item.id);if(cached?.key===stamp)continue;
        current.navChain=current.navChain.then(async()=>{if(session!==current||current.file!==file||key(entry.draft)!==stamp)return;let canvas;try{
          const virtual={...entry.item,edits:entry.draft,orientation:entry.draft.orientation};canvas=await render(virtual,options.renderOriginal,100,130);const blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg',.65));
          if(!blob||session!==current||current.file!==file||key(entry.draft)!==stamp)return;
          const old=current.navUrls.get(entry.item.id);if(old)URL.revokeObjectURL(old.url);const url=URL.createObjectURL(blob);current.navUrls.set(entry.item.id,{key:stamp,url});
          const node=$('editor-page-list').querySelector('[data-entry-id="'+entry.item.id+'"]');if(node){node.querySelectorAll('svg,img').forEach(n=>n.remove());const im=new Image();im.src=url;im.alt='第 '+entry.item.page+' 页';node.prepend(im);}
        }catch{}finally{if(canvas)canvas.width=canvas.height=1;}});
      }
    },{root:$('editor-page-list'),rootMargin:'120px'});
    current.pageObserver=observer;list.querySelectorAll('.editor-page-pick').forEach(n=>observer.observe(n));
  }
  async function loadActivePage(){
    if(!session)return;const current=session,serial=++current.generation;current.previewFailed=false;setWorking(true);$('editor-base').removeAttribute('src');$('editor-message').textContent='正在加载…';$('editor-overlays').replaceChildren();
    if(current.backgroundUrl)URL.revokeObjectURL(current.backgroundUrl);
    current.backgroundUrl=null;
    fitStage();
    const host=$('editor-stage-scroll');host.scrollLeft=host.scrollTop=0;
    renderPages();
    let canvas;
    try{
      await options.waitThumbnails();if(session!==current||serial!==current.generation)return;
      const originalUrl=options.originalImageUrl?.(current.item);
      if(originalUrl){
        $('editor-base').src=originalUrl;
      }else{
        // 为放大阅读保留 PDF 小字细节，画布大小仍受渲染上限约束。
        canvas=await options.renderOriginal(current.item,Math.min(2600,current.item.width*4),3600);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        if(session!==current||serial!==current.generation)return;
        if(!blob)throw new Error('无法加载预览');
        current.backgroundUrl=URL.createObjectURL(blob);
        $('editor-base').src=current.backgroundUrl;
      }
      $('editor-message').textContent='';setWorking(false);paint();renderPages();
    }catch(error){if(session===current&&serial===current.generation){$('editor-message').textContent=error.message;current.previewFailed=true;setWorking(false);}}
    finally{if(canvas)canvas.width=canvas.height=1;}
  }
  function activatePage(index) {
    const entry=session.file.entries[index];
    session.file.activeIndex=index;
    session.item=entry.item;
    session.draft=entry.draft;
    session.history=entry.history;
    session.selectedId=null;
    session.previewScale=1;
    session.previewFit='page';
    gesture=null;
    $('editor-page-name').textContent=entry.item.fileName;
    $('editor-page-name').title=entry.item.fileName;
    $('editor-page-position').textContent=entry.item.page?'第 '+entry.item.page+' 页':'预览';
    $('editor-pdf-note').hidden=entry.item.kind!=='pdf';
  }
  async function switchPage(index){
    if(!session||session.working||index===session.file.activeIndex)return;
    checkpoint();
    stashCurrent();
    activatePage(index);
    await loadActivePage();
  }
  async function switchFile(delta) {
    if(!session||session.working)return;
    const current=session,index=current.fileIndex+delta;
    if(index<0||index>=current.files.length)return;
    const nav=$('editor-material-nav'),focused=document.activeElement;
    if(document.activeElement?.matches('#page-editor input'))document.activeElement.blur();
    checkpoint();
    stashCurrent();
    // 页面缩略图仅为当前文件保留，文件草稿与独立撤销历史留在本次编辑中。
    clearPageThumbnails(current);
    current.fileIndex=index;
    activateFile();
    await loadActivePage();
    if(session===current&&nav.contains(focused)&&document.activeElement===document.body){
      const target=focused.disabled?nav.querySelector('button:enabled'):focused;
      target?.focus();
    }
  }
  function setPageSelected(entry,tile,selected) {
    entry.selected=selected;
    tile.querySelector('input').checked=selected;
    tile.classList.toggle('excluded',!selected);
  }
  function showPageDropTarget(target) {
    if(pageDropTarget===target)return;
    if(pageDropTarget)delete pageDropTarget.dataset.dropSide;
    pageDropTarget=target;
    if(target)target.dataset.dropSide=Number(target.dataset.pageIndex)>Number(draggedPage.dataset.pageIndex)?'after':'before';
  }
  function clearPageDrag() {
    showPageDropTarget(null);
    draggedPage?.classList.remove('dragging');
    draggedPage=null;
  }
  function reorderPages(from,to) {
    if(!session||session.working||from===to)return;
    const file=session.file;
    if(!file.entries[from]||!file.entries[to])return;
    checkpoint();
    stashCurrent();
    const [entry]=file.entries.splice(from,1);
    file.entries.splice(to,0,entry);
    // 拖动任意页时，保持正在编辑的页面和草稿。
    file.activeIndex=file.entries.findIndex(page=>page.item===session.item);
    renderPages();
    updateHistoryControls();
    return true;
  }
  function copyCropToPages(){
    if(!session||session.working)return;checkpoint();stashCurrent();for(const entry of session.file.entries){if(entry.item===session.item)continue;entry.draft.crop={...session.draft.crop};appendHistory(entry.history,entry.draft);}
    renderPages();updateHistoryControls();
  }
  function updateHistoryControls() {
    if (!session) return;stashCurrent();const h=session.history;
    $('editor-undo').disabled=session.working||h.index===0;
    $('editor-redo').disabled=session.working||h.index===h.states.length-1;
    $('editor-reset-page').disabled=session.working||key(session.draft)===key(originalState());
    const dirty=session.files.filter(fileChanged).length;
    $('editor-change-status').textContent=dirty>1?dirty+' 份材料有未保存的修改':(dirty?'有未保存的修改':'未修改');
    $('editor-change-status').classList.toggle('has-changes',dirty>0);
    if(session.commitMode==='materials'){
      $('editor-save').disabled=session.working||!dirty;
      $('editor-close').textContent=dirty?'放弃修改':'返回材料';
    }else{
      $('editor-save').disabled=session.working||session.previewFailed;
      $('editor-close').textContent='取消';
    }
  }
  function setWorking(value) {
    if (!session) return;session.working=value;
    $('page-editor').setAttribute('aria-busy',String(value));
    $('page-editor').querySelectorAll('button,input').forEach(el=>{if(el.id!=='editor-close')el.disabled=value;});
    $('editor-stage').classList.toggle('working',value);updateHistoryControls();updatePageNavigation();updateMaterialNavigation();
  }
  function mutate(action) {if(!session||session.working)return;checkpoint();action();checkpoint();paint();}
  function travel(delta) {
    if(!session||session.working)return;if(document.activeElement?.matches('#page-editor input'))document.activeElement.blur();checkpoint();const h=session.history,next=h.index+delta;
    if(next<0||next>=h.states.length)return;h.index=next;session.draft=cloneState(h.states[next]);session.selectedId=null;paint();renderPages();
  }
  function rotate(action) {mutate(()=>{const o=session.draft.orientation;
    if(action==='left'||action==='right'){o.rotation=(o.rotation+(action==='left'?270:90))%360;[o.flipX,o.flipY]=[o.flipY,o.flipX];}
    else if(action==='horizontal')o.flipX=!o.flipX;else if(action==='vertical')o.flipY=!o.flipY;else session.draft.orientation=originalState().orientation;
  });}
  function setMode(mode) {
    if(!session)return;checkpoint();session.mode=mode;
    for(const name of ['crop','image','direction']) {
      $('editor-'+name+'-mode').classList.toggle('active',mode===name);
      $('editor-'+name+'-mode').setAttribute('aria-selected',String(mode===name));$('editor-'+name+'-mode').tabIndex=mode===name?0:-1;
      $('editor-'+name+'-panel').hidden=mode!==name;
    }
    $('editor-stage').classList.toggle('image-mode',mode==='image');$('editor-stage').classList.toggle('direction-mode',mode==='direction');
    $('editor-instruction').textContent={crop:'拖动框选保留范围，拖动四角调整。',image:'添加图片后，拖动定位，拖动角点缩放。',direction:'旋转或翻转当前材料，裁剪与贴图随之调整。'}[mode];paint();
  }
  function fitStage() {
    if(!session)return;
    const host=$('editor-stage-scroll'),o=session.draft.orientation,swap=o.rotation%180!==0;
    const iw=session.item.width,ih=session.item.height,dw=swap?ih:iw,dh=swap?iw:ih;
    const inset=2*(parseFloat(getComputedStyle($('editor-stage-content')).paddingLeft)||0);
    const widthScale=Math.max(1,host.clientWidth-inset)/dw;
    const fitScale=Math.min(widthScale,Math.max(1,host.clientHeight-inset)/dh);
    const widthZoom=Math.min(widthScale,16000/dh)/fitScale;
    session.maxPreviewScale=Math.max(4,widthZoom);
    if(session.previewFit==='width')session.previewScale=widthZoom;
    const scale=fitScale*session.previewScale;
    const stage=$('editor-stage'),frame=$('editor-stage-frame');
    Object.assign(frame.style,{width:dw*scale+'px',height:dh*scale+'px'});
    Object.assign(stage.style,{width:iw*scale+'px',height:ih*scale+'px',transform:'translate(-50%,-50%) scale('+(o.flipX?-1:1)+','+(o.flipY?-1:1)+') rotate('+o.rotation+'deg)'});
    $('editor-zoom-level').textContent=Math.round(session.previewScale*100)+'%';
    $('editor-zoom-out').disabled=session.working||session.previewScale<=.5;
    $('editor-zoom-in').disabled=session.working||session.previewScale>=session.maxPreviewScale;
    for(const fit of ['page','width'])$('editor-fit-'+fit).setAttribute('aria-pressed',String(session.previewFit===fit));
  }
  function zoomPreview(delta) {
    if(!session||session.working||gesture)return;
    const host=$('editor-stage-scroll'),frame=$('editor-stage-frame'),viewport=host.getBoundingClientRect();
    const x=viewport.left+host.clientWidth/2,y=viewport.top+host.clientHeight/2;
    const before=frame.getBoundingClientRect();
    const anchorX=clamp((x-before.left)/Math.max(1,before.width),0,1);
    const anchorY=clamp((y-before.top)/Math.max(1,before.height),0,1);
    session.previewFit=null;
    session.previewScale=clamp(session.previewScale+delta,.5,session.maxPreviewScale);
    fitStage();
    // 缩放时保持视口中心对应的材料位置，滚动到边缘时由浏览器限制范围。
    const after=frame.getBoundingClientRect();
    host.scrollLeft+=after.left+after.width*anchorX-x;
    host.scrollTop+=after.top+after.height*anchorY-y;
  }
  function setPreviewFit(fit) {
    if(!session||session.working||gesture)return;
    session.previewFit=fit;
    session.previewScale=1;
    fitStage();
    const host=$('editor-stage-scroll');host.scrollLeft=host.scrollTop=0;
  }
  function paint() {
    if(!session)return;fitStage();const c=session.draft.crop,box=$('editor-crop-box');
    Object.assign(box.style,{left:c.x*100+'%',top:c.y*100+'%',width:c.w*100+'%',height:c.h*100+'%'});
    for(const k of ['x','y','w','h'])field('crop-'+k,c[k]);
    $('editor-overlays').replaceChildren();$('editor-image-list').replaceChildren();
    session.draft.overlays.forEach((overlay,index)=>{
      const frame=document.createElement('div');frame.className='editor-overlay'+(session.selectedId===overlay.id?' selected':'');frame.dataset.overlay=overlay.id;frame.tabIndex=session.mode==='image'?0:-1;frame.setAttribute('role','button');frame.setAttribute('aria-label','贴图 '+(index+1)+' '+overlay.name);
      Object.assign(frame.style,{left:overlay.x*100+'%',top:overlay.y*100+'%',width:overlay.w*100+'%',height:overlay.h*100+'%'});
      const im=new Image();im.src=overlay.url;im.alt=overlay.name;im.draggable=false;frame.append(im);
      const handle=document.createElement('span');handle.className='image-resize';handle.dataset.resize=overlay.id;frame.append(handle);$('editor-overlays').append(frame);
      const choose=document.createElement('button');choose.className='editor-image-choice'+(session.selectedId===overlay.id?' active':'');choose.textContent=(index+1)+'. '+overlay.name;choose.setAttribute('aria-label','选择贴图 '+(index+1)+' '+overlay.name);choose.disabled=session.working;
      choose.onclick=()=>{session.selectedId=overlay.id;setMode('image');};$('editor-image-list').append(choose);
    });
    const overlay=selected();$('editor-image-controls').hidden=!overlay;
    if(overlay){field('image-x',overlay.x);field('image-y',overlay.y);field('image-w',overlay.w);}
    if(!session.draft.overlays.length)$('editor-image-list').textContent='尚未添加贴图';
    const o=session.draft.orientation;
    $('editor-flip-horizontal').setAttribute('aria-pressed',String(o.flipX));$('editor-flip-vertical').setAttribute('aria-pressed',String(o.flipY));
    $('editor-direction-status').textContent='旋转 '+o.rotation+'°'+(o.flipX?' · 水平翻转':'')+(o.flipY?' · 垂直翻转':'');
    updateHistoryControls();
  }
  function clearPageThumbnails(current) {
    clearPageDrag();
    current.pageObserver?.disconnect();
    current.pageObserver=null;
    for(const cached of current.navUrls.values())URL.revokeObjectURL(cached.url);
    current.navUrls.clear();
    const list=$('editor-page-list');
    list.replaceChildren();
    list.scrollTop=list.scrollLeft=0;
  }
  function close(save=false){
    if(!session)return;stashCurrent();const old=session;session=null;gesture=null;
    const retained=new Set(save?old.files.flatMap(file=>(file.entries||[]).flatMap(e=>e.history.states.flatMap(s=>s.overlays.map(o=>o.url)))):[]);
    for(const url of old.createdUrls)if(!retained.has(url))URL.revokeObjectURL(url);
    if(old.backgroundUrl)URL.revokeObjectURL(old.backgroundUrl);
    clearPageThumbnails(old);
    $('editor-base').removeAttribute('src');$('editor-overlays').replaceChildren();if($('page-editor').open)$('page-editor').close();options.onBusy(false);
    document.getElementById(old.item.sourceId||old.item.id)?.querySelector('.item-edit-button')?.focus();
  }
  function activateFile() {
    const file=session.file=session.files[session.fileIndex];
    if(!file.entries){
      file.entries=file.members.map(item=>{
        const draft=snapshot(item),history=historyFor(item),selected=item.selected!==false;
        return {item,draft,history,selected,savedSelected:selected,savedKey:key(draft),initialStates:history.states,initialIndex:history.index};
      });
      file.initialOrder=file.entries.map(entry=>entry.item.id).join();
    }
    activatePage(file.activeIndex);
  }
  async function openEditor(files,fileIndex,commitMode){
    if(session||!files[fileIndex]?.members.length)return;
    options.onBusy(true);
    session={files,fileIndex,commitMode,mode:'crop',working:true,createdUrls:new Set(),backgroundUrl:null,navUrls:new Map(),navChain:Promise.resolve(),generation:0};
    activateFile();
    $('editor-base').alt='材料内容';$('page-editor').showModal();setWorking(true);setMode('crop');await loadActivePage();
  }
  function open(item,fileItems){
    const members=fileItems||[item];
    return openEditor([{members,activeIndex:Math.max(0,members.indexOf(item))}],0,fileItems?'file':'page');
  }
  function openFiles(groups,fileIndex){
    const files=groups.map(members=>({members,activeIndex:Math.max(0,members.findIndex(item=>item.selected!==false))}));
    return openEditor(files,fileIndex,'materials');
  }
  async function addImages(files) {
    if(!session||session.working)return;checkpoint();const current=session;setWorking(true);const errors=[];
    for(const file of files){if(session!==current)break;let inputUrl,canvas;
      try{
        if(!/\.(png|jpe?g)$/i.test(file.name))throw new Error('仅支持 PNG、JPG、JPEG');if(file.size>50*1024*1024)throw new Error('超过单张 50MB 限制');
        inputUrl=URL.createObjectURL(file);const im=await image(inputUrl),scale=Math.min(1,2400/Math.max(im.naturalWidth,im.naturalHeight),Math.sqrt(8000000/(im.naturalWidth*im.naturalHeight)));
        canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(im.naturalWidth*scale));canvas.height=Math.max(1,Math.round(im.naturalHeight*scale));canvas.getContext('2d').drawImage(im,0,0,canvas.width,canvas.height);
        const type=/\.png$/i.test(file.name)?'image/png':'image/jpeg',blob=await new Promise(resolve=>canvas.toBlob(resolve,type,.94));if(session!==current)break;if(!blob)throw new Error('图片编码失败');
        const url=URL.createObjectURL(blob);current.createdUrls.add(url);const c=current.draft.crop,ratio=canvas.height/canvas.width*current.item.width/current.item.height,w=Math.min(c.w*.28,c.h*.35/ratio),h=w*ratio;
        const overlay={id:'overlay-'+(++nextOverlay),name:file.name,blob,url,x:c.x+c.w-w-c.w*.04,y:c.y+c.h*.04,w,h};current.draft.overlays.push(overlay);current.selectedId=overlay.id;
      }catch(error){errors.push(file.name+'：'+error.message);}finally{if(inputUrl)URL.revokeObjectURL(inputUrl);if(canvas)canvas.width=canvas.height=1;}
    }
    if(session===current){setWorking(false);checkpoint();setMode('image');$('editor-message').textContent=errors.join('\n');}
  }
  function point(event) {
    const rect=$('editor-stage-frame').getBoundingClientRect(),stage=$('editor-stage'),o=session.draft.orientation;
    const dx=(event.clientX-rect.left-rect.width/2)*(o.flipX?-1:1),dy=(event.clientY-rect.top-rect.height/2)*(o.flipY?-1:1),a=o.rotation*Math.PI/180;
    return {x:clamp((dx*Math.cos(a)+dy*Math.sin(a))/stage.offsetWidth+.5,0,1),y:clamp((-dx*Math.sin(a)+dy*Math.cos(a))/stage.offsetHeight+.5,0,1)};
  }
  function pointerDown(event) {
    if(!session||session.working||event.button!==0||session.mode==='direction')return;checkpoint();
    const p=point(event),overlayNode=event.target.closest('[data-overlay]'),corner=event.target.dataset.corner;
    if(session.mode==='image'){
      if(!overlayNode){session.selectedId=null;paint();return;}session.selectedId=overlayNode.dataset.overlay;gesture={type:event.target.dataset.resize?'resize-image':'move-image',start:p,original:{...selected()}};
    }else{const c=session.draft.crop,isFull=c.x<.00001&&c.y<.00001&&c.w>.99999&&c.h>.99999;gesture={type:corner?'crop-'+corner:(!isFull&&event.target.closest('#editor-crop-box')?'move-crop':'new-crop'),start:p,original:{...c}};}
    event.preventDefault();$('editor-stage').setPointerCapture(event.pointerId);paint();
  }
  function pointerMove(event) {
    if(!session||!gesture)return;const p=point(event),g=gesture,o=g.original,dx=p.x-g.start.x,dy=p.y-g.start.y;
    if(g.type==='move-image'){const im=selected();im.x=clamp(o.x+dx,0,1-o.w);im.y=clamp(o.y+dy,0,1-o.h);}
    else if(g.type==='resize-image'){const im=selected(),ratio=o.h/o.w,max=Math.min(1-o.x,(1-o.y)/ratio);im.w=clamp(Math.max(p.x-o.x,(p.y-o.y)/ratio),Math.min(.01,max),max);im.h=im.w*ratio;}
    else if(g.type==='move-crop')session.draft.crop={...o,x:clamp(o.x+dx,0,1-o.w),y:clamp(o.y+dy,0,1-o.h)};
    else if(g.type==='new-crop')session.draft.crop=normalizeCrop({x:Math.min(p.x,g.start.x),y:Math.min(p.y,g.start.y),w:Math.abs(dx),h:Math.abs(dy)});
    else{let left=o.x,right=o.x+o.w,top=o.y,bottom=o.y+o.h;if(g.type.includes('w'))left=clamp(p.x,0,right-.03);if(g.type.includes('e'))right=clamp(p.x,left+.03,1);if(g.type.includes('n'))top=clamp(p.y,0,bottom-.03);if(g.type.includes('s'))bottom=clamp(p.y,top+.03,1);session.draft.crop={x:left,y:top,w:right-left,h:bottom-top};}
    paint();
  }
  function removeSelected(){mutate(()=>{session.draft.overlays=session.draft.overlays.filter(o=>o.id!==session.selectedId);session.selectedId=null;});}
  function init(config) {
    options=config;new ResizeObserver(()=>fitStage()).observe($('editor-stage-scroll'));
    $('editor-close').onclick=()=>close();$('page-editor').oncancel=e=>{e.preventDefault();close();};$('page-editor').onclose=()=>{if(session&&!$('page-editor').open)close();};
    for(const name of ['crop','image','direction']){$('editor-'+name+'-mode').onclick=()=>setMode(name);$('editor-'+name+'-mode').onkeydown=e=>{const names=['crop','image','direction'];if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const index=names.indexOf(name),next=e.key==='Home'?0:e.key==='End'?2:(index+(e.key==='ArrowRight'?1:2))%3;setMode(names[next]);$('editor-'+names[next]+'-mode').focus();}};}
    $('editor-undo').onclick=()=>travel(-1);$('editor-redo').onclick=()=>travel(1);
    $('editor-reset-crop').onclick=()=>mutate(()=>{session.draft.crop=fullCrop();});
    $('editor-reset-page').onclick=()=>mutate(()=>{session.draft=originalState();session.selectedId=null;});
    for(const [id,action] of [['editor-rotate-left','left'],['editor-rotate-right','right'],['editor-flip-horizontal','horizontal'],['editor-flip-vertical','vertical'],['editor-reset-direction','reset']])$(id).onclick=()=>rotate(action);
    $('editor-add-image').onclick=()=>$('editor-image-file').click();$('editor-image-file').onchange=e=>{const files=Array.from(e.target.files);e.target.value='';addImages(files);};$('editor-delete-image').onclick=removeSelected;
    for(const k of ['x','y','w','h'])$('crop-'+k).oninput=()=>{if(!session||session.working)return;const values=Object.fromEntries(['x','y','w','h'].map(k=>[k,$('crop-'+k).valueAsNumber/100]));if(Object.values(values).every(Number.isFinite)){session.draft.crop=normalizeCrop(values);paint();}};
    for(const k of ['x','y','w'])$('image-'+k).oninput=()=>{const im=selected();if(!im||session.working)return;const value=$('image-'+k).valueAsNumber/100;if(!Number.isFinite(value))return;if(k==='w'){const ratio=im.h/im.w,max=Math.min(1-im.x,(1-im.y)/ratio);im.w=clamp(value,Math.min(.01,max),max);im.h=im.w*ratio;}else im[k]=clamp(value,0,1-im[k==='x'?'w':'h']);paint();};
    for(const id of ['crop-x','crop-y','crop-w','crop-h','image-x','image-y','image-w']){$(id).onchange=()=>{checkpoint();updateHistoryControls();};$(id).onblur=()=>{checkpoint();paint();};}
    $('editor-save').onclick=()=>{if(!session||session.working)return;session.draft.crop=normalizeCrop(session.draft.crop);checkpoint();stashCurrent();
      const commitEntries=entries=>entries.map(({item,draft,history,selected})=>({item,draft:cloneState(draft),history,selected}));
      if(session.commitMode==='materials'){
        const changedFiles=session.files.filter(file=>fileChanged(file)
          ||file.entries?.some(entry=>entry.history.states!==entry.initialStates||entry.history.index!==entry.initialIndex));
        options.onMaterialsCommit(changedFiles.map(file=>commitEntries(file.entries)));
      }else if(session.commitMode==='file'&&options.onFileCommit){
        options.onFileCommit(commitEntries(session.file.entries));
      }else options.onCommit(session.item,cloneState(session.draft),false,session.history);
      close(true);
    };
    $('editor-prev-material').onclick=()=>switchFile(-1);
    $('editor-next-material').onclick=()=>switchFile(1);
    $('editor-prev-material').prepend(UIIcons.svg('left'));
    $('editor-next-material').append(UIIcons.svg('right'));
    $('editor-zoom-out').onclick=()=>zoomPreview(-.25);
    $('editor-zoom-in').onclick=()=>zoomPreview(.25);
    $('editor-fit-page').onclick=()=>setPreviewFit('page');
    $('editor-fit-width').onclick=()=>setPreviewFit('width');
    UIIcons.set($('editor-zoom-out'),'minus','缩小预览');
    UIIcons.set($('editor-zoom-in'),'plus','放大预览');
    $('editor-apply-crop-all').onclick=copyCropToPages;
    const pageList=$('editor-page-list');
    $('editor-select-all-pages').onchange=event=>{
      if(!session||session.working)return;
      const {checked}=event.target;
      session.file.entries.forEach((entry,index)=>setPageSelected(entry,pageList.children[index],checked));
      updateHistoryControls();
      updatePageNavigation();
    };
    const dropPage=event=>{
      const tile=event.target.closest('.editor-page-tile');
      return tile?.parentElement===pageList&&tile!==draggedPage?tile:null;
    };
    pageList.ondragover=event=>{
      if(!draggedPage)return;
      const target=dropPage(event);
      showPageDropTarget(target);
      if(!target)return;
      event.preventDefault();
      event.dataTransfer.dropEffect='move';
    };
    pageList.ondragleave=event=>{
      if(!pageList.contains(event.relatedTarget))showPageDropTarget(null);
    };
    pageList.ondrop=event=>{
      if(!draggedPage)return;
      event.preventDefault();
      const from=Number(draggedPage.dataset.pageIndex),target=dropPage(event);
      clearPageDrag();
      if(target)reorderPages(from,Number(target.dataset.pageIndex));
    };
    for(const [id,name,label]of [['editor-undo','undo','撤销当前页编辑（⌘/Ctrl+Z）'],['editor-redo','redo','重做当前页编辑（⌘/Ctrl+Shift+Z）'],['editor-reset-page','reset','恢复当前页原始状态'],['editor-rotate-left','rotateLeft','左转 90°'],['editor-rotate-right','rotateRight','右转 90°'],['editor-flip-horizontal','flipH','水平翻转'],['editor-flip-vertical','flipV','垂直翻转'],['editor-reset-direction','reset','恢复方向'],['editor-reset-crop','reset','恢复整图'],['editor-add-image','plus','添加贴图'],['editor-delete-image','trash','删除所选贴图'],['editor-apply-crop-all','stack','将裁剪应用到全部页面（各页可撤销）']])UIIcons.set($(id),name,label);
    for(const [name,glyph,label]of [['crop','crop','裁剪'],['image','image','贴图'],['direction','direction','方向']]){const el=$('editor-'+name+'-mode');el.replaceChildren(UIIcons.svg(glyph));el.append(Object.assign(document.createElement('span'),{textContent:label}));}

    $('editor-stage').onpointerdown=pointerDown;$('editor-stage').onpointermove=pointerMove;
    $('editor-stage').onpointerup=()=>{gesture=null;checkpoint();updateHistoryControls();};$('editor-stage').onpointercancel=()=>{gesture=null;checkpoint();updateHistoryControls();};
    $('page-editor').onkeydown=e=>{
      if(!session||session.working)return;
      if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();travel(e.key.toLowerCase()==='y'||e.shiftKey?1:-1);return;}
      if(e.target.closest('input'))return;
      if((e.key==='Delete'||e.key==='Backspace')&&selected()){e.preventDefault();removeSelected();}
    };
  }
  return {crop,normalizeCrop,dimensions,orientation,changed,render,pdfGeometry,snapshot,overlayUrls,applyCrop,init,open,openFiles};
})();
