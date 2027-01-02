import { tr } from './i18n.js';
import {sharedData} from './shared.js';
import { demoState, uid, validateState } from './ledger.js';

// An already cached 1.x entry may still import these two names during upgrade.
// Never restore the 1.x write path, even if only half of its modules were cached.
export const STORAGE_KEY = 'snowshare-ledger-v1';
export function persist() { throw new Error(tr('版本已更新，请刷新后登录雪伴。')); }
export const MAX_BACKUP_BYTES = 24 * 1024 * 1024;

export function serialize(state) {
  const json = JSON.stringify(validateState(state));
  if (new Blob([json]).size > MAX_BACKUP_BYTES) {
    throw new Error(tr('单份备份不能超过 24 MB，请按旅程分开保存。'));
  }
  return json;
}

export async function readBackup(file) {
  if (file.size > MAX_BACKUP_BYTES) throw new Error(tr('备份超过 24 MB，请选择雪伴导出的 JSON 文件。'));
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error(tr('无法读取文件，请选择有效的 JSON 备份。'));
  }
  validateState(parsed);
  // Older exports may have included opaque attachment markers. They grant
  // no access in a different journey and must not produce broken previews.
  for (const t of parsed.trips) for (const row of t.expenses) delete row.photo;
  return parsed;
}

function offlineCopy(t) {
  return {id:t.id,me:t.me,...sharedData(t),expenses:t.expenses.map(({photo,...entry})=>entry)};
}

export function exportBackup(state,{allowParts=false}={}) {
  const copy={version:1,active:state.active,trips:state.trips.map(offlineCopy)};
  if (!allowParts) return serialize(copy);
  // Respect the import size limit in UTF-8. Keep complete trips together,
  // including their identities, odd cents, refunds and settlement history.
  validateState(copy);
  const bytes=value=>new TextEncoder().encode(JSON.stringify(value)).byteLength;
  const files=[];
  let batch=[],active,used=0;
  function finish() {
    files.push({count:batch.length,json:JSON.stringify({version:1,active,trips:batch})});
    batch=[];used=0;active=null;
  }
  for (const trip of copy.trips) {
    const n=bytes(trip);
    const selected=active===copy.active?active:trip.id;
    const overhead=bytes({version:1,active:selected,trips:[]});
    if (batch.length && used+n+batch.length+overhead>MAX_BACKUP_BYTES) finish();
    if (!batch.length && n+bytes({version:1,active:trip.id,trips:[]})>MAX_BACKUP_BYTES) {
      throw new Error(tr('单趟旅程超过 24 MB，无法生成可导入的备份。'));
    }
    active=active===copy.active?active:trip.id;
    batch.push(trip);
    used+=n;
  }
  if (batch.length) finish();
  return files;
}

export function planImport(current, parsed, recovery) {
  const pristine = JSON.stringify(current) === JSON.stringify(demoState());
  const keep = recovery || pristine ? [] : current.trips;
  if (keep.length + parsed.trips.length > 100) {
    throw new Error(tr('导入后会超过 100 个行程。请先备份并整理现有行程。'));
  }
  const activeIndex = parsed.trips.findIndex(t => t.id === parsed.active);
  const copies = parsed.trips.map(t => ({
    ...offlineCopy(t),
    id: uid(),
    name: keep.length ? t.name.slice(0, 76) + '（导入）' : t.name,
  }));
  const next = { version: 1, trips: [...keep, ...copies], active: copies[Math.max(activeIndex, 0)].id };
  serialize(next);
  return { next, pristine, keepCount: keep.length };
}

// Only the explicit upgrade flow touches v1 browser data. No new records are written here.
export function hasLegacy() {
  try { return localStorage.getItem(STORAGE_KEY)!==null; } catch { return false; }
}
export function legacySnapshot() {
  const raw=localStorage.getItem(STORAGE_KEY);
  let data;
  try { data=validateState(JSON.parse(raw)); }
  catch { throw new Error(tr('旧账本无法读取，原始数据已保留。请先检查原账是否完整。')); }
  const rooms=new Map();
  for (const t of data.trips) {
    const room=t.sync?.room;
    if (room && /^[a-f0-9-]{36}$/.test(room)) {
      const name='snowshare-invite-v1:'+room;
      const saved=localStorage.getItem(name);
      rooms.set(room,saved);
    }
  }
  function check() {
    if (localStorage.getItem(STORAGE_KEY)!==raw) throw new Error(tr('另一页修改了旧账，已保留浏览器原件，请再次核对。'));
    for (const [room,saved] of rooms) {
      const key='snowshare-invite-v1:'+room;
      if (localStorage.getItem(key)!==saved) throw new Error(tr('旧邀请已更改，原件已保留。'));
    }
  }
  return {data,rooms,check,clear() {
    check();
    for (const room of rooms.keys()) localStorage.removeItem('snowshare-invite-v1:'+room);
    localStorage.removeItem(STORAGE_KEY);
  }};
}
