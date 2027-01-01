// The third person can reverse a transfer while another screen compares a duplicate.
import {assert,run,url,device,register,newBook,expense,save,net,action,click,close,
  ready,modalClosed,latest,bookId,inspect,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.3.0';

await run(async()=>{
 for(const mode of ['existing','back','escape','again']){
  const a=await device('A'+mode,430),b=await device('B'+mode,390),c=await device('C'+mode,320);
  await a.goto(url);await register(a,'安');await newBook(a,'同一张转账','博、晨');
  await expense(a,'80','首晚',0,[0,1]);await save(a);
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link');await close(a);
  for(const [p,name] of [[b,'博'],[c,'晨']]){
    await p.goto(link);await register(p,name);await p.getByRole('button',{name,exact:true}).click();
    await p.waitForSelector('#expenses-region');
  }
  await a.reload();await a.waitForSelector('.journey');
  const id=await bookId(a);
  for(const p of [a,b]){
    await latest(p,id);await net(p,[4000,-4000,0]);
    await action(p,'transfer');
    await p.selectOption('#paid-by',{index:1});await p.selectOption('#paid-to',{index:0});
    await p.fill('#transfer-amount','40');
  }
  await click(a,'#confirm-button');await modalClosed(a);
  await click(b,'#confirm-button');await b.waitForSelector('#compare-existing');
  assert.match(await b.innerText('#modal'),/40\.00/);await shot(b,'compare-payment');
  await latest(c,id);await net(c,[0,0,0]);
  if(mode==='again'){
    await b.keyboard.press('Escape');await click(b,'#confirm-button');
    await b.waitForSelector('#compare-existing');await click(b,'#compare-existing');
    await modalClosed(b);const latestB=await latest(b,id);
    assert.equal(latestB.transfers.length,1);await net(b,[0,0,0]);
    console.log('PASS unchanged reopens decision and keeps original');
    for(const p of [a,b,c])await p.context().close();
    continue;
  }
  await click(c,'[data-undo-transfer]');await click(c,'#confirm-button');await modalClosed(c);
  await net(c,[4000,-4000,0]);
  if(mode==='existing')await click(b,'#compare-existing');
  else {
    if(mode==='escape')await b.keyboard.press('Escape');
    else await click(b,'.compare-rows [data-action=close-modal]');
    assert.equal(await b.inputValue('#transfer-amount'),'40');
    await click(b,'#confirm-button');
  }
  await ready(b);
  const restored=before && mode!=='existing';
  if(restored) {
    await modalClosed(b);
  }else{
    await b.waitForSelector('#form-error.visible');assert.match(await b.innerText('#form-error'),/变|撤销|核对/);
    assert.equal(await b.inputValue('#transfer-amount'),'40');
  }
  await shot(b,'reversed-'+mode);
  const t=await latest(c,id);
  console.log('after reversal',mode,'saved transfers',t.transfers.length);
  assert.equal(t.transfers.length,restored?1:0);
  if(restored)await net(c,[0,0,0]);
  else{
    b.once('dialog',d=>d.accept());await close(b);
    const latestB=await latest(b,id);assert.deepEqual(latestB.transfers,[]);
    await net(b,[4000,-4000,0]);
  }
  await inspect(b);await inspect(c);
  console.log(restored?'BEFORE reversed payment restored':'PASS draft preserved, no transfer restored, outstanding 4000');
  for(const p of [a,b,c])await p.context().close();
 }
});
