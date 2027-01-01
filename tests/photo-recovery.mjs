import {editExpense} from './cloud-fixture.mjs';
// Keep the first PUT in flight after the user loses the connection.
import {assert,run,url,click,action,device,register,newBook,save,expense,latest,shot,inspect,bucket,transport} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const old=BUILD_VERSION.version==='2.8.0';
const defer=()=>{let release;const gate=new Promise(r=>release=r);return {gate,release};};
const sample=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCAAEAAQDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AB//Z','base64');
await run(async()=>{
  const a=await device('photo-retry',360),other=await device('photo-retry',400);
  await a.goto(url);await register(a,'安');await newBook(a,'雪路','博、晨');
  await other.goto(url);await other.waitForSelector('.journey');
  const id=await other.getAttribute('[data-trip]','data-trip');
  await expense(a,'18.01','停车',null);
  await click(a,'.entry-extras summary');await a.fill('#expense-note','山脚第一张');
  await a.setInputFiles('#photo-file',{name:'test.jpeg',mimeType:'image/jpeg',buffer:sample});
  await a.waitForSelector('#photo-preview img');
  const hold=defer(),stored=defer(),done=defer();
  bucket.afterPut=async()=>{stored.release();await hold.gate;};
  transport.intercept=async(req,res,pending)=>{
    if (req.method!=='PUT')return;
    transport.intercept=null;
    await stored.gate;
    res.writeHead(503,{'content-type':'application/json'}).end('{}');
    await pending;done.release();
  };
  try{
    await click(a,'.save-expense');await a.waitForSelector('#form-error.visible');
    assert.match(await a.innerText('#form-error'),/核对/);
    assert.equal((await latest(other,id)).expenses.length,0);
    assert.equal(bucket.writes,1);
    const frozen=async()=>await a.isDisabled('#remove-photo') && await a.isDisabled('#take-photo') &&
      await a.isDisabled('#choose-photo') && await a.locator('#expense-note').evaluate(e=>e.readOnly);
    console.log('locked while first save uncertain',await frozen());
    if(!old)assert(await frozen());
    bucket.failPut=true;
    await click(a,'.save-expense');
    console.log('second save while first pending',await a.innerText('#form-error'));
    await shot(a,'uncertain');
    assert.equal(bucket.writes,2);
    if(!old){
      assert(await frozen());assert.match(await a.innerText('#form-error'),/核对/);
      assert.match(await a.innerText('#photo-state'),/核对/);
      await a.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      assert(await frozen());
    }
    bucket.failPut=false;hold.release();await done.gate;
    const first=(await latest(other,id)).expenses[0];assert(first.photo);
    if(old)await click(a,'#remove-photo');
    await save(a);assert.deepEqual((await latest(other,id)).expenses,[first]);
    console.log('after review attempts',bucket.writes,'retained original photo',!!first.photo,'removed by user',old);
    assert.equal(bucket.writes,2);assert.equal(bucket.objects.size,1);
    await editExpense(a,'.expense-row');await click(a,'[data-delete-expense]');await click(a,'#confirm-button');
    await a.waitForSelector('#restore-expense');bucket.failPut=true;
    await click(a,'#restore-expense');
    const available=await a.isVisible('#restore-expense');
    console.log('undo still available after temporary storage failure',available);
    assert.equal(available,!old);
    if(old)return;
    assert.equal((await latest(other,id)).expenses.length,0);
    bucket.failPut=false;await click(a,'#restore-expense');await a.waitForSelector('.expense-row');
    assert.equal(bucket.objects.size,1);assert.deepEqual((await latest(other,id)).expenses,[first]);
    await inspect(a);console.log('PASS late first write, failed retry, review and undo retain one file and original expense');
  }finally{hold.release();transport.intercept=null;}
});
