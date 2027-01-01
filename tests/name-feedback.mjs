// The same input event that ends a name must not hide its validation.
import {assert,run,device,url,register,action,click,modalClosed,bookId,latest,fit,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.23';
await run(async()=>{
  const p=await device('organizer',320);await p.goto(url);await register(p,'安');
  await action(p,'new-trip');await p.fill('#trip-name','车队');
  const field='#trip-members',error='#form-error';
  let posts=0;p.on('request',r=>{if(r.method()==='POST')posts++;});
  const states=[];
  for(const [n,raw] of ['安，','博,博,','Ａｌｅｘ、alex、','辰'.repeat(25)+'；'].entries()){
    await p.fill(field,raw);
    const visible=await p.isVisible(error);states.push(visible);
    assert.equal(await p.inputValue(field),raw);assert.equal(await p.locator('.token').count(),0);
    assert.equal(posts,0);await fit(p);
    if(!n)await shot(p,'duplicate-name');
    if(!before){assert(visible);assert.match(await p.innerText(error),n===3?/24/:/两位/);}
    await p.fill(field,'博');assert(!await p.isVisible(error));
  }
  if(before){console.log('BEFORE duplicate or long name warning visible',states);assert(states.every(seen=>!seen));return;}
  await p.keyboard.press('Enter');await p.fill(field,'博，');assert(await p.isVisible(error));
  assert.equal(await p.locator('.token').count(),1);
  await click(p,'.token');assert.equal(await p.inputValue(field),'博，');
  const afterRemove=await p.isVisible(error);
  await click(p,'#add-name');const afterAdd=await p.isVisible(error);
  console.log('old warning after removing and re-adding',afterRemove,afterAdd);
  if(BUILD_VERSION.version==='2.7.24'){assert(afterRemove&&afterAdd);return;}
  assert(!afterRemove&&!afterAdd);assert.equal(await p.locator('.token').count(),1);
  await p.fill(field,'安、安，');assert(await p.isVisible(error));await click(p,'.token');
  assert(await p.isVisible(error));assert.match(await p.innerText(error),/安/);
  await p.fill(field,'博，');assert.equal(await p.locator('.token').count(),1);
  await p.fill(field,'晨，');
  assert(!await p.isVisible(error));assert.equal(await p.locator('.token').count(),2);
  await click(p,'#create-trip');await modalClosed(p);assert.equal(posts,1);
  await p.reload();await p.waitForSelector('.journey');const t=await latest(p,await bookId(p));
  assert.deepEqual(t.members.map(m=>m.name),['安','博','晨']);
  console.log('PASS visible until correction, no tokens lost, one create and exactly three names');
});
