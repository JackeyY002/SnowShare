import {assert,run,url,device,register,newBook,action,click,close,ready,fit,shot,inspect,modalClosed} from './cloud-fixture.mjs';

await run(async()=>{
  const lead=await device('host',430),staff=await device('rider',390);
  await lead.goto(url);await register(lead,'领队');
  await newBook(lead,'雪山周末','朋友');
  await action(lead,'share');await click(lead,'#start-share');
  const link=await lead.inputValue('#invite-link');await close(lead);
  await staff.goto(link);await register(staff,'朋友');await click(staff,'[data-join]');
  await staff.waitForSelector('#expenses-region');
  await staff.reload();await staff.waitForSelector('.journey');
  const first=await staff.getAttribute('.journey','data-trip');
  for (let i=0;i<9;i++){
    await newBook(staff,'雪山周末','团友'+i);
    if(i===8){await action(staff,'share');await click(staff,'#start-share');await close(staff);}
    await staff.reload();await staff.waitForSelector('.journey');await ready(staff);
  }
  assert.equal(await staff.locator('.journey').count(),8);
  await action(staff,'account');await staff.fill('#profile-name','未保存昵称');
  await action(staff,'help');await click(staff,'#back-account');
  assert.equal(await staff.inputValue('#profile-name'),'未保存昵称');
  await staff.route('**/api/books/'+first,r=>r.abort());
  await action(staff,'delete-account');
  assert.match(await staff.innerText('#modal'),/未能核对/);
  assert.equal(await staff.locator('#confirm-button').count(),0);
  await staff.unroute('**/api/books/'+first);
  await action(staff,'delete-account');
  assert.equal(await staff.locator('[data-review]').count(),10);
  assert.equal(await staff.locator('.exit-path').filter({hasText:'停止共享'}).count(),1);
  assert.equal(await staff.locator('.exit-path').filter({hasText:'退出'}).count(),1);
  await fit(staff);await shot(staff,'exit-list');
  await click(staff,'[data-review="9"]');await staff.waitForSelector('.exit-guide');
  await action(staff,'edit-trip');
  assert.equal(await staff.locator('[data-action=delete-trip]').count(),0);
  await close(staff);await click(staff,'.exit-guide button');
  await click(staff,'[data-review="0"]');await staff.waitForSelector('.exit-guide');
  await action(staff,'share');await click(staff,'#leave');await click(staff,'#confirm-button');
  await staff.waitForSelector('[data-review]');
  assert.equal(await staff.locator('[data-review]').count(),9);
  await close(staff);
  await lead.reload();await lead.waitForSelector('.journey');
  assert.match(await lead.innerText('.journey'),/2 人/);
  console.log('PASS incomplete and full account review, 10 same-title trips, open, leave, list refreshed, shared book retained');

  const empty=await device('empty',320);await empty.goto(url);await register(empty,'访客');
  await action(empty,'account');await action(empty,'delete-account');
  await empty.waitForSelector('#confirm-button');
  await click(empty,'.modal-foot [data-action=close-modal]');await modalClosed(empty);
  await action(empty,'account');await action(empty,'delete-account');
  const other=await device('empty');await other.goto(link);await other.waitForSelector('#join-people');
  await click(other,'[data-join]');await other.waitForSelector('#expenses-region');
  await click(empty,'#confirm-button');await empty.waitForSelector('[data-review]');
  assert.equal(await empty.locator('#confirm-button').count(),0);
  await inspect(empty);await inspect(staff);
  console.log('PASS account closure cancellation and concurrent join prevent accidental deletion');
});
