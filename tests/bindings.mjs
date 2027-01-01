import {assert,run,url,device,register,newBook,expense,save,net,action,click,close,ready,modalClosed,bookId,latest,inspect,fit,shot} from './cloud-fixture.mjs';
import {sharedData} from '../dist/shared.js';

const choose=async(p,name)=>{
  await action(p,'manage-members');
  await p.selectOption('#my-identity',{label:name});
  await p.waitForSelector('#confirm-binding');
};
async function loseReply(p,actionName){
  let count=0,block=false;
  await p.route('**/api/books/*',async r=>{
    const req=r.request();
    if(req.method()==='PATCH' && req.postDataJSON().action===actionName){
      count++;
      const result=await r.fetch();assert(result.ok());block=true;
      return r.abort();
    }
    if(block&&req.method()==='GET')return r.abort();
    return r.fallback();
  });
  await click(p,'#confirm-binding');
  await p.waitForSelector('#check-binding');
  assert.equal(await p.locator('#confirm-binding').count(),0);
  await shot(p,'pending-'+actionName);
  block=false;
  await click(p,'#check-binding');
  assert.equal(count,1);
  await p.unroute('**/api/books/*');
}
async function foreground(p){
  await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
}
await run(async()=>{
  const lead=await device('lead',390),friend=await device('realAlex',320);
  await lead.goto(url);await register(lead,'领队');await newBook(lead,'周末滑雪','Alex、Kevin、林');
  await action(lead,'share');await click(lead,'#start-share');
  const link=await lead.inputValue('#invite-link');
  await close(lead);
  await lead.reload();await lead.waitForSelector('.journey');
  const id=await bookId(lead);
  await friend.goto(link);await register(friend,'Alex');
  await friend.getByRole('button',{name:'Kevin',exact:true}).click();await friend.waitForSelector('#expenses-region');
  await expense(friend,'80','住宿',null,[1,2]);await save(friend);await net(friend,[0,-4000,4000,0]);
  const before=await latest(lead,id);
  const other=await device('realAlex',390);await other.goto(url);await other.waitForSelector('.journey');
  await latest(other,id);await expense(other,'33','旧标签页',null);
  await choose(friend,'Alex');await fit(friend);await shot(friend,'switch');
  await click(friend,'#modal [data-action=manage-members]');
  assert.equal(await friend.inputValue('#my-identity'),before.members[2].id);
  await close(friend);
  await choose(friend,'Alex');
  await loseReply(friend,'identity');
  await friend.waitForSelector('#modal [data-bill]');
  await shot(friend,'switched');
  const after=await latest(lead,id);
  assert.deepEqual(sharedData(after),sharedData(before));
  assert.equal(after.sync.revision,before.sync.revision+1);
  await click(other,'.save-expense');await other.waitForSelector('#form-error.visible');
  assert.match(await other.innerText('#form-error'),/身份/);
  other.once('dialog',d=>d.accept());await close(other);
  await click(friend,'#modal [data-bill]');await friend.waitForSelector('#copy-bill');
  assert.match(await friend.innerText('#modal-title'),/Kevin/);
  assert.match(await friend.innerText('.bill-row'),/Kevin.*80\.00/);
  await click(friend,'#modal [data-edit-expense]');await friend.selectOption('#expense-payer',{index:1});await save(friend);
  const fixed=await latest(lead,id);
  assert.equal(fixed.expenses.length,1);assert.equal(fixed.expenses[0].id,before.expenses[0].id);
  assert.equal(fixed.expenses[0].payer,fixed.members[1].id);
  assert.deepEqual(fixed.expenses[0].shares,before.expenses[0].shares);
  await net(lead,[0,4000,-4000,0]);
  console.log('PASS 80: changed binding with missing reply, unchanged old bill, stale tab refused, corrected only payer');

  const peer=await device('another',390);
  await peer.goto(link);await register(peer,'林');
  await peer.getByRole('button',{name:'林',exact:true}).click();await peer.waitForSelector('#expenses-region');
  await expense(peer,'12','独立支出',null);
  await latest(lead,id);
  const oldPanel=await device('lead',430);
  await oldPanel.goto(url);await oldPanel.waitForSelector('.journey');
  await latest(oldPanel,id);await action(oldPanel,'share');await oldPanel.waitForSelector('#copy-invite');
  assert.equal(await oldPanel.inputValue('#invite-link'),link);
  await action(friend,'manage-members');assert.equal(await friend.locator('[data-revoke]').count(),0);await close(friend);
  await expense(friend,'66','旧表单',null);
  await action(lead,'manage-members');await fit(lead);await shot(lead,'claimed');
  await click(lead,'[data-revoke="'+fixed.members[1].id+'"]');
  await fit(lead);await shot(lead,'revoke');
  await loseReply(lead,'revoke');
  await lead.waitForSelector('#my-identity');
  await close(lead);
  await foreground(friend);
  await friend.waitForSelector('#journeys');await modalClosed(friend);
  assert.equal(await friend.locator('[data-trip]').count(),0);
  if(await oldPanel.isEnabled('#copy-invite'))await click(oldPanel,'#copy-invite');
  await oldPanel.waitForSelector('#copy-invite:disabled');
  assert.equal(await oldPanel.inputValue('#invite-link'),'');
  assert.equal(await oldPanel.evaluate(()=>navigator.clipboard.copy),undefined);
  await click(oldPanel,'#reload-invite');await oldPanel.waitForSelector('#copy-invite:enabled');
  const next=await oldPanel.inputValue('#invite-link');assert(next && next!==link);
  await click(oldPanel,'#copy-invite');
  assert.equal(await oldPanel.evaluate(()=>navigator.clipboard.copy),next);
  await save(peer);
  const joined=await latest(lead,id);
  assert.equal(joined.expenses.length,2);
  assert.deepEqual(joined.expenses[0],fixed.expenses[0]);
  assert.equal(joined.expenses[1].amount,1200);
  await friend.goto(link);await friend.waitForSelector('#join-retry');await close(friend);
  await friend.goto(next);await friend.waitForSelector('#join-people');
  await friend.getByRole('button',{name:'Alex',exact:true}).click();await friend.waitForSelector('#expenses-region');
  const returned=await latest(friend,id);
  assert.deepEqual(sharedData(returned),sharedData(joined));assert.equal(returned.me,fixed.members[1].id);
  await inspect(friend);await inspect(lead);await inspect(peer);
  console.log('PASS selective withdrawal, old editor denied, stale link not copied, peer saved once and rejoin preserves bills');
});
