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
export const MAX_TRIP_BYTES = 512 * 1024;
export const MAX_PHOTO_BYTES = 1536 * 1024;
// Old ledgers used 支出 as a placeholder. Keep it readable, never synthesize it.
export function hasDescription(title) {
  if (typeof title!=='string' || title.length>80 || /[\x00-\x1f\x7f]/.test(title)) return false;
  const visible=title.normalize('NFKC').replace(/[\s\p{Cf}\p{M}]/gu,'');
  return !!visible && visible!=='支出';
}
export const uid = () => globalThis.crypto.randomUUID();
export function toCents(value, limit = MAX_AMOUNT) {
  // Some mobile decimal keyboards only offer a comma. Reject grouping separators.
  const text = String(value).trim().replace(/^(\d*),(\d{1,2})$/, '$1.$2').replace(/^\.(?=\d)/,'0.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new Error('金额最多填写两位小数。');
  const [whole, fraction = ''] = text.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(result) || result > limit) throw new Error('金额不能超过 ' + (limit / 100).toLocaleString('zh-CN') + '。');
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
// Attach a merchant credit to the original beneficiaries. Encoded as custom
// shares so a client that already understands refunds can show the exact cents.
export function refundShares(t,source,cents,editingId) {
  if (!Number.isSafeInteger(cents) || cents<1) throw new Error('请填写收到的退款金额。');
  const ids=Object.keys(source.shares);
  const given=Object.fromEntries(ids.map(id=>[id,0]));
  let left=source.amount;
  for (const row of t.expenses) {
    if (row.refundOf!==source.id || row.id===editingId) continue;
    left-=row.amount;
    for (const id of ids) given[id]+=row.shares[id];
  }
  const remaining=id=>source.shares[id]-given[id];
  if (cents>left) throw new Error('退款不能超过原单剩余可退金额。');
  if (cents===left) return Object.fromEntries(ids.map(id=>[id,remaining(id)]));
  if (source.mode!=='equal') throw new Error('这笔没有平分，只能按原份额全额退回。');
  // Level the cumulative credit, then give any odd cents in original order.
  // This also works after a previous small credit was edited or removed.
  const part=(id,level)=>Math.max(0,Math.min(remaining(id),level-given[id]));
  let low=0,high=source.amount;
  while (low<high) {
    const level=Math.ceil((low+high)/2);
    if (ids.reduce((n,id)=>n+part(id,level),0)<=cents) low=level;
    else high=level-1;
  }
  const shares=Object.fromEntries(ids.map(id=>[id,part(id,low)]));
  let extra=cents-Object.values(shares).reduce((a,b)=>a+b,0);
  for (const id of ids) if (extra && part(id,low+1)>shares[id]) {shares[id]++;extra--;}
  return shares;
}

export const signed = (expense, value = expense.amount) => expense.kind === 'refund' ? -value : value;
export const total = trip => trip.expenses.reduce((sum, e) => sum + signed(e), 0);
export const splitNames = { equal: '均摊', weights: '按份数', custom: '自定义', items: '逐项分摊' };

// A night, a ride or a menu item is shared only by its participants.
// Apply tax, gratuity and discount to the group once, in proportion to the subtotals.
export function allocateItems(items, extras = {}) {
  if (!Array.isArray(items) || !items.length || items.length > 120) throw new Error('请填写 1 至 120 个分项。');
  const subtotals = new Map();
  let subtotal = 0;
  for (const item of items) {
    if (!Array.isArray(item?.people) || !item.people.length) throw new Error('每一项都要选择参与人。');
    const shares = allocate(item.amount, item.people);
    subtotal += item.amount;
    for (const id of item.people) subtotals.set(id, (subtotals.get(id) || 0) + shares[id]);
  }
  const { tax = 0, tip = 0, discount = 0 } = extras;
  if ([tax, tip, discount].some(n => !Number.isSafeInteger(n) || n < 0 || n > MAX_AMOUNT)) throw new Error('附加金额格式不正确。');
  if (discount > subtotal) throw new Error('优惠金额不能超过分项小计。');
  const amount = subtotal + tax + tip - discount;
  if (amount <= 0 || amount > MAX_AMOUNT || subtotal > MAX_AMOUNT) throw new Error('请核对分项小计和实付总额。');
  const rows = [...subtotals].map(([id, cents]) => {
    const product = BigInt(amount) * BigInt(cents);
    return { id, value: Number(product / BigInt(subtotal)), remainder: Number(product % BigInt(subtotal)) };
  });
  const left = amount - rows.reduce((sum, row) => sum + row.value, 0);
  for (const row of [...rows].sort((a,b) => b.remainder - a.remainder).slice(0, left)) row.value++;
  return { amount, subtotal, shares: Object.fromEntries(rows.map(row => [row.id, row.value])) };
}

export function balances(trip) {
  const result = Object.fromEntries(trip.members.map(m => [m.id, { paid: 0, owed: 0, sent: 0, received: 0, net: 0 }]));
  for (const e of trip.expenses) {
    result[e.payer].paid += signed(e);
    for (const [id, cents] of Object.entries(e.shares)) result[id].owed += signed(e, cents);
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
  if (!data.trips.some(t => t.id === data.active)) fail();
  for (const t of data.trips) {
    if (!str(t.name) || !str(t.location) || typeof t.currency !== 'string' || !Object.hasOwn(CURRENCIES, t.currency) || !validDate(t.start) || !validDate(t.end) || t.end < t.start) fail();
    if (!Array.isArray(t.members) || t.members.length < 1 || t.members.length > 50 || !uniqueIDs(t.members) || t.members.some(m => !str(m.name, 24))) fail();
    const ids = new Set(t.members.map(m => m.id));
    if (!ids.has(t.me) || new Set(t.members.map(m => m.name)).size !== t.members.length) fail();
    if (t.groups !== undefined) {
      if (!Array.isArray(t.groups) || t.groups.length > 50 || !uniqueIDs(t.groups)) fail();
      for (const g of t.groups) {
        if (!str(g.name, 32) || !Array.isArray(g.people) || !g.people.length || new Set(g.people).size !== g.people.length || !g.people.every(id => ids.has(id))) fail();
      }
    }
    if (!Array.isArray(t.expenses) || t.expenses.length > 10000 || !uniqueIDs(t.expenses) || !Array.isArray(t.transfers) || t.transfers.length > 10000 || !uniqueIDs(t.transfers)) fail();
    for (const e of t.expenses) {
      if (!str(e.title) || !validDate(e.date) || typeof e.category !== 'string' || !Object.hasOwn(CATEGORIES, e.category) || !ids.has(e.payer) || !centsOK(e.amount) || typeof e.mode !== 'string' || !Object.hasOwn(splitNames, e.mode) || typeof e.note !== 'string' || e.note.length > 500) fail();
      if (e.photo!==undefined && (typeof e.photo!=='string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(e.photo))) fail();
      if (e.kind !== undefined && !['expense','refund'].includes(e.kind)) fail();
      if (e.mode === 'weights' && (!e.values || typeof e.values !== 'object' || Array.isArray(e.values) ||
        Object.values(e.values).some(value=>!['string','number'].includes(typeof value)))) fail();
      if (!e.shares || typeof e.shares !== 'object' || Array.isArray(e.shares) || !Object.keys(e.shares).length) fail();
      if (Object.entries(e.shares).some(([id, n]) => !ids.has(id) || !Number.isSafeInteger(n) || n < 0) || Object.values(e.shares).reduce((s, n) => s + n, 0) !== e.amount) fail();
      if (e.mode === 'items') {
        if (!Array.isArray(e.items) || !e.items.length || e.items.length > 120 || !e.items.every(part =>
          part && str(part.label) && validDate(part.date) && Array.isArray(part.people) && part.people.every(id => ids.has(id)))) fail();
        if (e.extras !== undefined && (!e.extras || typeof e.extras !== 'object' || Array.isArray(e.extras))) fail();
        let computed;
        try { computed = allocateItems(e.items, e.extras); } catch { fail(); }
        if (computed.amount !== e.amount || Object.keys(e.shares).length !== Object.keys(computed.shares).length ||
          Object.entries(computed.shares).some(([id, share]) => e.shares[id] !== share)) fail();
      } else if (e.mode === 'custom') {
        if (e.values != null) {
          if (typeof e.values !== 'object' || Array.isArray(e.values)) fail();
          for (const [id, cents] of Object.entries(e.shares)) {
            if (!Object.hasOwn(e.values,id)) continue;
            const entered=e.values[id];
            if (entered==='' && !cents) continue;
            if (!['number','string'].includes(typeof entered) || toCents(entered)!==cents) fail();
          }
        }
      } else {
        let recalculated;
        try { recalculated = allocate(e.amount, Object.keys(e.shares), e.mode, e.values ?? {}); } catch { fail(); }
        if (Object.keys(e.shares).some(id => recalculated[id] !== e.shares[id])) fail();
      }
    }
    // Old unlinked refunds keep their original meaning. Linked credits can
    // only reduce the exact original shares, never a late joiner's balance.
    if (t.expenses.some(e=>e.refundOf!==undefined)) {
      const rows=new Map(t.expenses.map(e=>[e.id,e])), available=new Map();
      for (const e of t.expenses) {
        if (e.refundOf===undefined) continue;
        const source=rows.get(e.refundOf);
        if (e.kind!=='refund' || e.mode!=='custom' || !source || source.kind==='refund' ||
            Object.keys(e.shares).length!==Object.keys(source.shares).length ||
            (source.mode!=='equal' && e.amount!==source.amount)) fail();
        if (!available.has(source.id)) available.set(source.id,{...source.shares});
        const left=available.get(source.id);
        for (const [id,n] of Object.entries(e.shares)) {
          if (!Object.hasOwn(left,id) || n>left[id]) fail();
          left[id]-=n;
        }
      }
    }
    for (const tfr of t.transfers) if (!ids.has(tfr.from) || !ids.has(tfr.to) || tfr.from === tfr.to || !Number.isSafeInteger(tfr.amount) || tfr.amount <= 0 || tfr.amount > 1_000_000_000_000 || !validDate(tfr.date)) fail();
    if (Object.values(balances(t)).some(b => ![b.paid, b.owed, b.sent, b.received, b.net].every(Number.isSafeInteger))) fail();
  }
  return data;
}
export function demoState() {
  const members = ['林小满', '阿泽', '一诺', '可可', '大白', 'Momo'].map((name, i) => ({ id: `p${i + 1}`, name }));
  const all = members.map(m => m.id);
  const rows = [
    ['e1', '三晚 · 湖畔木屋', 360000, 'p1', 'stay', '2026-12-29', all, '六人三晚，含早餐'],
    ['e2', '机场往返雪场', 90000, 'p2', 'travel', '2026-12-29', all, ''],
    ['e3', '两天雪票', 228000, 'p2', 'lift', '2026-12-30', all, ''],
    ['e4', '雪具租赁', 72000, 'p4', 'gear', '2026-12-30', ['p3', 'p4', 'p5', 'p6'], '小满和阿泽自带雪具'],
    ['e5', '木屋聚餐与采购', 96000, 'p3', 'food', '2026-12-30', all, ''],
    ['e6', '山顶午餐', 16800, 'p1', 'food', '2026-12-31', ['p1', 'p2', 'p3', 'p4'], ''],
  ];
  return { version: 1, active: 'demo-tahoe', trips: [{ id: 'demo-tahoe', name: '太浩湖 · 跨年滑雪', location: 'Palisades Tahoe, CA', start: '2026-12-29', end: '2027-01-01', currency: 'USD', me: 'p1', demo: true, members, expenses: rows.map(([id, title, amount, payer, category, date, people, note]) => ({ id, title, amount, payer, category, date, note, mode: 'equal', values: {}, shares: allocate(amount, people) })), transfers: [] }] };
}
