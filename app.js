'use strict';
pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
const $ = id => document.getElementById(id);
const unitBytes = {KB: 1000, MB: 1000000};
const minLimit = 50 * unitBytes.KB, maxLimit = 10 * unitBytes.MB;
const defaultLimit = 200 * unitBytes.KB;
let limitBytes = defaultLimit, sizeUnit = $('size-unit').value;
function settingsSignature() {return JSON.stringify([format,mode,limitBytes,selectedItems().map(i=>[i.id,PageEdit.orientation(i),PageEdit.crop(i),(i.edits?.overlays||[]).map(o=>[o.id,o.x,o.y,o.w,o.h])])]);}
function icon(name) {return UIIcons.svg(name);}
let sources = [], items = [], results = [], format = 'jpg', mode = 'merge';
let resultRun = null, activeResultIndex = 0;
let busy = false, cancelled = false, idCounter = 0, thumbnailChain = Promise.resolve();
let draggedCard = null, dropTarget = null;
let previewUrl = null, thumbnailObserver;
let previewPdf = null, previewTask = null, previewSerial = 0, pageRenderSerial = 0, currentPdfPage = 1;
const nextId = prefix => prefix + (++idCounter);
const size = bytes => bytes < 1000000 ? (bytes / 1000).toFixed(1) + ' KB' : (bytes / 1000000).toFixed(1) + ' MB';
const outputSize = bytes => (bytes / unitBytes[sizeUnit]).toLocaleString('zh-CN', {maximumFractionDigits: 6}) + ' ' + sizeUnit;
const message = value => {$('message').textContent = value;};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function abortIfCancelled() {if (cancelled) throw new DOMException('已取消', 'AbortError');}
function selectedItems() {return items.filter(item => item.selected);}
function sourceOf(item) {return sources.find(source => source.id === item.sourceId);}
function itemLabel(item) {return item.fileName + (item.page ? ' · 第 ' + item.page + ' 页' : '');}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function setBusy(value) {
  busy = value;
  if (value) clearSourceDrag();
  if (!value && $('progress').value === 100) $('progress-area').hidden = true;
  $('files').disabled = value; $('drop').setAttribute('aria-disabled', String(value));
  $('clear').disabled = value; $('download-all').disabled = value || !results.length; $('open-results').disabled = value;
  document.querySelectorAll('.batch-control, [data-file-check], [data-item-check], [data-remove], [data-move], .item-thumb, .item-edit-button').forEach(control => {
    control.disabled = value || control.dataset.boundary === 'true';
  });
  document.querySelectorAll('.file-drag-handle').forEach(handle => {
    handle.draggable = !value && sources.length > 1;
  });
  refreshSelection();
}
function refreshSelection() {
  const count = selectedItems().length;
  const selectAll = $('select-all');
  // 按导出项计算全选状态，包括 PDF 内单独勾选的页面。
  selectAll.checked = items.length > 0 && count === items.length;
  selectAll.indeterminate = count > 0 && count < items.length;
  $('selection-count').textContent = items.length ? '已选 ' + count + ' / ' + items.length + ' 项' : '';
  $('selection-count').classList.toggle('empty-selection', items.length > 0 && count === 0);
  document.body.classList.toggle('has-materials',items.length>0);
  $('material-total').textContent=sources.length ? sources.length+' 份文件' : '';
  $('item-total').textContent=sources.length+' 份文件';
  $('drop-title').textContent=items.length ? '添加文件' : '拖入文件，或点击添加';
  updateResultStatus();
  const isPdf = format === 'pdf';
  $('convert').disabled = busy || count === 0 || !$('size-value').checkValidity();
  $('convert').replaceChildren(document.createTextNode(mode === 'merge' ? (isPdf ? '生成 PDF ' : '生成长图 ') : '生成文件 '), icon('arrow'));
  $('merge-title').textContent = isPdf ? '合并为一个 PDF' : '合并为一张长图';
  $('merge-description').textContent = isPdf ? '每项一页' : '按顺序纵向拼接';
  $('limit-label').textContent = isPdf ? (mode === 'merge' ? '整个 PDF 大小上限' : '每个 PDF 大小上限') : (mode === 'merge' ? '整张长图大小上限' : '每张图片大小上限');
  $('format-note').textContent = isPdf ? '优先保留原 PDF 文字；超过上限时转为图片化压缩' : (format === 'png' ? 'PNG 通过调整尺寸控制大小' : 'JPG / JPEG 编码相同，扩展名不同');
  $('output-summary').textContent = count ? count + ' 项 → ' + (mode === 'merge' ? (isPdf ? '1 个 PDF' : '1 张长图') : count + ' 个文件') : '请先添加文件';
  $('format-hint').textContent = (mode === 'merge' ? (isPdf ? '整个 PDF' : '整张长图') : '每个输出文件') + '不超过 ' + limitBytes.toLocaleString('zh-CN') + ' 字节。实际文件可能更小；上限越低、内容越多，清晰度可能越低，请放大检查。';
  for(const source of sources){
    const members=sourceMembers(source),checked=members.filter(i=>i.selected).length,input=document.querySelector('[data-file-check="'+source.id+'"]');
    if(input){input.checked=checked===members.length;input.indeterminate=checked>0&&checked<members.length;}
    const card=document.getElementById(source.id);if(card){card.classList.toggle('chosen',checked>0);card.classList.toggle('excluded',checked===0);}
    const info=document.querySelector('[data-file-count="'+source.id+'"]');
    if(info)info.textContent=source.kind==='pdf'?('PDF · '+members.length+' 页 · 已选 '+checked+' 页'):source.kind.toUpperCase()+' · '+size(source.file.size);
  }
}
function setLimit(bytes, updateInput = true) {
  // 压缩上限始终以字节记录，输入精度固定为 1 KB。
  limitBytes = Math.round(Math.max(minLimit, Math.min(maxLimit, bytes)) / unitBytes.KB) * unitBytes.KB;
  if (updateInput) $('size-value').value = limitBytes / unitBytes[sizeUnit];
  $('size-slider').value = Math.round(Math.log(limitBytes / minLimit) / Math.log(maxLimit / minLimit) * 1000);
  $('size-slider').setAttribute('aria-valuetext', outputSize(limitBytes));
  refreshSelection();
}
function refreshSizeUnit() {
  const input = $('size-value'), divisor = unitBytes[sizeUnit];
  input.min = minLimit / divisor;
  input.max = maxLimit / divisor;
  input.step = unitBytes.KB / divisor;
  input.setAttribute('aria-label', '大小上限（' + sizeUnit + '）');
  for (const mark of document.querySelectorAll('.size-ticks [data-bytes]')) {
    mark.textContent = outputSize(Number(mark.dataset.bytes));
  }
  setLimit(limitBytes);
  updateResultSizes();
}
$('size-slider').oninput = e => {
  if (busy) return;
  const sliderStep = 10 * unitBytes.KB;
  const bytes = minLimit * Math.pow(maxLimit / minLimit, Number(e.target.value) / 1000);
  setLimit(Math.round(bytes / sliderStep) * sliderStep);
};
$('size-value').oninput = e => {
  if (busy) return;
  if (e.target.checkValidity()) setLimit(e.target.valueAsNumber * unitBytes[sizeUnit], false);
  else $('convert').disabled = true;
};
$('size-value').onchange = e => {
  if (busy) return;
  const value = e.target.valueAsNumber;
  setLimit(Number.isFinite(value) ? value * unitBytes[sizeUnit] : limitBytes);
};
$('size-unit').onchange = e => {
  if (busy) return;
  sizeUnit = e.target.value;
  refreshSizeUnit();
};
$('reset-size').onclick = () => {if (!busy) setLimit(defaultLimit);};
function showProgress(text, value = 0) {
  $('progress-area').hidden = false; $('progress-text').textContent = text; $('progress').value = value;
}
function resetCancellation() {cancelled = false; $('cancel').disabled = false;}
function sourceMembers(source){return items.filter(i=>i.sourceId===source.id);}
function openSource(source) {
  if(busy)return;
  // 详情页按当前卡片顺序浏览，包含未勾选导出的材料。
  const groups=new Map(sources.map(file=>[file.id,[]]));
  for(const item of items)groups.get(item.sourceId).push(item);
  PageEdit.openFiles([...groups.values()],sources.indexOf(source));
}
async function removeSource(source){
  if(busy)return;const members=sourceMembers(source);
  for(const item of members){if(item.thumbUrl)URL.revokeObjectURL(item.thumbUrl);for(const url of PageEdit.overlayUrls(item))URL.revokeObjectURL(url);}
  items=items.filter(i=>i.sourceId!==source.id);sources=sources.filter(s=>s!==source);renderSelection();
  if(source.url)URL.revokeObjectURL(source.url);if(source.pdf)await source.pdf.destroy().catch(()=>{});
}
function moveSource(source, to, restoreFocus = false) {
  const from = sources.indexOf(source);
  if (busy || from < 0 || to < 0 || to >= sources.length || from === to) return;
  sources.splice(from, 1);
  sources.splice(to, 0, source);
  // 导出依赖 items 的顺序，移动整份文件时保留它的页序和选页状态。
  items = sources.flatMap(sourceMembers);
  renderSelection();
  if (restoreFocus) $(source.id)?.querySelector('.item-thumb')?.focus();
}
function showDropTarget(card) {
  if (dropTarget === card) return;
  if (dropTarget) delete dropTarget.dataset.dropSide;
  dropTarget = card;
  if (card) card.dataset.dropSide = Number(card.dataset.fileIndex) > Number(draggedCard.dataset.fileIndex)
    ? 'after' : 'before';
}
function clearSourceDrag() {
  draggedCard?.classList.remove('dragging');
  draggedCard = null;
  showDropTarget(null);
}
const fileGrid = $('items');
fileGrid.ondragover = e => {
  if (!draggedCard) return;
  const target = e.target.closest('.file-card');
  const canMove = target && target !== draggedCard;
  showDropTarget(canMove ? target : null);
  if (!canMove) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
};
fileGrid.ondragleave = e => {
  if (!fileGrid.contains(e.relatedTarget)) showDropTarget(null);
};
fileGrid.ondrop = e => {
  if (!draggedCard) return;
  e.preventDefault();
  const source = sources.find(source => source.id === draggedCard.id);
  const target = e.target.closest('.file-card');
  const to = Number(target?.dataset.fileIndex);
  clearSourceDrag();
  if (Number.isInteger(to)) moveSource(source, to);
};
function renderSelection(){
  clearSourceDrag();
  thumbnailObserver?.disconnect();fileGrid.replaceChildren();$('selection').hidden=!sources.length;$('file-actions').hidden=!sources.length;
  sources.forEach((source,index)=>{
    const members=sourceMembers(source),cover=members.find(i=>i.selected)||members[0];if(!cover)return;
    const card=element('article','item-card file-card');card.id=source.id;card.dataset.fileIndex=index;
    const top=element('div','item-top');
    const handle = element('span', 'icon-button file-drag-handle');
    handle.append(icon('grip'));
    handle.title = '拖到另一张卡片以排序';
    handle.setAttribute('aria-hidden', 'true');
    handle.hidden = sources.length < 2;
    handle.draggable = !busy && !handle.hidden;
    handle.ondragstart = e => {
      if (busy || !handle.draggable) {e.preventDefault(); return;}
      e.dataTransfer.effectAllowed = 'move';
      // 设置内部拖动数据，区分卡片排序与系统文件上传。
      e.dataTransfer.setData('application/x-material-source', source.id);
      e.dataTransfer.setDragImage(card, card.offsetWidth / 2, 24);
      draggedCard = card;
      card.classList.add('dragging');
    };
    handle.ondragend = clearSourceDrag;
    const order=element('span','item-order',String(index+1).padStart(2,'0'));
    const pin=element('button','file-pin batch-control');
    UIIcons.set(pin,'top','置顶文件 '+source.file.name);
    pin.dataset.move='top';pin.dataset.boundary=String(index===0);pin.disabled=busy||index===0;
    pin.onclick=()=>moveSource(source,0,true);
    const remove=element('button','file-remove batch-control');UIIcons.set(remove,'close','移除 '+source.file.name);remove.onclick=()=>removeSource(source);remove.disabled=busy;
    top.append(handle,order,pin,remove);
    const thumb=element('button','item-thumb');thumb.dataset.itemId=cover.id;thumb.disabled=busy;thumb.setAttribute('aria-label','打开 '+source.file.name);thumb.title='编辑 '+source.file.name;
    if(cover.thumbUrl){const im=new Image();im.src=cover.thumbUrl;im.alt=source.file.name;thumb.append(im);}else thumb.append(element('span','item-placeholder','预览加载中…'));
    thumb.onclick=()=>openSource(source);
    if(sources.length>1){
      // 缩略图保留键盘排序入口，移动后焦点跟随同一份材料。
      thumb.setAttribute('aria-keyshortcuts','Alt+ArrowLeft Alt+ArrowRight');
      thumb.onkeydown=event=>{
        if(!event.altKey||event.ctrlKey||event.metaKey||!['ArrowLeft','ArrowRight'].includes(event.key))return;
        event.preventDefault();
        moveSource(source,index+(event.key==='ArrowLeft'?-1:1),true);
      };
    }
    if(source.kind==='pdf')thumb.append(element('span','file-page-badge',members.length+' 页'));
    const title=element('p','item-label',source.file.name);title.title=source.file.name;
    const details=element('div','file-details');
    const meta=element('p','file-meta');meta.dataset.fileCount=source.id;
    details.append(meta);
    if(members.some(i=>PageEdit.changed(i)))details.append(element('span','edited-tag','已编辑'));
    const bottom=element('div','file-actions'),label=element('label','file-select'),check=document.createElement('input');
    check.type='checkbox';check.dataset.fileCheck=source.id;check.disabled=busy;check.setAttribute('aria-label','选择文件 '+source.file.name);
    check.onchange=()=>{members.forEach(i=>i.selected=check.checked);refreshSelection();};
    label.append(check);
    const tools=element('div','file-tools');
    const edit=element('button','item-edit-button');
    edit.type='button';edit.textContent='编辑';edit.setAttribute('aria-label','编辑 '+source.file.name);
    edit.disabled=busy;edit.onclick=()=>openSource(source);tools.append(edit);
    bottom.append(label,tools);card.append(top,thumb,title,details,bottom);fileGrid.append(card);
  });refreshSelection();observeThumbnails();
}
function observeThumbnails() {
  thumbnailObserver?.disconnect();
  thumbnailObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const item = items.find(i => i.id === entry.target.dataset.itemId);
      if (!item || item.thumbUrl || item.thumbPending || busy) continue;
      item.thumbPending = true;
      thumbnailChain = thumbnailChain.then(async () => {
        if (busy || !items.includes(item)) return;
        let canvas;
        try {
          canvas = await renderItem(item, Math.min(240, item.width), 800);
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .78));
          if (!blob || !items.includes(item)) return;
          item.thumbUrl = URL.createObjectURL(blob);
          const target = document.querySelector('.item-thumb[data-item-id="'+item.id+'"]');
          if (target) {const image = new Image(); image.src = item.thumbUrl; image.alt = itemLabel(item); target.querySelectorAll('img,.item-placeholder').forEach(n=>n.remove());target.prepend(image);}
        } catch {
          const target = document.querySelector('.item-thumb[data-item-id="'+item.id+'"] .item-placeholder');
          if (target) target.textContent = '点击查看材料';
        } finally {if (canvas) canvas.width = canvas.height = 1;}
      }).finally(() => {item.thumbPending = false;});
    }
  }, {root: $('items'), rootMargin:'100px'});
  document.querySelectorAll('.item-thumb').forEach(button => thumbnailObserver.observe(button));
}
function readImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('图片无法读取')); image.src = url;
  });
}
async function renderOriginalItem(item, targetWidth, maxHeight = 16000) {
  const source = sourceOf(item);
  if (!source) throw new Error('材料已移除');
  const scale = Math.min(targetWidth / item.width, maxHeight / item.height, Math.sqrt(12000000 / (item.width * item.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(item.width * scale)); canvas.height = Math.max(1, Math.round(item.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法创建图片画布');
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  try {
    if (item.kind === 'pdf') {
      const page = await source.pdf.getPage(item.page);
      await page.render({canvasContext:context, viewport:page.getViewport({scale}), background:'#fff'}).promise;
    } else {
      const image = await readImage(source.url); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    }
    return canvas;
  } catch (error) {canvas.width = canvas.height = 1; throw error;}
}
async function renderItem(item,targetWidth,maxHeight=16000) {return PageEdit.render(item,renderOriginalItem,targetWidth,maxHeight);}
function invalidateThumbnail(item) {if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);item.thumbUrl=null;}
PageEdit.init({
  onBusy:value=>{setBusy(value);if (!value) observeThumbnails();},renderOriginal:renderOriginalItem,waitThumbnails:()=>thumbnailChain,
  originalImageUrl:item=>item.kind==='pdf'?null:sourceOf(item)?.url,
  onMaterialsCommit:files=>{
    if(!files.length)return;
    const updated=new Map(files.map(entries=>[entries[0].item.sourceId,entries.map(entry=>entry.item)]));
    for(const entries of files){
      for(const {item,draft,history,selected} of entries){
        const previous=PageEdit.overlayUrls(item);
        item.edits={crop:draft.crop,overlays:draft.overlays};item.orientation=draft.orientation;item.editHistory=history;item.selected=selected;
        const retained=PageEdit.overlayUrls(item);
        for(const url of previous)if(!retained.has(url))URL.revokeObjectURL(url);
        invalidateThumbnail(item);
      }
    }
    // 只替换提交过编辑的文件页组，一次刷新材料列表和导出状态。
    const groups=new Map(sources.map(source=>[source.id,[]]));
    for(const item of items)groups.get(item.sourceId).push(item);
    items=sources.flatMap(source=>updated.get(source.id)||groups.get(source.id));
    renderSelection();message('');
  }
});
async function addFiles(fileList) {
  if (busy) return;
  const files = Array.from(fileList); if (!files.length) return;
  setBusy(true); resetCancellation(); message('');
  const errors = [];
  try {
    for (let index = 0; index < files.length; index++) {
      abortIfCancelled(); const file = files[index], kind = file.name.split('.').pop().toLowerCase();
      if (!['pdf','png','jpg','jpeg'].includes(kind)) {errors.push(file.name + '：仅支持 PDF、PNG、JPG 和 JPEG'); continue;}
      if (file.size > 50 * 1024 * 1024) {errors.push(file.name + '：超过单份 50MB 限制'); continue;}
      if (sources.some(s => s.file.name === file.name && s.file.size === file.size && s.file.lastModified === file.lastModified)) continue;
      showProgress('正在读取 ' + file.name, index / files.length * 100);
      const source = {id:nextId('source-'), file, kind}; let task;
      try {
        const members = [];
        if (kind === 'pdf') {
          task = pdfjsLib.getDocument({data:await file.arrayBuffer(), isEvalSupported:false});
          task.onPassword = () => {source.passwordProtected = true; task.destroy();};
          source.pdf = await task.promise;
          for (let p = 1; p <= source.pdf.numPages; p++) {
            abortIfCancelled(); const page = await source.pdf.getPage(p), view = page.getViewport({scale:1});
            members.push({id:nextId('item-'), sourceId:source.id, fileName:file.name, kind, page:p, width:view.width, height:view.height, selected:true});
            if (p % 10 === 0) {showProgress('正在读取 ' + file.name + ' · 第 ' + p + ' / ' + source.pdf.numPages + ' 页', (index + p / source.pdf.numPages) / files.length * 100); await tick();}
          }
        } else {
          source.url = URL.createObjectURL(file); const image = await readImage(source.url);
          if (!image.naturalWidth || !image.naturalHeight) throw new Error('无效图片');
          members.push({id:nextId('item-'),sourceId:source.id,fileName:file.name,kind,width:image.naturalWidth,height:image.naturalHeight,selected:true});
        }
        abortIfCancelled(); sources.push(source); items.push(...members); renderSelection();
      } catch (error) {
        if (source.url) URL.revokeObjectURL(source.url);
        if (source.pdf) await source.pdf.destroy().catch(() => {}); else if (task) await task.destroy().catch(() => {});
        if (error.name === 'AbortError') throw error;
        errors.push(file.name + '：' + (source.passwordProtected ? '加密 PDF 暂不支持，请先解除密码保护' : '读取失败，请确认文件格式正确且可正常打开'));
      }
      await tick();
    }
    showProgress('添加完成 · 共 ' + sources.length + ' 份文件、' + items.length + ' 个可选项', 100);
  } catch (error) {
    if (error.name === 'AbortError') showProgress('已取消添加 · 已读入的材料仍可选择');
    else errors.push('添加材料失败，请重试。');
  } finally {setBusy(false); $('cancel').disabled = true; refreshSelection(); observeThumbnails(); message(errors.join('\n'));}
}
$('files').onchange = e => {addFiles(e.target.files); e.target.value = '';};
$('drop').onkeydown = e => {if ((e.key === 'Enter' || e.key === ' ') && !busy) {e.preventDefault(); $('files').click();}};
$('drop').ondragover = e => {
  if (!Array.from(e.dataTransfer.types).includes('Files')) return;
  e.preventDefault();
  if (!busy) $('drop').classList.add('drag');
};
$('drop').ondragleave = () => $('drop').classList.remove('drag');
$('drop').ondrop = e => {e.preventDefault(); $('drop').classList.remove('drag'); addFiles(e.dataTransfer.files);};
$('select-all').onchange = e => {
  if (busy) return;
  for (const item of items) item.selected = e.target.checked;
  refreshSelection();
};
for (const button of document.querySelectorAll('[data-format]')) button.onclick = () => {
  if (busy) return; format = button.dataset.format;
  document.querySelectorAll('[data-format]').forEach(b => {b.classList.toggle('selected', b === button); b.setAttribute('aria-pressed', String(b === button));}); refreshSelection();
};
for (const button of document.querySelectorAll('[data-mode]')) button.onclick = () => {
  if (busy) return; mode = button.dataset.mode;
  document.querySelectorAll('[data-mode]').forEach(b => {b.classList.toggle('selected', b === button); b.setAttribute('aria-pressed', String(b === button));}); refreshSelection();
};
function disposeResultPreview() {
  previewSerial++; pageRenderSerial++;
  const doc = previewPdf, task = previewTask;
  previewPdf = previewTask = null;
  if (doc) doc.destroy().catch(() => {});
  else if (task) task.destroy().catch(() => {});
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  $('preview-image').removeAttribute('src');
}
function setResultZoom(actual) {
  $('preview-image').classList.toggle('actual-size', actual);
  $('preview-zoom').setAttribute('aria-pressed', String(actual));
  $('preview-zoom').textContent = actual ? '适应窗口' : '原尺寸';
  const scroll = $('preview-scroll');
  scroll.scrollTop = scroll.scrollLeft = 0;
}
function updateResultSizes() {
  for (const result of results) result.sizeLabel.textContent = outputSize(result.blob.size);
  if (!results.length) return;
  $('result-limit').textContent = '每份上限 ' + outputSize(resultRun.limitBytes);
  $('result-file-size').textContent = outputSize(results[activeResultIndex].blob.size);
}
function updateResultStatus() {
  $('result-entry').hidden = !results.length;
  if (!results.length) return;

  const stale = resultRun.signature !== settingsSignature();
  const partial = results.length < resultRun.expected;
  const count = results.length + ' 个文件';
  $('result-entry-status').textContent = stale ? '上次结果 · ' + count : (partial ? '已生成 ' + results.length + ' / ' + resultRun.expected + ' 个文件' : '已生成 ' + count);
  $('results-title').textContent = stale ? '上次生成结果' : (partial ? '部分文件已生成' : '生成完成');
  $('count').textContent = partial ? results.length + ' / ' + resultRun.expected + ' 个文件' : count;
  $('result-entry').classList.toggle('is-stale', stale);

  const notes = [];
  if (stale) notes.push('材料或设置已更改。这里保留的是上次生成的文件，可返回重新生成。');
  if (partial) notes.push(resultRun.cancelled ? '生成已取消，可下载已完成的文件。' : '有文件生成失败，可下载已完成的文件。');
  const note = $('result-note');
  note.hidden = !notes.length;
  note.textContent = notes.join(' ');
  note.classList.toggle('stale', stale);
  $('result-notices').hidden = !notes.length && !resultRun.errors.length;
}
function clearResults() {
  if ($('results').open) $('results').close();
  disposeResultPreview();
  for (const result of results) {
    URL.revokeObjectURL(result.url);
    if (result.cover) URL.revokeObjectURL(result.previewUrl);
  }
  results = [];
  resultRun = null;
  activeResultIndex = 0;
  $('cards').replaceChildren();
  $('download-result').removeAttribute('href');
  $('result-download-status').textContent = '';
  updateResultStatus();
}
function recordResult(generated, result) {
  if (result.blob.size > result.limitBytes) throw new Error('文件大小超出所选上限');
  generated.push(result);
}
function publishResults(generated, run) {
  clearResults();
  resultRun = run;
  const multiple = generated.length > 1;
  $('result-list-panel').hidden = !multiple;
  $('result-layout').classList.toggle('has-results-list', multiple);
  $('download-all').hidden = !multiple;
  const download = $('download-result');
  download.className = multiple ? 'secondary' : 'primary';
  download.replaceChildren(icon('download'), document.createTextNode(multiple ? '下载此文件' : '下载文件'));

  results = generated.map((result, index) => {
    result.url = URL.createObjectURL(result.blob);
    result.previewUrl = result.cover ? URL.createObjectURL(result.cover.blob) : result.url;
    const row = element('li', '');
    const button = element('button', 'result-file-button');
    button.type = 'button';
    const image = new Image();
    image.src = result.previewUrl;
    image.alt = '';
    image.loading = 'lazy';
    const details = element('span', 'result-list-info');
    const name = element('strong', 'result-list-name');
    name.title = result.name;
    const suffix = result.name.match(/(?:_第\d+页)?(?:_\d+)?\.[^.]+$/)?.[0] || '';
    name.append(element('span', 'result-list-stem', result.name.slice(0, result.name.length - suffix.length)), element('span', '', suffix));
    result.sizeLabel = element('small', '');
    details.append(name, result.sizeLabel);
    button.append(image, details);
    button.onclick = () => {
      if (activeResultIndex !== index) selectResult(index);
    };
    row.append(button);
    $('cards').append(row);
    return result;
  });

  $('result-errors').hidden = !run.errors.length;
  $('result-errors').open = false;
  $('result-error-list').replaceChildren(...run.errors.map(error => element('li', '', error)));
  updateResultStatus();
  updateResultSizes();
}
function openResults() {
  if (busy || !results.length || $('results').open) return;
  $('results').showModal();
  $('results-title').focus();
  selectResult(activeResultIndex);
}
async function selectResult(index) {
  const result = results[index];
  disposeResultPreview();
  const serial = previewSerial;
  activeResultIndex = index;
  for (const [rowIndex, row] of Array.from($('cards').children).entries()) {
    const active = rowIndex === index;
    row.firstElementChild.setAttribute('aria-current', String(active));
    row.firstElementChild.tabIndex = active ? 0 : -1;
  }
  $('preview-title').textContent = $('preview-title').title = result.name;
  $('result-file-meta').textContent = result.pageCount
    ? 'PDF · ' + result.pageCount + ' 页 · ' + (result.pdfMode === 'native' ? '保留原页面' : '图片化压缩')
    : result.width + ' × ' + result.height + ' px' + (result.parts > 1 ? ' · 合并 ' + result.parts + ' 项' : '');
  $('result-file-size').textContent = outputSize(result.blob.size);
  $('preview-image').src = result.previewUrl;
  $('preview-image').alt = result.name;
  $('download-result').href = result.url;
  $('download-result').download = result.name;
  $('result-download-status').textContent = '';
  setResultZoom(false);

  $('pdf-preview-nav').hidden = !result.pageCount;
  if (!result.pageCount) return;
  currentPdfPage = 1;
  $('pdf-prev').disabled = $('pdf-next').disabled = true;
  $('pdf-page-count').textContent = '正在读取 PDF…';
  try {
    const bytes = await result.blob.arrayBuffer();
    if (serial !== previewSerial) return;
    previewTask = pdfjsLib.getDocument({data: bytes, isEvalSupported: false});
    const doc = await previewTask.promise;
    if (serial !== previewSerial) return;
    previewPdf = doc;
    await renderPdfPreviewPage(result.previewPage || 1);
  } catch {
    if (serial === previewSerial) $('pdf-page-count').textContent = '预览失败，可下载文件查看';
  }
}
async function renderPdfPreviewPage(number) {
  const doc = previewPdf;
  if (!doc) return;
  const render = ++pageRenderSerial;
  let canvas;
  $('pdf-prev').disabled = $('pdf-next').disabled = true;
  try {
    const page = await doc.getPage(number), base = page.getViewport({scale: 1});
    const view = page.getViewport({scale: Math.min(2.5, 2200 / base.width, 5000 / base.height, Math.sqrt(8000000 / (base.width * base.height)))});
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(view.width));
    canvas.height = Math.max(1, Math.round(view.height));
    await page.render({canvasContext: canvas.getContext('2d'), viewport: view, background: '#fff'}).promise;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (render !== pageRenderSerial) return;
    if (!blob) throw new Error('预览失败');
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(blob);
    $('preview-image').src = previewUrl;
    results[activeResultIndex].previewPage = currentPdfPage = number;
    $('pdf-page-count').textContent = '第 ' + number + ' / ' + doc.numPages + ' 页';
    $('preview-scroll').scrollTop = 0;
  } catch {
    if (render === pageRenderSerial) $('pdf-page-count').textContent = '此页预览失败，可下载文件查看';
  } finally {
    if (canvas) canvas.width = canvas.height = 1;
    if (render === pageRenderSerial) {
      $('pdf-prev').disabled = currentPdfPage <= 1;
      $('pdf-next').disabled = currentPdfPage >= doc.numPages;
    }
  }
}
$('open-results').onclick = openResults;
$('close-results').onclick = () => {$('results').close(); $('open-results').focus();};
$('back-to-settings').onclick = () => {$('results').close(); document.querySelector('[data-format][aria-pressed="true"]')?.focus();};
$('results').onclose = () => {if (!$('results').open) disposeResultPreview();};
$('clear').onclick = () => {clearResults(); $('convert').focus();};
$('preview-zoom').onclick = () => setResultZoom(!$('preview-image').classList.contains('actual-size'));
$('pdf-prev').onclick = () => renderPdfPreviewPage(currentPdfPage - 1);
$('pdf-next').onclick = () => renderPdfPreviewPage(currentPdfPage + 1);
$('cards').onkeydown = event => {
  if (!event.target.matches('.result-file-button') || event.altKey || event.ctrlKey || event.metaKey) return;
  const destination = {ArrowUp: activeResultIndex - 1, ArrowDown: activeResultIndex + 1, Home: 0, End: results.length - 1}[event.key];
  if (destination === undefined) return;
  event.preventDefault();
  if (destination < 0 || destination >= results.length || destination === activeResultIndex) return;
  selectResult(destination);
  $('cards').children[destination].firstElementChild.focus();
};
function downloadBlob(url, name) {const link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();}
function planLongImage(batch) {
  const ratio = batch.reduce((sum,item) => {const d=PageEdit.dimensions(item);return sum+d.height/d.width;}, 0);
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('材料尺寸无效');
  let width = Math.max(1, Math.floor(Math.min(1800, Math.max(...batch.map(item => PageEdit.dimensions(item).width * (item.kind === 'pdf' ? 2.5 : 1))), Math.sqrt(12000000 / ratio), 15000 / ratio)));
  let heights = batch.map(item => Math.max(1, Math.round(width * PageEdit.dimensions(item).height / PageEdit.dimensions(item).width)));
  let height = heights.reduce((sum, n) => sum + n, 0);
  while ((height > 16000 || width * height > 12000000) && width > 1) {
    width = Math.max(1, Math.floor(width * .9)); heights = batch.map(item => Math.max(1, Math.round(width * PageEdit.dimensions(item).height / PageEdit.dimensions(item).width))); height = heights.reduce((sum,n) => sum + n,0);
  }
  if (height > 16000) throw new Error('所选内容过长，请减少选择的项目后重试');
  return {width,height,heights};
}
$('cancel').onclick = () => {cancelled = true; $('cancel').disabled = true; $('progress-text').textContent = '正在取消，当前步骤结束后停止…';};
$('convert').onclick = async () => {
  const batch = selectedItems(); if (busy || !batch.length) return;
  if (!$('size-value').checkValidity()) return;
  const runMode = mode, runFormat = format, runLimit = limitBytes;
  const run = {signature: settingsSignature(), expected: runMode === 'merge' ? 1 : batch.length, limitBytes: runLimit, errors: [], cancelled: false};
  // 新一轮生成成功后才替换结果，全失败或取消前没有产物时保留上次文件。
  const generated = [];
  setBusy(true); resetCancellation(); message('');
  showProgress('正在准备所选材料…');
  try {
    await thumbnailChain; abortIfCancelled();
    if (runFormat === 'pdf') {
      const batches = runMode === 'merge' ? [batch] : batch.map(item => [item]);
      const names = new Set();
      for (let group = 0; group < batches.length; group++) {
        abortIfCancelled(); const pages = batches[group];
        try {
          const output = await exportPdfWithEdits(pages, item => renderItem(item,Math.min(2400,PageEdit.dimensions(item).width*(item.kind==='pdf'?2.5:1)),5000), runLimit, sourceOf, () => cancelled, (i,total,attempt) => showProgress('正在生成 PDF · 文件 ' + (group+1) + '/' + batches.length + ' · 第 ' + (i+1) + '/' + total + ' 页' + (attempt ? '（调整压缩）' : ''), (group + i/total) / batches.length * 95));
          abortIfCancelled();
          const item = pages[0]; const stem = runMode === 'merge' ? '网申材料_合并_' + pages.length + '页' : item.fileName.replace(/\.(pdf|png|jpe?g)$/i,'') + (item.page ? '_第' + String(item.page).padStart(2,'0') + '页' : '');
          let name = stem + '.pdf', suffix = 2; while (names.has(name)) name = stem + '_' + suffix++ + '.pdf'; names.add(name);
          recordResult(generated, {...output,name,limitBytes:runLimit});
        } catch (error) {
          if (runMode === 'merge' || error.name === 'AbortError') throw error;
          run.errors.push(itemLabel(pages[0]) + ' · ' + (error.message || 'PDF 生成失败'));
        }
      }
    } else if (runMode === 'merge') {
      const plan = planLongImage(batch), canvas = document.createElement('canvas');
      canvas.width = plan.width; canvas.height = plan.height;
      try {
        const context = canvas.getContext('2d'); if (!context) throw new Error('无法生成长图，请减少选择的项目后重试');
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); let y = 0;
        for (let index = 0; index < batch.length; index++) {
          abortIfCancelled(); showProgress('正在拼接 ' + (index + 1) + '/' + batch.length + ' · ' + itemLabel(batch[index]), index / batch.length * 85);
          const part = await renderItem(batch[index], plan.width);
          try {context.drawImage(part, 0, y, plan.width, plan.heights[index]);} finally {part.width = part.height = 1;}
          y += plan.heights[index]; await tick();
        }
        abortIfCancelled(); showProgress('正在将整张长图压缩至 ' + size(runLimit) + ' 以内…',90);
        const output = await compressCanvas(canvas,runFormat,runLimit,() => cancelled); abortIfCancelled();
        recordResult(generated, {...output,limitBytes:runLimit,name:'网申材料_长图_' + batch.length + '项.' + runFormat,parts:batch.length});
      } finally {canvas.width = canvas.height = 1;}
    } else {
      const names = new Set();
      for (let index = 0; index < batch.length; index++) {
        abortIfCancelled(); const item = batch[index]; let canvas;
        showProgress('正在压缩 ' + (index + 1) + '/' + batch.length + ' · ' + itemLabel(item), index / batch.length * 100);
        try {
          canvas = await renderItem(item,Math.min(2400, item.width * (item.kind === 'pdf' ? 2.5 : 1)),5000);
          const output = await compressCanvas(canvas,runFormat,runLimit,() => cancelled); abortIfCancelled();
          const stem = item.fileName.replace(/\.(pdf|png|jpe?g)$/i,'') + (item.page ? '_第' + String(item.page).padStart(2,'0') + '页' : '');
          let name = stem + '.' + runFormat, suffix = 2; while (names.has(name)) name = stem + '_' + suffix++ + '.' + runFormat;
          names.add(name); recordResult(generated, {...output,name,limitBytes:runLimit});
        } catch (error) {
          if (error.name === 'AbortError') throw error;
          run.errors.push(itemLabel(item) + ' · ' + (error.message || '图像生成失败'));
        }
        finally {if (canvas) canvas.width = canvas.height = 1;}
        await tick();
      }
    }
  } catch (error) {
    if (error.name === 'AbortError') run.cancelled = true;
    else run.errors.push(error.message || '生成失败，请减少选择的材料后重试');
  } finally {
    $('progress-area').hidden = true;
    $('cancel').disabled = true;
    if (generated.length) publishResults(generated, run);
    else {
      const summary = run.cancelled ? '已取消生成' : '本次未生成文件';
      message([summary + (results.length ? '，已保留上次结果。' : '。'), ...run.errors].join('\n'));
    }
    setBusy(false);
    observeThumbnails();
    if (generated.length) openResults();
  }
};
$('download-all').onclick = async () => {
  if (busy || results.length < 2) return;
  setBusy(true); $('download-all').textContent = '正在打包…';
  $('result-download-status').textContent = '';
  try {
    const zip = new JSZip();
    for (const result of results) zip.file(result.name, await result.blob.arrayBuffer());
    const blob = await zip.generateAsync({type:'blob',compression:'STORE'}), url = URL.createObjectURL(blob);
    downloadBlob(url,'网申材料.zip'); setTimeout(() => URL.revokeObjectURL(url),60000);
    $('result-download-status').textContent = 'ZIP 下载已开始';
  } catch {
    const error = '打包失败，可逐个下载文件。';
    $('result-download-status').textContent = error;
    if (!$('results').open) message(error);
  }
  finally {setBusy(false); $('download-all').textContent = '打包下载 ZIP'; observeThumbnails();}
};
refreshSizeUnit();

for(const [id,name,label]of [['reset-size','reset','恢复默认大小'],['close-results','close','关闭结果'],['pdf-prev','left','上一页'],['pdf-next','right','下一页']])UIIcons.set($(id),name,label);

// Header help opens on hover or keyboard focus, and stays open across the popup gap.
{
  const help=document.querySelector('.quick-help'),trigger=help.querySelector('.help-trigger'),panel=$('usage-help');
  let closeTimer;
  const show=()=>{clearTimeout(closeTimer);panel.hidden=false;trigger.setAttribute('aria-expanded','true');};
  const hide=()=>{clearTimeout(closeTimer);panel.hidden=true;trigger.setAttribute('aria-expanded','false');};
  help.addEventListener('pointerenter',show);
  help.addEventListener('pointerleave',()=>{if(!trigger.matches(':focus-visible'))closeTimer=setTimeout(hide,180);});
  trigger.addEventListener('focus',()=>{if(trigger.matches(':focus-visible'))show();});
  trigger.addEventListener('click',show);
  help.addEventListener('focusout',e=>{if(!help.contains(e.relatedTarget)&&!help.matches(':hover'))hide();});
  help.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();hide();}});
}
