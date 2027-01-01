// Only these fields travel between group members. Local identity, access and other trips stay here.
export function sharedData(trip) {
  const { name, location, start, end, currency, members, expenses, transfers, groups = [] } = trip;
  return { name, location, start, end, currency, members, expenses, transfers, groups };
}

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Merge independent record changes by stable ID. Never silently pick a winner for a collision.
export function mergeTrip(base, local, remote) {
  const merged = { ...remote };
  const conflicts = [];
  function choose(before, mine, theirs, name) {
    if (same(mine, before) || same(mine, theirs)) return theirs;
    if (same(theirs, before)) return mine;
    conflicts.push(name);
    return theirs;
  }
  for (const key of ['name', 'location', 'start', 'end', 'currency']) {
    merged[key] = choose(base[key], local[key], remote[key], '行程信息');
  }
  for (const [key, title] of Object.entries({members:'成员', groups:'分组', expenses:'费用', transfers:'转账'})) {
    const index = t => new Map((t[key] || []).map(row => [row.id, row]));
    const before = index(base), mine = index(local), theirs = index(remote);
    merged[key] = [];
    for (const id of new Set([...theirs.keys(), ...mine.keys()])) {
      const row = mine.get(id) || theirs.get(id) || before.get(id);
      const label = row.title || row.name || '';
      const best = choose(before.get(id), mine.get(id), theirs.get(id), title + (label ? '「' + label + '」' : ''));
      if (best) merged[key].push(best);
    }
  }
  // The payer and recipient can independently confirm a single real-world transfer.
  // Items with a common ID are already accounted for, even after a lost response.
  function separateAdds(key) {
    const before = new Set(base[key].map(p=>p.id));
    const mine = new Set(local[key].map(p=>p.id));
    const theirs = new Set(remote[key].map(p=>p.id));
    return [local[key].filter(p=>!before.has(p.id) && !theirs.has(p.id)),
      remote[key].filter(p=>!before.has(p.id) && !mine.has(p.id))];
  }
  const [myPayments, otherPayments] = separateAdds('transfers');
  const paymentKey = p=>JSON.stringify([p.from,p.to,p.date,p.amount]);
  const paymentKeys = new Set(otherPayments.map(paymentKey));
  const duplicates = myPayments.filter(p=>paymentKeys.has(paymentKey(p)));
  if(duplicates.length) conflicts.push('疑似重复转账');
  const [myExpenses, otherExpenses] = separateAdds('expenses');
  const expenseKey = e=>JSON.stringify([e.title.trim(),e.kind || 'expense',e.payer,e.date,e.amount,
    Object.keys(e.shares).sort().map(id=>[id,e.shares[id]])]);
  const expenseKeys = new Set(otherExpenses.map(expenseKey));
  const repeatedExpenses = myExpenses.filter(e=>expenseKeys.has(expenseKey(e)));
  if(repeatedExpenses.length) conflicts.push('疑似重复支出');
  return { merged, conflicts: [...new Set(conflicts)], duplicates, repeatedExpenses };
}
