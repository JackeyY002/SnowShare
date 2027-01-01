import { validateState, MAX_TRIP_BYTES, MAX_PHOTO_BYTES, hasDescription } from '../../dist/ledger.js';
import { stagePhoto, discardPhotos } from './photos.js';
import { sharedData, nicknameKey, same } from '../../dist/shared.js';

// Book writes need room for the ID, revision or write receipt outside the trip.
const maxEnvelopeBytes = 128;
const uuidPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const utf8 = new TextEncoder();
async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', utf8.encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}
const reply = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
});
const error = (status, message) => reply({ error: message }, status);
const missing = () => error(404, '无法访问这趟旅程，请向发起人索取新邀请。');
const stale = () => error(409, '云端内容已变化，请重新核对。');
const invalidTrip = () => error(422, '请核对同行人、金额和分摊。');
const validName = name => typeof name === 'string' && name.trim() && name.length <= 24 && !/[\x00-\x1f\x7f]/.test(name);
const full = () => error(422, '账号最多可加入 100 趟旅程。');
const changed = result => result.meta.changes === 1;

// The photo travels after the UTF-8 ledger envelope, never inside its JSON.
// Bound both portions even when the client sends a chunked request.
async function requestData(request,bookWrite) {
  const type=request.headers.get('content-type')?.split(';')[0].trim();
  const photo=type==='application/octet-stream' && bookWrite && request.method==='PUT';
  const length=Number(request.headers.get('x-snowshare-json-bytes'));
  const envelope=MAX_TRIP_BYTES+(bookWrite?maxEnvelopeBytes:0);
  const limit=photo ? length+MAX_PHOTO_BYTES : envelope;
  if ((photo ? !Number.isSafeInteger(length) || length<1 || length>envelope : type!=='application/json') ||
      !request.body || Number(request.headers.get('content-length'))>limit) return null;
  const reader=request.body.getReader();
  const parts=[];
  let size=0;
  while (true) {
    const {value,done}=await reader.read();
    if (done) break;
    size+=value.byteLength;
    if (size>limit) { await reader.cancel(); return null; }
    parts.push(value);
  }
  try {
    if (photo && size<=length) return null;
    const all=new Uint8Array(size);
    let offset=0;
    for (const part of parts) { all.set(part,offset);offset+=part.length; }
    const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(photo?all.subarray(0,length):all));
    if (bookWrite && data?.trip && (utf8.encode(JSON.stringify(data.trip)).length>MAX_TRIP_BYTES ||
        utf8.encode(JSON.stringify(sharedData(data.trip))).length>MAX_TRIP_BYTES)) return null;
    return {data,bytes:photo?all.subarray(length):null};
  } catch { return null; }
}

// A pre-upgrade page auto-merges a 409. Reconstruct the size it saw from
// the first later PUT, even when someone joined before that PUT. Other
// revisions never change expenses. Keep counts, not removed data or IDs.
const receiptWindow=128;
const reviewRemoval=()=>error(412,'这笔记录已有变化，请关闭后重新核对。');
function staleWrite(prior,revision,input) {
  if (!Number.isSafeInteger(input.revision) || input.revision>=revision ||
      !Array.isArray(input.trip?.expenses)) return stale();
  const distance=revision-input.revision;
  const next=Object.keys(prior.receipts || {}).find(r=>Number(r)>input.revision);
  const count=next ? prior.expenseCounts?.[next] : prior.expenses.length;
  if (distance>receiptWindow || count===undefined) {
    return error(412,'旧页面已无法核对这些变化。请保留输入，先查看最新账目。');
  }
  if (input.trip.expenses.length<count) {
    if (distance>=2) return error(422,'旅程已多次更新。请关闭后重新核对这笔记录，再决定是否删除。');
    // Even a single join can become a delete/restore cycle while the
    // response is on the way. Only a client with a guarded rebase may retry.
    return reviewRemoval();
  }
  return stale();
}

