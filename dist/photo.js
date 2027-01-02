import { tr, translatedError } from './i18n.js';
import * as ledger from './ledger.js';

// Never retain the camera filename, its EXIF block or the original file.
// The selected image stays in this editor until the user submits the form.
async function preparePhoto(file) {
  if (!file.size || file.size>20*1024*1024) throw new Error(tr('请选择不超过 20 MB 的照片。'));
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type)) throw new Error(tr('请选择 JPG、PNG 或手机照片。'));
  const img=new Image();
  const url=URL.createObjectURL(file);
  try {
    img.src=url;
    await img.decode();
  } catch { throw new Error(tr('无法读取这张照片，请换成 JPG 或 PNG。')); }
  finally { URL.revokeObjectURL(url); }
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,2048/Math.max(img.naturalWidth,img.naturalHeight));
  canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
  canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
  const ctx=canvas.getContext('2d');
  if (!ctx) throw new Error(tr('照片处理失败，请换一张较小的照片。'));
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(img,0,0,canvas.width,canvas.height);
  for (const quality of [.88,.75,.6,.45]) {
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
    if (blob?.type==='image/jpeg' && blob.size && blob.size<=ledger.MAX_PHOTO_BYTES) return blob;
  }
  throw new Error(tr('压缩后仍超过 1.5 MB，请裁剪小票后重试。'));
}

export const extrasMarkup=()=>`
  <details class="entry-extras">
    <summary><span>${tr('备注和小票')}</span><span id="extras-state">${tr('选填')}</span></summary>
    <div class="note-label"><label for="expense-note">${tr('文字备注')}</label><small id="note-count"></small></div>
    <textarea id="expense-note" rows="2" maxlength="500" placeholder="${tr('补充细节，同团成员可见')}" aria-describedby="note-count"></textarea>
    <input type="file" id="photo-file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden>
    <input type="file" id="photo-camera" accept="image/*" capture="environment" hidden>
    <div class="photo-buttons">
      <button type="button" id="view-photo" aria-controls="photo-preview" hidden>${tr('查看小票')}</button>
      <button type="button" id="choose-photo">${tr('选照片')}</button>
      <button type="button" id="take-photo">${tr('拍照')}</button>
      <button type="button" id="remove-photo" hidden>${tr('移除')}</button>
      <button type="button" id="skip-photo" hidden>${tr('取消这次选图')}</button>
      <button type="button" id="reset-photo" hidden>${tr('保留原图')}</button>
    </div>
    <small id="photo-state" role="status"></small>
    <button type="button" id="photo-preview" aria-expanded="false" hidden><img alt="${tr('小票预览')}"><span>${tr('展开小票')}</span></button>
  </details>`;

// Keep the disclosure shared with refunds, whose category is never edited.
function addCategory(details,initial) {
  const summary=details.querySelector('summary');
  summary.firstElementChild.textContent=tr('分类、备注和小票');
  const label=document.createElement('label');
  label.className='category-field';
  label.textContent=tr('分类');
  const select=document.createElement('select');
  select.id='expense-category';
  select.add(new Option(tr('不分类'),'other'));
  for (const [value,item] of Object.entries(ledger.CATEGORIES)) {
    if (value!=='other') select.add(new Option(tr(item.name),value));
  }
  select.value=initial || 'other';
  label.append(select);
  summary.after(label);
  return select;
}

