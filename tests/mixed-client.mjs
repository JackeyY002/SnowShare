// Simulate still-open 2.0.11 JS tabs using the current API. No live services.
import {execFileSync} from 'node:child_process';
import {assert,run,url,click,action,ready,close,device,register,newBook,bookId,latest,expense,inspect} from './cloud-fixture.mjs';

async function previous(page,files){
  for(const name of files) {
    const body=execFileSync('git',['show','05a2bbfcf85e80cf84ecf19a6f19e86cd8b3cc33:dist/'+name+'.js'],{encoding:'utf8'});
    await page.route('**/'+name+'.js',r=>r.fulfill({status:200,contentType:'text/javascript',body}));
  }
}
await run(async()=>{
  const host=await device('lead');
  await host.goto(url);await register(host,'领队');await newBook(host,'雪山','小雪、晨');
  await action(host,'share');await click(host,'#start-share');
  const link=await host.inputValue('#invite-link');await close(host);
  const old=await device('returning');
  await previous(old,['app','sync','entry','shared','ledger']);
  await old.goto(link);await register(old,'小雪');await click(old,'[data-join]');
  await old.waitForSelector('#expenses-region');await expense(old,'36','旧费用',null);
  await host.reload();await host.waitForSelector('.journey');const id=await bookId(host);
  await latest(host,id);
  const panel=await device('lead',430);
  await previous(panel,['sync']);
  await panel.addInitScript(()=>Object.defineProperty(navigator,'share',{value:async()=>{window.shared=true;}}));
  await panel.goto(url);await panel.waitForSelector('.journey');await latest(panel,id);
  await action(panel,'share');await panel.waitForSelector('#native-share');
  await action(host,'manage-members');await click(host,'[data-revoke]');await click(host,'#confirm-binding');
  await host.waitForSelector('#my-identity');await close(host);
  if(await panel.isEnabled('#native-share'))await click(panel,'#native-share');
  await panel.waitForSelector('#native-share:disabled');
  assert.equal(await panel.evaluate(()=>window.shared),undefined);
  assert.equal(await panel.inputValue('#invite-link'),'');
  if (await old.isVisible('.save-expense'))await click(old,'.save-expense');
  await old.waitForSelector('#journeys');await ready(old);
  assert.equal(await old.locator('.journey').count(),0);
  await old.goto(link);await old.waitForSelector('#join-retry');await close(old);
  const t=await latest(host,id);
  assert.equal(t.expenses.length,0);assert.equal(t.sync.claimed.length,1);
  await inspect(old);await inspect(panel);
  console.log('PASS old client cannot write or reuse old invitation; mixed owner tab will not send stale key to system share');
});
