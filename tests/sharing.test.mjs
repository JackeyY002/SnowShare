import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { demoState, settlementPlan, total } from '../dist/ledger.js';
import { mergeTrip, sharedData } from '../dist/shared.js';
import { handleApi } from '../services/sync/api.js';
import { openDatabase } from '../services/sync/database.mjs';

const newKey = () => randomBytes(32).toString('hex');

// Each case uses its own migrated in-memory SQLite database. No network calls.
async function room(t, create = true) {
  const db = await openDatabase(':memory:');
  t.after(() => db.close());
  const id = randomUUID();
  const url = new URL('/api/trips/' + id, 'https://snowshare.test');
  const owner = newKey(), editor = newKey();
  const trip = sharedData(demoState().trips[0]);

  async function send(method, key, data, status = 200, since, writeId) {
    const target = new URL(url);
    if (since !== undefined) target.searchParams.set('since', since);
    const headers = { 'content-type': 'application/json', 'x-snowshare-key': key };
    if (writeId) headers['X-Snowshare-Write'] = writeId;
    const request = new Request(target, {
      method, headers,
      body: JSON.stringify(data),
    });
    const response = await handleApi(request, db);
    assert.equal(response.status, status, method);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    if (status >= 400) {
      assert.equal(typeof body.error, 'string');
      assert.equal(Object.hasOwn(body, 'trip'), false);
    }
    return body;
  }

  if (create) {
    const created = await send('POST', owner, { trip, invite: editor }, 201);
    assert.equal(created.revision, 1);
  }
  const stored = () => db.prepare('SELECT body, owner, editor FROM shared_trips WHERE id=?').bind(id).first();
  return { send, owner, editor, trip, stored };
}

test('受邀成员能读取和更新单个行程，身份和共享密钥不随账本传递', async t => {
  const { send, owner, editor, trip } = await room(t);
  const joined = await send('GET', editor);
  assert.equal(joined.revision, 1);
  assert.deepEqual(joined.trip, trip);
  for (const field of ['id', 'me', 'demo', 'owner', 'editor', 'invite']) {
    assert.equal(Object.hasOwn(joined.trip, field), false);
  }
  for (const key of [owner, editor]) assert.equal(JSON.stringify(joined).includes(key), false);
  const unchanged = await send('GET', editor, undefined, 200, 1);
  assert.equal(unchanged.revision, 1);
  assert.equal(Object.hasOwn(unchanged, 'trip'), false);

  joined.trip.expenses[0].note = '周五晚入住';
  const saved = await send('PUT', editor, { trip: joined.trip, revision: 1 });
  assert.equal(saved.revision, 2);
  const refreshed = await send('GET', owner, undefined, 200, 1);
  assert.equal(refreshed.revision, 2);
  assert.deepEqual(refreshed.trip, joined.trip);
});

test('他人后续修改后仍能按原始版本确认写入，回执和写入 ID 不随账本返回', async t => {
  const { send, owner, editor, trip } = await room(t);
  const mine = randomUUID(), theirs = randomUUID();
  trip.expenses[0].note = '先订一晚';
  assert.equal((await send('PUT', editor, { revision: 1, writeId: mine, trip })).revision, 2);
  trip.expenses[0].note = '改订两晚';
  assert.equal((await send('PUT', owner, { revision: 2, writeId: theirs, trip })).revision, 3);

  for (const [since, id, applied] of [
    [1, mine, true], [1, theirs, false], [1, randomUUID(), false], [2, theirs, true],
    [1, undefined, undefined],
  ]) {
    const result = await send('GET', editor, undefined, 200, since, id);
    assert.equal(result.revision, 3);
    assert.equal(result.applied, applied);
    const payload = JSON.stringify(result);
    for (const field of ['"receipts"', '"writeId"', mine, theirs]) assert.equal(payload.includes(field), false);
    assert.deepEqual(result.trip, trip);
  }
});

