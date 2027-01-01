import {editExpense} from './cloud-fixture.mjs';
// Invite via a loopback URL, never an external account, live photo or external share.
import {seedBooks} from './seed-books.mjs';
import {demoState,allocate} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
import {execFileSync} from 'node:child_process';
import {assert,run,url,device,register,action,click,close,newBook,expense,save,net,latest,inspect,bucket,shot,fit,ready,modalClosed,transport} from './cloud-fixture.mjs';
const pick=async(page,text)=>{
  await click(page,'.entry-extras summary');await page.fill('#expense-note',text);
  const sample=await page.evaluate(label=>{
    const c=document.createElement('canvas');c.width=360;c.height=600;
    const d=c.getContext('2d');d.fillStyle='white';d.fillRect(0,0,360,600);
    d.fillStyle='#123d7a';d.font='bold 26px sans-serif';d.fillText(label,10,110);
    d.fillText('USD 18.01',10,180);
    return c.toDataURL().split(',')[1];
  },text);
  await page.setInputFiles('#photo-file',{name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(sample,'base64')});
  await page.waitForSelector('#photo-preview img');
};
const open=async(page,id)=>{await editExpense(page,'[data-edit-expense="'+id+'"]');await click(page,'.entry-extras summary');};
const defer=()=>{let release;const gate=new Promise(r=>release=r);return {gate,release};};
const watch=p=>p.evaluate(()=>{
  window.previews=0;
  const observe=()=>{if(document.querySelector('#photo-preview:not([hidden]) img[src]'))window.previews++;};
  new MutationObserver(observe).observe(document.body,{subtree:true,childList:true,attributes:true});
});
await run(async()=>{
  const a=await device('chief',320),b=await device('rider',390);
  await a.goto(url);await register(a,'安');await newBook(a,'雪票','博、晨');
  await action(a,'share');await click(a,'#start-share');const link=await a.inputValue('#invite-link');
  const id=new URL(link).hash.slice(6).split('.')[0];
  await close(a);await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
  await b.waitForSelector('#expenses-region');await expense(b,'18.01','停车',null);await pick(b,'停车票 A');await save(b);
  const first=(await latest(a,id)).expenses[0];assert(first.photo);
  await a.setViewportSize({width:320,height:460});
  await a.evaluate(()=>document.documentElement.style.fontSize='150%');
  for(const both of [false,true]){
    await expense(a,'18.01','停车',1);await pick(a,'停车票 B');
    await fit(a);await shot(a,'short');await click(a,'.save-expense');await a.waitForSelector('#compare-existing');
    assert.equal(bucket.writes,1);assert.equal(bucket.objects.size,1);await fit(a);await shot(a,'compare');
    assert.match(await a.innerText('.compare-rows'),/停车/);
    await click(a,both?'#compare-both':'#compare-existing');await modalClosed(a);
    if(!both){
      assert.equal(bucket.writes,1);assert.deepEqual((await latest(b,id)).expenses,[first]);
      assert.match(await a.innerText('#toast'),/未添加/);
    }
  }
  assert.equal(bucket.writes,2);assert.equal(bucket.objects.size,2);
  const [one,two]=(await latest(b,id)).expenses;assert.deepEqual(one,first);
  assert.notEqual(one.id,two.id);assert.notEqual(one.photo,two.photo);assert.equal(two.note,'停车票 B');
  assert.deepEqual(two.shares,one.shares);assert.equal(one.amount+two.amount,3602);await net(b,[-1202,2402,-1200]);
  console.log('PASS same payer, date, shares, amount and title; first decision 1 charge and file; second decision 2 distinct charges and files');
  // An actual old tab may edit a description but cannot drop a current attachment.
  const old=await device('chief',400);
  for(const file of ['app','entry','ledger','storage','sync','shared','migration']){
    const body=execFileSync('git',['show','12033c652e031847e81d2d5d5df2b7f71c91281a:dist/'+file+'.js'],{encoding:'utf8'});
    await old.route('**/'+file+'.js',r=>r.fulfill({status:200,contentType:'text/javascript',body}));
  }
  await old.goto(url);await old.waitForSelector('.journey');await latest(old,id);
  await click(old,'[data-edit-expense="'+two.id+'"]');await old.fill('#expense-title','停车南侧');await save(old);
  const after=(await latest(b,id)).expenses;
  assert.deepEqual(after,[one,{...two,title:'停车南侧'}]);
  await click(old,'[data-edit-expense="'+two.id+'"]');await click(old,'[data-delete-expense]');await click(old,'#confirm-button');
  await old.waitForSelector('#form-error.visible');assert.match(await old.innerText('#form-error'),/小票/);
  assert.deepEqual((await latest(a,id)).expenses,after);assert.equal(bucket.objects.size,2);await old.context().close();
  console.log('PASS actual 2.7.32 tab can edit without losing the file, cannot silently delete a receipt');
  // A response already approved by the service may still be inside the network
  // while this page learns that the session has changed. Observe intermediate DOM.
  const hold=defer(),seen=defer(),released=defer();
  await open(b,one.id);await watch(b);
  transport.intercept=async(req,res,pending)=>{
    if(!req.url.includes('/photos/'))return;
    transport.intercept=null;const r=await pending;
    assert.equal(r.status,200);seen.release();await hold.gate;released.release();
  };
  try{
    await click(b,'#view-photo');await seen.gate;
    await b.context().setExtraHTTPHeaders({'x-fixture':'someone-else'});
    await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await b.waitForSelector('#modal',{state:'hidden'});assert.equal(await b.locator('#expense-note').count(),0);
    const response=b.waitForResponse(r=>r.url().includes('/photos/'));
    hold.release();await released.gate;await (await response).finished();await ready(b);
    assert.equal(await b.evaluate(()=>window.previews),0);assert.equal(await b.locator('#photo-preview img[src]').count(),0);
    await inspect(b);
  }finally{hold.release();transport.intercept=null;}
  const friend=await device('rider',375);await friend.goto(url);await friend.waitForSelector('.journey');await latest(friend,id);
  await open(friend,one.id);await watch(friend);
  const waiting=defer(),resume=defer();
  const directory=url+'api/books';
  await friend.route(directory,r=>r.abort());
  bucket.beforeRead=()=>{waiting.release();return resume.gate;};
  try{
    await click(friend,'#view-photo');await waiting.gate;
    await action(a,'manage-members');await click(a,'[data-revoke]');await click(a,'#confirm-binding');
    await a.waitForSelector('#my-identity');await close(a);
    const reply=friend.waitForResponse(r=>r.url().includes('/photos/'));
    resume.release();assert.equal((await reply).status(),404);
    await friend.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    if(BUILD_VERSION.version==='2.8.1'){
      await friend.waitForSelector('#photo-state');
      console.log('after 404 prior note visible',await friend.isVisible('#expense-note'));
      assert(await friend.isVisible('#expense-note'));
      await friend.unroute(directory);
      await friend.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    }
    await friend.waitForSelector('#journeys');await ready(friend);
    await friend.waitForSelector('#expense-note',{state:'detached'});
    await friend.unroute(directory);
    assert.equal(await friend.locator('.journey').count(),0);assert.equal(await friend.evaluate(()=>window.previews),0);
    assert.equal(await friend.locator('#photo-preview img[src]').count(),0);
  }finally{resume.release();bucket.beforeRead=null;}
  await inspect(friend);await inspect(a);
  assert.deepEqual((await latest(a,id)).expenses,after);
  console.log('PASS switched account after an authorized GET and membership revoked mid-read, no stale image inserted');
  const source=demoState().trips[0],members=source.members.slice(0,3);
  const placeholder={...source.expenses[0],title:'支出',amount:1801,shares:allocate(1801,members.map(m=>m.id))};
  await seedBooks('legacy-photo',1,{...source,members,expenses:[placeholder]});
  const p=await device('legacy-photo',360);await p.goto(url);await p.waitForSelector('.journey');
  const oldId=await p.getAttribute('[data-trip]','data-trip');await click(p,'.journey');
  await editExpense(p,'.expense-row');await pick(p,'原始占位停车单');await save(p);
  const original=(await latest(p,oldId)).expenses[0];
  assert.equal(original.title,'支出');assert(original.photo);assert.deepEqual(original.shares,placeholder.shares);
  await editExpense(p,'.expense-row');await click(p,'#record-refund');await p.fill('#expense-amount','3');
  await p.selectOption('#expense-payer',{index:1});await save(p);
  const rows=(await latest(p,oldId)).expenses;
  assert.equal(rows[1].title,'原单退款');assert.equal(rows[1].refundOf,original.id);
  assert.deepEqual(rows[0],original);assert.equal(rows[1].note,'');assert(!rows[1].photo);
  // The only registered bookkeeper still enters separate tickets directly.
  for(let i=0;i<2;i++){await expense(p,'21','租板',1);await save(p);}
  assert.equal((await latest(p,oldId)).expenses.length,4);await inspect(p);
  console.log('PASS historical placeholder, unchanged shares, meaningful refund with no inherited extras, solo recorder no interruption');
});
