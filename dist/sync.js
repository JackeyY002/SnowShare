import { tr, day } from './i18n.js';
import { uid, validateState, settlementPlan } from './ledger.js';
import { sharedData, mergeTrip, same, nicknameKey } from './shared.js';

// Only a cached 1.x entry imports this API. Its dependency graph can cross
// the instant when the old worker retires. Retry that boot once, before paint.
export function setupSharing() {
  return {
    status:()=>'', paintStatus(){},
    start() {
      const retry=document.createElement('button');
      retry.type='button';
      retry.className='button primary';
      retry.textContent=tr('雪伴已更新，点此重新打开');
      retry.onclick=()=>location.reload();
      document.body.replaceChildren(retry);
      if (history.state?.upgrading) return;
      history.replaceState({upgrading:true},'');
      location.reload();
    },
  };
}

// The server verifies the Sites session. This value only detects a switched account.
let account = null, session = 0;
export function forgetAccount() { account = null; session++; }
const expired = () => Object.assign(new Error(tr('请重新登录。')), {status:401});

export async function request(path, method='GET', data, key, writeId, file={}) {
  const guard = account, started = session;
  const headers = {Accept:'application/json'};
  if (guard) headers['X-Snowshare-Account']=guard;
  if (writeId) headers['X-Snowshare-Write']=writeId;
  if (key) headers['X-Snowshare-Key']=key;
  if (file.read) {
    headers['X-Snowshare-Photo']=file.read;
    headers.Accept='image/jpeg';
  }
  if (file.remove) headers['X-Snowshare-Remove']=file.remove;
  if (file.importing) headers['X-Snowshare-Import']='1';
  let body=data?JSON.stringify(data):undefined;
  if (file.blob) {
    const json=new TextEncoder().encode(body);
    headers['Content-Type']='application/octet-stream';
    headers['X-Snowshare-Json-Bytes']=String(json.byteLength);
    body=new Blob([json,file.blob]);
  } else if (data) headers['Content-Type']='application/json';
  if (method !== 'GET' && !navigator.onLine) throw new Error(tr('还没保存，联网后再试。关闭本页会丢失输入。'));
  let result, payload;
  try {
    result = await fetch('/api/'+path,{method, headers, cache:'no-store', credentials:'same-origin',
      referrerPolicy:'no-referrer',redirect:'manual',signal:AbortSignal.timeout(15000),
      body});
    if (file.read && result.ok) {
      if (result.headers.get('content-type')!=='image/jpeg') throw new Error();
      payload=await result.blob();
    } else if (result.type!=='opaqueredirect' && result.status!==401) payload = await result.json();
  } catch {
    if (started!==session || guard!==account) throw expired();
    const writing=method!=='GET';
    throw Object.assign(new Error(writing
      ? tr('结果待核对，请保留本页，联网后重试。请勿另记一笔。')
      : tr('暂时无法连接云端，请联网后重试。')), {unknown:writing});
  }
  if (started!==session || guard!==account) throw expired();
  if (result.type==='opaqueredirect' || result.status===401 ||
      (guard && payload?.account && payload.account!==guard) ||
      (result.status===403 && payload?.registrationRequired)) {
    if (guard) window.dispatchEvent(new Event('session-ended'));
    throw expired();
  }
  if (!result.ok) throw Object.assign(new Error(payload?.error ? tr(payload.error) : tr('无法完成，请稍后重试。')),
    {status:result.status,photoRetry:payload?.photoRetry===true,unknown:method!=='GET' && result.status>=500});
  if (path==='account' && payload.account) account=payload.account;
  return payload;
}

export function readPhoto(book,row) {
  if (!row.photo) throw new Error(tr('这笔账没有小票。'));
  return request('books/'+book+'/photos/'+row.id,'GET',undefined,undefined,undefined,{read:row.photo});
}

