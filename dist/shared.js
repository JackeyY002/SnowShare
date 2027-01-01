// Compare new nicknames consistently without changing labels on existing ledgers.
export const nicknameKey = name => name.trim().normalize('NFKC').toLowerCase().replace(/\s+/gu,' ');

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
  // Independent additions or renames can collide even if each roster was valid.
  // Never combine the identities or change existing splits on our own.
  const beforeNames=new Map(base.members.map(m=>[m.id,nicknameKey(m.name)]));
  const names=new Map();
  for (const m of merged.members) {
    const key=nicknameKey(m.name), other=names.get(key);
    if (other && (beforeNames.get(m.id)!==key || beforeNames.get(other)!==key)) {
      conflicts.push('同行人重名');
      break;
    }
    names.set(key,m.id);
  }
  // The payer and recipient can independently confirm a single real-world transfer.
  // Compare a fresh local ID only with newly matching cloud records. Another
  // skier can turn an older expense into a match by correcting its amount.
  let ambiguous = false;
  let otherPaymentDate, counterpart;
  function matches(field,key,offsets,compatible=()=>true) {
    const before=new Map(base[field].map(row=>[row.id,row]));
    const theirs=new Set(remote[field].map(row=>row.id));
    const additions=local[field].filter(row=>!before.has(row.id));
    const mine=additions.filter(row=>!theirs.has(row.id));
    if (!mine.length) return [];
    const localIds=new Set(additions.map(row=>row.id));
    const index = new Map();
    for (const row of remote[field]) {
      if (localIds.has(row.id) || same(row,before.get(row.id))) continue;
      const id=key(row);
      if (!index.has(id)) index.set(id,[]);
      index.get(id).push(row);
    }
    const possible = mine.filter(row=>{
      let count=0;
      for (const offset of offsets) {
        const group=index.get(key(row,offset));
        if (!group) continue;
        const candidates=group.filter(other=>{
          if (!compatible(row,other)) return false;
          const old=before.get(other.id);
          return !old || !compatible(row,old) || !offsets.some(n=>key(row,n)===key(old));
        });
        if (!candidates.length) continue;
        count+=candidates.length;
        counterpart=candidates[0];
        if (offset) otherPaymentDate=candidates[0].date;
      }
      if (count>1) ambiguous=true;
      return count>0;
    });
    if (possible.length>1) ambiguous=true;
    return possible;
  }
  // A payer and recipient in different time zones can post the same payment a day apart.
  const paymentKey = (p,offset=0)=>JSON.stringify([p.from,p.to,Date.parse(p.date)/86400000+offset,p.amount]);
  const duplicates = matches('transfers',paymentKey,[0,-1,1]);
  if(duplicates.length) conflicts.push('疑似重复转账');
  // Older titles were optional. Equal financial details with one generic label
  // call for a decision, never automatic removal of an equal second receipt.
  // A missing charge can be entered by hand just after midnight while a
  // second person restores yesterday's receipt. Ask only on a new collision.
  const expenseKey = (e,offset=0)=>JSON.stringify([e.kind || 'expense',e.refundOf,e.payer,Date.parse(e.date)/86400000+offset,e.amount,
    Object.keys(e.shares).sort()]);
  const repeatedExpenses = matches('expenses',expenseKey,[0,-1,1],(a,b)=>{
    // Equal splits can allocate the same last cent to different people if a
    // legacy roster was ordered differently. Other splits must match exactly.
    if ((a.mode!=='equal' || b.mode!=='equal') && Object.keys(a.shares).some(id=>a.shares[id]!==b.shares[id])) return false;
    const first=nicknameKey(a.title),second=nicknameKey(b.title);
    const fallback=a.kind==='refund'?'退款':'支出';
    return first===second || !first || !second || first===fallback || second===fallback;
  });
  if(repeatedExpenses.length) conflicts.push('疑似重复支出');
  return { merged, conflicts: [...new Set(conflicts)], duplicates, repeatedExpenses, ambiguous, otherPaymentDate, counterpart };
}
