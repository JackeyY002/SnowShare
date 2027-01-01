// An absent friend receives just one personal statement. They may have paid the original payer.
import {BUILD_VERSION} from '../dist/version.js';
import {run,assert,device,url,register,newBook,expense,save,net,click,action,close,
  modalClosed,payment,fit,shot,inspect,latest,bookId} from './cloud-fixture.mjs';
const before=BUILD_VERSION.version==='2.2.3';
await run(async()=>{
  const a=await device('leader',390);
  await a.goto(url);await register(a,'安');await newBook(a,'周末','博、晨、私下昵称');
  await expense(a,'30','与晨无关的房费',0,[1]);await save(a);
  await expense(a,'30','晨的租具',1,[2]);await save(a);
  await net(a,[3000,0,-3000,0]);
  async function copy(n){
    await click(a,'.balance-row:nth-of-type(3)');await a.waitForSelector('#copy-bill');
    await fit(a);await shot(a,'single-bill-'+n);
    const cover=await a.evaluate(()=>getComputedStyle(document.querySelector('dialog'),'::backdrop').backgroundColor);
    console.log('personal background',cover);
    if(BUILD_VERSION.version!=='2.3.1')assert(/^rgb\(/.test(cover) && cover!=='rgba(0, 0, 0, 0)');
    await click(a,'#copy-bill');
    const msg=await a.evaluate(()=>navigator.clipboard.copy);
    assert.match(msg,/晨的账单/);assert.match(msg,/晨的租具/);
    assert(!/私下昵称|与晨无关|join=|https?:|@|记录编号/.test(msg));
    assert(msg.includes('账本更新于'));
    if(n==='paid'){
      await a.evaluate(()=>navigator.clipboard.writeText=async()=>{throw Error('denied');});
      await click(a,'#copy-bill');await a.waitForSelector('#personal-copy');
      assert(!/私下昵称|与晨无关|join=|https?:|@/.test(await a.inputValue('#personal-copy')));
      assert.equal(await a.evaluate(()=>getComputedStyle(document.querySelector('dialog'),'::backdrop').backgroundColor),cover);
      await shot(a,'personal-fallback');
    }
    await close(a);return msg;
  }
  const owed=await copy('initial');
  assert.match(owed,/待付.*30\.00/);assert.match(owed,/安/);
  console.log('original payer appears in personal text',owed.includes('博'));
  if(before)assert(!owed.includes('博'));
  else {
    assert.match(owed,/博垫付/);assert.match(owed,/合并|抵扣/);
    assert.match(owed,/已转|已付|转过/);
  }
  await action(a,'transfer');await a.selectOption('#paid-by',{index:2});await a.selectOption('#paid-to',{index:1});
  await a.fill('#transfer-amount','30');await click(a,'#confirm-button');await modalClosed(a);
  await net(a,[3000,-3000,0,0]);const cleared=await copy('paid');
  assert.match(cleared,/已结清/);assert.match(cleared,/晨 支付给 博/);
  assert(!cleared.includes('待付')&&!cleared.includes('建议付'));
  const plan=a.locator('.payment:not(.history)');assert.equal(await plan.count(),1);
  assert.deepEqual(await plan.locator('b').allInnerTexts(),['博','我']);
  await payment(a);await net(a,[0,0,0,0]);
  await a.reload();await a.waitForSelector('.journey');const id=await bookId(a);
  const t=await latest(a,id);const [x,y,z]=t.members.map(m=>m.id);
  assert.deepEqual(t.transfers.map(r=>[r.from,r.to,r.amount]),[[z,y,3000],[y,x,3000]]);
  await inspect(a);
  console.log('PASS beneficiary statement, actual alternate recipient recorded, suggested transfer clicked and all zero');
});