async function snapshot(id, writeId) {
  const {trip,applied} = await request('books/'+id,'GET',undefined,undefined,writeId);
  if (trip.id!==id) throw new Error(tr('旅程不一致，请重新加载。'));
  validateState({version:1,active:id,trips:[trip]});
  return {trip,applied};
}
export async function readTrip(id) { return (await snapshot(id)).trip; }
// The index is authoritative for access. A slow or removed trip must not
// discard edits in an unrelated one. Only load details for the visible page.
export async function directory(previous, {limit=Infinity,focus=null,strict=false}={}) {
  const {books}=await request('books');
  const cached=new Map(previous.map(t=>[t.id,t]));
  const ids=new Set(books.map(b=>b.id));
  const page=focus ? books.filter(b=>b.id===focus || cached.has(b.id)) : books.slice(-limit);
  const trips=[], failed=new Set();
  for(let i=0;i<page.length;i+=4) {
    const rows=await Promise.all(page.slice(i,i+4).map(async({id,revision})=>{
      const old=cached.get(id);
      if ((focus && focus!==id) || old?.sync.revision===revision) return old;
      try {return await readTrip(id);}
      catch(err) {
        if (err.status===401 || err.status===403) throw err;
        if (strict) throw new Error(tr('未能核对全部旅程，请联网后重新备份。'));
        if (err.status===404) { ids.delete(id);return null; }
        failed.add(id);
        return old;
      }
    }));
    trips.push(...rows.filter(Boolean));
  }
  return {trips,ids,failed};
}
export async function listTrips(previous) {
  return (await directory(previous,{strict:true})).trips;
}
export async function createTrip(t,delivery={}) {
  await request('books/'+t.id,'POST',{trip:sharedData(t),me:t.me},undefined,undefined,{importing:delivery.importing});
  delivery.confirmed=true;
  return readTrip(t.id);
}

// A suggested repayment is valid only while this exact debt is outstanding.
// A completed payment between two other members need not block it.
export function verifySuggestion(trip,suggestion) {
  if (!suggestion) return;
  const {from,to,amount}=suggestion;
  if (!settlementPlan(trip).some(p=>p.from===from && p.to===to && p.amount===amount)) {
    throw new Error(tr('这笔待付款已变化，未记入。请关闭窗口核对最新余额。'));
  }
}

// A credit imported from an older journey may have no source ID. Treat an
// overlap as a question, never as authority to attach or rewrite it.
function matchingCredits(t,credit) {
  const ids=Object.keys(credit.shares);
  const equal=t.expenses.find(e=>e.id===credit.refundOf)?.mode==='equal';
  return t.expenses.filter(e=>{
    if (e.id===credit.id || e.kind!=='refund' || e.payer!==credit.payer || e.amount!==credit.amount) return false;
    // Two credits on one purchase can allocate the odd cent to different
    // people. The paid amount and recipient still identify the same risk.
    if (e.refundOf) return e.refundOf===credit.refundOf;
    const rounding=equal && e.mode==='equal'?1:0;
    return Object.keys(e.shares).length===ids.length &&
      ids.every(id=>Object.hasOwn(e.shares,id) && Math.abs(e.shares[id]-credit.shares[id])<=rounding);
  });
}

function matchingPayments(t,payment) {
  // Same window as a concurrent confirmation, including adjacent time zones.
  return t.transfers.filter(p=>p.id!==payment.id && p.amount===payment.amount &&
    p.from===payment.from && p.to===payment.to &&
    Math.abs(Date.parse(p.date)-Date.parse(payment.date))<=86400000);
}

// Notes and photos are not monetary differences. An imported placeholder
// can also be the same receipt as a newly described expense.
function proxyMatches(t,cost) {
  if (cost.kind==='refund' || cost.mode!=='equal' ||
      cost.payer===t.me || !t.sync.shared || t.sync.claimed.length<2) return [];
  // Two different members can both copy a ticket for a friend who has
  // not joined yet. Only compare a named match in that case.
  const claimed=t.sync.claimed.includes(cost.payer);
  const people=Object.keys(cost.shares);
  const title=nicknameKey(cost.title);
  return t.expenses.filter(e=>e.id!==cost.id && e.kind!=='refund' &&
    ((claimed && (title==='支出' || nicknameKey(e.title)==='支出')) ||
      (title!=='支出' && nicknameKey(e.title)===title)) &&
    e.date===cost.date && e.payer===cost.payer && e.amount===cost.amount && e.mode==='equal' &&
    Object.keys(e.shares).length===people.length && people.every(id=>Object.hasOwn(e.shares,id)));
}

