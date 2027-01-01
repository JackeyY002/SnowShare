import {editExpense} from './cloud-fixture.mjs';
// A tab running the last hosted JS gets the latest book, not a stale
// revision. It must not push just half of a balanced refund correction.
import {execFileSync} from 'node:child_process';
import {run,assert,url,device,click,bookId,latest,net,modalClosed,inspect,shot} from './cloud-fixture.mjs';
import {demoState} from '../dist/ledger.js';
import {seedBooks} from './seed-books.mjs';
import {BUILD_VERSION} from '../dist/version.js';

const version='05a2bbfcf85e80cf84ecf19a6f19e86cd8b3cc33';
const previous=['app','sync','entry','ledger','shared','migration','storage']
  .map(name=>[name,execFileSync('git',['show',version+':dist/'+name+'.js'],{encoding:'utf8'})]);
const before=BUILD_VERSION.version==='2.7.21';
const base=demoState().trips[0];
const members=base.members.slice(0,2).map((m,i)=>({...m,name:i?'博':'安'}));
const room={...base.expenses[0],id:'room',amount:10001,payer:'p1',shares:{p1:5001,p2:5000}};
const first={...room,id:'first',kind:'refund',refundOf:room.id,mode:'custom',amount:1201,shares:{p1:601,p2:600}};
const next={...first,id:'second',amount:1001,shares:{p1:500,p2:501}};
const transfers=[{id:'cash',from:'p2',to:'p1',amount:4500,date:'2027-01-01'}];
const original=[room,first,next];
const remove=async(p,target,legacy=true)=>{
  await editExpense(p,'[data-edit-expense="'+target+'"]',legacy);await click(p,'[data-delete-expense]');await click(p,'#confirm-button');
};
await run(async()=>{
  const user='old-current',api=await seedBooks(user,1,{...base,members,expenses:original,transfers});
  const p=await device(user,320),newer=await device(user,390);
  const used=[];
  for(const [name,body] of previous)await p.route('**/'+name+'.js',r=>{
    used.push(name);return r.fulfill({status:200,contentType:'text/javascript',body});
  });
  await p.goto(url);await p.waitForSelector('.journey');const id=await bookId(p);
  const read=async()=>(await api('books/'+id)).trip;
  const puts=[];
  p.on('response',r=>{if(r.request().method()==='PUT')puts.push([r.request().postDataJSON().revision,r.status()]);});
  const initial=await latest(p,id);assert.deepEqual(initial.expenses,original);assert.equal(initial.sync.revision,1);
  for(const [name] of previous)assert(used.includes(name));
  await remove(p,'first');const result=await read();
  console.log('old JS files',new Set(used).size,'version',version.slice(0,7),'actual old tab writes',puts);
  assert.deepEqual(result.transfers,transfers);
  if(before){
    assert.deepEqual(puts,[[1,200]]);await modalClosed(p);assert.deepEqual(result.expenses,[room,next]);
    await net(p,[-1,1]);await shot(p,'ghost-cent');console.log('BEFORE paid 45 already, old current tab creates a 1 cent reverse payment');return;
  }
  assert.deepEqual(puts,[[1,422]]);await p.waitForSelector('#form-error.visible');
  assert.match(await p.innerText('#form-error'),/刷新/);await shot(p,'reload-needed');
  assert.deepEqual(result.expenses,original);assert.equal(result.sync.revision,1);
  await newer.goto(url);await newer.waitForSelector('.journey');
  await latest(newer,id);await remove(newer,'first',false);await modalClosed(newer);
  const corrected=await read();assert.deepEqual(corrected.expenses,[room,{...next,shares:{p1:501,p2:500}}]);
  assert.deepEqual(corrected.transfers,transfers);assert.equal(corrected.sync.revision,2);
  await latest(p,id);await net(p,[0,0]);
  await click(newer,'#restore-expense');await newer.waitForSelector('#restore-expense',{state:'hidden'});
  assert.deepEqual((await read()).expenses,original);
  await latest(p,id);await remove(p,'second');await modalClosed(p);
  const safe=await read();assert.deepEqual(safe.expenses,[room,first]);assert.deepEqual(safe.transfers,transfers);
  assert.deepEqual(puts,[[1,422],[3,200]]);await inspect(p);await inspect(newer);
  console.log('PASS old current tab refused harmful delete, new correction and undo exact, safe last refund still removable');
});
