// The third person can reverse a transfer while another screen compares a duplicate.
import {assert,run,url,device,register,newBook,expense,save,net,action,click,close,
  ready,modalClosed,latest,bookId,inspect,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.2.2';

await run(async()=>{
  const a=await device('A',430),b=await device('B',390),c=await device('C',320);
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
  await click(c,'[data-undo-transfer]');await click(c,'#confirm-button');await modalClosed(c);
  await net(c,[4000,-4000,0]);
  await click(b,'#compare-existing');await ready(b);
  if(before) {
    await modalClosed(b);
    console.log('BEFORE original reversed, comparison discarded pending input, toast',await b.innerText('#toast'));
  }else{
    await b.waitForSelector('#form-error.visible');assert.match(await b.innerText('#form-error'),/变|撤销|核对/);
    assert.equal(await b.inputValue('#transfer-amount'),'40');
  }
  await shot(b,'reversed');
  const t=await latest(c,id);
  assert.equal(t.transfers.length,0);
  if(!before){
    b.once('dialog',d=>d.accept());await close(b);
    const latestB=await latest(b,id);assert.deepEqual(latestB.transfers,[]);
    await net(b,[4000,-4000,0]);
  }
  await inspect(b);await inspect(c);
  console.log(before?'BEFORE failure reproduced':'PASS draft preserved, no transfer restored, outstanding 4000');
});
