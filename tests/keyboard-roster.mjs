// Simulated viewport changes only. Check the input, not just the submit button.
import {assert,run,device,url,register,action,shot,fit,click,modalClosed,bookId,latest} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.22';
const measure=async(p,name)=>{
  await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done)))));
  const metrics=await p.evaluate(()=>{
    const field=document.querySelector('#trip-members'),body=document.querySelector('#modal .modal-body');
    const b=body.getBoundingClientRect(),r=field.getBoundingClientRect(),footer=document.querySelector('#create-trip').getBoundingClientRect();
    const center=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return [document.activeElement===field,center===field,r.top>=b.top-1 && r.bottom<=b.bottom+1 && r.left>=b.left-1 && r.right<=b.right+1,footer.bottom<=innerHeight+1,
      [r.top,r.bottom,b.top,b.bottom].map(Math.round)];
  });
  console.log(name,JSON.stringify(metrics));await shot(p,name);await fit(p);
  assert(metrics[0]);assert(metrics[3]);if(!before)assert(metrics[1]&&metrics[2]);
  return metrics[1]&&metrics[2];
};
await run(async()=>{
  const p=await device('roster',320);await p.goto(url);await register(p,'安');
  await action(p,'new-trip');await p.fill('#trip-name','车队');await p.keyboard.press('Enter');await p.keyboard.press('Enter');
  const input='#trip-members';
  await p.fill(input,'博、晨');await p.keyboard.press('Enter');await p.fill(input,'丁');
  await p.setViewportSize({width:320,height:380});const initial=await measure(p,'keyboard-shrunk');
  assert.equal(await p.inputValue(input),'丁');await p.keyboard.press('Enter');
  await p.fill(input,'东东、芳芳、郭、佳佳、林、苗苗、宁');await p.keyboard.press('Enter');
  const names=await measure(p,'more-names');assert.equal(await p.locator('.token').count(),10);
  await p.evaluate(()=>document.documentElement.style.fontSize='175%');await p.fill(input,'杨');
  const zoom=await measure(p,'large-typing');assert.equal(await p.inputValue(input),'杨');
  if(before){console.log('BEFORE kept input visible',initial,names,zoom);return;}
  await click(p,'#create-trip');await modalClosed(p);await p.waitForSelector('#expenses-region');
  await p.reload();await p.waitForSelector('.journey');const result=await latest(p,await bookId(p));
  assert.deepEqual(result.members.map(m=>m.name),['安','博','晨','丁','东东','芳芳','郭','佳佳','林','苗苗','宁','杨']);
  console.log('PASS 12 names kept including uncommitted last name, field and submit action visible');
});
