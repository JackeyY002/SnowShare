// Can the trip owner identify the charge using only a forwarded statement?
import {assert,run,device,url,click,close,save,shot,fit,inspect,latest,bookId} from './cloud-fixture.mjs';
import {demoState,allocate,allocateItems,total} from '../dist/ledger.js';
import {seedBooks} from './seed-books.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.6.1';
const demo=demoState().trips[0],members=demo.members.map((m,i)=>({...m,name:['安','博','晨','私下昵称','冬','南'][i]}));
const group=['p1','p2','p3'],date='2027-01-01';
const row=(id,amount,people=group,title='支出')=>({...demo.expenses[0],id,payer:'p2',date,amount,title,
  note:'私人备注',shares:allocate(amount,people)});
const other=Array.from({length:29},(_,i)=>row('other'+i,301+i,['p1','p2'],'其他人的支出'));
const original=[row('three',1800),row('four',2400,[...group,'p4']),row('absent',600,['p1','p2']),...other];
const textOnly=s=>s.split('\n截至 ')[0].trim();
const details=s=>s.split('\n').filter(line=>line.startsWith(date));
const lookup=async(p,query)=>{
  await p.fill('#expense-query',query);
  return p.locator('.expense-row:visible').evaluateAll(rows=>rows.map(r=>r.dataset.editExpense));
};
async function copy(p){
  await click(p,'[data-page=settlements]');await click(p,'.balance-row[data-bill=p3]');
  await fit(p);await click(p,'#copy-bill');
  const statement=await p.evaluate(()=>navigator.clipboard.copy);
  await p.evaluate(()=>navigator.clipboard.writeText=async()=>{throw Error('denied');});
  await click(p,'#copy-bill');await p.waitForSelector('#personal-copy');
  assert.equal(textOnly(await p.inputValue('#personal-copy')),textOnly(statement));
  assert(!/私下昵称|其他人的支出|私人备注|@|https?:|join=|p[1-6]|three|four|absent|器材|480\.00|498\.00|288\.00/.test(statement));
  await shot(p,'personal-copy-'+details(statement).length+'-'+p.viewportSize().width);
  await close(p);await click(p,'[data-page=overview]');
  return statement;
}
await run(async()=>{
  await seedBooks('finder',1,{...demo,members,expenses:original});
  const p=await device('finder',390);await p.goto(url);await p.waitForSelector('.journey');
  const id=await bookId(p);await click(p,'.journey');
  const msg=await copy(p),lines=details(msg);console.log(lines);
  assert.match(msg,/待付 \$12\.00/);assert.equal(lines.length,2);
  await click(p,'#find-expenses');
  const wrong=await lookup(p,'博 6');
  assert.deepEqual(wrong,['absent']);console.log('personal share lookup finds unrelated ticket',wrong);
  if(before){assert.equal(lines[0],lines[1]);return;}
  for(const [i,price,n,key] of [[0,'$18.00',3,'three'],[1,'$24.00',4,'four']]){
    const line=lines[i];
    assert(line.includes('博垫付')&&line.includes(n+' 人平分')&&line.includes('应摊 $6.00'));
    const copied=line.match(/整笔 (\$[\d.,]+)/)?.[1];assert.equal(copied,price);
    assert.deepEqual(await lookup(p,'博 '+copied),[key]);
  }
  await click(p,'.expense-row:visible');await p.fill('#expense-title','回程');await save(p);
  const trip=await latest(p,id);
  assert.equal(total(trip),total({expenses:original}));
  assert.deepEqual(trip.expenses,original.map(e=>e.id==='four'?{...e,title:'回程'}:e));
  await inspect(p);
  const items=[{label:'油费',date,people:group,amount:1800},{label:'器材',date,people:['p4','p5'],amount:48000}];
  const mixed={...row('item',49800),mode:'items',items,shares:allocateItems(items).shares};
  const special={...row('custom',28800),mode:'custom',shares:{p3:600,p5:28200}};
  const second=[...original,mixed,special,row('one-cent',1801),row('solo',1000,group,'热饮')];
  await seedBooks('mixed',1,{...demo,members,expenses:second});
  const b=await device('mixed',320);await b.goto(url);await b.waitForSelector('.journey');await click(b,'.journey');
  const otherCopy=await copy(b);
  const lines2=details(otherCopy);assert.equal(lines2.length,6);
  assert(lines2[4].includes('$18.01') && lines2[4].includes('应摊 $6.00'));
  assert(!lines2[2].includes('整笔') && !lines2[3].includes('整笔') && !lines2[5].includes('整笔'));
  assert(otherCopy.includes('油费'));await inspect(b);
  const pair=[original[0],special,original[2],...other];
  await seedBooks('private',1,{...demo,members,expenses:pair});
  const c=await device('private',360);await c.goto(url);await c.waitForSelector('.journey');await click(c,'.journey');
  const [equalLine,privateLine]=details(await copy(c));
  console.log('equal and custom with matching shares identical',equalLine===privateLine);
  if(BUILD_VERSION.version==='2.6.2')assert.equal(equalLine,privateLine);
  else {
    assert(equalLine.includes('整笔 $18.00') && !privateLine.includes('整笔'));
    await click(c,'#find-expenses');assert.deepEqual(await lookup(c,'博 $18.00'),['three']);
  }
  await inspect(c);
  console.log('PASS two exact original charges, only one title edited, same fallback text, item and custom privacy');
});
