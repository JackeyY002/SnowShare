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
  const known = new Set(base.transfers.map(p=>p.id));
  const newRemote = remote.transfers.filter(p=>!known.has(p.id));
  const duplicates = local.transfers.filter(p=>!known.has(p.id) && newRemote.some(r=>
    r.id!==p.id && r.from===p.from && r.to===p.to && r.date===p.date && r.amount===p.amount));
  if(duplicates.length) conflicts.push('疑似重复转账');
  return { merged, conflicts: [...new Set(conflicts)], duplicates };
}
