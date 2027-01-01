import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { demoState, settlementPlan, total } from '../dist/ledger.js';
import { mergeTrip, sharedData } from '../dist/shared.js';
test('同一支出双方各自新建才提示核对，仅标出本机新增的那笔', () => {
  const { base } = installments();
  const [old] = base.expenses;
  const [a, b] = base.members.map(m => m.id);
  const common = { ...old, id: randomUUID() };
  const mine = { ...old, id: randomUUID() };
  const theirs = { ...old, id: randomUUID(), kind: 'expense', mode: 'custom', shares: { [b]: 4000, [a]: 4000 } };
  const withNew = (...added) => ({ ...base, expenses: [old, common, ...added] });
  const local = withNew(mine);
  const result = mergeTrip(base, local, withNew(theirs));
  assert.deepEqual(result.conflicts, ['疑似重复支出']);
  assert.deepEqual(result.repeatedExpenses, [mine]);
  assert.deepEqual(result.merged.expenses.filter(e => e.id === mine.id), [mine]);
  assert.deepEqual(result.merged.expenses.filter(e => e.id !== mine.id), withNew(theirs).expenses);

  // Old and already shared IDs are not independent additions, even for identical amounts.
  for (const other of [
    withNew(), withNew(mine),
    withNew({ ...theirs, title: '过路费' }),
    withNew({ ...theirs, date: base.end }),
    withNew({ ...theirs, payer: b }),
    withNew({ ...theirs, kind: 'refund' }),
    withNew({ ...theirs, amount: 8200, shares: { [a]: 4100, [b]: 4100 } }),
    withNew({ ...theirs, shares: { [a]: 3999, [b]: 4001 } }),
    withNew({ ...theirs, shares: { [b]: 8000 } }),
  ]) {
    const distinct = mergeTrip(base, local, other);
    assert.deepEqual(distinct.conflicts, []);
    assert.deepEqual(distinct.repeatedExpenses, []);
    const ids = new Set([...local.expenses, ...other.expenses].map(e => e.id));
    assert.equal(distinct.merged.expenses.length, ids.size);
    assert.deepEqual(new Set(distinct.merged.expenses.map(e => e.id)), ids);
  }
});

test('同一笔转账双方同时登记时，要求核对，不能自动算两次', () => {
  const base=sharedData(demoState().trips[0]);
  const local=structuredClone(base), remote=structuredClone(base);
  const p={from:base.members[1].id,to:base.members[0].id,date:'2027-01-02',amount:12000};
  local.transfers.push({...p,id:randomUUID()});
  remote.transfers.push({...p,id:randomUUID()});
  const merged=mergeTrip(base,local,remote);
  assert.equal(merged.conflicts.length,1);
  assert.equal(merged.duplicates[0].id,local.transfers[0].id);
  remote.transfers[0].amount++;
  assert.equal(mergeTrip(base,local,remote).conflicts.length,0);
});

function installments() {
  const base = sharedData(demoState().trips[0]);
  base.members = base.members.slice(0, 2);
  const [a, b] = base.members.map(m => m.id);
  base.expenses = [{
    id: randomUUID(), title: '停车费', category: 'other', date: base.start, payer: a,
    amount: 8000, mode: 'equal', values: {}, shares: { [a]: 4000, [b]: 4000 }, note: '',
  }];
  const payment = () => ({ id: randomUUID(), from: b, to: a, amount: 2000, date: base.end });
  const first = payment(), second = payment();
  return { base, first, second, payment };
}

test('同向等额转账分别登记在相邻两天需核对，相隔两天则保留两笔', () => {
  const { base, first, second } = installments();
  const late = { ...second, date: '2027-01-01' };
  for (const [date, adjacent] of [['2026-12-31', true], ['2026-12-30', false]]) {
    const early = { ...first, date };
    for (const [mine, theirs] of [[early, late], [late, early]]) {
      const result = mergeTrip(base, { ...base, transfers: [mine] }, { ...base, transfers: [theirs] });
      assert.deepEqual(result.conflicts, adjacent ? ['疑似重复转账'] : []);
      assert.deepEqual(result.duplicates, adjacent ? [mine] : []);
      assert.deepEqual(result.merged.transfers, [theirs, mine]);
      if (!adjacent) assert.deepEqual(settlementPlan(result.merged), []);
    }
  }
});

