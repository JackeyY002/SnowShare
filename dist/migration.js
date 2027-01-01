import { createTrip, request } from './sync.js';
import { sharedData, same } from './shared.js';
import { legacySnapshot } from './storage.js';
import * as ledger from './ledger.js';
const {demoState,MAX_TRIP_BYTES}=ledger;

// Stable per-account copy IDs allow retrying an interrupted migration. Never
// overwrite a previous import if it has since been edited in the cloud.
async function copyId(account, source, trip) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([account,source,trip])));
  const s=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20,32)].join('-');
}

async function verifiedCopy(account, source, trip, me) {
  const id=await copyId(account,source,[trip,me]);
  const stored=await createTrip({...trip,id,me});
  if (!stored.sync.owner || stored.sync.shared || !same(sharedData(stored),trip) || stored.me!==me) {
    throw Object.assign(new Error('云端核对未完成，原件已保留。'),{copyChanged:stored.sync.owner});
  }
  return stored;
}

export async function migrate(account, report, snapshot=legacySnapshot()) {
  const {data,rooms,check,clear}=snapshot;
  check();
  const copies=[];
  let unavailable=0;
  if (!same(data,demoState())) for (const t of data.trips) {
    const local=sharedData(t);
    copies.push({source:t.id,trip:local,me:t.me});
    const room=t.sync?.room;
    if (!room) continue;
    let latest,keys;
    try { keys=JSON.parse(rooms.get(room)); } catch { /* Missing or unreadable. */ }
    const key=keys?.owner || keys?.invite;
    if (rooms.has(room) && /^[a-f0-9]{64}$/.test(key)) {
      try { latest=(await request('legacy/'+room,'GET',undefined,key)).trip; }
      catch (err) { if (err.status!==404) throw err; }
    }
    if (!latest) { unavailable++; continue; }
    if (!same(local,latest)) {
      const me=latest.members.some(m=>m.id===t.me)?t.me:latest.members[0].id;
      copies.push({source:room,me,trip:{...latest,name:latest.name.slice(0,70)+'（旧共享版）'}});
    }
  }
  for (const [i,{source,trip,me}] of copies.entries()) {
    check();
    report(i+1,copies.length);
    await verifiedCopy(account,source,trip,me);
  }
  if (unavailable) {
    throw new Error('已核对 '+copies.length+' 份副本，另有 '+unavailable+' 趟旧共享无法读取。请联系发起人。浏览器原件已保留。');
  }
  // Never remove the source if a different account is now active.
  const current=await request('account');
  if (current.account!==account || !current.nickname) throw new Error('账号已变化，原件已保留。');
  clear();
  return copies.length;
}

// A retry of the same file on the same account resumes verified copies. Using
// a separate namespace keeps imports independent from live and migrated trips.
export async function restoreBackup(account, backup, accepted, onConflict) {
  let active,skipped=0;
  for (const [i,t] of backup.trips.entries()) {
    const data=sharedData(t);
    const trip={...data,name:data.name.slice(0,76)+'（导入）'};
    // A valid backup must still fit when its title is already at capacity.
    if (new TextEncoder().encode(JSON.stringify(trip)).byteLength>MAX_TRIP_BYTES) trip.name=data.name;
    try {
      const stored=await verifiedCopy(account,['file',t.id,t.name],trip,t.me);
      accepted(stored);
      if (backup.active===t.id) active=stored.id;
    } catch (err) {
      if (err.status===401) throw err;
      // Files may contain other, independent trips after a retired or edited
      // copy. Preserve that copy, report it, and continue only for this case.
      if (onConflict && (err.status===409 || err.copyChanged)) {
        skipped++;
        onConflict(i+1,t.name);
        continue;
      }
      const why=err.status===409 ? '已有副本已修改或删除，未覆盖。' : err.message;
      const skip=skipped?'跳过 '+skipped+' 趟已变更的副本，':'';
      throw new Error('已核对 '+(i-skipped)+' 趟，'+skip+'还有 '+(backup.trips.length-i)+' 趟待处理。第 '+(i+1)+' 趟「'+t.name+'」'+why+' 可用原文件重试。');
    }
  }
  return active;
}