test('未知密钥无法查看或写入，只有所有者能更换邀请和停止共享', async t => {
  const { send, owner, editor, trip } = await room(t);
  const unknown = newKey(), invite = newKey();
  await send('GET', unknown, undefined, 404);
  await send('PUT', unknown, { revision: 1, trip }, 404);
  await send('PATCH', editor, { revision: 1, invite }, 404);
  await send('DELETE', editor, { revision: 1 }, 404);
  assert.equal((await send('GET', editor)).revision, 1);

  assert.equal((await send('PATCH', owner, { revision: 1, invite })).revision, 2);
  await send('GET', editor, undefined, 404);
  await send('PUT', editor, { revision: 2, trip }, 404);
  assert.deepEqual((await send('GET', invite)).trip, trip);
  await send('PATCH', owner, { revision: 1, invite: newKey() }, 409);
  await send('DELETE', owner, { revision: 1 }, 409);
  assert.equal((await send('GET', invite)).revision, 2);
  await send('DELETE', owner, { revision: 2 });
  await send('GET', invite, undefined, 404);
  await send('GET', owner, undefined, 404);
});

test('停止共享后清空数据和凭据，迟到的原始创建请求不能复活账本', async t => {
  const { send, owner, editor, trip, stored } = await room(t);
  const updated = structuredClone(trip);
  updated.expenses[0].note = '更新后的房费';
  await send('PUT', editor, { revision: 1, trip: updated, writeId: randomUUID() });
  await send('DELETE', owner, { revision: 2 });
  const row = await stored();
  assert.ok(row, '保留原房间 ID，防止延迟创建请求复用');
  assert.ok(row.body === '{}' && row.owner === '' && row.editor === '');
  await send('POST', owner, { trip, invite: editor }, 409);
  for (const key of [owner, editor]) {
    await send('GET', key, undefined, 404);
    await send('PUT', key, { revision: 1, trip }, 404);
  }
  assert.deepEqual(await stored(), row);
});

test('拒绝损坏的行程和不合法的分摊，保留上次有效账本及版本', async t => {
  const { send, owner, editor, trip } = await room(t, false);
  await send('POST', owner, { trip: { ...trip, members: [] }, invite: editor }, 422);
  await send('GET', owner, undefined, 404);
  await send('POST', owner, { trip, invite: editor }, 201);

  for (const change of [
    bad => { bad.expenses[0].amount++; },
    bad => { bad.expenses[0].payer = 'missing'; },
    bad => { bad.members.push({ ...bad.members[0] }); },
    bad => { bad.groups.push({ id: 'car', name: '去程车', people: ['missing'] }); },
    bad => { bad.currency = trip.currency === 'CAD' ? 'USD' : 'CAD'; },
    bad => {
      const shares = bad.expenses[0].shares;
      const [first, second] = Object.keys(shares);
      shares[first]++;
      shares[second]--;
    },
  ]) {
    const bad = structuredClone(trip);
    change(bad);
    await send('PUT', editor, { revision: 1, trip: bad }, 422);
  }
  const persisted = await send('GET', owner);
  assert.equal(persisted.revision, 1);
  assert.deepEqual(persisted.trip, trip);
});

test('旧账自定义金额即使总额相同也要逐人核对，缺少 values 时仍能保存', async t => {
  const { send, owner, editor } = await room(t, false);
  const { base } = installments();
  const [a, b] = base.members.map(m => m.id);
  const expense = base.expenses[0];
  expense.mode = 'custom';
  expense.shares = { [a]: 3012, [b]: 4988 };
  expense.values = { [a]: '30.12', [b]: '49.88' };
  await send('POST', owner, { trip: base, invite: editor }, 201);
  expense.values = { [a]: '30.13', [b]: '49.87' };
  await send('PUT', editor, { revision: 1, trip: base }, 422);
  delete expense.values;
  await send('PUT', editor, { revision: 1, trip: base });
  const saved = await send('GET', owner);
  assert.equal(saved.revision, 2);
  assert.deepEqual(saved.trip, base);
});

test('断线后重试创建和写入，不回滚他人更新或重复记账', async t => {
  const { send, owner, editor, trip } = await room(t);
  const edited = structuredClone(trip);
  edited.expenses.push({ ...edited.expenses[0], id: randomUUID(), title: '补订房间' });
  const write = { revision: 1, trip: edited };
  await send('PUT', editor, write);
  const retry = await send('POST', owner, { trip, invite: editor });
  assert.equal(retry.retry, true);
  assert.equal(retry.revision, 2);
  await send('PUT', editor, write, 409);
  const saved = await send('GET', editor);
  assert.equal(saved.revision, 2);
  assert.deepEqual(saved.trip, edited);
  const result = mergeTrip(trip, edited, saved.trip);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.merged, edited);
});

