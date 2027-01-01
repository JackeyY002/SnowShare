import { validateState } from '../../dist/ledger.js';
import { sharedData } from '../../dist/shared.js';

const maxSize = 512 * 1024;
const validKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
const utf8 = new TextEncoder();
async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', utf8.encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}
const reply = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});
const error = (status, message) => reply({ error: message }, status);
const missing = () => error(404, '邀请链接已失效，或行程已停止共享。');
const stale = () => error(409, '有新的账本内容，请先同步。');

function verified(trip, room) {
  try {
    const clean = sharedData(trip);
    validateState({ version: 1, active: room, trips: [{ ...clean, id: room, me: clean.members[0].id }] });
    return clean;
  } catch { return null; }
}

async function readBody(request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return null;
  if (!request.body || Number(request.headers.get('content-length')) > maxSize) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxSize) { await reader.cancel(); return null; }
    text += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(text + decoder.decode()); } catch { return null; }
}

// The capability is in a header, never a URL query or a trip payload.
export async function handleApi(request, db) {
  if (!db) return error(503, '共享服务暂不可用。');
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/trips\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/);
  if (!match) return missing();
  const key = request.headers.get('x-snowshare-key');
  if (!validKey(key)) return missing();
  const origin = request.headers.get('origin');
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== url.origin)) return missing();
  const room = match[1], method = request.method;
  const token = await digest(key);
  const now = Date.now();
  const input = method === 'GET' ? null : await readBody(request);
  if (method !== 'GET' && !input) return error(400, '请检查账本格式和大小，每个共享行程上限为 512 KB。');
  if (method === 'POST') {
    const trip = verified(input.trip, room);
    if (!trip || !validKey(input.invite) || input.invite === key) return error(422, '无法共享，请核对行程内容。');
    const result = await db.prepare(
      'INSERT OR IGNORE INTO shared_trips(id, owner, editor, revision, body, modified) VALUES(?,?,?,1,?,?)'
    ).bind(room, token, await digest(input.invite), JSON.stringify(trip), now).run();
    if (result.meta.changes === 1) return reply({ revision: 1, modified: now }, 201);
    // A lost response can be safely retried with the same room and owner.
    const existing = await db.prepare('SELECT revision FROM shared_trips WHERE id=? AND owner=?').bind(room,token).first();
    return existing ? reply({ retry: true, revision: existing.revision }) : stale();
  }
  const ownerOnly = method === 'PATCH' || method === 'DELETE';
  const since = Number(url.searchParams.get('since'));
  const row = await db.prepare(
    'SELECT revision, modified, owner, CASE WHEN revision = ? THEN NULL ELSE body END AS body FROM shared_trips WHERE id=? AND (owner=? OR editor=?)'
  ).bind(method === 'GET' && Number.isSafeInteger(since) ? since : 0, room, token, token).first();
  if (!row || (ownerOnly && row.owner !== token)) return missing();
  if (method === 'GET') {
    const result = {revision:row.revision, modified:row.modified};
    if (row.body) {
      const stored = JSON.parse(row.body);
      result.trip = sharedData(stored);
      const attempt = request.headers.get('x-snowshare-write');
      if (attempt) {
        // A receipt only answers whether this specific request won the revision.
        // Never return other writers' IDs or treat them as credentials.
        result.applied = stored.receipts?.[since + 1] === attempt ? true :
          row.revision - since <= 128 ? false : null;
      }
    }
    return reply(result);
  }
  if (input.revision !== row.revision) return stale();
  let result;
  if (method === 'DELETE') {
    // Erase content and credentials but reserve the opaque ID. A late retry of
    // the original POST must never recreate a stopped room or its invitations.
    result = await db.prepare("UPDATE shared_trips SET owner='', editor='', body='{}', revision=revision+1, modified=? WHERE id=? AND owner=? AND revision=?")
      .bind(now, room, token, row.revision).run();
  } else if (method === 'PATCH') {
    if (!validKey(input.invite) || input.invite === key) return error(422, '新邀请无效。');
    result = await db.prepare('UPDATE shared_trips SET editor=?, revision=revision+1, modified=? WHERE id=? AND owner=? AND revision=?')
      .bind(await digest(input.invite), now, room, token, row.revision).run();
  } else if (method === 'PUT') {
    const trip = verified(input.trip, room);
    if (!trip) return error(422, '成员、金额或分摊无效。');
    const prior = JSON.parse(row.body);
    if (trip.currency !== prior.currency) return error(422, '共享行程不能更改币种。');
    if (input.writeId != null && (typeof input.writeId !== 'string' || !/^[a-f0-9-]{36}$/.test(input.writeId))) {
      return error(400, '无效的保存请求。');
    }
    // Keep a bounded retry window inside the same atomic row as the shared snapshot.
    const receipts = Object.fromEntries(Object.entries(prior.receipts || {})
      .filter(([revision])=>Number(revision)>row.revision+1-128));
    if (input.writeId) receipts[row.revision+1] = input.writeId;
    result = await db.prepare('UPDATE shared_trips SET body=?, revision=revision+1, modified=? WHERE id=? AND revision=? AND (owner=? OR editor=?)')
      .bind(JSON.stringify({...trip,receipts}), now, room, row.revision, token, token).run();
  } else return error(405, '不支持的操作。');
  return result.meta.changes === 1 ? reply({ revision: row.revision + 1, modified: now }) : stale();
}
