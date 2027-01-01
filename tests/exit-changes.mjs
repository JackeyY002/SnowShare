import {assert,run,url,device,register,newBook,action,click,close,ready,inspect,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';

await run(async()=>{
  const lead=await device('lead'),rider=await device('rider');
  await lead.goto(url);await register(lead,'领队');await newBook(lead,'临时同路','林');
  await action(lead,'share');await click(lead,'#start-share');
  const link=await lead.inputValue('#invite-link');await close(lead);
  await rider.goto(link);await register(rider,'林');await click(rider,'[data-join]');
  await rider.waitForSelector('#expenses-region');
  await rider.reload();await rider.waitForSelector('.journey');
  await action(rider,'account');await action(rider,'delete-account');await rider.waitForSelector('[data-review]');
  await lead.reload();await lead.waitForSelector('.journey');await click(lead,'.journey');
  await action(lead,'manage-members');await click(lead,'[data-revoke]');await click(lead,'#confirm-binding');
  await lead.waitForSelector('#my-identity');await close(lead);
  await rider.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await rider.waitForFunction(()=>!document.querySelector('.journey'));
  await ready(rider);await shot(rider,'review-revoked');
  const stale=(await rider.innerText('body')).includes('临时同路');
  console.log('Revoked title in open account review',stale);
  assert.equal(stale,BUILD_VERSION.version==='2.2.1');
  assert.equal(await rider.locator('#confirm-button').count(),0);
  await inspect(rider);
});
