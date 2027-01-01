import test from 'node:test';
import assert from 'node:assert/strict';
import { toCents, allocate, balances, settlementPlan, validateState, demoState, validDate } from '../dist/ledger.js';

test('金额精确转换为整数分，并拒绝非金额输入', () => {
  assert.equal(toCents('0.29'),29);
  assert.equal(toCents('1000000.00'),100000000);
  assert.equal(toCents(' 12.3 '),1230);
  assert.equal(toCents('12,50'),1250);
  assert.equal(toCents('.5'),50);
  assert.equal(toCents(',03'),3);
  for (const bad of ['1,234','12,3.4','12,,5','.','12,']) assert.throws(()=>toCents(bad));
  for(const bad of ['-1','1.001','1e3','Infinity','NaN','1,000','1000000.01','']) assert.throws(()=>toCents(bad));
});
test('均摊正确分配一分钱的尾差，包括金额小于参与人数', () => {
  assert.deepEqual(allocate(100,['a','b','c']),{a:34,b:33,c:33});
  assert.deepEqual(allocate(1,['a','b','c']),{a:1,b:0,c:0});
  assert.throws(()=>allocate(0,['a']));
  assert.throws(()=>allocate(100,[]));
  assert.throws(()=>allocate(100,['a','a']));
});
test('按住宿晚数分摊按比例保留尾差，自定义金额必须正好合计', () => {
  assert.deepEqual(allocate(1001,['a','b'],'weights',{a:3,b:1}),{a:751,b:250});
  assert.deepEqual(allocate(1000,['a','b'],'custom',{a:'0',b:'10'}),{a:0,b:1000});
  assert.throws(()=>allocate(1000,['a','b'],'custom',{a:'4',b:'5.99'}));
  assert.throws(()=>allocate(1000,['a','b'],'weights',{a:0,b:1}));
  assert.throws(()=>allocate(1000,['a','b'],'weights',{a:1.5,b:1}));
  assert.throws(()=>allocate(1000,['a'],'unknown'));
});
test('跨金额与人数的分摊结果保持总额守恒，份额差值不超一分', () => {
  for(let size=1;size<=50;size++) {
    const ids=Array.from({length:size},(_,i)=>`p${i}`);
    for(const amount of [1,7,100,1001,99999999,100000000]) {
      const shares=Object.values(allocate(amount,ids));
      assert.equal(shares.reduce((s,n)=>s+n,0),amount);
      assert.ok(Math.max(...shares)-Math.min(...shares)<=1);
      const weights=Object.fromEntries(ids.map((id,i)=>[id,i+1]));
      assert.equal(Object.values(allocate(amount,ids,'weights',weights)).reduce((s,n)=>s+n,0),amount);
    }
  }
});
test('示例账本区分垫付款、实际消费与未参与租赁的人', () => {
  const t=demoState().trips[0], b=balances(t);
  assert.equal(t.expenses.reduce((s,e)=>s+e.amount,0),862800);
  assert.equal(b.p1.paid,376800);
  assert.equal(b.p1.owed,133200);
  assert.equal(b.p1.net,243600);
  assert.equal(b.p2.net,184800);
  assert.equal(b.p3.net,-55200);
  assert.equal(b.p4.net,-79200);
  assert.equal(b.p5.net,-147000);
  assert.equal(b.p6.net,-147000);
  assert.equal(Object.values(b).reduce((s,v)=>s+v.net,0),0);
});
test('付款人不必参与消费；每一笔结算都逐步减少剩余欠款', () => {
  const t=demoState().trips[0];
  t.expenses=[{id:'e1',title:'代购',category:'other',date:'2026-12-31',amount:10001,payer:'p1',shares:{p2:10001},mode:'equal',values:{},note:''}];
  assert.deepEqual(settlementPlan(t),[{from:'p2',to:'p1',amount:10001}]);
  t.transfers.push({id:'x1',from:'p2',to:'p1',amount:4000,date:'2026-12-31'});
  assert.deepEqual(settlementPlan(t),[{from:'p2',to:'p1',amount:6001}]);
});
test('完整结算归零，撤销恢复欠款，后加费用重新计算', () => {
  const s=demoState(), t=s.trips[0], plan=settlementPlan(t);
  assert.ok(plan.length<=t.members.length-1);
  t.transfers=plan.map((p,i)=>({...p,id:`t${i}`,date:'2026-12-31'}));
  assert.equal(settlementPlan(t).length,0);
  for(const b of Object.values(balances(t)))assert.equal(b.net,0);
  assert.doesNotThrow(()=>validateState(s));
  const transfer=t.transfers.pop();
  assert.equal(settlementPlan(t).reduce((s,p)=>s+p.amount,0),transfer.amount);
  t.transfers.push(transfer);
  t.expenses.push({id:'extra',title:'返程补给',category:'food',date:'2026-12-31',amount:5001,payer:'p1',shares:allocate(5001,['p1','p2']),mode:'equal',values:{},note:''});
  assert.deepEqual(settlementPlan(t),[{from:'p2',to:'p1',amount:2500}]);
  t.expenses.pop();
  assert.equal(settlementPlan(t).length,0);
});
test('备份校验拒绝无效引用、重复成员、坏日期和金额篡改', () => {
  assert.doesNotThrow(()=>validateState(demoState()));
  const mutations=[
    t=>t.members.push({...t.members[0]}),
    t=>t.members[1].name=t.members[0].name,
    t=>t.expenses[0].payer='missing',
    t=>t.expenses[0].shares.p1++,
    t=>t.expenses[0].date='2026-02-30',
    t=>t.expenses[0].mode='bogus',
    t=>t.expenses[0].amount=-1,
    t=>t.expenses[0].shares={missing:360000},
    t=>t.currency='bogus',
    t=>t.me='missing',
    t=>t.members[0].id='__proto__',
    t=>t.end='2025-12-31',
    t=>t.transfers.push({id:'x',from:'p1',to:'p1',amount:1,date:'2026-12-31'}),
  ];
  for(const mutate of mutations){const s=demoState();mutate(s.trips[0]);assert.throws(()=>validateState(s));}
  assert.equal(validDate('2026-02-29'),false);
  assert.equal(validDate('2028-02-29'),true);
});
test('已支付后删除原费用会形成反向退款余额，不遗失转账', () => {
  const t=demoState().trips[0];
  t.expenses=[{id:'e1',title:'取消雪票',category:'lift',date:'2026-12-31',amount:20000,payer:'p1',shares:{p1:10000,p2:10000},mode:'equal',values:{},note:''}];
  t.transfers=[{id:'x1',from:'p2',to:'p1',amount:10000,date:'2026-12-31'}];
  t.expenses=[];
  assert.deepEqual(settlementPlan(t),[{from:'p1',to:'p2',amount:10000}]);
});

test('按任意顺序记录方案中的转账，不改变其他待付款指令', () => {
  const source=demoState().trips[0], plan=settlementPlan(source);
  for(let mask=0;mask<2**plan.length;mask++) {
    const t=structuredClone(source);
    t.transfers=plan.filter((_,i)=>mask & (1<<i)).map((p,i)=>({...p,id:`transfer-${i}`,date:'2026-12-31'}));
    assert.deepEqual(settlementPlan(t),plan.filter((_,i)=>!(mask & (1<<i))));
  }
});
