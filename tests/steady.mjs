import {editExpense} from './cloud-fixture.mjs';
// --hour is a wall-time run. --check exercises only the actions, not the duration.
// Synthetic profiles, local Worker and in-memory SQLite; no external network.
import {setTimeout as delay} from 'node:timers/promises';
import {BUILD_VERSION} from '../dist/version.js';
import {assert,run,url,device,register,newBook,action,click,close,inspect,expense,save,
  ready,latest,bookId,net} from './cloud-fixture.mjs';

const mode=process.argv[2];
assert(['--check','--hour'].includes(mode));
const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
const trace=(...args)=>console.log(new Date().toISOString(),elapsed(),...args);
async function at(minute){
  if(mode==='--hour')await delay(Math.max(0,minute*60000-elapsed()));
}
const wake=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
async function visible(p,selector){
  await p.waitForSelector(selector,{timeout:15000});
  return ready(p);
}
async function rows(p,n){
  await p.waitForFunction(n=>document.querySelectorAll('.expense-row').length===n,n,{timeout:15000});
}
async function measured(editor,other,seen){
  const accepted=editor.waitForResponse(r=>r.url().startsWith(url+'api/books/') && r.request().method()==='PUT' && r.ok())
    .then(()=>performance.now());
  const saved=save(editor);
  const begin=await accepted;
  await seen(other);
  const ms=Math.round(performance.now()-begin);
  await saved;
  trace('foreground visibility ms',ms);
  assert(ms<=15000);
}
await run(async()=>{
  trace(mode,BUILD_VERSION.label);
  const lead=await device('lead',1280),peer=await device('lin',430);
  await lead.goto(url);await register(lead,'领队');await newBook(lead,'雪季周末','Alex、林');
  await action(lead,'share');await click(lead,'#start-share');
  const original=await lead.inputValue('#invite-link');await close(lead);
  await lead.reload();await visible(lead,'.journey');
  const id=await bookId(lead);
  await peer.goto(original);await register(peer,'林');
  await peer.getByRole('button',{name:'林',exact:true}).click();await visible(peer,'#expenses-region');
  const chat=await device(null,390);
  await chat.goto(original);await visible(chat,'a.button');
  await chat.context().setExtraHTTPHeaders({'x-fixture':'alex'});
  const pending=chat.context().waitForEvent('page',{timeout:7000});
  await chat.locator('a.button').click();
  const friend=await pending;friend.setDefaultTimeout(10000);
  await register(friend,'Alex');await friend.getByRole('button',{name:'Alex',exact:true}).click();
  await visible(friend,'#expenses-region');await chat.close();
  await latest(lead,id);
  await expense(friend,'12','停车',null);
  await measured(friend,lead,p=>rows(p,1));
  await editExpense(lead,'[data-edit-expense]');await lead.fill('#expense-title','去程停车');
  await measured(lead,friend,p=>visible(p,'.expense-row:has-text("去程停车")'));
  await friend.goto(original);await rows(friend,1);
  assert.equal(await friend.locator('.member-tag').count(),3);
  trace('login handoff, bidirectional edit and repeat invitation checked');

  await at(4);
  const companion=await peer.context().newPage();
  await companion.goto(url);await visible(companion,'.journey');
  await companion.bringToFront();
  // Some headless engines keep every tab visible. Mark that branch explicitly.
  const simulated=await peer.evaluate(()=>{
    if(document.hidden)return false;
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));return true;
  });
  const hiddenAt=elapsed();trace('background, simulated visibility',simulated);
  await at(6);
  await expense(lead,'30','首晚房费',null);await save(lead);
  await at(9);await peer.bringToFront();
  if(simulated)await peer.evaluate(()=>delete document.hidden);
  await wake(peer);await rows(peer,2);await companion.close();
  trace('returned to ledger after background ms',elapsed()-hiddenAt);
  await at(12);
  await rows(friend,2);
  const disconnected=elapsed();await friend.context().setOffline(true);
  await expense(friend,'18','回程',null);await click(friend,'.save-expense');
  await visible(friend,'#form-error.visible');assert.match(await friend.innerText('#form-error'),/还没保存/);
  trace('offline draft remains on open page');
  await at(15);
  await expense(lead,'9','同行停车',null);await save(lead);
  await at(18);
  assert.equal(await friend.inputValue('#expense-amount'),'18');
  await friend.context().setOffline(false);await save(friend);
  trace('reconnected after ms',elapsed()-disconnected);
  const base=await latest(lead,id);
  assert.deepEqual(base.expenses.map(e=>e.amount),[1200,3000,900,1800]);
  await at(21);
  const previous=await device('lead',390);await previous.goto(url);await visible(previous,'.journey');
  await latest(previous,id);await action(previous,'share');await visible(previous,'#invite-link');
  trace('second owner tab holding invitation');
  await at(24);
  await action(lead,'manage-members');await click(lead,'[data-revoke="'+base.members[1].id+'"]');
  await click(lead,'#confirm-binding');await visible(lead,'#my-identity');await close(lead);
  await wake(friend);await visible(friend,'#journeys');
  await wake(previous);await visible(previous,'#copy-invite:disabled');
  assert.equal(await previous.inputValue('#invite-link'),'');
  assert.equal((await latest(peer,id)).expenses.length,4);
  trace('withdrawal verified; third party still active');
  await at(27);
  await friend.goto(original);await visible(friend,'#join-retry');await close(friend);
  await action(lead,'share');await visible(lead,'#invite-link');
  const replacement=await lead.inputValue('#invite-link');
  assert(replacement!==original);await close(lead);await previous.context().close();
  trace('invalid old link denied');
  const rejoin=async(p,link,name)=>{
    await p.goto(link);await visible(p,'#join-people');
    await p.getByRole('button',{name,exact:true}).click();await visible(p,'#expenses-region');
  };
  await at(32);
  await rejoin(friend,replacement,'Alex');
  assert.deepEqual((await latest(friend,id)).expenses,base.expenses);
  trace('rejoined, no new member or charge');
  await at(36);
  await peer.context().setExtraHTTPHeaders({'x-fixture':'different'});
  await wake(peer);await visible(peer,'a.button');
  assert(!(await peer.innerText('body')).includes('雪季周末'));await inspect(peer);
  trace('wrong account cleared');
  await at(40);
  await peer.context().setExtraHTTPHeaders({'x-fixture':'lin'});
  await peer.goto(url);await visible(peer,'.journey');
  await latest(peer,id);await rows(peer,4);
  trace('original account still sees history');
  await at(44);
  await latest(lead,id);await action(lead,'share');await visible(lead,'#rotate-invite');
  await click(lead,'#rotate-invite');await click(lead,'#confirm-button');await visible(lead,'#invite-link');
  const rotated=await lead.inputValue('#invite-link');assert(rotated!==replacement);
  await close(lead);await wake(peer);await wake(friend);
  await visible(peer,'#journeys');await visible(friend,'#journeys');
  trace('group rotation checked');
  await at(48);
  await peer.goto(replacement);await visible(peer,'#join-retry');await close(peer);
  await rejoin(peer,rotated,'林');await rejoin(friend,rotated,'Alex');
  trace('both reclaimed original identities');
  await at(52);
  await latest(peer,id);await expense(peer,'6','最后停车',null);await save(peer);
  trace('last expense committed');
  await at(56);
  await rows(friend,5);await rows(lead,5);
  trace('five rows present on both foreground pages');
  await at(60);
  for(const [i,p] of [lead,friend,peer].entries()) {
    const t=await latest(p,id);
    assert.equal(t.me,base.members[i].id);assert.deepEqual(t.members,base.members);
    assert.equal(t.sync.claimed.length,3);assert.equal(t.transfers.length,0);
    assert.deepEqual(t.expenses.map(e=>e.amount),[1200,3000,900,1800,600]);
    assert.equal(new Set(t.expenses.map(e=>e.id)).size,5);
    assert.deepEqual(t.expenses.slice(0,4),base.expenses);
    await net(p,[1400,500,-1900]);await inspect(p);
  }
  if(mode==='--hour')assert(elapsed()>=3600000);
  trace('PASS all three clients, 5 expenses, 7500 cents, net 1400/500/-1900');
});
