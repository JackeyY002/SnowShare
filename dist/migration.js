import { createTrip, request } from './sync.js';
import { sharedData, same } from './shared.js';
import { legacySnapshot } from './storage.js';
import { demoState } from './ledger.js';

// Stable per-account copy IDs allow retrying an interrupted migration. Never
// overwrite a previous import if it has since been edited in the cloud.
async function copyId(account, source, trip) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([account,source,trip])));
  const s=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20,32)].join('-');
}

export async function migrate(account, report) {
  const {data,rooms,clear}=legacySnapshot();
  const copies=[];
  if (!same(data,demoState())) for (const t of data.trips) {
    const local=sharedData(t);
    copies.push({source:t.id,trip:local,me:t.me});
    const room=t.sync?.room;
    if (!rooms.has(room)) continue;
    let keys;
    try { keys=JSON.parse(rooms.get(room)); } catch { continue; }
    const key=keys?.owner || keys?.invite;
    if (!key || !/^[a-f0-9]{64}$/.test(key)) continue;
    let latest;
    try { latest=(await request('legacy/'+room,'GET',undefined,key)).trip; }
    catch (err) { if (err.status===404) continue; throw err; }
    if (!same(local,latest)) {
      // Diverged v1 ledgers may contain unconfirmed writes. Keep both intact.
      const me=latest.members.some(m=>m.id===t.me)?t.me:latest.members[0].id;
      copies.push({source:room,me,trip:{...latest,name:latest.name.slice(0,70)+'（旧共享版）'}});
    }
  }
  for (const [i,entry] of copies.entries()) {
    report(i+1,copies.length);
    const {source,trip,me}=entry;
    const id=await copyId(account,source,[trip,me]);
    const stored=await createTrip({...trip,id,me});
    if (!stored.sync.owner || !same(sharedData(stored),trip) || stored.me!==me) {
      throw new Error('云端核对未完成。旧数据已保留，请稍后重试。');
    }
  }
  clear();
  return copies.length;
}