function verifyEditContext(base,local,remote) {
  const linked=new Set();
  for (const t of [base,local,remote]) {
    for (const e of t.expenses) if (e.refundOf) linked.add(e.refundOf);
  }
  const removing=local.expenses.length<base.expenses.length;
  if (!linked.size && !removing && same(base.members,remote.members)) return;
  const before=new Map(base.members.map(m=>[m.id,nicknameKey(m.name)]));
  const after=new Map(remote.members.map(m=>[m.id,nicknameKey(m.name)]));
  // Check names on both sides of every edited record, including reversals.
  for (const key of ['expenses','transfers']) {
    const old=new Map(base[key].map(row=>[row.id,row]));
    const next=new Map(local[key].map(row=>[row.id,row]));
    for (const id of new Set([...old.keys(),...next.keys()])) {
      if (same(old.get(id),next.get(id))) continue;
      if (key==='expenses' && !next.has(id)) {
        // A settlement involving a person on this receipt can reverse the
        // apparent debt. The user did not see that payment when confirming.
        // Two intervening revisions can hide a delete followed by undo,
        // even when the receipt looks exactly as it did in the stale form.
        if (remote.sync.revision>base.sync.revision+1 && remote.expenses.some(e=>e.id===id)) {
          throw new Error(tr('旅程已多次更新。请重新核对这笔记录，再决定是否删除。'));
        }
        const row=old.get(id);
        const people=new Set([row.payer,...Object.keys(row.shares).filter(k=>row.shares[k]>0)]);
        const related=t=>t.transfers.filter(p=>people.has(p.from) || people.has(p.to));
        if (!same(related(base),related(remote))) {
          throw new Error(tr('有人刚更新了相关转账。支出未删除，请关闭后核对最新余额。'));
        }
      }
      const source=old.get(id)?.refundOf || next.get(id)?.refundOf || (linked.has(id) && id);
      if (key==='expenses' && source) {
        // A cash refund uses the original roster and the amount still due.
        // Do not auto-merge a stale split after a second refund or a deletion.
        const family=t=>t.expenses.filter(e=>e.id===source || e.refundOf===source);
        const adding=!old.has(id) && next.get(id)?.refundOf;
        if (!same(family(base),family(remote)) || (adding &&
            !same(matchingCredits(base,next.get(id)),matchingCredits(remote,next.get(id))))) {
          throw new Error(tr('原支出或退款记录有变化。请关闭后核对最新金额，本次未修改。'));
        }
      }
      for (const row of [old.get(id),next.get(id)]) {
        if (!row) continue;
        const ids=key==='expenses'?[row.payer,...Object.keys(row.shares)]:[row.from,row.to];
        if (ids.some(person=>before.get(person)!==after.get(person))) {
          throw new Error(tr('这笔账涉及的成员已改名或移除。请关闭窗口核对名单，再重新选择。'));
        }
      }
    }
  }
}

// A comparison can stay open while someone edits, cancels or replaces a row.
// Check the same cloud ID and contents before discarding a user's input or
// rebasing the choice to keep two. Never identify a receipt by amount alone.
function checkCompared(base,remote,{field,row,input,priorCount,local,history}) {
  if (base.me!==remote.me) throw new Error(tr('你的旅程身份已变更，请关闭窗口后重新核对。'));
  verifyEditContext(base,input,remote);
  if (!same(row,remote[field].find(r=>r.id===row.id))) {
    throw new Error(tr('核对期间原记录已变更或撤销。本次未记入。请关闭后核对账目，确有遗漏再补记。'));
  }
  // A prior entry is already in the base. Check the entire set that the
  // user reviewed. Refund history is checked by verifyEditContext above.
  if (priorCount) {
    if (history && !same(history,field==='transfers'?matchingPayments(remote,local):proxyMatches(remote,local))) {
      throw new Error(field==='transfers'?tr('核对期间相关转账有变化，请关闭后重新核对。'):tr('核对期间相关支出有变化，请关闭后重新核对。'));
    }
    return;
  }
  const matches=mergeTrip(sharedData(base),input,sharedData(remote));
  if (matches.ambiguous || matches.counterpart?.id!==row.id) {
    throw new Error(tr('核对期间又有相似记录。未另记一笔，请关闭后重新核对。'));
  }
}

