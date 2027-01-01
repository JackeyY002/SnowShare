// One personal message is all an unregistered skier sees. Show what is
// still due without burying it behind travel history or mixing in paid rows.
import {assert,run,device,url,click,close,shot,inspect,fit,net} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.7';
const sample=demoState().trips[0],members=sample.members.slice(0,4).map((m,i)=>({...m,name:['安','博','晨','无关昵称'][i]}));
const base={...sample.expenses[0],amount:75,date:'2026-12-31',note:'私密备注',title:'支出'};
function data(receiving,paid){
  const expenses=Array.from({length:48},(_,i)=>{
    const other=i<32?'p1':'p2';
    return {...base,id:'cost'+i,payer:receiving?'p3':other,shares:{[receiving?other:'p3']:75}};
  });
  expenses.push({...base,title:'不相关雪票',id:'extra',payer:'p4',shares:{p4:75}});
  const transfers=[];
  if(paid){
    transfers.push({from:'p3',to:'p1',date:'2027-01-01',amount:1185,id:'recorded'});
    expenses.push({...base,id:'credit',kind:'refund',mode:'custom',amount:30,payer:'p1',title:'退款',
      shares:{p3:30},refundOf:'cost0'});
  }
  return {...sample,members,expenses,transfers};
}
await run(async()=>{
  for(const mode of ['debtor','paid','creditor']){
    const receive=mode==='creditor',paid=mode==='paid',toA=paid?1185:2400,sign=receive?-1:1;
    await seedBooks(mode,1,data(receive,paid));
    const p=await device(mode,320);await p.goto(url);await click(p,'.journey');
    await net(p,[toA*sign,1200*sign,-(toA+1200)*sign,0]);
    await click(p,'[data-bill=p3]');await p.waitForSelector('#copy-bill');
    const expected=[(receive?'安 支付给 晨':'晨 支付给 安')+' $'+(toA/100).toFixed(2),
      (receive?'博 支付给 晨':'晨 支付给 博')+' $12.00'].map(line=>before?line:line.replace('支付给','还需付给'));
    for(const phrase of expected)assert((await p.innerText('.personal-summary')).includes(phrase));
    await click(p,'#copy-bill');const copy=await p.evaluate(()=>navigator.clipboard.copy);
    const lines=copy.split('\n'),due=lines.indexOf('待结算');
    assert(due>0);assert.deepEqual(lines.slice(due+1,due+3),expected);
    assert.equal(lines.filter(s=>s.startsWith('2026-12-31 ')).length,paid?49:48);
    assert.match(lines[1],receive?/待收 \$36\.00/:paid?/待付 \$23\.85/:/待付 \$36\.00/);
    if(paid){
      assert(copy.includes('已转账\n2027-01-01 晨 支付给 安 $11.85'));
      assert(copy.includes('本人抵扣 $0.30') && copy.includes('安收退款'));
    }
    assert(!/无关昵称|不相关雪票|私密备注|join=|https?:|@|cost[0-9]|recorded/.test(copy));
    await p.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
    await click(p,'#copy-bill');await p.waitForSelector('#personal-copy');
    const visible=await p.locator('#personal-copy').evaluate((el,i)=>{
      const line=parseFloat(getComputedStyle(el).lineHeight);
      return {line,top:el.scrollTop,height:el.clientHeight,fit:(i+3)*line<=el.clientHeight};
    },due);
    const manual=await p.inputValue('#personal-copy');
    assert.equal(manual.split('\n截至 ')[0],copy.split('\n截至 ')[0]);
    console.log(mode,'destination lines',due+2,due+3,'duplicate refund label',copy.includes('退款（退款）'),'preview',visible);
    await fit(p);await shot(p,'copy-'+mode);
    if(before){assert(due>=50);assert(!visible.fit);if(paid)assert(copy.includes('退款（退款）'));}
    else {
      assert.equal(due,2);assert(!copy.includes('退款（退款）'));assert(visible.fit);assert.equal(visible.top,0);
      if(!receive)assert(copy.indexOf('别重复付款')<copy.indexOf('2026-12-31'));
    }
    await close(p);await inspect(p);await p.context().close();
  }
});
