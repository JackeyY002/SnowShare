// Build the Worker first. Add --coasts to record the same transfer on different local dates.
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
const coasts=process.argv.includes('--coasts');
const shot=async (page,name)=> {
  if(shots) await page.screenshot({path:'.cache/group/'+name+'.png'});
};
const active=page=>page.evaluate(()=>{
  const s=JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
  return s.trips.find(t=>t.id===s.active);
});
const waitSynced=(p,count)=>p.waitForFunction(n=>{
  const s=JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
  const t=s.trips.find(t=>t.id===s.active);
  return t.sync && t.expenses.length===n && JSON.stringify(t.expenses)===JSON.stringify(t.sync.base.expenses);
}, count, {timeout:19000});
const waitForWarning=p=>p.waitForSelector('#sync-warning:not([hidden])',{timeout:15000});
const click=(p,sel)=>p.locator(sel).filter({visible:true}).first().click();
const act=(p,id)=>click(p,'[data-action="'+id+'"]');
const close=p=>act(p,'close-modal');
const tab=(p,id)=>click(p,'[data-page="'+id+'"]');
const refresh=p=>p.evaluate(()=>dispatchEvent(new Event('online')));
async function submit(p) {
  await click(p,'[type="submit"][form="expense-form"]');
  await p.locator('#modal').waitFor({state:'hidden'});
}
async function addExpense(p,title,amount,{exclude,screenshot}={}) {
  const trip=await active(p);
  await act(p,'add-expense');
  assert.equal(await p.inputValue('#expense-payer'),trip.me);
  const checked=p.locator('#expense-form input[name="participant"]:checked');
  assert.equal(await checked.count(),trip.members.length);
  await p.fill('#expense-amount',amount);
  if(title) await p.fill('#expense-title',title);
  if(exclude) {
    const input=p.locator('input[name="participant"][value="'+exclude+'"]');
    await p.locator('label.participant').filter({has:input}).click();
    assert.equal(await input.isChecked(),false);
    assert.equal(await checked.count(),trip.members.length-1);
  }
  if(screenshot) await shot(p,screenshot);
  await submit(p);
}
function checkSplit(trip,title,payer,shares) {
  const expense=trip.expenses.find(e=>e.title===title);
  assert.ok(expense,title);
  assert.equal(expense.payer,payer);
  assert.equal(expense.mode,'equal');
  assert.deepEqual(expense.shares,shares);
  assert.equal(expense.amount,Object.values(shares).reduce((sum,n)=>sum+n,0));
}
let browser;
const errors=[];
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/';
  await mkdir('.cache/group',{recursive:true});
  browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
  const host=await browser.newContext({viewport:{width:1440,height:970},locale:'zh-CN',
    timezoneId:coasts?'America/Los_Angeles':undefined});
  const guest=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'zh-CN',
    timezoneId:coasts?'America/New_York':undefined});
  const a=await host.newPage(), b=await guest.newPage();
  for(const p of [a,b]){
    p.setDefaultTimeout(5500);
    p.on('pageerror',e=>errors.push(e.message));
  }
  await a.goto(url);
  await a.waitForSelector('#journeys');
  await shot(a,'desktop');
  await act(a,'new-trip');
  await a.fill('#trip-name','太浩湖周末');
  await a.fill('#my-name','安');
  await a.fill('#trip-members','博, 晨, 冬');
  await click(a,'#create-trip');
  await a.waitForSelector('#expenses-region');
  const fresh=await active(a);
  assert.equal(await a.evaluate(()=>JSON.parse(localStorage.getItem('snowshare-ledger-v1')).trips.length),1);
  assert.ok(!fresh.demo);
  assert.equal(fresh.currency,'USD');
  assert.equal(fresh.expenses.length,0);
  assert.deepEqual(fresh.members.map(m=>m.name),['安','博','晨','冬']);
  const [an,bo,chen,dong]=fresh.members.map(m=>m.id);

  // 晨只住第一晚，冬只住第二晚。每晚按实际住客平分。
  await addExpense(a,'第一晚住宿','300',{exclude:dong});
  await addExpense(a,'第二晚住宿','240',{exclude:chen,screenshot:'lodging'});
  const original=await active(a);
  checkSplit(original,'第一晚住宿',an,{[an]:10000,[bo]:10000,[chen]:10000});
  checkSplit(original,'第二晚住宿',an,{[an]:8000,[bo]:8000,[dong]:8000});
  await act(a,'share');
  await click(a,'#start-share');
  await a.waitForSelector('#invite-link');
  const link=await a.inputValue('#invite-link');
  assert.ok(link.startsWith(url+'#join='));
  await close(a);
  await b.goto(link);
  const people=b.locator('#join-people');
  await people.waitFor();
  assert.ok(b.url()===url,'The invite must be removed from the address bar');
  await people.getByRole('button',{name:'博',exact:true}).click();
  await b.waitForSelector('#expenses-region');
  assert.equal((await active(b)).me,bo);
  assert.equal((await active(a)).me,an);
  assert.deepEqual((await active(b)).expenses,original.expenses);
  await b.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));

  // 博在另一台设备垫付去程与返程，同行名单不同。
  await addExpense(b,'去程车费','75',{exclude:dong});
  await addExpense(b,'返程车费','60',{exclude:chen,screenshot:'rides'});
  await waitSynced(b,4);
  await refresh(a);
  await waitSynced(a,4);
  const after=await active(a);
  checkSplit(after,'去程车费',bo,{[an]:2500,[bo]:2500,[chen]:2500});
  checkSplit(after,'返程车费',bo,{[an]:2000,[bo]:2000,[dong]:2000});
  assert.deepEqual(after.expenses,(await active(b)).expenses);
  console.log('PASS names-only setup, USD, equal splits by night and ride, shared link, personal identities');

  await guest.setOffline(true);
  await b.reload();
  await b.waitForSelector('#expenses-region');
  await addExpense(b,'停车','12.13');
  await addExpense(b,'加油','50');
  assert.equal((await active(b)).expenses.length,6);
  await addExpense(a,'雪具','23.41');
  await waitSynced(a,5);
  await addExpense(a,'','13');
  await waitSynced(a,6);
  await guest.setOffline(false);
  await waitSynced(b,8);
  await refresh(a);
  await waitSynced(a,8);
  const reconnected=await active(b);
  assert.deepEqual(reconnected.expenses,(await active(a)).expenses);
  assert.equal(new Set(reconnected.expenses.map(e=>e.id)).size,8);
  checkSplit(reconnected,'支出',an,{[an]:325,[bo]:325,[chen]:325,[dong]:325});
  console.log('PASS offline reload, independent edits and reconnection, no duplicate expenses');
  await shot(b,'phone');
  await shot(a,'summary');
  await tab(a,'settlements');
  await click(a,'[data-bill="'+dong+'"]');
  assert.match(await a.innerText('#modal'),/80\.00/);
  await shot(a,'personal');
  await close(a);
  await tab(a,'overview');

  await guest.setOffline(true);
  const firstNight=original.expenses.find(e=>e.title==='第一晚住宿');
  for(const [p,name] of [[b,'本机房费'],[a,'第一晚房费']]) {
    await click(p,'[data-edit-expense="'+firstNight.id+'"]');
    await click(p,'#edit-expense');await p.waitForSelector('#expense-form');
    await p.fill('#expense-title',name);
    await submit(p);
  }
  await a.waitForFunction(id=>{
    const s=JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
    const shared=s.trips.find(t=>t.id===s.active).sync.base;
    return shared.expenses.some(e=>e.id===id && e.title==='第一晚房费');
  },firstNight.id);
  await guest.setOffline(false);
  await waitForWarning(b);
  await click(b,'#sync-warning button');
  await click(b,'#resolve');
  checkSplit(await active(b),'第一晚房费',an,{[an]:10000,[bo]:10000,[chen]:10000});
  assert.ok(await b.evaluate(id=>{
    const s=JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
    return s.trips.some(t=>!t.sync && t.expenses.some(e=>e.id===id && e.title==='本机房费'));
  },firstNight.id));
  console.log('PASS same-expense conflict preserved both versions');

  await guest.setOffline(true);
  if(coasts) {
    // 22:30 on Dec 31 in Los Angeles, 01:30 on Jan 1 in New York. Leave sync timers running.
    const instant=new Date('2027-01-01T06:30:00Z');
    await Promise.all([a.clock.setFixedTime(instant),b.clock.setFixedTime(instant)]);
  }
  for (const p of [b,a]) {
    await tab(p,'settlements');
    await click(p,'[data-settle="0"]');
    await p.fill('#transfer-amount','1.25');
    await click(p,'#confirm-button');
  }
  await a.waitForFunction(()=>{
    const s=JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
    return s.trips.find(t=>t.id===s.active).sync.base.transfers.length===1;
  });
  if(coasts) {
    for(const [page,date] of [[a,'2026-12-31'],[b,'2027-01-01']]) {
      const {transfers}=await active(page);
      assert.deepEqual(transfers.map(t=>[t.from,t.to,t.amount,t.date]),[[bo,an,125,date]]);
    }
  }
  await guest.setOffline(false);
  await waitForWarning(b);
  // Keep recording while the transfer is waiting for review.
  await tab(b,'overview');
  await addExpense(b,'待核对期间的停车费','6.25');
  await waitForWarning(b);
  await click(b,'#sync-warning button');
  if(coasts) {
    const prompt=await b.innerText('#modal[open]');
    assert.ok(prompt.includes('2026-12-31') && prompt.includes('2027-01-01'),
      'Show both local dates before resolving the transfer');
  }
  await click(b,'#one');
  const resolved=await active(b);
  checkSplit(resolved,'待核对期间的停车费',bo,{[an]:157,[bo]:156,[chen]:156,[dong]:156});
  assert.equal(resolved.transfers.length,1);
  assert.equal(resolved.transfers[0].amount,125);
  assert.deepEqual(resolved.transfers,(await active(a)).transfers);
  await waitSynced(b,9);
  await refresh(a);
  await waitSynced(a,9);
  assert.deepEqual((await active(a)).expenses,(await active(b)).expenses);
  if(coasts) {
    assert.equal(resolved.transfers[0].date,'2026-12-31');
    await tab(b,'settlements');
    for(const page of [a,b]) {
      const {transfers,sync}=await active(page);
      assert.deepEqual(transfers,resolved.transfers);
      assert.deepEqual(sync.base.transfers,resolved.transfers);
      // 博 owes $52.50 less one $1.25 transfer and $4.69 advanced for the others' parking.
      assert.equal(await page.innerText('[data-bill="'+bo+'"] .value'),'待付 $46.56');
      assert.equal(await page.innerText('[data-bill="'+an+'"] .value'),'待收 $323.94');
    }
    await tab(b,'overview');
    console.log('PASS US coasts: both local dates shown, one transfer and matching balances');
  }
  console.log('PASS concurrent transfer counted once, subsequent edits retained on both devices');

  await tab(a,'overview');
  await addExpense(a,'储物柜','4.00');
  await waitSynced(a,10);
  await refresh(b);
  await waitSynced(b,10);
  const updated=await active(b);
  checkSplit(updated,'储物柜',an,{[an]:100,[bo]:100,[chen]:100,[dong]:100});
  assert.equal(updated.transfers.length,1);
  assert.equal(updated.transfers[0].amount,125);
  assert.deepEqual(updated.transfers,(await active(a)).transfers);
  console.log('PASS new shared expense and retained transfer');

  await act(a,'share');
  await click(a,'#rotate-invite');
  await click(a,'#change-share');
  await a.waitForSelector('#invite-link');
  assert.ok(await a.inputValue('#invite-link')!==link);
  await close(a);
  await refresh(b);
  await waitForWarning(b);
  assert.match(await b.innerText('#sync-warning'),/失效/);
  await act(a,'share');
  await click(a,'#disconnect');
  await click(a,'#change-share');
  await a.waitForFunction(()=>{
    const s=JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
    return !s.trips.find(t=>t.id===s.active).sync;
  });
  const local=await active(a);
  assert.deepEqual(local.expenses,updated.expenses);
  assert.deepEqual(local.transfers,updated.transfers);
  assert.deepEqual(errors,[]);
  console.log('PASS invite rotation, revoked access, safe disconnect');
} catch(error) {
  if(String(error.stack ?? error).includes('#join=')) throw new Error('Invite flow failed (URL omitted)');
  throw error;
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  db.close();
}