async function reviewExisting(base,intent) {
  const comparison=intent.comparison;
  let fresh;
  try {
    fresh=await readTrip(base.id);
    checkCompared(base,fresh,comparison);
  } catch (err) {
    // An interrupted comparison is not permission to discard the input.
    if (comparison.next || comparison.priorCount) delete comparison.keep;
    throw err;
  }
  if (comparison.keep===undefined) throw Object.assign(new Error(tr('请重新核对这笔账')),{comparison});
  intent.reviewed=true;
  return fresh;
}

function requireMissingReceipt(applied,trip,base) {
  if (applied!==false || trip.sync.revision-base.sync.revision>=128) {
    throw Object.assign(new Error(tr('已无法核对上次回执，未重新提交。请先查看最新账目。')),{receiptExpired:true});
  }
}

// Each dialog owns one operation, including its retries. Never persist the draft.
// Only an explicit conflict or a receipt lookup can make replay safe.
export async function saveTrip(original, draft, intent={},showComparison=false) {
  const input=sharedData(draft);
  let base=original, data=input;
  const writeId=intent.writeId ??= uid();
  let retrying=!!intent.pending;
  if (intent.pending) {
    const sent=intent.pending;
    const {trip,applied}=await snapshot(original.id,writeId);
    if (!same(input,sent.input)) {
      throw new Error(tr('上次提交后输入有变化。请先关闭窗口核对原记录，再编辑。'));
    }
    if (applied || sent.confirmed) {
      intent.reviewed=true;
      intent.pending=null;
      return trip;
    }
    // The server retains receipts over a window of 128 revisions. A missing
    // receipt outside it is inconclusive, even if the row is absent today.
    requireMissingReceipt(applied,trip,sent.base);
    ({base,data}=sent);
  } else if (intent.comparison) {
    if (!same(input,intent.comparison.input)) intent.comparison=null;
    else if (!intent.comparison.keep) return reviewExisting(original,intent);
    else if (intent.comparison.next) ({base,data}=intent.comparison.next);
  }
  if (showComparison && !intent.pending && !intent.comparison) {
    // After a half-payment, a perfectly current suggestion can be the same
    // amount as the receipt the other member already recorded.
    const field=input.transfers.length>original.transfers.length?'transfers':'expenses';
    const rows=input[field], local=rows.at(-1);
    if (rows.length===original[field].length+1 && !original[field].some(e=>e.id===local.id)) {
      const find=field==='transfers'?matchingPayments:local.refundOf?matchingCredits:
        intent.checkProxy?proxyMatches:null;
      const matches=find?.(original,local) || [];
      if (matches.length && same({...input,[field]:rows.slice(0,-1)},sharedData(original))) {
        if (find!==matchingCredits) {
          // A second person may have just copied the same receipt. Present
          // the latest set, not an older lookalike from the open form.
          const fresh=await readTrip(original.id);
          if (original.me!==fresh.me) throw new Error(tr('你的旅程身份已变更，请关闭窗口后重新核对。'));
          verifySuggestion(fresh,intent.suggestion);
          verifyEditContext(original,input,fresh);
          const history=find(fresh,local);
          if (!history.length || fresh[field].some(e=>e.id===local.id)) {
            throw new Error(field==='transfers'?tr('相关转账已有变化，请关闭后核对最新记录。'):tr('相关支出已有变化，请关闭后核对最新记录。'));
          }
          const next={base:fresh,data:{...sharedData(fresh),[field]:[...fresh[field],local]}};
          intent.comparison={field,row:history.at(-1),local,input,history,priorCount:history.length,next};
        } else intent.comparison={field,row:matches.at(-1),local,input,priorCount:matches.length};
        throw Object.assign(new Error(tr('请核对已有记录。')),{comparison:intent.comparison});
      }
    }
  }
  for (let tries=0; tries<4; tries++) {
    intent.pending={base,data,input};
    try {
      const result=await request('books/'+base.id,'PUT',{trip:data,revision:base.sync.revision,writeId},
        undefined,undefined,intent.attachment);
      intent.pending.confirmed=true;
      const fresh=await readTrip(base.id);
      intent.reviewed=result.alreadySaved || fresh.sync.revision!==base.sync.revision+1;
      intent.pending=null;
      return fresh;
    } catch (err) {
      if (err.status===401 || err.status===404) throw err;
      if (intent.pending.confirmed || err.unknown) {
        throw Object.assign(new Error(tr('结果待核对。请保留本页，点下方按钮核对，勿另记一笔。')),{unknown:true});
      }
      // 412 also stops old pages. Keep any previously uncertain write
      // across a failed lookup: its first copy could still be in flight.
      const conflict=err.status===409 || err.status===412;
      if (!retrying) intent.pending=null;
      if (!conflict && retrying) {
        // The previous PUT may still be uploading. A rejected second attempt
        // cannot establish that the first was rejected too.
        throw Object.assign(new Error(tr('上次保存仍待核对。请保留本页，稍后再次核对。')),{unknown:true});
      }
      if (!conflict) throw err;
    }
    const {trip:remote,applied}=await snapshot(base.id,writeId);
    if (applied) { intent.pending=null; intent.reviewed=true; return remote; }
    if (retrying) {
      requireMissingReceipt(applied,remote,base);
      retrying=false;
      intent.pending=null;
    }
    if (intent.restore) throw new Error(tr('旅程刚有变化，未撤销删除。请核对最新账目。'));
    if (intent.adjustCredits) throw new Error(tr('旅程刚有变化，退款未修改。请核对抵扣和最新余额。'));
    if (base.me!==remote.me) throw new Error(tr('你的旅程身份已变更，请关闭窗口后重新核对。'));
    // A previously unused name may now have a claimant or a share.
    if (base.members.length>data.members.length) throw new Error(tr('旅程有更新，未移除成员。请关闭窗口核对最新名单。'));
    if (intent.comparison) checkCompared(original,remote,intent.comparison);
    verifySuggestion(remote,intent.suggestion);
    verifyEditContext(base,data,remote);
    const {merged, conflicts, ambiguous, duplicates, repeatedExpenses, otherPaymentDate, counterpart}=mergeTrip(
      sharedData(base),data,sharedData(remote));
    if (conflicts.length) {
      if (!counterpart || ambiguous || conflicts.length!==1 || duplicates.length+repeatedExpenses.length!==1) {
        throw new Error(tr('同一笔内容有其他修改，未覆盖云端。请保留输入并关闭窗口，核对后再修改。'));
      }
      const row=duplicates[0] || repeatedExpenses[0];
      const payment=duplicates.length>0;
      if (intent.comparison) throw new Error(tr('核对期间又有相似记录，请关闭后重新核对。'));
      const dates=otherPaymentDate?tr('日期为 {0} 和 {1}。',day(otherPaymentDate),day(row.date)):'';
      const field=duplicates.length?'transfers':'expenses';
      if (showComparison) {
        const without={...merged,[field]:merged[field].filter(item=>item.id!==row.id)};
        if (!same(without,sharedData(remote))) throw new Error(tr('还有其他更改，请先核对最新账目。'));
        // Release the busy state while a decision is pending. A later save
        // will either check the cloud row or conditionally write this version.
        // Back or Escape keeps the viewed ID, but makes no decision.
        intent.comparison={field,row:counterpart,local:row,input,next:{base:remote,data:merged}};
        throw Object.assign(new Error(payment?tr('请核对这笔转账'):tr('请核对这笔支出')),{comparison:intent.comparison});
      }
      const keep=window.confirm(dates+tr(payment?'另一台设备也记录了相同的转账（{0} {1}）。确定有两笔吗？取消将保留云端这一笔。':'另一台设备也记录了相同的支出（{0} {1}）。确定有两笔吗？取消将保留云端这一笔。',base.currency,(row.amount/100).toFixed(2)));
      if (!keep) {
        merged[field]=merged[field].filter(item=>item.id!==row.id);
        if (!same(merged,sharedData(remote))) throw new Error(tr('还有其他更改，请先核对最新账目。'));
      }
      intent.comparison={field,row:counterpart,keep,input};
      if (!keep) return reviewExisting(original,intent);
    }
    if (same(merged,sharedData(remote))) { intent.reviewed=true; return remote; }
    base=remote;
    data=merged;
  }
  throw new Error(tr('这趟旅程有多人同时编辑，请核对后再试。'));
}

