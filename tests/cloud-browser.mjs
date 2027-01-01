// Isolated Sites dispatch fixture, synthetic users, no real session, no production network.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { openDatabase } from '../services/sync/database.mjs';
import { demoState } from '../dist/ledger.js';
import worker from '../dist/server/index.js';

const require=createRequire(import.meta.url);
const { chromium }=require(require.resolve('playwright-core',{paths:['.cache/browser']}));
const db=openDatabase(':memory:');
const shots='.cache/cloud-browser';
await mkdir(shots,{recursive:true});
let browser,url,phase='setup',errors=0,actor;
const app=createServer(async(req,res)=>{
  try {
    const headers=new Headers(req.headers);
    const user=headers.get('x-fixture');
    headers.delete('x-fixture');
    if(user){
      headers.set('oai-authenticated-user-id',user);
      headers.set('oai-authenticated-user-email',user+'@example.invalid');
    }
    const origin=new URL(req.url,url);
    if(origin.pathname==='/signout-with-chatgpt'){res.writeHead(200,{'Content-Type':'text/html'}).end('Signed out');return;}
    const request=new Request(origin,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)&&{body:req,duplex:'half'})});
    const r=await worker.fetch(request,{DB:db});
    res.writeHead(r.status,Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch {errors++;res.writeHead(500).end();}
});
const ready=async page=>page.waitForFunction(()=>!document.body.hasAttribute('aria-busy'));
const click=async(p,selector)=>{await ready(p);await p.locator(selector).first().click();await ready(p);};
const action=(p,name)=>click(p,'[data-action="'+name+'"]:visible');
const shot=(p,name)=>p.screenshot({path:shots+'/'+name+'.png'});
const close=p=>action(p,'close-modal');
const modalClosed=p=>p.locator('#modal').waitFor({state:'hidden'});
const inspect=async p=>assert.deepEqual(await p.evaluate(async()=>[localStorage.length,sessionStorage.length,(await indexedDB.databases()).length,(await caches.keys()).length]),[0,0,0,0]);
const fit=async p=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && (!document.querySelector('dialog[open]') || document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth+1)));
async function device(name,width=390) {
  const context=await browser.newContext({viewport:{width,height:width<=430?844:920},locale:'zh-CN',isMobile:width<600,hasTouch:width<600,extraHTTPHeaders:name?{'x-fixture':name}:{}});
  await context.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await context.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{async writeText(t){this.copy=t;}}}));
  const page=await context.newPage();
  page.on('pageerror',err=>{errors++;console.error('PAGE ERROR',err.name,err.stack?.match(/(app|entry|sync)\.js:\d+:\d+/)?.[0]);});
  page.setDefaultTimeout(7000);
  actor=page;
  return page;
}
async function register(p,name) {
  await p.fill('#register-name',name);
  await click(p,'#account-form button');
  await p.locator('#journeys').waitFor();
}
async function newBook(p,title,names='') {
  await action(p,'new-trip');
  await p.fill('#trip-name',title);
  if(names)await p.fill('#trip-members',names);
  await click(p,'#create-trip');
  await modalClosed(p);
  await p.locator('#expenses-region').waitFor();
}
async function expense(p,amount,title,payer,selected,reuse=false) {
  actor=p;
  await action(p,'add-expense');
  await p.fill('#expense-amount',amount);
  if(title)await p.fill('#expense-title',title);
  if(payer!==null)await p.selectOption('#expense-payer',{index:payer});
  if(reuse)await click(p,'#same-people');
  const boxes=p.locator('input[name=participant]');
  if(selected)for(let i=0;i<await boxes.count();i++){
    const active=await boxes.nth(i).isChecked();
    if(reuse)assert.equal(active,selected.includes(i));
    else if(active!==selected.includes(i))await p.locator('.participant').nth(i).click();
  }
  await fit(p);
}
async function save(p) {
  await click(p,'.save-expense');
  await modalClosed(p);
}
async function enter(p){
  await p.reload();await p.waitForSelector('#journeys');
  await click(p,'[data-trip]');
  await p.waitForSelector('#expenses-region');
}
const net=async(p,values)=>{
  actor=p;
  await click(p,'[data-page=settlements]');
  const labels=await p.locator('.balance-row .value').allInnerTexts();
  assert.deepEqual(labels.map(x=>x==='已结清'?0:(x.includes('待付')?-1:1)*Number(x.replace(/[^\d]/g,''))),values);
};
const payment=async(p,amount)=>{
  await click(p,'[data-settle]');
  if(amount)await p.fill('#transfer-amount',amount);
  await click(p,'#confirm-button');await modalClosed(p);
};
try {
  app.listen(0,'127.0.0.1');await once(app,'listening');
  url='http://127.0.0.1:'+app.address().port+'/';
  browser=await chromium.launch({channel:'chrome',args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  phase='authentication';
  const guest=await device(null,320);
  await guest.goto(url);await guest.waitForSelector('a[href^="/signin-with-chatgpt"]');
  await fit(guest);await inspect(guest);await shot(guest,'login');
  const host=await device('one',1280);
  await host.goto(url);await host.waitForSelector('#account-form');
  await shot(host,'register');
  await register(host,'安');await newBook(host,'Tahoe 周末','博、晨、冬、雨');
  await expense(host,'600','首晚房费',null);await save(host);
  await action(host,'share');await click(host,'#start-share');
  const link=await host.inputValue('#invite-link');assert(link.startsWith(url+'#join='));
  await close(host);await inspect(host);
  console.log('PASS registration, login actions, private book, invitation');
  phase='claim';
  const early=await device('two');
  await early.goto(link);await register(early,'晨');
  await early.getByRole('button',{name:'晨',exact:true}).click();
  await early.waitForSelector('#expenses-region');
  assert.equal(early.url(),url);
  assert.match(await early.innerText('.totals button'),/120\.00/);
  await expense(early,'84.01','去程油费',null,[0,2,3]);await save(early);
  const late=await device('three',430);
  await late.goto(link);await register(late,'林');await actionIfVisible(late,'#join-other');
  await click(late,'#join-submit');await modalClosed(late);
  assert.match(await late.innerText('.totals button'),/0\.00/);
  await enter(host);
  assert.equal(await host.locator('.member-tag').count(),6);
  await expense(host,'660','次晚房费',1);await save(host);
  console.log('PASS nickname claim, self-add and history unchanged');
  phase='offline';
  await enter(early);await enter(late);
  await expense(early,'36','停车',4,[0,2,3],true);
  await shot(early,'split');
  await early.context().setOffline(true);
  await click(early,'.save-expense');
  await early.waitForSelector('#form-error.visible');
  assert.equal(await early.inputValue('#expense-amount'),'36');
  await inspect(early);
  await expense(late,'60','',null);await save(late);
  await early.context().setOffline(false);
  await save(early);
  await expense(early,'75','返程油费',3,[0,3,5]);await save(early);
  console.log('PASS offline guard, independent edits merged, reused roster across all-group entry');
  phase='balances';
  const start=[29499,42000,-19599,-23000,-20400,-8500];
  for(const p of [host,early,late]) {
    await enter(p);
    assert.equal(await p.locator('.expense-row').count(),6);
    assert.match(await p.innerText('.totals'),/1,515\.01/);
    await fit(p);await inspect(p);await net(p,start);
  }
  await shot(early,'balances');
  await click(host,'[data-settle="1"]');await host.fill('#transfer-amount','40');await click(host,'#confirm-button');
  await net(host,[25499,42000,-19599,-19000,-20400,-8500]);
  await action(host,'copy-settlement');
  assert.match(await host.evaluate(()=>navigator.clipboard.copy),/59\.00/);
  await click(host,'[data-undo-transfer]');await click(host,'#confirm-button');await net(host,start);
  await click(host,'[data-settle="1"]');await host.fill('#transfer-amount','40');await click(host,'#confirm-button');
  await payment(host);
  await net(host,[5900,42000,0,-19000,-20400,-8500]);
  await early.reload();await early.waitForSelector('.journey-balance');
  assert.equal(await early.innerText('.journey-balance'),'我已结清');
  for(let i=0;i<4;i++)await payment(host);
  const zero=[0,0,0,0,0,0];
  await net(host,zero);
  await expense(host,'24','补停车',4,[1,2,4,5]);await save(host);
  await net(host,[0,-600,-600,0,1800,-600]);
  for(let i=0;i<3;i++)await payment(host);
  await net(host,zero);await inspect(host);
  console.log('PASS Tahoe trip, partial payment and undo, paid vs settled, 2x zero, late expense');
  phase='cross-device';
  const second=await device('one',320);
  await second.goto(url);await second.waitForSelector('.journey');
  await shot(second,'home');await fit(second);
  await click(second,'.journey');await net(second,zero);
  await action(second,'share');await second.waitForSelector('#invite-link');
  assert.equal(await second.inputValue('#invite-link'),link);
  await click(second,'#rotate-invite');await click(second,'#confirm-button');
  assert.notEqual(await second.inputValue('#invite-link'),link);
  await close(second);
  await late.reload();await late.waitForSelector('#journeys');assert.equal(await late.locator('.journey').count(),0);
  await late.goto(link);await late.waitForSelector('#join-retry');await close(late);
  await inspect(second);await inspect(late);
  console.log('PASS cross-device access, ownership, rotation and revocation');
  phase='migration';
  const old=await device('four');
  await old.goto(url);await old.waitForSelector('#account-form');
  const prior=demoState();prior.trips[0].name='旧版雪团';
  await old.evaluate(v=>localStorage.setItem('snowshare-ledger-v1',JSON.stringify(v)),prior);
  await register(old,'迁移');await action(old,'migrate');
  await old.context().setOffline(true);await click(old,'#migrate-now');
  assert.equal(await old.evaluate(()=>localStorage.length),1);
  await old.context().setOffline(false);await click(old,'#migrate-now');
  await old.waitForSelector('.journey');await inspect(old);
  await old.reload();await old.waitForSelector('.journey');
  assert.match(await old.innerText('.journey'),'旧版雪团'.length?/旧版雪团/:/never/);
  await action(old,'account');await shot(old,'account');await click(old,'.logout');
  await old.waitForURL('**/signout-with-chatgpt*');
  console.log('PASS migration retry, verified cleanup, reload and logout');
  phase='mobile';
  const narrow=await device('five',320);
  await narrow.goto(url);await register(narrow,'小安');
  await newBook(narrow,'Mammoth 新年','乔、明、大白、可可、Mia、Frank、Sally、Tom、阿星、陈晨、冬');
  await expense(narrow,'100.01','车费',null,[0,4,9]);await save(narrow);
  await fit(narrow);await net(narrow,[6667,0,0,0,-3334,0,0,0,0,-3333,0,0]);
  await fit(narrow);await inspect(narrow);
  console.log('PASS narrow mobile layout and 12-person rounding');
  assert.equal(errors,0);
} catch(err) {
  const line=err.stack?.match(/cloud-browser\.mjs:(\d+):/)?.[1] || '-';
  console.error('FAIL',phase,err.name,'line',line,'errors',errors);
  if(phase==='setup')console.error(err.message.split('\n').slice(0,2).join(' ').slice(0,260));
  if(actor && !actor.isClosed()) console.error('UI',await actor.locator('h1,h2,#form-error.visible,#account-error:visible').allInnerTexts());
  process.exitCode=1;
} finally {
  await browser?.close();
  if(app.listening){app.closeAllConnections();app.close();}
  db.close();
}
async function actionIfVisible(p,selector) { if(await p.locator(selector).isVisible())await click(p,selector); }