// A current revision can still be submitted by an older tab that deletes
// just one refund without adjusting its sibling's odd cent. Check the net
// cost, not the order of the credits. Adding back an old row is allowed.
function breaksRefundSplit(old,trip) {
  if (!old.expenses.some(e=>e.refundOf)) return false;
  const current=new Map(trip.expenses.map(e=>[e.id,e])),changed=new Set();
  for (const row of old.expenses) {
    if (!row.refundOf) continue;
    const fresh=current.get(row.id);
    if (!fresh || row.amount!==fresh.amount || !same(row.shares,fresh.shares)) changed.add(row.refundOf);
  }
  if (!changed.size) return false;
  function remaining(rows) {
    const due=new Map();
    for (const e of rows) if (changed.has(e.id) && e.mode==='equal') due.set(e.id,{...e.shares});
    for (const e of rows) {
      const shares=due.get(e.refundOf);
      if (!shares) continue;
      if (e.values && Object.keys(e.values).length) { due.delete(e.refundOf);continue; }
      for (const id of Object.keys(shares)) shares[id]-=e.shares[id];
    }
    return due;
  }
  const before=remaining(old.expenses),after=remaining(trip.expenses);
  const gap=s=>Math.max(...Object.values(s))-Math.min(...Object.values(s));
  for (const [id,shares] of after) {
    if (before.has(id) && gap(before.get(id))<=1 && gap(shares)>1) return true;
  }
  return false;
}

function verified(trip, id, me, old) {
  try {
    const clean = sharedData(trip);
    validateState({ version: 1, active: id, trips: [{ ...clean, id, me }] });
    if (old && old.expenses.some(e=>e.refundOf)) {
      const previous=new Map(old.expenses.map(e=>[e.id,e]));
      const protectedIds=new Set(clean.expenses.map(e=>e.refundOf).filter(Boolean));
      for (const e of clean.expenses) {
        const prior=previous.get(e.id);
        if (!prior) continue;
        if (prior.refundOf!==e.refundOf || (protectedIds.has(e.id) &&
            (prior.amount!==e.amount || !same(prior.shares,e.shares)))) return null;
      }
    }
    const before = new Map(old?.members.map(m => [m.id, nicknameKey(m.name)]));
    const seen = new Map();
    for (const m of clean.members) {
      const key = nicknameKey(m.name), other = seen.get(key);
      if (other && (before.get(other) !== key || before.get(m.id) !== key)) return null;
      seen.set(key, m.id);
    }
    return clean;
  } catch { return null; }
}

