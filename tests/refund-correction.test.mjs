import {test} from 'node:test';
import assert from 'node:assert/strict';
import {refundRemoval} from '../dist/sync.js';

const sum=xs=>xs.reduce((s,v)=>s+v,0);
const spread=xs=>Math.max(...xs)-Math.min(...xs);
function series(n,total,sizes) {
  const ids=Array.from({length:n},(_,i)=>'p'+(i+1));
  const row=(amount,offset)=>Object.fromEntries(ids.map((k,i)=>
    [k,Math.floor(amount/n)+Number((i+n-offset%n)%n<amount%n)]));
  const bill={id:'purchase',mode:'equal',shares:row(total,0),amount:total};
  const expenses=[bill];let offset=0;
  for(const amount of sizes){
    expenses.push({id:'r'+expenses.length,amount,kind:'refund',refundOf:bill.id,shares:row(amount,offset)});
    offset+=amount;
  }
  assert(offset<=total);
  return {expenses};
}

test('removing a partial refund moves only the cents needed to keep the net cost equal',t=>{
  let cases=0,changes=0;
  for(const n of [2,3,4,5,6,7,8,9,10,11,12,25,50])for(let i=1;i<=64;i++){
    const sizes=[1+i%n,n+1,2*n-i%n,1+(i*7)%n,1,n*3+1];
    const gross=sum(sizes)+i-1;
    const book=series(n,gross,sizes),copy=structuredClone(book);
    const [bill,...credits]=book.expenses,ids=Object.keys(bill.shares);
    for(const omit of credits){
      const change=refundRemoval(book,omit);
      const others=credits.filter(r=>r!==omit);
      const before=ids.map(id=>bill.shares[id]-sum(others.map(e=>e.shares[id])));
      const target=sum(before)/n;
      const minMoves=Math.max(sum(before.map(x=>Math.max(0,x-Math.ceil(target)))),
        sum(before.map(x=>Math.max(0,Math.floor(target)-x))));
      assert.equal(!!change,minMoves>0);
      cases++;if(!change)continue;
      changes++;
      let moved=0;
      for(const [id,{before:old,after}] of change.changes){
        const orig=others.find(e=>e.id===id);assert.deepEqual(orig.shares,old);
        assert.equal(sum(Object.values(after)),orig.amount);
        assert.deepEqual(Object.keys(after),ids);assert(spread(Object.values(after))<=1);
        for(const key of ids){assert(after[key]>=0);moved+=Math.max(0,after[key]-old[key]);}
      }
      assert.equal(moved,minMoves);
      const after=ids.map(id=>bill.shares[id]-sum(others.map(e=>(change.changes.get(e.id)?.after||e.shares)[id])));
      assert(spread(after)<=1);assert.equal(sum(before),sum(after));
      for(const [k,id] of ids.entries())assert.equal(after[k]-before[k]+omit.shares[id],change.impact.shares[id]);
    }
    assert.deepEqual(book,copy);
  }
  t.diagnostic('independent cent allocations '+cases+', with correction '+changes);
});
test('preserve old unrelated, explicit and non-equal credit shares',()=>{
  const book=series(2,10001,[1201,1001]);
  const [bill,row,next]=book.expenses;
  assert.deepEqual(refundRemoval(book,row).impact.shares,{p1:600,p2:601});
  assert.equal(refundRemoval(book,next),undefined);
  assert.equal(refundRemoval(book,{...row,refundOf:undefined}),undefined);
  bill.mode='custom';assert.equal(refundRemoval(book,row),undefined);bill.mode='equal';
  next.values={p1:'5',p2:'5.01'};assert.equal(refundRemoval(book,row),undefined);
  delete next.values;
  next.shares={p1:490,p2:511};assert.equal(refundRemoval(book,row),undefined);
});
