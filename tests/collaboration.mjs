// Build the Worker first. Use an ephemeral database and two independent browser contexts.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { openDatabase } from '../services/sync/database.mjs';
import worker from '../dist/server/index.js';

const require=createRequire(import.meta.url);
const {chromium}=require(require.resolve('playwright-core',{paths:['.cache/browser','.']}));
const db=openDatabase(':memory:');
const server=createServer(async (req,res)=>{
  const request=new Request('http://'+req.headers.host+req.url,{
    method:req.method,headers:req.headers,
    ...(req.method==='GET' ? {} : {body:req,duplex:'half'}),
  });
  const response=await worker.fetch(request,{DB:db});
  res.writeHead(response.status,Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});
const shots=process.argv.includes('--screenshots');
const shot=async (page,name)=> {
  if(shots) await page.screenshot({path:'.cache/group/'+name+'.png'});
};
const active=page=>page.evaluate(()=>{
  const s=JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
  return s.trips.find(t=>t.id===s.active);
});
const waitSynced=async (p,count)=>p.waitForFunction(n=>{
  const s=JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
  const t=s.trips.find(t=>t.id===s.active);
  return t.sync && t.sync.base.expenses.length===n && t.expenses.length===n;
}, count, {timeout:19000});
const click=(p,sel)=>p.locator(sel).filter({visible:true}).first().click();
const act=(p,id)=>click(p,'[data-action="'+id+'"]');
const close=p=>act(p,'close-modal');
const submit=p=>click(p,'[type="submit"][form="expense-form"]');
async function quick(p,name,amount) {
  await act(p,'add-expense');
  await p.fill('#expense-title',name);
  await p.fill('#expense-amount',amount);
  await submit(p);
  await p.locator('#modal').waitFor({state:'hidden'});
}
let browser;
const errors=[];
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/';
  await mkdir('.cache/group',{recursive:true});
  browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
  const host=await browser.newContext({viewport:{width:1440,height:970},locale:'zh-CN'});
  const guest=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'zh-CN'});
  const a=await host.newPage(), b=await guest.newPage();
  for(const p of [a,b]){
    p.setDefaultTimeout(5500);
    p.on('pageerror',e=>errors.push(e.message));
  }
  await a.goto(url);
  await a.waitForSelector('.hero-action');
  await shot(a,'desktop');
  await click(a,'.hero-action');
  await a.fill('#trip-name','太浩湖 · 周末两晚');
  await a.fill('#trip-location','Palisades Tahoe');
  await a.fill('#trip-start','2027-02-05');
  await a.fill('#trip-end','2027-02-07');
  await a.fill('#trip-members','安，博，晨，冬');
  assert.equal(await a.inputValue('#trip-currency'),'USD');
  await click(a,'[form="trip-form"]');
  await a.locator('#modal').waitFor({state:'hidden'});
  await act(a,'lodging');
  const who=(p,i,n)=>p.locator('.item-line').nth(i).locator('[data-line-person]').nth(n).click();
  const price=(p,i,v)=>p.locator('[data-field="price"]').nth(i).fill(v);
  await price(a,0,'300');
  await price(a,1,'240');
  await who(a,0,3);
  await who(a,1,2);
  await shot(a,'lodging');
  await submit(a);
  const original=await active(a);
  assert.deepEqual(original.members.map(m=>original.expenses[0].shares[m.id]),[18000,18000,10000,8000]);
  await act(a,'share');
  await click(a,'#start-share');
  await a.waitForSelector('#invite-link');
  const link=await a.inputValue('#invite-link');
  assert.ok(link.startsWith(url+'#join='));
  await close(a);
  await b.goto(link);
  await b.waitForSelector('#join-member');
  assert.equal(b.url(),url);
  await b.selectOption('#join-member',{label:'博'});
  await click(b,'#join-confirm');
  assert.equal((await active(b)).me,original.members[1].id);
  assert.equal((await active(a)).me,original.members[0].id);
  await b.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await act(b,'rides');
  await price(b,0,'75');
  await price(b,1,'60');
  await who(b,0,3);
  await who(b,1,2);
  await shot(b,'rides');
  await submit(b);
  await waitSynced(b,2);
  await a.evaluate(()=>dispatchEvent(new Event('online')));
  await waitSynced(a,2);
  const after=await active(a);
  assert.deepEqual(after.members.map(m=>after.expenses[1].shares[m.id]),[4500,4500,2500,2000]);
  console.log('PASS USD, individual nights and ride legs, shared link, personal identities');
  await guest.setOffline(true);
  await b.reload();
  await b.waitForSelector('.hero');
  await quick(b,'停车','12.13');
  await quick(b,'加油','50');
  assert.equal((await active(b)).expenses.length,4);
  await quick(a,'雪具','23.41');
  await waitSynced(a,3);
  await quick(a,'咖啡','13');
  await waitSynced(a,4);
  await guest.setOffline(false);
  await waitSynced(b,6);
  await a.evaluate(()=>dispatchEvent(new Event('online')));
  await waitSynced(a,6);
  assert.deepEqual((await active(b)).expenses,(await active(a)).expenses);
  assert.equal(new Set((await active(a)).expenses.map(e=>e.id)).size,6);
  console.log('PASS offline reload, independent edits and reconnection, no duplicate expenses');
  await shot(b,'phone');
  await shot(a,'summary');
  await click(a,'[data-bill="'+original.members[3].id+'"]');
  assert.match(await a.innerText('#modal'),/80\.00/);
  await shot(a,'personal');
  await close(a);
  await guest.setOffline(true);
  const old=original.expenses[0];
  for(const [p,name] of [[b,'本机房费'],[a,'两晚房费']]) {
    await click(p,'[data-edit-expense="'+old.id+'"]');
    await p.fill('#expense-title',name);
    await submit(p);
  }
  await a.waitForFunction(()=>JSON.parse(localStorage.getItem('snowshare-ledger-v1')).trips.at(-1).sync.base.expenses[0].title==='两晚房费');
  await guest.setOffline(false);
  await b.waitForSelector('#sync-warning:not([hidden])',{timeout:15000});
  await click(b,'#sync-warning button');
  await click(b,'#resolve');
  assert.equal((await active(b)).expenses[0].title,'两晚房费');
  assert.ok(await b.evaluate(()=>JSON.parse(localStorage.getItem('snowshare-ledger-v1')).trips.some(t=>t.expenses[0]?.title==='本机房费' && !t.sync)));
  console.log('PASS same-expense conflict preserved both versions');
  await guest.setOffline(true);
  for (const p of [b,a]) {
    await click(p,'[data-page="settlements"]');
    await click(p,'[data-settle="0"]');
    await p.fill('#transfer-amount','1.25');
    await click(p,'#confirm-button');
  }
  await a.waitForFunction(()=>JSON.parse(localStorage.getItem('snowshare-ledger-v1')).trips.at(-1).sync.base.transfers.length===1);
  await guest.setOffline(false);
  await b.waitForSelector('#sync-warning:not([hidden])',{timeout:15000});
  // Keep recording while the transfer is waiting for review.
  await click(b,'[data-page="overview"]');
  await quick(b,'待核对期间的停车费','6.25');
  await b.waitForSelector('#sync-warning:not([hidden])',{timeout:15000});
  await click(b,'#sync-warning button');
  await click(b,'#one');
  assert.equal((await active(b)).expenses.at(-1).title,'待核对期间的停车费');
  assert.equal((await active(b)).transfers.length,1);
  assert.equal((await active(b)).transfers[0].amount,125);
  assert.deepEqual((await active(b)).transfers,(await active(a)).transfers);
  await waitSynced(b,7);
  await a.evaluate(()=>dispatchEvent(new Event('online')));
  await waitSynced(a,7);
  assert.deepEqual((await active(a)).expenses,(await active(b)).expenses);
  console.log('PASS concurrent transfer counted once, subsequent edits retained on both devices');
  await click(a,'[data-page="overview"]');
  await act(a,'refund');
  await a.fill('#expense-amount','4.00');
  await submit(a);
  await waitSynced(a,8);
  await b.evaluate(()=>dispatchEvent(new Event('online')));
  await waitSynced(b,8);
  assert.equal((await active(b)).expenses.at(-1).kind,'refund');
  console.log('PASS shared refund and retained transfer');
  await act(a,'share');
  await click(a,'#rotate-invite');
  await click(a,'#change-share');
  await a.waitForSelector('#invite-link');
  assert.ok(await a.inputValue('#invite-link')!==link);
  await close(a);
  await b.evaluate(()=>dispatchEvent(new Event('online')));
  await b.waitForSelector('#sync-warning:not([hidden])');
  assert.match(await b.innerText('#sync-warning'),/失效/);
  await act(a,'share');
  await click(a,'#disconnect');
  await click(a,'#change-share');
  await a.waitForFunction(()=>!JSON.parse(localStorage.getItem('snowshare-ledger-v1')).trips.at(-1).sync);
  assert.equal((await active(a)).expenses.length,8);
  assert.deepEqual(errors,[]);
  console.log('PASS invite rotation, revoked access, safe disconnect');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  db.close();
}