// The platform ID is injected by Sites. Neither a nickname, an invitation nor the
// account guard sent back by the tab can authenticate a visitor.
export async function handleApi(request, db, bucket) {
  const url = new URL(request.url), method = request.method, headers = request.headers;
  const subject = headers.get('oai-authenticated-user-id');
  if (!subject || !headers.get('oai-authenticated-user-email')) return error(401, '请登录雪伴。');
  const origin = headers.get('origin');
  if ((origin && origin !== url.origin) || headers.get('sec-fetch-site') === 'cross-site') {
    return error(403, '请从雪伴站内操作。');
  }
  if (!db) return error(503, '云端暂时无法连接。');
  const account = await digest('snowshare-v2/' + subject);
  const query = (sql,...args) => db.prepare(sql).bind(...args);
  const now = Date.now();
  const profile = await query('SELECT nickname FROM accounts WHERE id=?',account).first();
  if (url.pathname === '/api/account' && method === 'GET') {
    return reply({account, nickname:profile?.nickname || null});
  }
  if (headers.get('x-snowshare-account') !== account) return error(401,'登录账号已变化，请重新打开雪伴。');
  const bookWrite=['POST','PUT'].includes(method) && url.pathname.startsWith('/api/books/');
  const {data:input,bytes} = method==='GET' ? {data:{}} : (await requestData(request,bookWrite) || {});
  if (!input || typeof input !== 'object') return error(400,'请核对提交格式，每趟旅程正文上限为 512 KiB。');
  if (url.pathname === '/api/account' && ['POST','PATCH'].includes(method)) {
    if (!validName(input.nickname)) return error(422,'昵称需要 1–24 个字符。');
    const name = input.nickname.trim();
    if (method === 'POST') {
      const registered = await query('INSERT OR IGNORE INTO accounts(id,nickname,created) VALUES (?,?,?)',account,name,now).run();
      if (!changed(registered)) return error(409,'已经注册，请刷新进入你的旅程。');
    } else {
      if (!profile) return reply({error:'请先注册雪伴。',registrationRequired:true},403);
      await query('UPDATE accounts SET nickname=? WHERE id=?',name,account).run();
    }
    return reply({account,nickname:name},method === 'POST' ? 201 : 200);
  }
  if (!profile) return reply({error:'请先注册雪伴。',registrationRequired:true},403);
  if (url.pathname === '/api/account' && method === 'DELETE' && input.confirm === true) {
    const result=await query('DELETE FROM accounts WHERE id=? AND NOT EXISTS(SELECT 1 FROM journey_access WHERE account=?)',account,account).run();
    return changed(result)?reply({deleted:true}):error(409,'请先处理账号中的旅程。');
  }
  if (url.pathname === '/api/books' && method === 'GET') {
    const {results} = await query('SELECT j.id,j.revision FROM journey_access a JOIN journeys j ON j.id=a.journey WHERE a.account=? ORDER BY j.created,j.id',account).all();
    return reply({books:results});
  }
  const match = url.pathname.match(/^\/api\/(books|join|legacy)\/([^/]+)(?:\/photos\/([a-zA-Z0-9_-]{1,80}))?$/);
  if (!match || !uuidPattern.test(match[2])) return missing();
  const [,kind,id,photoRow] = match;
  if (photoRow && (kind!=='books' || method!=='GET')) return missing();
  const key = headers.get('x-snowshare-key');
  if (kind === 'legacy') {
    if (method !== 'GET' || !key || !/^[a-f0-9]{64}$/.test(key)) return missing();
    const hash = await digest(key);
    const old = await query('SELECT body FROM shared_trips WHERE id=? AND (owner=? OR editor=?)',id,hash,hash).first();
    return old ? reply({trip:sharedData(JSON.parse(old.body))}) : missing();
  }
  const quota = '(SELECT COUNT(*) FROM journey_access WHERE account=?)<100';
  const canJoin = async () => (await query('SELECT COUNT(*) AS n FROM journey_access WHERE account=?',account).first()).n < 100;

  if (kind === 'books' && method === 'POST') {
    const trip = verified(input.trip,id,input.me);
    // A backup may contain historic placeholder descriptions, never a
    // live photo association from the original journey.
    if (!trip || trip.expenses.some(e=>e.photo)) return invalidTrip();
    if (headers.get('x-snowshare-import')!=='1' &&
        trip.expenses.some(e=>e.kind!=='refund' && !hasDescription(e.title))) return error(422,'请填写简短描述。');
    const body = JSON.stringify(trip);
    // Both statements run in a single D1 transaction. A retry cannot reassign ownership.
    const [added] = await db.batch([
      query('INSERT OR IGNORE INTO journeys(id,owner,body,revision,created,modified) SELECT ?,?,?,1,?,? WHERE '+quota+' AND NOT EXISTS(SELECT 1 FROM retired_journeys WHERE id=?)',
        id,account,body,now,now,account,id),
      query('INSERT OR IGNORE INTO journey_access(journey,account,member) SELECT id,owner,? FROM journeys WHERE id=? AND owner=? AND revision=1',
        input.me,id,account)
    ]);
    if (changed(added)) return reply({id},201);
    const prior = await query('SELECT body FROM journeys WHERE id=? AND owner=?',id,account).first();
    // An edited copy already belongs to this account. Checking it again
    // cannot use another slot, even if the last import filled the directory.
    if (prior) return prior.body===body ? reply({id}) : stale();
    return await canJoin() ? stale() : full();
  }
  // Read the claimed names and the version from the same database snapshot.
  const roster = '(SELECT json_group_array(member) FROM journey_access WHERE journey=j.id) AS claimed';
  const own = 'SELECT j.*, a.member AS me, '+roster+' FROM journeys j JOIN journey_access a ON a.journey=j.id WHERE j.id=? AND a.account=?';
  const row = await query(own,id,account).first();
  const inviteKey = seed => digest('link/' + id + '/' + seed);
  if (kind === 'join') {
    if (row) return reply({joined:true,id});
    const entry = await query('SELECT body,revision,invite,'+roster+' FROM journeys j WHERE id=?',id).first();
    if (!entry?.invite || !key || await inviteKey(entry.invite) !== key) return missing();
    const data = sharedData(JSON.parse(entry.body));
    const claimed = JSON.parse(entry.claimed);
    if (method === 'GET') return reply({name:data.name,revision:entry.revision,members:data.members.filter(m=>!claimed.includes(m.id))});
    if (method !== 'POST' || entry.revision !== input.revision) return stale();
    if (!await canJoin()) return full();
    let member = input.member;
    if (input.name !== undefined) {
      if (!validName(input.name)) return error(422,'请填写昵称。');
      const existing=data.members.find(m=>nicknameKey(m.name)===nicknameKey(input.name));
      if (existing) return error(422,claimed.includes(existing.id)
        ? '这个名字已被认领。请先找发起人核对，确实同名再用不同的称呼。'
        : '名单里已有这个名字，请点自己的名字加入。');
      member = crypto.randomUUID();
      data.members.push({id:member,name:input.name.trim()});
    }
    if (!data.members.some(m=>m.id===member) || claimed.includes(member)) return stale();
    if (!verified(data,id,member,JSON.parse(entry.body))) return invalidTrip();
    if (utf8.encode(JSON.stringify(data)).length > MAX_TRIP_BYTES) return error(422,'旅程已达到容量上限。');
    const [linked,advanced] = await db.batch([
      query('INSERT OR IGNORE INTO journey_access(journey,account,member) SELECT id,?,? FROM journeys WHERE id=? AND revision=? AND invite=? AND '+quota,
        account,member,id,entry.revision,entry.invite,account),
      query('UPDATE journeys SET body=?,revision=revision+1,modified=? WHERE id=? AND revision=? AND invite=? AND EXISTS (SELECT 1 FROM journey_access WHERE journey=? AND account=? AND member=?)',
        JSON.stringify({...JSON.parse(entry.body),members:data.members}),now,id,entry.revision,entry.invite,id,account,member)
    ]);
    return changed(linked) && changed(advanced) ? reply({joined:true,id}) : stale();
  }
  if (!row) return missing();
  const owner = row.owner === account;
  const prior = JSON.parse(row.body);
  const claimed = JSON.parse(row.claimed);
  if (photoRow) {
    const token=prior.expenses.find(e=>e.id===photoRow)?.photo;
    const file=prior.photoKeys?.[token];
    if (!token || token!==headers.get('x-snowshare-photo') || !file)
      return error(410,'小票已更换或移除，请重开这笔账。');
    if (!bucket) return error(503,'小票存储暂不可用。');
    const object=await bucket.get(file);
    if (!object || object.size>MAX_PHOTO_BYTES) return error(410,'未找到小票，请重新核对。');
    const body=await object.arrayBuffer();
    // A load can outlast replacement, revocation or an account deletion.
    const fresh=await query(own,id,account).first();
    if (!fresh) return missing();
    const latest=JSON.parse(fresh.body);
    if (latest.photoKeys?.[token]!==file || !latest.expenses.some(e=>e.id===photoRow && e.photo===token))
      return error(410,'小票已变化，请重开这笔账。');
    return new Response(body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'}});
  }
  if (method === 'GET') {
    const attempt = headers.get('x-snowshare-write');
    return reply({trip:{id, ...sharedData(prior), me:row.me,
      sync:{owner,shared:!!row.invite,revision:row.revision,modified:row.modified,claimed,
        ...(owner?{canRevoke:true}:{})}},
      ...(owner && key ? {inviteValid:!!row.invite && await inviteKey(row.invite)===key} : {}),
      ...(attempt ? {applied:Object.values(prior.receipts || {}).includes(attempt)} : {})});
  }
  if (method === 'PUT' && uuidPattern.test(input.writeId) && Object.values(prior.receipts || {}).includes(input.writeId)) {
    return reply({id,alreadySaved:true});
  }
  if (row.revision !== input.revision) {
    return method==='PUT' ? staleWrite(prior,row.revision,input) : stale();
  }
  const rev = row.revision;
  if (method === 'DELETE') {
    if (!owner) return missing();
    if (row.invite || claimed.length>1) return error(409,'请先停止共享，再删除这趟旅程。');
    if (!bucket && prior.expenses.some(e=>e.photo)) return error(503,'小票存储暂不可用，请稍后再删除旅程。');
    const [,deleted] = await db.batch([
      query('INSERT INTO retired_journeys(id) SELECT id FROM journeys WHERE id=? AND owner=? AND revision=?',id,account,rev),
      query('DELETE FROM journeys WHERE id=? AND owner=? AND revision=?',id,account,rev)
    ]);
    if (!changed(deleted)) return stale();
    await discardPhotos(bucket,Object.values(prior.photoKeys || {}));
    return reply({deleted:true});
  }
  if (method === 'PUT') {
    const trip = verified(input.trip,id,row.me,prior);
    if (!trip || trip.currency !== prior.currency || !uuidPattern.test(input.writeId)) return invalidTrip();
    if (claimed.some(k=>!trip.members.some(m=>m.id===k))) return error(422,'已有账号认领的成员不能移除。');
    if (breaksRefundSplit(prior,trip)) return error(422,'这会让退款后的分摊相差超过一分。请刷新旅程，核对原单后再操作。');
    // Only an unchanged historic placeholder or its exact immediate undo
    // may bypass the new description rule. Never store deleted row contents.
    const before=new Map(prior.expenses.map(e=>[e.id,e]));
    for (const entry of trip.expenses) {
      const old=before.get(entry.id);
      if (entry.kind!=='refund' && !hasDescription(entry.title) &&
          !(old && old.kind!=='refund' && old.title===entry.title)) {
        if (!prior.undoTitle || prior.undoTitle!==await digest(JSON.stringify([account,rev,entry])))
          return error(422,'请填写简短描述，例如停车或住宿。');
      }
      before.delete(entry.id);
    }
    const removed=before.size===1 ? before.values().next().value : null;
    const undoTitle=removed && !hasDescription(removed.title)
      ? await digest(JSON.stringify([account,rev+1,removed])) : undefined;
    const receipts = Object.fromEntries(Object.entries(prior.receipts || {}).filter(([r])=>Number(r)>rev+1-receiptWindow));
    const expenseCounts=Object.fromEntries(Object.entries(prior.expenseCounts || {}).filter(([r])=>r in receipts));
    receipts[rev+1]=input.writeId;
    expenseCounts[rev+1]=prior.expenses.length;
    const images=await stagePhoto(bucket,id,prior,trip,bytes,headers.get('x-snowshare-remove'));
    if (images.error) return reply(images,422);
    const photoKeys=Object.keys(images.current).length ? images.current : undefined;
    const updated=JSON.stringify({...trip,receipts,expenseCounts,undoTitle,photoKeys});
    const result = await query('UPDATE journeys SET body=?,revision=revision+1,modified=? WHERE id=? AND revision=? AND EXISTS (SELECT 1 FROM journey_access WHERE journey=? AND account=?)',
      updated,now,id,rev,id,account).run();
    if (changed(result)) {
      await discardPhotos(bucket,images.cleanup);
      return reply({id});
    }
    await discardPhotos(bucket,images.staged);
    return trip.expenses.length<prior.expenses.length ? reviewRemoval() : stale();
  }
  if (method !== 'PATCH') return error(405,'不支持的操作。');
  const action = input.action;
  if (action === 'identity' || (action === 'leave' && !owner)) {
    if (action === 'identity' && (!prior.members.some(m=>m.id===input.member) || claimed.includes(input.member))) return stale();
    const condition = ' WHERE journey=? AND account=? AND EXISTS(SELECT 1 FROM journeys WHERE id=? AND revision=?)';
    const edit = action === 'identity'
      ? query('UPDATE journey_access SET member=?'+condition,input.member,id,account,id,rev)
      : query('DELETE FROM journey_access'+condition,id,account,id,rev);
    const [updated] = await db.batch([edit, query('UPDATE journeys SET revision=revision+1,modified=? WHERE id=? AND revision=?',now,id,rev)]);
    return changed(updated) ? reply({id}) : stale();
  }
  if (!owner) return missing();
  if (action==='revoke') {
    const target=input.member;
    if (!row.invite || target===row.me || !claimed.includes(target)) return stale();
    // The unique (journey, member) row cannot change between these statements.
    // A stale first statement changes zero rows. Only this transaction's fresh
    // invite seed can unlock the delete, never a successor at the next revision.
    const next=crypto.randomUUID()+crypto.randomUUID();
    const [advanced,removed]=await db.batch([
      query(`UPDATE journeys SET invite=?, revision=revision+1, modified=?
        WHERE id=? AND owner=? AND revision=? AND invite IS NOT NULL
        AND EXISTS(SELECT 1 FROM journey_access WHERE journey=? AND member=? AND account<>?)`,
        next,now,id,account,rev,id,target,account),
      query(`DELETE FROM journey_access WHERE journey=? AND member=? AND account<>?
        AND EXISTS(SELECT 1 FROM journeys WHERE id=? AND owner=? AND revision=? AND invite=?)`,
        id,target,account,id,account,rev+1,next)
    ]);
    return changed(advanced) && changed(removed) ? reply({id}) : stale();
  }
  if (!['invite','rotate','stop'].includes(action)) return missing();
  if (action === 'invite' && row.invite) return reply({key:await inviteKey(row.invite)});
  const seed = action === 'stop' ? null : crypto.randomUUID()+crypto.randomUUID();
  const statements = [];
  if (action !== 'invite') {
    statements.push(query('DELETE FROM journey_access WHERE journey=? AND account<>? AND EXISTS(SELECT 1 FROM journeys WHERE id=? AND owner=? AND revision=?)',
      id,account,id,account,rev));
  }
  statements.push(query('UPDATE journeys SET invite=?,revision=revision+1,modified=? WHERE id=? AND owner=? AND revision=?',seed,now,id,account,rev));
  const results = await db.batch(statements);
  return changed(results.at(-1)) ? reply(seed ? {key:await inviteKey(seed)} : {id}) : stale();
}
