// Someone joined with the literal nickname "我". It must not stand for the current user.
import {assert,run,device,url,click,action,fit,shot,inspect} from './cloud-fixture.mjs';
import {demoState,allocate} from '../dist/ledger.js';
import {seedBooks} from './seed-books.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.6.2';
const demo=demoState().trips[0],members=[{id:'p1',name:'安'},{id:'p2',name:'我'}];
const row=(id,payer,amount)=>({...demo.expenses[0],id,payer,title:'支出',amount,shares:allocate(amount,['p1','p2'])});
const expenses=[...Array.from({length:14},(_,i)=>row('other'+i,'p2',100)),row('mine','p1',1800),row('name','p2',1800)];
await run(async()=>{
  await seedBooks('literal',1,{...demo,members,expenses});
  const p=await device('literal',320);await p.goto(url);await p.waitForSelector('.journey');await click(p,'.journey');
  const pair=await p.locator('.txn-title strong').allInnerTexts();console.log('two captions',pair.slice(0,2));
  await click(p,'#find-expenses');await p.fill('#expense-query','我 18');
  const targets=async()=>p.locator('.expense-row:visible').evaluateAll(rows=>rows.map(e=>e.dataset.editExpense));
  const found=await targets();console.log('self query',found);
  if(!before){
    assert.notEqual(pair[0],pair[1]);assert.deepEqual(found,['mine']);
    await p.fill('#expense-query','昵称「我」 18');assert.deepEqual(await targets(),['name']);
  }
  await click(p,'[data-page=settlements]');await fit(p);await shot(p,'literal-nickname');
  const pair2=await p.locator('.parties b').allInnerTexts();
  await action(p,'copy-settlement');const copy=await p.evaluate(()=>navigator.clipboard.copy);
  console.log('settle parties',pair2,'copy literal nickname',copy.includes('昵称「我」'));
  if(!before){
    assert.deepEqual(pair2,['我','昵称「我」']);
    assert(copy.includes('安 支付给 昵称「我」 $7.00'));
    await click(p,'[data-bill=p2]');await click(p,'#copy-bill');
    const statement=await p.evaluate(()=>navigator.clipboard.copy);
    assert(statement.split('\n')[0].includes('昵称「我」的账单'));
    assert((await p.innerText('#modal')).includes('昵称「我」的账单'));
    await action(p,'close-modal');
    await click(p,'[data-settle]');assert((await p.innerText('#modal')).includes('昵称「我」'));
  }
  await inspect(p);
});