export function attachExtras(form,existing,read,onLost,allowCategory=false) {
  const find=id=>form.querySelector('#'+id);
  const details=form.querySelector('.entry-extras'),note=find('expense-note');
  const view=find('view-photo'),choose=find('choose-photo'),take=find('take-photo');
  const remove=find('remove-photo'),reset=find('reset-photo'),status=find('photo-state');
  const preview=find('photo-preview'),img=preview.querySelector('img');
  const original=existing?.photo;
  const category=allowCategory ? addCategory(details,existing?.category) : null;
  let photo=original, blob=null, busy=false, selecting=false, failedPick=false, generation=0, url, failure='';
  note.value=existing?.note || '';
  const initialNote=note.value; // Browsers normalize old CRLF line endings in a textarea.
  function labels(){
    find('note-count').textContent=note.value.length+' / 500';
    const name=category && category.value!=='other' ? tr(ledger.CATEGORIES[category.value].name) : '';
    const state=[name,note.value.trim()?tr('有备注'):'',photo?tr('有小票'):original?tr('待移除'):''].filter(Boolean).join(' · ');
    details.classList.toggle('filled',!!state);
    find('extras-state').textContent=state || tr('选填');
    view.hidden=!photo || !!url || failedPick;
    find('skip-photo').hidden=!failedPick;
    remove.hidden=!photo;
    reset.hidden=!original || photo===original;
    choose.textContent=photo?tr('换照片'):tr('选照片');
    if (!read) choose.disabled=take.disabled=true;
    status.classList.toggle('photo-failed',!!failure);
    status.textContent=failure || (note.readOnly && (blob || original!==photo)?tr('请先核对这笔账的小票保存结果。'):!read?tr('页面已更新，请刷新后添加小票。'):
      busy?tr('正在处理照片…'):blob?tr('已选照片，点保存才会上传。'):
      original&&!photo?tr('保存后将移除原小票。'):!photo?tr('选取后可预览，点保存才会上传。'):'');
  }
  function clear(){
    if (url) URL.revokeObjectURL(url);
    url=null;
    img.removeAttribute('src');
    preview.hidden=true;
    preview.setAttribute('aria-expanded','false');
    preview.querySelector('span').textContent=tr('展开小票');
  }
  function hide(){
    generation++;
    if (selecting) {
      failedPick=true;
      failure=tr('选图已中断，请重新选择或取消这次选图。');
      selecting=false;
    }
    busy=false;
    clear();
    labels();
  }
  function clearPickWarning(){
    const warning=form.closest('dialog')?.querySelector('#form-error');
    if (warning?.hasAttribute('data-photo')) {
      warning.classList.remove('visible');
      delete warning.dataset.photo;
    }
  }
  function changed(){
    clearPickWarning();
    form.dispatchEvent(new Event('input',{bubbles:true}));
    labels();
  }
  async function show(file){
    const turn=++generation;
    busy=true;
    selecting=!!file;
    failedPick=false;
    failure='';
    labels();
    try {
      const image=file?await preparePhoto(file):blob || await read();
      if (turn!==generation || !details.isConnected) return;
      if (!details.open || document.hidden) { hide();return; }
      clear();
      if (file) {
        blob=image;
        photo=ledger.uid();
        changed();
      }
      url=URL.createObjectURL(image);
      img.src=url;
      preview.hidden=false;
      preview.scrollIntoView({block:'nearest'});
    } catch(err) {
      // Collapsing the preview invalidates its image, not the loss of access
      // to the still-open expense. A detached editor belongs to another view.
      if (!details.isConnected) return;
      if (err.status===404 && onLost) { onLost(err);return; }
      if (turn!==generation) return;
      failedPick=!!file;
      failure=err.status===404?tr('已无权查看这张小票。'):translatedError(err.message) || tr('照片处理失败，请重新选择。');
    } finally {
      if (turn===generation) { busy=false;selecting=false;labels(); }
    }
  }
  function picker(button,input){
    button.onclick=()=>input.click();
    input.onchange=()=>{
      const file=input.files[0];
      input.value='';
      if (file) show(file);
    };
  }
  picker(choose,find('photo-file'));
  picker(take,find('photo-camera'));
  note.oninput=labels;
  if (category) category.oninput=labels;
  view.onclick=()=>show();
  function select(token){
    hide();failure='';failedPick=false;photo=token;blob=null;changed();
  }
  find('skip-photo').onclick=()=>{failedPick=false;failure='';clearPickWarning();labels();};
  remove.onclick=()=>select(undefined);
  reset.onclick=()=>select(original);
  preview.onclick=()=>{
    const open=preview.getAttribute('aria-expanded')!=='true';
    preview.setAttribute('aria-expanded',String(open));
    preview.querySelector('span').textContent=open?tr('收起小票'):tr('展开小票');
    preview.scrollIntoView({block:'nearest'});
  };
  details.ontoggle=()=>{ if (!details.open) hide(); };
  labels();
  return {hide,labels,collect(row){
    if (busy) throw Object.assign(new Error(tr('正在处理照片，请稍后再保存。')),{photoRetry:true});
    if (failedPick) {
      details.open=true;
      throw Object.assign(new Error(tr('这次照片未选好。请重新选择或取消这次选图。')),{photoRetry:true});
    }
    if (category) row.category=category.value;
    row.note=existing && note.value===initialNote ? existing.note : note.value;
    if (photo) row.photo=photo;
    else delete row.photo;
    return {blob,remove:original!==photo?original:undefined};
  }};
}
