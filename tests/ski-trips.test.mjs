import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocate, allocateItems, balances, demoState, settlementPlan, total, validateState,
} from '../dist/ledger.js';
import {
  exportBackup, MAX_BACKUP_BYTES, planImport, readBackup, serialize,
} from '../dist/storage.js';

const friday = '2027-01-08';
const saturday = '2027-01-09';
const sunday = '2027-01-10';

function skiTrip(id = 'ski') {
  return {
    id, name: '周末滑雪 ' + id, location: 'Tahoe', currency: 'USD',
    start: friday, end: sunday, me: 'a',
    members: ['a', 'b', 'c', 'd'].map(id => ({ id, name: id.toUpperCase() })),
    groups: [], expenses: [], transfers: [],
  };
}

const ledger = trip => ({ version: 1, active: trip.id, trips: [trip] });
const item = (label, date, amount, people) => ({ label, date, amount, people });
const sum = shares => Object.values(shares).reduce((s, value) => s + value, 0);

function bill(id, category, payer, items, extras = {}) {
  const { amount, shares } = allocateItems(items, extras);
  return {
    id, title: id, date: items[0].date, category, payer, mode: 'items',
    items, extras, amount, shares, note: '',
  };
}

test('晚到一人，按单晚房价与入住名单分账，和整单按人晚分账可分别复核', () => {
  const t = skiTrip();
  const lodging = bill('lodging', 'stay', 'a', [
    item('第一晚', friday, 24_000, ['a', 'b']),
    item('第二晚', saturday, 30_000, ['a', 'b', 'c']),
  ]);
  t.expenses.push(lodging);
  assert.equal(total(t), 54_000);
  assert.deepEqual(lodging.shares, { a: 22_000, b: 22_000, c: 10_000 });
  assert.deepEqual(allocate(lodging.amount, ['a', 'b', 'c'], 'weights', { a: 2, b: 2, c: 1 }),
    { a: 21_600, b: 21_600, c: 10_800 });
  assert.equal(balances(t).d.owed, 0);
  assert.deepEqual(settlementPlan(t), [
    { from: 'b', to: 'a', amount: 22_000 },
    { from: 'c', to: 'a', amount: 10_000 },
  ]);
  assert.deepEqual(JSON.parse(serialize(ledger(t))).trips[0], t);
});

test('去返程乘客不同，租具另选人，调整车组不改变已记录的分摊', () => {
  const t = skiTrip();
  t.groups.push({ id: 'car', name: '一号车', people: ['a', 'b', 'c'] });
  t.expenses.push(bill('carpool', 'travel', 'a', [
    item('去程', friday, 9_000, [...t.groups[0].people]),
    item('返程', sunday, 6_000, ['a', 'b']),
  ]));
  t.expenses.push(bill('rental', 'gear', 'd', [item('租板', saturday, 12_000, ['b', 'c'])]));
  t.groups[0].people = ['b', 'd'];
  const saved = JSON.parse(serialize(ledger(t))).trips[0];
  assert.deepEqual(saved.expenses[0].shares, { a: 6_000, b: 6_000, c: 3_000 });
  const b = balances(saved);
  assert.deepEqual([b.a.owed, b.b.owed, b.c.owed, b.d.owed], [6_000, 12_000, 9_000, 0]);
  assert.deepEqual([b.a.net, b.b.net, b.c.net, b.d.net], [9_000, -12_000, -9_000, 12_000]);
  assert.equal(total(saved), 27_000);
});

test('部分转账后结清，再收到商家退款，只返还差额且保留原转账历史', async () => {
  const t = skiTrip();
  const people = ['a', 'b', 'c'];
  t.expenses.push(bill('tickets', 'lift', 'a', [item('三张雪票', saturday, 30_000, people)]));
  t.transfers.push({ id: 'p1', from: 'b', to: 'a', amount: 4_000, date: saturday });
  assert.equal(total(t), 30_000);
  assert.deepEqual(settlementPlan(t), [
    { from: 'b', to: 'a', amount: 6_000 },
    { from: 'c', to: 'a', amount: 10_000 },
  ]);
  t.transfers.push(
    { id: 'p2', from: 'b', to: 'a', amount: 6_000, date: sunday },
    { id: 'p3', from: 'c', to: 'a', amount: 10_000, date: sunday },
  );
  assert.deepEqual(settlementPlan(t), []);
  const payments = structuredClone(t.transfers);
  t.expenses.push({
    ...bill('closure-refund', 'lift', 'a', [item('原路退款', sunday, 9_000, people)]),
    kind: 'refund',
  });
  const backup = await readBackup(new Blob([exportBackup(ledger(t))]));
  const restored = planImport(demoState(), backup, false).next.trips[0];
  assert.equal(total(restored), 21_000);
  assert.deepEqual(restored.transfers, payments);
  assert.deepEqual(balances(restored).a, {
    paid: 21_000, owed: 7_000, sent: 0, received: 20_000, net: -6_000,
  });
  assert.deepEqual(settlementPlan(restored), [
    { from: 'a', to: 'b', amount: 3_000 },
    { from: 'a', to: 'c', amount: 3_000 },
  ]);
});

