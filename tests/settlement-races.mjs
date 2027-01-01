import {assert,run,url,device,register,newBook,expense,save,net,action,click,close,ready,modalClosed,bookId,latest,payment,inspect} from './cloud-fixture.mjs';

async function holdWrite(page) {
  let begin,release;
  const started=new Promise(done=>begin=done),resume=new Promise(done=>release=done);
  await page.route('**/api/books/*',async r=>{
    if(r.request().method()!=='PUT')return r.fallback();
    begin();await resume;await r.continue();
  });
  return {started,release};
}
async function clash(slow,fast,undo) {
  const gate=await holdWrite(slow);
  await click(slow,'[data-settle]');
  const stale=slow.locator('#confirm-button').click();
  await gate.started;
  try {
    if(undo){
      await click(fast,'[data-undo-transfer]');await click(fast,'#confirm-button');
    } else await payment(fast,'40');
  } finally {gate.release();}
  await stale;
  await slow.waitForSelector('#form-error.visible');
  assert.match(await slow.innerText('#form-error'),/待付款已变化/);
  await slow.unroute('**/api/books/*');
  await close(slow);
}

async function midnight(p,id,kind,dropBefore) {
  const before=await p.evaluate(()=>new Date(2027,0,8,23,59,30).getTime());
  await p.clock.setFixedTime(before);
  const charge=kind==='expenses';
  if(charge)await expense(p,'18.50',dropBefore?'雪板寄存':'停车',null);
  else {
    await click(p,'[data-page=settlements]');await click(p,'[data-settle]');
    await p.fill('#transfer-amount','3.70');
  }
  const submit=charge?'.save-expense':'#confirm-button';
  let write,attempt;
  await p.route('**/api/books/*',async r=>{
    if(r.request().method()!=='PUT')return r.fallback();
    const req=r.request();write=req.postDataJSON().trip[kind].at(-1);
    attempt=await req.headerValue('x-snowshare-write') || req.postDataJSON().writeId;
    if(!dropBefore)assert((await r.fetch()).ok());
    await r.abort();
  });
  await click(p,submit);
  if(!charge && dropBefore){
    // The other $3.70 was a genuine first payment on this same day.
    await p.waitForSelector('#compare-both');assert.equal(write,undefined);
    await click(p,'#compare-both');
  }
  await p.waitForSelector('#form-error.visible');
  assert.equal(write.date,'2027-01-08');assert(attempt);
  await p.unroute('**/api/books/*');
  await p.clock.setFixedTime(before+90000);
  let retried=0;
  await p.route('**/api/books/*',async r=>{
    if(r.request().method()==='PUT') {
      retried++;
      assert.equal(r.request().postDataJSON().writeId,attempt);
    }
    await r.fallback();
  });
  await click(p,submit);await modalClosed(p);await ready(p);
  await p.unroute('**/api/books/*');
  assert.equal(retried,dropBefore?1:0);
  const fresh=await latest(p,id);
  assert.deepEqual(fresh[kind].filter(row=>row.id===write.id),[write]);
  console.log('PASS midnight',kind,dropBefore?'not delivered':'response lost','original date, exact row, safe replay count',retried);
}

await run(async()=>{
  const a=await device('ana'), b=await device('ben');
  await a.goto(url);await register(a,'安');await newBook(a,'周末','博');
  await expense(a,'200','住宿',null);await save(a);
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link');await close(a);
  await b.goto(link);await register(b,'博');
  await b.getByRole('button',{name:'博',exact:true}).click();
  await b.waitForSelector('#expenses-region');await ready(b);
  await a.reload();await a.waitForSelector('.journey');
  const id=await bookId(a);
  for (const p of [a,b]){await latest(p,id);await net(p,[10000,-10000]);}
  await clash(a,b,false);
  for (const p of [a,b]) {
    const state=await latest(p,id);
    assert.deepEqual(state.transfers.map(t=>t.amount),[4000]);await net(p,[6000,-6000]);
  }
  console.log('PASS delayed 100 after 40 partial payment leaves exactly 60 due');
  await clash(b,a,true);
  for (const p of [a,b]) {
    const state=await latest(p,id);assert.deepEqual(state.transfers,[]);
    await net(p,[10000,-10000]);
  }
  console.log('PASS delayed 60 after 40 reversal rejected, debt restored to 100');
  await b.context().close();
  for (const kind of ['expenses','transfers'])for(const before of [false,true])await midnight(a,id,kind,before);
  await net(a,[11110,-11110]);await inspect(a);

  // Local validation must not create the business date of a future transfer.
  const before=await a.evaluate(()=>new Date(2027,0,10,23,59,30).getTime());
  await a.clock.setFixedTime(before);
  let puts=0;
  a.on('request',r=>{if(r.method()==='PUT')puts++;});
  await click(a,'[data-settle]');
  await a.fill('#transfer-amount','111.11');await click(a,'#confirm-button');
  assert.match(await a.innerText('#form-error'),/最多记 \$111\.10。若一次付了 \$111\.11/);
  assert.equal(puts,0);
  await a.clock.setFixedTime(before+90000);
  await a.fill('#transfer-amount','1.65');await click(a,'#confirm-button');await modalClosed(a);
  const corrected=await latest(a,id);
  assert.equal(puts,1);
  assert.equal(corrected.transfers.at(-1).amount,165);
  console.log('Corrected transfer date',corrected.transfers.at(-1).date);
  assert.equal(corrected.transfers.at(-1).date,'2027-01-11');
  await net(a,[10945,-10945]);await inspect(a);
  console.log('PASS a rejected amount before midnight does not backdate the first valid payment');
});
