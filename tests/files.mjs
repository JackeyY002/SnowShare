import {assert,run,ready,url,action,click,close,device,register,newBook,expense,save,inspect,modalClosed} from './cloud-fixture.mjs';
import {demoState} from '../dist/ledger.js';
async function download(p,type) {
  await action(p,'backup');
  const d=p.waitForEvent('download');
  await action(p,'export-'+type);
  const file=await d;
  const stream=await file.createReadStream(),bytes=[];
  for await(const part of stream)bytes.push(part);
  await file.delete();await close(p);
  return Buffer.concat(bytes);
}
await run(async()=>{
  const a=await device('files');
  await a.goto(url);
  const old=demoState();old.trips[0].name='保留的旧账';
  const key='snowshare-ledger-v1';
  await a.evaluate(([k,v])=>localStorage.setItem(k,v),[key,JSON.stringify(old)]);
  await register(a,'导出');
  await action(a,'migrate');
  assert.match(await a.innerText('#modal'),/保留的旧账/);
  await close(a);
  assert.equal(await a.evaluate(k=>localStorage.getItem(k),key),JSON.stringify(old));
  assert.equal(await a.locator('.journey').count(),0);
  await newBook(a,'行程','博');
  await expense(a,'8.01','=停车',null);await save(a);
  await action(a,'share');await click(a,'#start-share');
  const secret=(await a.inputValue('#invite-link')).split('.').at(-1);
  await close(a);
  const json=await download(a,'json'),csv=await download(a,'csv');
  for (const part of [json,csv]) {
    assert(!part.includes(secret));assert(!part.includes('#join='));
    assert(!part.includes('sync'));assert(!part.includes('receipts'));
  }
  assert.equal(JSON.parse(json).trips[0].expenses[0].amount,801);
  assert.match(csv.toString(),/'=停车/);assert.match(csv.toString(),/8\.01/);
  const b=await device('restore');
  await b.goto(url);await register(b,'读取');await newBook(b,'原来旅程');
  await action(b,'backup');
  await b.setInputFiles('#import-file',{name:'backup.json',mimeType:'application/json',buffer:json});
  await ready(b);await click(b,'#confirm-button');await modalClosed(b);
  assert.match(await b.innerText('.totals'),/8\.01/);
  await b.reload();await b.waitForSelector('#journeys');
  assert.equal(await b.locator('.journey').count(),2);
  assert.match(await b.innerText('#journeys'),/原来旅程/);await inspect(b);
  console.log('PASS decline migration, real JSON/CSV download without keys, independent private restoration');
});
