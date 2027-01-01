export const CATEGORIES = {
  lift: { name: '雪票', icon: 'ticket', color: '#7198e9' },
  stay: { name: '住宿', icon: 'bed', color: '#5cbaac' },
  gear: { name: '装备租赁', icon: 'ski', color: '#ad90d3' },
  food: { name: '餐饮', icon: 'coffee', color: '#e4b778' },
  travel: { name: '交通', icon: 'car', color: '#83a9bc' },
  other: { name: '其他', icon: 'dots', color: '#a3abb8' },
};
export const CURRENCIES = { CNY: '人民币 CNY', USD: '美元 USD', CAD: '加元 CAD', EUR: '欧元 EUR' };
export const MAX_AMOUNT = 100_000_000;
export const uid = () => globalThis.crypto.randomUUID();
export function toCents(value) {
  const text = String(value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new Error('金额最多填写两位小数。');
  const [whole, fraction = ''] = text.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(result) || result > MAX_AMOUNT) throw new Error('单笔金额不能超过 1,000,000。');
  return result;
}
export function allocate(amount, participants, mode = 'equal', values = {}) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_AMOUNT) throw new Error('请输入大于 0 的有效金额。');
  if (!participants.length || new Set(participants).size !== participants.length) throw new Error('请至少选择一位分摊成员。');
  if (!['equal', 'weights', 'custom'].includes(mode)) throw new Error('分摊方式无效。');
  if (mode === 'custom') {
    const shares = Object.fromEntries(participants.map(id => [id, toCents(values[id] ?? '0')]));
    if (Object.values(shares).reduce((s, n) => s + n, 0) !== amount) throw new Error('自定义金额合计必须与费用总额一致。');
    return shares;
  }
  const weights = participants.map(id => mode === 'equal' ? 1 : Number(values[id]));
  if (weights.some(n => !Number.isInteger(n) || n < 1 || n > 1000)) throw new Error('每人的份数需为 1 至 1000 的整数。');
  const total = weights.reduce((s, n) => s + n, 0);
  const portions = weights.map((weight, index) => ({ id: participants[index], index, cents: Math.floor(amount * weight / total), remainder: (amount * weight) % total }));
  let remaining = amount - portions.reduce((s, p) => s + p.cents, 0);
  for (const p of [...portions].sort((a, b) => b.remainder - a.remainder || a.index - b.index)) {
    if (remaining-- > 0) p.cents++;
  }
  return Object.fromEntries(portions.map(p => [p.id, p.cents]));
}
export function balances(trip) {
  const result = Object.fromEntries(trip.members.map(m => [m.id, { paid: 0, owed: 0, sent: 0, received: 0, net: 0 }]));
  for (const e of trip.expenses) {
    result[e.payer].paid += e.amount;
    for (const [id, cents] of Object.entries(e.shares)) result[id].owed += cents;
  }
  for (const t of trip.transfers) {
    result[t.from].sent += t.amount;
    result[t.to].received += t.amount;
  }
  for (const b of Object.values(result)) b.net = b.paid - b.owed + b.sent - b.received;
  return result;
}
export function settlementPlan(trip) {
  const entries = Object.entries(balances(trip));
  // Keep member order stable so recording one suggested transfer leaves the
  // other suggestions intact, even when friends pay in a different order.
  const creditors = entries.filter(([, b]) => b.net > 0).map(([id, b]) => ({ id, amount: b.net }));
  const debtors = entries.filter(([, b]) => b.net < 0).map(([id, b]) => ({ id, amount: -b.net }));
  const plan = [];
  let c = 0, d = 0;
  while (c < creditors.length && d < debtors.length) {
    const amount = Math.min(creditors[c].amount, debtors[d].amount);
    plan.push({ from: debtors[d].id, to: creditors[c].id, amount });
    creditors[c].amount -= amount;
    debtors[d].amount -= amount;
    if (!creditors[c].amount) c++;
    if (!debtors[d].amount) d++;
  }
  return plan;
}
export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function validateState(data) {
  const fail = () => { throw new Error('备份格式不正确，或账本数据不完整。请使用雪伴导出的 JSON 备份。'); };
  const idOK = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id) && !['__proto__', 'constructor', 'prototype'].includes(id);
  const str = (s, max = 80) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
  const uniqueIDs = list => list.every(x => x && idOK(x.id)) && new Set(list.map(x => x.id)).size === list.length;
  const centsOK = n => Number.isSafeInteger(n) && n > 0 && n <= MAX_AMOUNT;
  if (!data || data.version !== 1 || !Array.isArray(data.trips) || data.trips.length < 1 || data.trips.length > 100 || !uniqueIDs(data.trips)) fail();
  for (const t of data.trips) {
    if (!str(t.name) || !str(t.location) || !Object.hasOwn(CURRENCIES, t.currency) || !validDate(t.start) || !validDate(t.end) || t.end < t.start) fail();
    if (!Array.isArray(t.members) || t.members.length < 1 || t.members.length > 50 || !uniqueIDs(t.members) || t.members.some(m => !str(m.name, 24))) fail();
    const ids = new Set(t.members.map(m => m.id));
    if (!ids.has(t.me) || new Set(t.members.map(m => m.name)).size !== t.members.length) fail();
    if (!Array.isArray(t.expenses) || t.expenses.length > 10000 || !uniqueIDs(t.expenses) || !Array.isArray(t.transfers) || t.transfers.length > 10000 || !uniqueIDs(t.transfers)) fail();
    for (const e of t.expenses) {
      if (!str(e.title) || !validDate(e.date) || !Object.hasOwn(CATEGORIES, e.category) || !ids.has(e.payer) || !centsOK(e.amount) || !['equal', 'weights', 'custom'].includes(e.mode) || typeof e.note !== 'string' || e.note.length > 500) fail();
      if (!e.shares || typeof e.shares !== 'object' || Array.isArray(e.shares) || !Object.keys(e.shares).length) fail();
      if (Object.entries(e.shares).some(([id, n]) => !ids.has(id) || !Number.isSafeInteger(n) || n < 0) || Object.values(e.shares).reduce((s, n) => s + n, 0) !== e.amount) fail();
      if (e.mode !== 'custom') {
        let recalculated;
        try { recalculated = allocate(e.amount, Object.keys(e.shares), e.mode, e.values ?? {}); } catch { fail(); }
        if (Object.keys(e.shares).some(id => recalculated[id] !== e.shares[id])) fail();
      }
    }
    for (const tfr of t.transfers) if (!ids.has(tfr.from) || !ids.has(tfr.to) || tfr.from === tfr.to || !Number.isSafeInteger(tfr.amount) || tfr.amount <= 0 || tfr.amount > 1_000_000_000_000 || !validDate(tfr.date)) fail();
  }
  return data;
}
export function demoState() {
  const members = ['林小满', '阿泽', '一诺', '可可', '大白', 'Momo'].map((name, i) => ({ id: `p${i + 1}`, name }));
  const all = members.map(m => m.id);
  const rows = [
    ['e1', '两晚 · 山间小屋', 360000, 'p1', 'stay', '2026-12-29', all, '六人两晚，含早餐'],
    ['e2', '往返雪场包车', 90000, 'p2', 'travel', '2026-12-29', all, ''],
    ['e3', '全天滑雪通票', 228000, 'p2', 'lift', '2026-12-30', all, ''],
    ['e4', '雪具租赁', 72000, 'p4', 'gear', '2026-12-30', ['p3', 'p4', 'p5', 'p6'], '小满和阿泽自带雪具'],
    ['e5', '滑完雪，吃火锅', 96000, 'p3', 'food', '2026-12-30', all, ''],
    ['e6', '山顶咖啡补给', 16800, 'p1', 'food', '2026-12-31', ['p1', 'p2', 'p3', 'p4'], ''],
  ];
  return { version: 1, active: 'demo-chongli', trips: [{ id: 'demo-chongli', name: '崇礼 · 追一场粉雪', location: '崇礼 · 太舞滑雪小镇', start: '2026-12-29', end: '2026-12-31', currency: 'CNY', me: 'p1', demo: true, members, expenses: rows.map(([id, title, amount, payer, category, date, people, note]) => ({ id, title, amount, payer, category, date, note, mode: 'equal', values: {}, shares: allocate(amount, people) })), transfers: [] }] };
}