// Removing or reducing a merchant credit can put both odd cents on one
// skier. Keep all receipts intact if the remaining cost is already even
// to a cent. Never normalize earlier unequal records or custom allocations.
export function refundCorrection(t,removed,revisedShares) {
  const manual=e=>e.values && Object.keys(e.values).length>0;
  if (!removed.refundOf || manual(removed)) return;
  const bill=t.expenses.find(e=>e.id===removed.refundOf);
  if (bill?.mode!=='equal') return;
  const credits=t.expenses.filter(e=>e.refundOf===bill.id && e.id!==removed.id).reverse();
  if (!credits.length || credits.some(manual)) return;
  const ids=Object.keys(bill.shares), owed={...bill.shares};
  const spread=values=>Math.max(...values)-Math.min(...values);
  for (const e of credits) for (const id of ids) owed[id]-=e.shares[id];
  if (spread(ids.map(id=>owed[id]-removed.shares[id]))>1) return;
  if (revisedShares) for (const id of ids) owed[id]-=revisedShares[id];
  const changes=new Map(), impact={...removed,shares:{...removed.shares}};
  // Only correct rounding. Even an imported outlier cannot trigger a
  // loop proportional to the amount or a rewrite of its historical split.
  for (let count=0;count<=ids.length;count++) {
    const low=ids.reduce((a,b)=>owed[b]<owed[a]?b:a);
    const high=ids.reduce((a,b)=>owed[b]>owed[a]?b:a);
    if (owed[high]-owed[low]<=1) return changes.size?{changes,impact}:undefined;
    // The original shares differed by at most one. A gap of two means
    // the lower-cost person received more credit on at least one row.
    const row=credits.find(e=>{
      const s=changes.get(e.id)?.after || e.shares;
      return s[low]>s[high];
    });
    if (!row) return;
    if (!changes.has(row.id)) changes.set(row.id,{before:row.shares,after:{...row.shares}});
    const {after}=changes.get(row.id);
    after[low]--;after[high]++;
    owed[low]++;owed[high]--;
    impact.shares[low]++;impact.shares[high]--;
  }
}

// A 2.7.18 tab may still call the removal-only API during an upgrade.
export function refundRemoval(t,row) { return refundCorrection(t,row); }

// Only the current page retains the removed row and any adjusted cents.
// Restore both in one conditional write, never rebase onto another edit.
export function restoreExpense(t,row,index,operation) {
  const expenses=t.expenses.map(e=>operation.changes?.has(e.id)
    ? {...e,shares:operation.changes.get(e.id).before} : e);
  expenses.splice(index,0,row);
  operation.restore=true;
  return saveTrip(t,{...t,expenses},operation);
}

export async function changeTrip(t,action,member) {
  return request('books/'+t.id,'PATCH',{action,member,revision:t.sync.revision});
}
export const invitePattern = /^#join=([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.([a-f0-9]{64})$/;
