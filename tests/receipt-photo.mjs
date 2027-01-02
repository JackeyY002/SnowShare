import {editExpense} from './cloud-fixture.mjs';
// Real image decoding, upload and preview. Only synthetic receipts and accounts.
import {assert,run,url,click,action,close,device,register,newBook,ready,save,latest,shot,fit,inspect,bucket,net,modalClosed,transport} from './cloud-fixture.mjs';
import { BUILD_VERSION } from '../dist/version.js';
const status=p=>p.innerText('#photo-state');
const picker=async(p,camera=false)=>{
  const pending=p.waitForEvent('filechooser');
  await click(p,camera?'#take-photo':'#choose-photo');
  const dialog=await pending;
  assert.equal(await dialog.element().getAttribute('id'),camera?'photo-camera':'photo-file');
  return dialog;
};
const cancelPick=async(p,camera=false)=>{
  const prompts=[];
  const dismiss=d=>{prompts.push(d.type());return d.dismiss();};
  p.on('dialog',dismiss);
  try {
    // An empty file list can fire change. Model the bubbling cancel from the actual chooser input.
    const dialog=await picker(p,camera);
    await dialog.element().evaluate(input=>input.dispatchEvent(new Event('cancel',{bubbles:true})));
    assert.deepEqual(prompts,[]);
    assert(await p.isVisible('#expense-form'));
  } finally {p.off('dialog',dismiss);}
};
const putImage=async(p,red=false)=>{
  const png=await p.evaluate(variant=>{
    const c=document.createElement('canvas');c.width=1200;c.height=2250;
    const d=c.getContext('2d');d.fillStyle='white';d.fillRect(0,0,c.width,c.height);
    d.fillStyle=variant?'#803626':'#173c76';d.fillRect(0,0,1200,180);
    d.fillStyle='white';d.font='bold 70px sans-serif';d.fillText('DEMO  /  SKI PARKING',70,110);
    d.fillStyle='#152e52';d.font='60px sans-serif';d.fillText('2027  ·  01  ·  01',70,350);
    d.fillText('DAY PASS   ×   1',70,600);d.fillRect(72,680,1050,4);
    d.font='bold 96px sans-serif';d.fillText('USD   18.01',70,830);
    d.font='54px sans-serif';d.fillText(variant?'REPLACEMENT':'ORIGINAL',72,1600);
    d.fillText('NOT A REAL RECEIPT',72,2050);
    return c.toDataURL('image/png').split(',')[1];
  },red);
  await (await picker(p,red)).setFiles({name:'secret-filename.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  try { await p.waitForFunction(()=>document.querySelector('#photo-state').innerText.includes('已选照片')); }
  catch(err){console.log('photo failure',await status(p),await p.evaluate(()=>[document.visibilityState,document.querySelector('.entry-extras').open]));await shot(p,'error');throw err;}
  await p.locator('#photo-preview img').evaluate(img=>img.decode());
  assert.equal(await p.locator('#photo-preview img').evaluate(img=>img.naturalHeight),2048);
};
const extras=async p=>{
  await click(p,'.entry-extras summary');await p.waitForSelector('#expense-note');
  assert.doesNotMatch(await p.innerText('.entry-extras'),/请先遮住姓名|卡号等敏感信息/);
  assert.equal(await p.locator('#photo-warning,[aria-describedby~="photo-warning"]').count(),0);
  assert(await p.isVisible('#choose-photo'));assert(await p.isVisible('#take-photo'));
};
const view=async p=>{await click(p,'#view-photo');await p.waitForSelector('#photo-preview img');await p.locator('#photo-preview img').evaluate(img=>img.decode());};
const open=async(p,e)=>editExpense(p,'[data-edit-expense="'+e.id+'"]');
const issue=async p=>{await click(p,'.save-expense');await p.waitForSelector('#form-error.visible');return p.innerText('#form-error');};
const changes=p=>p.locator('input[name=participant]:checked').count();
const note='仅团内 <b>保密</b> · 手套箱第二张';
await run(async()=>{
  console.log('build',BUILD_VERSION.label);
  const a=await device('lead',320),b=await device('skier',390);
  await a.goto(url);await register(a,'安');await newBook(a,'周末','博、晨');
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link'),id=new URL(link).hash.slice(6).split('.')[0];await close(a);
  await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();await b.waitForSelector('#expenses-region');
  await latest(a,id);
  let puts=0;
  a.on('request',r=>{if(r.method()==='PUT')puts++;});
  await action(a,'add-expense');await extras(a);await cancelPick(a);await click(a,'.entry-extras summary');
  await a.fill('#expense-amount','18.01');await a.selectOption('#expense-payer',{index:1});
  await fit(a);await shot(a,'quick');
  for(const empty of ['','  ','\u200b','支出',' 支　出 ']){
    await a.fill('#expense-title',empty);assert.match(await issue(a),/简短描述/);assert.equal(puts,0);
    assert.equal(await changes(a),3);assert.equal(await a.inputValue('#expense-amount'),'18.01');
  }
  await shot(a,'required');assert.equal(await a.locator('.quick-titles').count(),0);
  await a.fill('#expense-title','停车');assert.equal(await a.inputValue('#expense-title'),'停车');
  await a.fill('#expense-title',' 山脚停车 ');await extras(a);
  await a.fill('#expense-note',note);
  assert.equal(await a.getAttribute('#photo-camera','capture'),'environment');
  await cancelPick(a,true);
  assert.equal(await a.inputValue('#expense-amount'),'18.01');assert.equal(await a.inputValue('#expense-title'),' 山脚停车 ');
  assert.equal(await a.inputValue('#expense-note'),note);
  await a.setInputFiles('#photo-file',{name:'broken.png',mimeType:'image/png',buffer:Buffer.from('broken')});
  await a.waitForSelector('#skip-photo');assert.match(await issue(a),/照片/);assert.equal(puts,0);
  await click(a,'#skip-photo');await putImage(a);
  await cancelPick(a);assert(await a.isVisible('#photo-preview img'));
  console.log('PASS chooser cancellation leaves empty, edited and photo drafts open without discard prompts');
  assert.equal(bucket.writes,0);assert.equal(puts,0);assert(await a.isHidden('#form-error'));
  assert(await a.isVisible('.save-count'));await fit(a);await shot(a,'draft');
  await click(a,'#remove-photo');assert(await a.isHidden('#photo-preview'));await putImage(a);
  bucket.failPut=true;
  const msg=await issue(a);console.log('upload failure',msg);assert.match(msg,/小票上传失败/);
  assert.equal(await a.inputValue('#expense-note'),note);
  assert.equal((await latest(b,id)).expenses.length,0);assert.equal(bucket.objects.size,0);
  bucket.failPut=false;
  // Discard the JSON receipt only AFTER the real upload reached this worker.
  // WebKit's route.fetch cannot replay the browser's binary file request.
  let accepted=false;
  transport.intercept=async(req,res,pending)=>{
    if(req.method!=='PUT')return;
    transport.intercept=null;
    accepted=(await pending).ok;
    res.writeHead(200,{'content-type':'application/json'}).end('{');
  };
  assert.match(await issue(a),/核对/);assert(accepted);
  assert.equal(bucket.objects.size,1);
  const after=puts;
  await save(a);assert.equal(puts,after);assert.equal(bucket.objects.size,1);
  const t=await latest(b,id);assert.equal(t.expenses.length,1);
  const e=t.expenses[0];assert.equal(e.title,'山脚停车');assert.equal(e.note,note);assert(e.photo);
  assert.equal(e.payer,t.me);assert.deepEqual(Object.values(e.shares),[601,600,600]);
  assert(!JSON.stringify(t).includes('secret-filename'));assert(!JSON.stringify(t).includes('receipts/'));
  await net(b,[-601,1201,-600]);
  await click(b,'[data-bill]');await click(b,'#copy-bill');
  const personal=await b.evaluate(()=>navigator.clipboard.copy);assert(personal.includes('山脚停车'));
  await close(b);await action(b,'copy-settlement');const group=await b.evaluate(()=>navigator.clipboard.copy);
  for(const s of [personal,group]){assert(!s.includes(e.photo));assert(!/手套箱|https?:|secret-filename|blob:|join=|data:image|\/photos\//.test(s));}
  await latest(b,id);await open(b,e);await extras(b);assert.equal(await b.inputValue('#expense-note'),note);
  assert.equal(await b.locator('#expense-form b').count(),0);
  await view(b);await fit(b);await shot(b,'member');await click(b,'#photo-preview');
  assert.equal(await b.getAttribute('#photo-preview','aria-expanded'),'true');
  await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  assert(await b.isHidden('#photo-preview'));assert.equal(await b.getAttribute('#photo-preview img','src'),null);
  await view(b);await putImage(b,true);
  const key=[...bucket.objects.keys()][0];bucket.failPut=true;
  assert.match(await issue(b),/小票上传失败/);assert(bucket.objects.has(key));assert.equal(bucket.objects.size,1);
  assert.deepEqual((await latest(a,id)).expenses,[e]);bucket.failPut=false;
  await save(b);
  const newer=(await latest(a,id)).expenses[0];
  assert.notEqual(newer.photo,e.photo);assert.deepEqual({...newer,photo:e.photo},e);
  assert(!bucket.objects.has(key));assert.equal(bucket.objects.size,1);
  console.log('PASS no automatic upload, invalid image, failed put, lost delivery, other account read/replace, private copy and odd cents');
  await open(a,newer);await extras(a);await view(a);await click(a,'[data-delete-expense]');await click(a,'#confirm-button');
  await a.waitForSelector('#restore-expense');assert.equal(bucket.objects.size,0);
  assert.equal((await latest(b,id)).expenses.length,0);
  await click(a,'#restore-expense');await a.waitForSelector('.expense-row');assert.equal(bucket.objects.size,1);
  assert.deepEqual((await latest(b,id)).expenses,[newer]);
  await open(b,newer);await extras(b);await view(b);await click(b,'#remove-photo');await save(b);
  assert.equal(bucket.objects.size,0);
  const {photo,...textOnly}=newer;
  assert.deepEqual((await latest(a,id)).expenses,[textOnly]);
  await open(a,textOnly);await extras(a);await a.fill('#expense-note','');await putImage(a,true);await save(a);
  const photoOnly=(await latest(b,id)).expenses[0];assert(photoOnly.photo);assert.equal(photoOnly.note,'');
  assert.deepEqual(photoOnly.shares,e.shares);await open(b,photoOnly);await extras(b);await view(b);
  await close(b);await modalClosed(b);
  await open(a,photoOnly);await click(a,'#record-refund');await a.fill('#expense-amount','3');
  await a.selectOption('#expense-payer',{index:1});await extras(a);await a.fill('#expense-note','退回停车费');
  await save(a);const credit=(await latest(b,id)).expenses[1];assert.equal(credit.refundOf,e.id);
  assert.equal(credit.title,'山脚停车');assert.equal(credit.note,'退回停车费');assert(!credit.photo);
  await fit(b);await shot(b,'saved');await inspect(a);await inspect(b);
  console.log('PASS remove, delete and restore with original attachment, photo only, refund title, original row remains intact');
});
