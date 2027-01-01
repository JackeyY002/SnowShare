// Measure foreground handoff from the writer's PUT response, without reload,
// artificial focus signals, or a test clock. Count any extra reads separately.
import {setTimeout as delay} from 'node:timers/promises';
import {run,assert,url,device,register,newBook,click,action,close,latest,bookId,expense,save,ready,inspect} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.5';
const sleepUntil=ms=>delay(Math.max(0,ms-performance.now()));
const isIndex=r=>r.url()===url+'api/books' && r.method()==='GET';
function count(p){
  const times=[],detail=[];const start=performance.now();
  p.on('request',r=>{
    if(isIndex(r))times.push(Math.round(performance.now()-start));
    if(r.method()==='GET' && r.url().startsWith(url+'api/books/'))detail.push(Math.round(performance.now()-start));
  });
  return {times,detail,start};
}
async function handoff(editor,other,query) {
  const response=editor.waitForResponse(r=>r.request().method()==='PUT' && r.ok()).then(()=>performance.now());
  const saving=save(editor),start=await response;
  await other.waitForSelector(query,{timeout:15000});
  const wait=Math.round(performance.now()-start);
  await saving;
  return wait;
}
async function pair(){
  const a=await device('leader',1280),b=await device('friend',390);
  await a.goto(url);await register(a,'安');await newBook(a,'雪场','博、晨');
  await action(a,'share');await click(a,'#start-share');const link=await a.inputValue('#invite-link');await close(a);
  await a.reload();await a.waitForSelector('.journey');const id=await bookId(a);
  await b.goto(link);await register(b,'博');
  const friend=count(b);
  await b.getByRole('button',{name:'博',exact:true}).click();await b.waitForSelector('#expenses-region');
  const owner=count(a);await latest(a,id);
  await expense(b,'12','',null);
  const outward=await handoff(b,a,'.expense-row');
  const seen=await a.locator('[data-edit-expense]').getAttribute('data-edit-expense');
  await click(a,'[data-edit-expense]');await a.fill('#expense-title','去程停车');
  const back=await handoff(a,b,'.expense-row:has-text("去程停车")');
  console.log('foreground ms',outward,back,'index timings',owner.times,friend.times);
  if(!before)assert(outward<4500 && back<4500);
  const ownerBook=await latest(a,id),friendBook=await latest(b,id);
  assert.deepEqual(ownerBook.expenses,friendBook.expenses);assert.equal(ownerBook.expenses.length,1);
  const bill=ownerBook.expenses[0];
  assert.equal(bill.id,seen);assert.equal(bill.amount,1200);assert.equal(bill.payer,friendBook.me);
  assert.deepEqual(Object.values(bill.shares),[400,400,400]);assert.equal(bill.title,'去程停车');
  await inspect(a);await inspect(b);await a.context().close();await b.context().close();
  return id;
}
async function observe(id,mode) {
  const p=await device(mode==='private'?'solo':'leader',390);
  await p.goto(url);
  if(mode==='private'){
    await register(p,'丁');await newBook(p,'一个人');
    await p.reload();
  }
  await p.waitForSelector('.journey');
  if(mode==='private')id=await bookId(p);
  let release,started;
  const blocked=new Promise(done=>release=done),held=new Promise(done=>started=done);
  const book='[data-trip="'+id+'"]';
  if(mode==='slow')await p.route('**/api/books',async r=>{
    started();await blocked;return r.fallback();
  });
  const stats=count(p);
  const reading=p.waitForRequest(isIndex);
  await click(p,book);await p.waitForSelector('#expenses-region');await reading;
  if(mode==='slow')await held;
  if(mode==='editing')await expense(p,'32.18','',null);
  if(mode==='background')await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  if(mode==='offline')await p.context().setOffline(true);
  if(mode==='left'||mode==='reopen'){await p.goBack();await p.waitForSelector('#journeys');}
  if(mode==='reopen'){await click(p,book);await p.waitForSelector('#expenses-region');}
  await sleepUntil(stats.start+1000);
  const initial=stats.times.length,reads=stats.detail.length;
  await sleepUntil(stats.start+6250);release();
  await sleepUntil(stats.start+7300);
  const extra=stats.times.length-initial;
  console.log('first 7.3s',mode,'extra',extra,'index',stats.times,'details',stats.detail.length-reads);
  assert.equal(extra,mode==='quiet'&&!before?2:0);
  assert.equal(stats.detail.length,reads);
  if(mode==='editing')assert.equal(await p.inputValue('#expense-amount'),'32.18');
  if(mode==='quiet'){
    await sleepUntil(stats.start+12700);
    assert.equal(stats.times.length,initial+extra+1);
    console.log('steady cadence preserved',stats.times);
  }
  await inspect(p);await p.context().close();
}
await run(async()=>{
  console.log('build',BUILD_VERSION.label);
  const id=await pair();
  await Promise.all(['quiet','editing','slow','left'].map(s=>observe(id,s)));
  await Promise.all(['private','offline','background','reopen'].map(s=>observe(id,s)));
  console.log('PASS handoff with bounded foreground reads');
});
