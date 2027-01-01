// The preview must not schedule a write, fetch a photo on its own, revive
// stale content after Back, or allow a delayed edit to turn into a new charge.
import {run,url,register,newBook,action,click,expense,save,assert,device,close,editExpense,latest,modalClosed,ready,inspect,shot,bucket,transport,fit,launchLocalChrome} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const frame=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
const open=async(p,id)=>{await click(p,'[data-edit-expense="'+id+'"]');await p.waitForSelector('#expense-detail');};
const leave=async p=>{await close(p);await modalClosed(p);};
const hold=predicate=>{
  const seen=Promise.withResolvers(),release=Promise.withResolvers();
  transport.intercept=async(req,res,pending)=>{
    if(!predicate(req))return;
    transport.intercept=null;
    const response=await pending;assert(response.ok);seen.resolve();await release.promise;
  };
  return {seen:seen.promise,resume:()=>release.resolve()};
};
await run(async()=>{
  const mixed=process.env.MIXED==='1';
  const chrome=mixed?await launchLocalChrome():null;
  try {
    const a=await device('lead',1100,chrome?{client:chrome}:{}),b=await device('driver',390);
    console.log('candidate',BUILD_VERSION.label,'mixed',mixed);
    await a.goto(url);await register(a,'小安');await newBook(a,'北坡周末','小博、小晨');
    await expense(a,'18.01','北坡停车',1);
    await click(a,'.entry-extras summary');await a.selectOption('#expense-category','travel');
    const note='北门 P2 · 一号车';await a.fill('#expense-note',note);
    const png=await a.evaluate(()=>{
      const c=document.createElement('canvas');c.width=620;c.height=362;
      const d=c.getContext('2d');d.fillStyle='#f4f8ff';d.fillRect(0,0,620,362);
      d.fillStyle='#154eac';d.fillRect(0,0,620,84);d.font='bold 30px system-ui';d.fillStyle='white';
      d.fillText('NORTH LOT   /   P2',30,54);d.fillStyle='#163358';d.fillText('DAY PARKING    ×    1',30,156);
      d.fillText('TOTAL                  $18.01',30,248);d.font='24px system-ui';d.fillText('DEMO RECEIPT',30,312);
      return c.toDataURL().split(',')[1];
    });
    await a.setInputFiles('#photo-file',{name:'demo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await a.waitForSelector('#photo-preview img');await save(a);await expense(a,'24','车上补给',0);await save(a);
    await action(a,'share');await click(a,'#start-share');
    const link=await a.inputValue('#invite-link'),book=new URL(link).hash.slice(6).split('.')[0];await close(a);
    await b.goto(link);await register(b,'小博');await b.getByRole('button',{name:'小博',exact:true}).click();
    await b.waitForSelector('#expenses-region');
    const t=await latest(a,book),[first,other]=t.expenses;let reads=0,writes=0;
    b.on('request',r=>{if(r.url().includes('/photos/'))reads++;if(r.method()!=='GET')writes++;});
    await open(b,first.id);await frame(b);
    assert.equal(await b.innerText('.detail-note p'),note);assert.equal(reads,0);
    assert.match(await b.innerText('.detail-mine'),/小博（我）/);assert.equal(await b.innerText('.detail-mine strong'),'$6.00');
    await shot(b,'detail-optional');await click(b,'#detail-photo');await b.waitForSelector('#detail-image[src]');
    await b.locator('#detail-image').evaluate(img=>img.decode());await fit(b);await shot(b,'detail-photo');
    await click(b,'#detail-photo');assert.equal(await b.getAttribute('#detail-image','src'),null);
    assert.equal(reads,1);assert.equal(bucket.writes,1);assert.equal(writes,0);
    assert.deepEqual((await latest(a,book)).expenses,t.expenses);
    // Pause approved image bytes, leave, then open an unrelated receipt.
    const photo=hold(req=>req.url.includes('/photos/'));
    await click(b,'#detail-photo');await photo.seen;await leave(b);await open(b,other.id);
    const late=b.waitForResponse(r=>r.url().includes('/photos/'));
    photo.resume();await (await late).finished();await frame(b);
    assert.equal(await b.locator('#modal img').count(),0);assert.equal(await b.innerText('.detail-main h3'),'车上补给');
    await leave(b);
    // Returning before a successful read must not reopen the editor.
    await open(b,first.id);
    const check=hold(req=>req.method==='GET' && req.url==='/api/books/'+book);
    await click(b,'#edit-expense');await check.seen;await leave(b);await open(b,other.id);
    const arrived=b.waitForResponse(r=>r.url()===url+'api/books/'+book);
    check.resume();await (await arrived).finished();await frame(b);
    assert.equal(await b.locator('#expense-form').count(),0);assert.equal(await b.innerText('.detail-main h3'),'车上补给');
    await leave(b);console.log('PASS opt-in image, no writes, late success ignored after Back');
    await open(b,first.id);await click(b,'#detail-photo');await b.waitForSelector('#detail-image[src]');
    await editExpense(a,'[data-edit-expense="'+first.id+'"]');await a.fill('#expense-title','北门停车');await save(a);
    // A normal ten-second polling interval, without a simulated clock.
    await b.waitForFunction(()=>document.querySelector('.detail-main h3')?.textContent==='北门停车',null,{timeout:15500});
    assert.equal(await b.getAttribute('#detail-image','src'),null);assert(await b.isVisible('#edit-warning'));
    await shot(b,'detail-updated');await leave(b);await open(b,first.id);
    assert(!await b.isVisible('#edit-warning'));
    // Explicit edit rechecks the original before the next automatic poll.
    await editExpense(a,'[data-edit-expense="'+first.id+'"]');await a.fill('#expense-amount','19.01');await save(a);
    await click(b,'#edit-expense');await b.waitForFunction(()=>document.querySelector('.detail-main>strong')?.textContent==='$19.01');
    assert.equal(await b.locator('#expense-form').count(),0);assert(await b.isVisible('#edit-warning'));
    await editExpense(b);assert.equal(await b.inputValue('#expense-amount'),'19.01');await leave(b);
    await open(b,other.id);await editExpense(a,'[data-edit-expense="'+other.id+'"]');
    await click(a,'[data-delete-expense]');await click(a,'#confirm-button');await modalClosed(a);
    await click(b,'#edit-expense');await modalClosed(b);
    assert.equal((await latest(a,book)).expenses.length,1);assert.equal(writes,0);
    await open(b,first.id);await click(b,'#detail-photo');await b.waitForSelector('#detail-image[src]');
    await b.evaluate(()=>window.dispatchEvent(new Event('offline')));
    assert.equal(await b.locator('#expense-detail *').count(),0);assert(!await b.isVisible('#edit-expense'));
    await b.evaluate(()=>window.dispatchEvent(new Event('online')));
    await b.waitForSelector('#detail-photo');assert.equal(await b.getAttribute('#detail-image','src'),null);
    assert(!await b.isVisible('#edit-warning'));
    // The app has no local credential. Switch its simulated provider identity
    // while a previously authorized image is still in flight.
    const previous=hold(req=>req.url.includes('/photos/'));
    await click(b,'#detail-photo');await previous.seen;
    await b.context().setExtraHTTPHeaders({'x-fixture':'other-session'});
    await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await modalClosed(b);
    const finish=b.waitForResponse(r=>r.url().includes('/photos/'));previous.resume();await (await finish).finished();await frame(b);
    assert.equal(await b.locator('#expense-detail,#detail-image,.expense-row').count(),0);
    assert(!/北门停车|北门 P2|北坡周末/.test(await b.innerText('body')));
    await inspect(a);await inspect(b);
    console.log('PASS normal poll, edit recheck, delete, offline and session switch, no stale photo');
  } finally {transport.intercept=null;await chrome?.close();}
});
