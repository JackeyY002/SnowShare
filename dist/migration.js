import { tr } from './i18n.js';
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
  const stored=await createTrip({...trip,id,me},{importing:true});
  if (!stored.sync.owner || stored.sync.shared || !same(sharedData(stored),trip) || stored.me!==me) {
    throw Object.assign(new Error(tr('云端核对未完成，原件已保留。')),{copyChanged:stored.sync.owner});
  }
  return stored;
}

// The UI checks its current page again before clearing the exact preview.
export async function verifyMigration(account,report,{data,rooms,check}) {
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
  const verified=[];
  const changed=name=>new Error(tr('「{0}」的云端副本已更改、删除或共享。本机旧账已保留，请先下载旧账备份再核对。',name));
  for (const [i,{source,trip,me}] of copies.entries()) {
    check();
    report(i+1,copies.length);
    try {
      const stored=await verifiedCopy(account,source,trip,me);
      verified.push({id:stored.id,revision:stored.sync.revision,name:trip.name});
    } catch(err) {
      if (err.status===404 || err.status===409 || err.copyChanged) throw changed(trip.name);
      throw err;
    }
  }
  if (unavailable) {
    throw new Error(tr('已核对 {0} 份副本，另有 {1} 趟旧共享无法读取。请联系发起人。浏览器原件已保留。',copies.length,unavailable));
  }
  // One directory snapshot covers even earlier copies and shared forks.
  // Only this batch needs to be unchanged. Unrelated activity is fine.
  const current=await request('account');
  if (current.account!==account || !current.nickname) throw new Error(tr('账号已变化，原件已保留。'));
  if (verified.length) {
    let versions;
    try {
      const {books}=await request('books');
      versions=new Map(books.map(row=>[row.id,row.revision]));
    } catch(err) {
      if (err.status===401) throw err;
      throw new Error(tr('暂时无法核对全部副本。本机旧账已保留，请先下载旧账备份，联网后重试。'));
    }
    for (const {id,revision,name} of verified) {
      if (!Number.isSafeInteger(revision) || versions.get(id)!==revision) throw changed(name);
    }
  }
  return verified.length;
}

// Previously loaded pages use this entry point.
export async function migrate(account,report,snapshot=legacySnapshot()) {
  const count=await verifyMigration(account,report,snapshot);
  snapshot.clear();
  return count;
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
      const why=err.status===409 ? tr('已有副本已修改或删除，未覆盖。') : err.message;
      const skip=skipped?tr('跳过 {0} 趟已变更的副本，',skipped):'';
      throw new Error(tr('已核对 {0} 趟，{1}还有 {2} 趟待处理。第 {3} 趟「{4}」{5} 可用原文件重试。',i-skipped,skip,backup.trips.length-i,i+1,t.name,why));
    }
  }
  return active;
}
