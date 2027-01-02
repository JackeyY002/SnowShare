// Isolated Sites dispatch fixture, synthetic users, no real session, no production network.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { openDatabase } from '../services/sync/database.mjs';
import worker from '../dist/server/index.js';

const require=createRequire(import.meta.url);
const engine=process.env.SNOWSHARE_BROWSER || 'chrome';
assert(['chrome','webkit'].includes(engine),'Choose chrome or webkit');
if(engine==='webkit') process.env.PLAYWRIGHT_BROWSERS_PATH=process.cwd()+'/.cache/webkit';
const { chromium,webkit }=require(require.resolve('playwright-core',{paths:['.cache/browser']}));
import {memoryBucket} from './photo-bucket.mjs';
export const bucket=memoryBucket();
export const transport={};
const db=openDatabase(':memory:');
const shots='.cache/'+(process.env.EVIDENCE || 'cloud-browser');
await mkdir(shots,{recursive:true});
let browser,url,errors=0,actor;
const app=createServer(async(req,res)=>{
  try {
    const headers=new Headers(req.headers);
    const user=headers.get('x-fixture');
    headers.delete('oai-authenticated-user-id');headers.delete('oai-authenticated-user-email');
    headers.delete('x-fixture');
    if(user){
      headers.set('oai-authenticated-user-id',user);
      headers.set('oai-authenticated-user-email',user+'@example.invalid');
    }
    const origin=new URL(req.url,url);
    if (origin.origin!==new URL(url).origin) {res.writeHead(403).end();return;}
    if (origin.pathname==='/signin-with-chatgpt') {
      const dest=new URL(origin.searchParams.get('return_to')||'/',url);
      if(dest.origin!==origin.origin || dest.hash) {res.writeHead(400).end();return;}
      res.writeHead(302,{Location:dest.href}).end();return;
    }
    if(origin.pathname==='/signout-with-chatgpt'){res.writeHead(200,{'Content-Type':'text/html'}).end('Signed out');return;}
    const request=new Request(origin,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)&&{body:req,duplex:'half'})});
    const pending=worker.fetch(request,{DB:db,BUCKET:bucket});
    if (transport.intercept) await transport.intercept(req,res,pending);
    const r=await pending;
    if (res.destroyed || res.writableEnded) return;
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
async function device(name,width=390,{client=browser,timezoneId,locale='zh-CN'}={}) {
  const context=await client.newContext({timezoneId,viewport:{width,height:width<=430?844:920},locale,isMobile:width<600,hasTouch:width<600,extraHTTPHeaders:name?{'x-fixture':name}:{}});
  await context.route('**/*',r=>{
    const address=r.request().url();
    return address.startsWith(url)||address.startsWith('blob:'+url)?r.continue():r.abort();
  });
  if (!interactive) await context.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{async writeText(t){this.copy=t;}}}));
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
// Use the actual row and Edit controls. Mixed-client tests explicitly mark
// pre-preview bundles, whose rows still go directly into a form.
export async function editExpense(p,selector,legacy=false) {
  if(selector)await click(p,selector);
  if(!legacy){
    await p.waitForSelector('#expense-detail');
    assert.equal(await p.locator('#modal form, #modal input, #modal select, #modal textarea').count(),0);
    await click(p,'#edit-expense');
  }
  await p.waitForSelector('#expense-form');
  await ready(p);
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
let interactive=false;
export const launchLocalChrome=()=>chromium.launch({headless:!interactive,channel:'chrome',
  args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
export async function start(options={}){
  interactive=!!options.interactive;
  app.listen(0,'127.0.0.1');await once(app,'listening');
  url='http://127.0.0.1:'+app.address().port+'/';
  browser=engine==='webkit'
    ? await webkit.launch({headless:!interactive})
    : await launchLocalChrome();
  console.log('BROWSER',engine,browser.version());
}
export async function stop() {
  await browser?.close();
  if(app.listening){app.closeAllConnections();app.close();}
  db.close();
  assert.equal(errors,0,'unexpected page or server errors');
}
export async function run(fn){
  try {await start(); await fn();}
  catch(e) {
    // No request URLs, credentials, form or account contents in test logs.
    console.error('FAIL', e.name, e.stack?.match(/[\w-]+\.mjs:\d+:\d+/g)?.slice(0,3));
    process.exitCode=1;
  } finally {await stop();}
}
export async function latest(p,id) {
  // An older dialog-close refresh can still answer during reload. Only read
  // requests that started after the new page committed its navigation.
  const requests=new Set();
  const track=req=>{if(req.method()==='GET' && req.url()===url+'api/books/'+id)requests.add(req);};
  const afterNavigation=frame=>{if(frame===p.mainFrame())p.on('request',track);};
  p.on('framenavigated',afterNavigation);
  const response=p.waitForResponse(r=>requests.has(r.request())&&r.ok());
  try {await p.reload(); await p.waitForSelector('#journeys');await ready(p);}
  finally {p.off('framenavigated',afterNavigation);p.off('request',track);}
  await click(p,'[data-trip="'+id+'"]');
  await p.waitForSelector('#expenses-region');
  return (await (await response).json()).trip;
}
export const bookId=async p=>p.locator('[data-trip]').first().getAttribute('data-trip');
export {assert,db,shots,browser,url,ready,click,action,shot,close,modalClosed,inspect,fit,device,register,newBook,expense,save,enter,net,payment,errors,actor};
