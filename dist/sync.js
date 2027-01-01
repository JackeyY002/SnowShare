import { uid, validateState } from './ledger.js';
import { sharedData, mergeTrip, same } from './shared.js';

// The server verifies the Sites session. This value only detects a switched account.
let account = null;
export function forgetAccount() { account = null; }

export async function request(path, method='GET', data, key) {
  const guard = account;
  const headers = {Accept:'application/json'};
  if (guard) headers['X-Snowshare-Account']=guard;
  if (key) headers['X-Snowshare-Key']=key;
  if (data) headers['Content-Type']='application/json';
  if (method !== 'GET' && !navigator.onLine) throw new Error('当前离线，尚未保存。请保留此页，联网后重试。');
  let result, payload;
  try {
    result = await fetch('/api/'+path,{method, headers, cache:'no-store', credentials:'same-origin',
      referrerPolicy:'no-referrer',redirect:'manual',signal:AbortSignal.timeout(15000),
      body: data ? JSON.stringify(data) : undefined});
    if (result.type !== 'opaqueredirect') payload = await result.json();
  } catch {
    throw new Error(method==='GET' ? '暂时无法连接云端，请联网后重试。' :
      '尚未确认云端保存结果。请保留此页，联网后重试或核对旅程。');
  }
  if (result.type==='opaqueredirect' || result.status===401 || guard!==account) {
    if (guard===account && account) window.dispatchEvent(new Event('session-ended'));
    throw Object.assign(new Error('请重新登录。'),{status:401});
  }
  if (!result.ok) throw Object.assign(new Error(payload?.error || '无法完成，请稍后重试。'),{status:result.status});
  if (path==='account') account=payload.account;
  return payload;
}

export async function readTrip(id) {
  const {trip} = await request('books/'+id);
  if (trip.id!==id) throw new Error('旅程不一致，请重新加载。');
  validateState({version:1,active:id,trips:[trip]});
  return trip;
}
export async function listTrips(previous) {
  const {books}=await request('books');
  const next=[];
  for(let i=0;i<books.length;i+=4) {
    const rows=await Promise.all(books.slice(i,i+4).map(({id,revision})=>{
      const old=previous.find(t=>t.id===id);
      return old?.sync.revision===revision ? old : readTrip(id);
    }));
    next.push(...rows);
  }
  return next;
}
export async function createTrip(t) {
  await request('books/'+t.id,'POST',{trip:sharedData(t),me:t.me});
  return readTrip(t.id);
}

export async function saveTrip(original, draft) {
  let base=original, data=sharedData(draft);
  const writeId=uid();
  for (let tries=0; tries<4; tries++) {
    try {
      await request('books/'+base.id,'PUT',{trip:data,revision:base.sync.revision,writeId});
      return readTrip(base.id);
    } catch (err) {
      if (err.status!==409) throw err;
    }
    const remote=await readTrip(base.id);
    if (base.me!==remote.me) throw new Error('你的旅程身份已变更，请关闭窗口后重新核对。');
    const {merged, conflicts, ambiguous, duplicates, repeatedExpenses}=mergeTrip(
      sharedData(base),data,sharedData(remote));
    if (conflicts.length) {
      if (ambiguous || conflicts.length!==1 || duplicates.length+repeatedExpenses.length!==1) {
        throw new Error('同一笔内容有其他修改，未覆盖云端。请保留输入并关闭窗口，核对后再修改。');
      }
      const row=duplicates[0] || repeatedExpenses[0];
      const kind=duplicates.length?'转账':'支出';
      if (!window.confirm('另一台设备也记录了相同的'+kind+'（'+base.currency+' '+(row.amount/100).toFixed(2)+'）。确定有两笔吗？取消将保留云端这一笔。')) {
        const field=duplicates.length?'transfers':'expenses';
        merged[field]=merged[field].filter(item=>item.id!==row.id);
      }
    }
    if (same(merged,sharedData(remote))) return remote;
    base=remote;
    data=merged;
  }
  throw new Error('这趟旅程有多人同时编辑，请核对后再试。');
}

export async function changeTrip(t,action,member) {
  return request('books/'+t.id,'PATCH',{action,member,revision:t.sync.revision});
}
export const invitePattern = /^#join=([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.([a-f0-9]{64})$/;