test('同一支出或转账一端新记一笔、另一端新记两笔时不可按一对一处理', () => {
  const { base, payment } = installments();
  const expense = () => ({ ...base.expenses[0], id: randomUUID() });
  for (const [key, make, matches] of [
    ['expenses', expense, 'repeatedExpenses'],
    ['transfers', payment, 'duplicates'],
  ]) {
    const one = [make()], two = [make(), make()];
    const add = rows => ({ ...base, [key]: [...base[key], ...rows] });
    assert.equal(mergeTrip(base, add(one), add([two[0]])).ambiguous, false);
    for (const [mine, theirs] of [[one, two], [two, one]]) {
      const result = mergeTrip(base, add(mine), add(theirs));
      assert.equal(result.ambiguous, true);
      assert.equal(result.conflicts.length, 1);
      assert.deepEqual(result[matches], mine);
      assert.deepEqual(result.merged[key], [...base[key], ...theirs, ...mine]);
    }
  }
});

test('第一笔已有共同 ID，只有双方各自登记的第二笔等额付款需要核对', () => {
  const { base, first, second, payment } = installments();
  const mine = { ...base, transfers: [first, second] };
  const theirs = { ...base, transfers: [structuredClone(first), payment()] };
  const result = mergeTrip(base, mine, theirs);
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.duplicates.map(p => p.id), [second.id]);
  const once = result.merged.transfers.filter(p => p.id !== result.duplicates[0].id);
  assert.deepEqual(once, theirs.transfers);
  assert.deepEqual(settlementPlan({ ...base, transfers: once }), []);
});

test('同日或相邻日、同金额、同付款人且逐人份额相同的并发新增核对默认标题与规范化名称',()=>{
  const {base}=installments();
  const origin=base.expenses[0];
  const newRow=title=>({...origin,title,id:randomUUID()});
  const book=(...added)=>({...base,expenses:[origin,...added]});
  for (const [a,b] of [['支出','加油'],['加油','支出'],[' Gas ','ＧＡＳ'],['支出','支出']]){
    const mine=newRow(a),other=newRow(b);
    const result=mergeTrip(base,book(mine),book(other));
    assert.equal(result.counterpart.id,other.id);assert.deepEqual(result.repeatedExpenses,[mine]);
    assert.deepEqual(result.conflicts,['疑似重复支出']);
    for(const date of ['2026-12-28','2026-12-30']){
      const parallel={...other,date};
      assert.equal(mergeTrip(base,book(mine),book(parallel)).counterpart.id,other.id);
      // If the other ticket already existed when the form opened, a new
      // genuine charge on this day is still a routine addition.
      assert.deepEqual(mergeTrip(book(parallel),book(parallel,mine),book(parallel)).conflicts,[]);
    }
    assert(!mergeTrip(base,book(mine),book({...other,date:base.end})).conflicts.length);
    assert(!mergeTrip(base,book(mine),book({...other,kind:'refund'})).conflicts.length);
    assert(!mergeTrip(base,book(mine),book({...other,payer:base.members[1].id})).conflicts.length);
  }
  assert(mergeTrip(base,book(newRow('支出')),book(newRow('停车'),newRow('住宿'))).ambiguous);
  assert(!mergeTrip(base,book(newRow('停车')),book(newRow('高过路费'))).conflicts.length);
});

test('尾分轮换只放宽两张平分单，固定份额仍须逐人一致',()=>{
  const {base}=installments(),origin=base.expenses[0];
  const book=row=>({...base,expenses:[origin,row]});
  const one={...origin,id:randomUUID(),amount:1801,shares:{p1:901,p2:900}};
  const two={...one,id:randomUUID(),shares:{p2:901,p1:900}};
  assert.equal(mergeTrip(base,book(one),book(two)).counterpart.id,two.id);
  assert.deepEqual(mergeTrip(base,book(one),book({...two,mode:'custom'})).conflicts,[]);
  assert.deepEqual(mergeTrip(base,book({...one,mode:'weights'}),book(two)).conflicts,[]);
  assert.equal(mergeTrip(base,book(one),book({...two,mode:'custom',shares:one.shares})).counterpart.id,two.id);
});