test('两人离线各记一笔，过期版本被拒，合并后两笔各保留一次', async t => {
  const { send, owner, editor, trip } = await room(t);
  const mine = structuredClone(trip), theirs = structuredClone(trip);
  const outbound = { ...trip.expenses[1], id: randomUUID(), title: '去程拼车' };
  const returnRide = { ...trip.expenses[1], id: randomUUID(), title: '返程拼车' };
  mine.expenses.push(outbound);
  theirs.expenses.push(returnRide);
  await send('PUT', editor, { revision: 1, trip: theirs });
  await send('PUT', owner, { revision: 1, trip: mine }, 409);
  const remote = await send('GET', owner);
  assert.deepEqual(remote.trip, theirs);
  const { merged, conflicts } = mergeTrip(trip, mine, remote.trip);
  assert.deepEqual(conflicts, []);
  await send('PUT', owner, { revision: remote.revision, trip: merged });
  const saved = await send('GET', editor);
  assert.equal(saved.revision, 3);
  assert.equal(saved.trip.expenses.length, trip.expenses.length + 2);
  for (const item of [outbound, returnRide]) {
    assert.deepEqual(saved.trip.expenses.filter(e => e.id === item.id), [item]);
  }
  assert.equal(total(saved.trip), total(trip) + outbound.amount + returnRide.amount);
});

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

test('同一笔费用的两份不同修改必须报告冲突，已保存版本不被覆盖', async t => {
  const { send, owner, editor, trip } = await room(t);
  const mine = structuredClone(trip), theirs = structuredClone(trip);
  mine.expenses[0].note = '住一晚';
  theirs.expenses[0].note = '住两晚';
  await send('PUT', owner, { revision: 1, trip: theirs });
  await send('PUT', editor, { revision: 1, trip: mine }, 409);
  const remote = await send('GET', editor);
  const { conflicts } = mergeTrip(trip, mine, remote.trip);
  assert.equal(conflicts.length, 1);
  assert.ok(conflicts[0].includes(trip.expenses[0].title));
  assert.equal(remote.revision, 2);
  assert.deepEqual(remote.trip, theirs);
  assert.equal(mine.expenses[0].note, '住一晚');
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

test('两笔等额转账均已写入，丢失回执后原样重试按相同 ID 各保留一次', async t => {
  const { send, owner, editor } = await room(t, false);
  const { base, first, second } = installments();
  await send('POST', owner, { trip: base, invite: editor }, 201);
  const mine = { ...base, transfers: [first, second] };
  const write = { revision: 1, trip: mine };
  await send('PUT', editor, write);
  await send('PUT', editor, write, 409);
  const remote = await send('GET', editor);
  assert.equal(remote.revision, 2);
  const result = mergeTrip(base, mine, remote.trip);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.duplicates, []);
  assert.deepEqual(result.merged.transfers, [first, second]);
  assert.deepEqual(settlementPlan(result.merged), []);
});

test('首笔回执丢失后另一端补记第二笔等额付款，共同 ID 不得被标为重复', async t => {
  const { send, owner, editor } = await room(t, false);
  const { base, first, second } = installments();
  await send('POST', owner, { trip: base, invite: editor }, 201);
  const mine = { ...base, transfers: [first] };
  const write = { revision: 1, trip: mine };
  await send('PUT', editor, write);
  const joined = await send('GET', owner);
  assert.equal(settlementPlan(joined.trip)[0].amount, 2000);
  joined.trip.transfers.push(second);
  await send('PUT', owner, { revision: joined.revision, trip: joined.trip });
  await send('PUT', editor, write, 409);
  const remote = await send('GET', editor);
  assert.equal(remote.revision, 3);
  for (const [left, right] of [[mine, remote.trip], [remote.trip, mine]]) {
    const result = mergeTrip(base, left, right);
    assert.deepEqual(result.conflicts, []);
    assert.deepEqual(result.duplicates, []);
    assert.deepEqual(result.merged.transfers, [first, second]);
    assert.deepEqual(settlementPlan(result.merged), [], '两次各付 20 元已结清 40 元欠款');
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