test('餐费按点单和共享菜品小计分税费、小费和折扣，尾差归最大余数', () => {
  const items = [
    item('汉堡', saturday, 1_200, ['a']),
    item('热饮', saturday, 600, ['b']),
    item('共享拼盘', saturday, 1_200, ['a', 'b', 'c']),
  ];
  assert.deepEqual(allocateItems(items).shares, { a: 1_600, b: 1_000, c: 400 });
  // 3493 cents in the ratio 8:5:2. The two remaining cents go to A and C.
  const extras = { tax: 253, tip: 540, discount: 300 };
  const result = allocateItems(items, extras);
  assert.equal(result.subtotal, 3_000);
  assert.equal(result.amount, 3_493);
  assert.deepEqual(result.shares, { a: 1_863, b: 1_164, c: 466 });
  assert.equal(sum(result.shares), result.amount);
  const t = skiTrip();
  t.expenses.push(bill('lunch', 'food', 'b', items, extras));
  assert.deepEqual(JSON.parse(serialize(ledger(t))).trips[0].expenses[0].extras, extras);
});

test('十二人拼车遇到小额尾差和不同参与人数，每人金额均为非负整数分且总额守恒', () => {
  const group = Array.from({ length: 12 }, (_, i) => 'rider' + i);
  for (let n = 1; n <= group.length; n++) {
    const rows = [
      item('去程', friday, 10_001, group),
      item('返程', sunday, 7_003, group.slice(0, n)),
      item('停车补差', sunday, 3, group),
    ];
    const { amount, shares } = allocateItems(rows, { tax: 37, tip: 91, discount: 52 });
    assert.equal(amount, 17_083);
    assert.equal(sum(shares), amount);
    assert.ok(Object.values(shares).every(value => Number.isSafeInteger(value) && value >= 0));
  }
});

test('分项、成员、实付金额或附加费用与账单不符时，拒绝整份导入', async () => {
  const t = skiTrip();
  t.expenses.push(bill('dinner', 'food', 'a', [
    item('双人餐', saturday, 4_000, ['a', 'b']),
    item('甜点', saturday, 800, ['c']),
  ], { tax: 300, tip: 700, discount: 200 }));
  const source = ledger(t);
  assert.doesNotThrow(() => validateState(source));
  for (const change of [
    e => { e.shares.a++; e.shares.b--; },
    e => { e.amount++; e.shares.c++; },
    e => { e.items[0].amount++; },
    e => { e.items[0].date = '2027-02-29'; },
    e => { e.items[0].people = []; },
    e => { e.items[0].people = ['a', 'a']; },
    e => { e.items[0].people = ['a', 'missing']; },
    e => { e.items[0].people = ['a', 'd']; },
    e => { e.extras.tax = -1; },
    e => { e.extras.tip = 0.5; },
    e => { e.extras.discount = 4_801; },
    e => { e.kind = 'transfer'; },
  ]) {
    const invalid = structuredClone(source);
    change(invalid.trips[0].expenses[0]);
    await assert.rejects(readBackup(new Blob([JSON.stringify(invalid)])), String(change));
  }
});

test('满额 100 个行程可替换未改动的示例或恢复损坏账本，并正确映射当前行程', async () => {
  const trips = Array.from({ length: 100 }, (_, i) => skiTrip('trip' + i));
  const original = { version: 1, trips, active: trips[73].id };
  const parsed = await readBackup(new Blob([exportBackup(original)]));
  for (const [current, recovery] of [[demoState(), false], [ledger(skiTrip()), true]]) {
    const { next, keepCount } = planImport(current, parsed, recovery);
    assert.equal(keepCount, 0);
    assert.equal(next.trips.length, 100);
    assert.equal(new Set(next.trips.map(t => t.id)).size, 100);
    assert.equal(next.active, next.trips[73].id);
    assert.notEqual(next.active, original.active);
    assert.deepEqual(next.trips.map(t => t.name), trips.map(t => t.name));
  }
  const modified = demoState();
  modified.trips[0].name = '我改过的行程';
  const before = structuredClone(modified);
  assert.throws(() => planImport(modified, parsed, false), /100/);
  assert.deepEqual(modified, before);
  assert.deepEqual(parsed, original);
});

test('超过 5 MiB 的有效中文备份可导出、读回并合并，原行程保持不变', async () => {
  const t = skiTrip('large');
  const note = '雪'.repeat(500);
  t.expenses = Array.from({ length: 3_600 }, (_, i) => ({
    id: 'e' + i, title: '山区停车', category: 'travel', payer: 'a', date: friday,
    amount: 101, mode: 'equal', shares: { a: 51, b: 50 }, values: {}, note,
  }));
  const file = new Blob([exportBackup(ledger(t))], { type: 'application/json' });
  assert.ok(file.size > 5 * 1024 * 1024 && file.size <= MAX_BACKUP_BYTES);
  const current = ledger(skiTrip('local'));
  const { next, keepCount } = planImport(current, await readBackup(file), false);
  assert.equal(keepCount, 1);
  assert.equal(current.trips.length, 1);
  assert.deepEqual(next.trips[0], skiTrip('local'));
  assert.equal(next.active, next.trips[1].id);
  assert.equal(total(next.trips[1]), 363_600);
  assert.deepEqual(next.trips[1].expenses, t.expenses);
});

test('超出支持大小的备份在读取内容前即被拒绝', async () => {
  let read = false;
  const file = { size: MAX_BACKUP_BYTES + 1, async text() { read = true; return '{}'; } };
  await assert.rejects(readBackup(file));
  assert.equal(read, false);
});
