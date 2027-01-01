import { demoState, uid, validateState } from './ledger.js';

export const STORAGE_KEY = 'snowshare-ledger-v1';
export const MAX_BACKUP_BYTES = 24 * 1024 * 1024;

export function serialize(state) {
  const json = JSON.stringify(validateState(state));
  if (new Blob([json]).size > MAX_BACKUP_BYTES) {
    throw new Error('账本超过 24 MB，请先导出备份，再整理已结清的行程。');
  }
  return json;
}

// Return the new snapshot only after the browser has accepted it.
export function persist(next, previous) {
  const json = serialize(next);
  let snapshot;
  try {
    snapshot = localStorage.getItem(STORAGE_KEY);
  } catch {
    throw new Error('尚未保存。请允许本网站使用本机存储，再重试。');
  }
  if (snapshot !== previous) {
    throw new Error('另一页已更新账本。这次修改未保存，请先保留输入内容，关闭弹窗后核对最新记录。');
  }
  try {
    localStorage.setItem(STORAGE_KEY, json);
  } catch {
    throw new Error('保存失败，原账本未改变。请释放浏览器空间或允许本地存储，再重试。');
  }
  return json;
}

export async function readBackup(file) {
  if (file.size > MAX_BACKUP_BYTES) throw new Error('备份超过 24 MB，请选择雪伴导出的 JSON 文件。');
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error('无法读取文件，请选择有效的 JSON 备份。');
  }
  return validateState(parsed);
}

function offlineCopy({sync, ...local}) {
  return local;
}

export function exportBackup(state) {
  return serialize({ version:1, active:state.active, trips:state.trips.map(offlineCopy) });
}

export function planImport(current, parsed, recovery) {
  const pristine = JSON.stringify(current) === JSON.stringify(demoState());
  const keep = recovery || pristine ? [] : current.trips;
  if (keep.length + parsed.trips.length > 100) {
    throw new Error('导入后会超过 100 个行程。请先备份并整理现有行程。');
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
