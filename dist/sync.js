import { sharedData, mergeTrip, same, nicknameKey } from './shared.js';
import { uid, validateState } from './ledger.js';

const keyFor = room => 'snowshare-invite-v1:' + room;
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2,'0')).join('');
const invitation = /^#join=([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.([0-9a-f]{64})$/;
const saveKeys = (room, keys) => localStorage.setItem(keyFor(room), JSON.stringify(keys));
const keysFor = room => JSON.parse(localStorage.getItem(keyFor(room)) || '{}');

async function call(room, keys, method='GET', input, since=0, writeId) {
  if (!keys.owner && !keys.invite) throw new Error('本机没有访问凭证，请重新打开邀请链接。');
  const url = '/api/trips/' + room + (since ? '?since=' + since : '');
  const options = {
    method, cache:'no-store', redirect:'error', referrerPolicy:'no-referrer',
    headers:{ 'X-Snowshare-Key': keys.owner || keys.invite, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(12000),
  };
  if (writeId) options.headers['X-Snowshare-Write']=writeId;
  if(input) {
    options.body=JSON.stringify(input);
    if (new Blob([options.body]).size > 524288) throw new Error('这个账本超过 512 KB，同步前请精简备注或拆分账本。');
  }
  let response, payload;
  try {
    response=await fetch(url,options);
    payload=await response.json();
  } catch {
    throw new Error('暂时连不上共享服务，联网后请重试。');
  }
  if(!response.ok) throw Object.assign(new Error(payload.error || '共享暂不可用，请重试。'), { status:response.status });
  return payload;
}

function linked(t, room, remote) {
  const data=sharedData(remote.trip);
  const selected=t.sync?.chosen || t.me;
  const present=data.members.some(m=>m.id===selected);
  const me=present ? selected : data.members[0].id;
  const identity=!present || t.sync?.needsIdentity ? {needsIdentity:true} : {};
  // Edits may mutate arrays in place. A snapshot must never alias the live trip.
  return { ...t, ...data, me, demo:false, sync:{room, ...identity, base:structuredClone(data), revision:remote.revision, modified:remote.modified} };
}
const pending = t => t.sync && (t.sync.sending || !same(sharedData(t), t.sync.base));

export function setupSharing({ current, all, commit, openModal, closeModal, esc, notify, formError, refresh, newTrip }) {
  const dialog=document.querySelector('#modal');
  const problems=new Map(), busy=new Set();
  let timer;
  const byId=id=>all().find(x=>x.id===id);
  const active = t => byId(t.id)===t && !dialog.open;
  function issueFor(t) {
    const problem = problems.get(t.id);
    // A conflict decision is only valid for the exact local state that produced it.
    // Reconcile again after another entry, an identity change or a cross-tab update.
    if (problem?.snapshot && problem.snapshot !== t && !same(problem.snapshot, t)) {
      problems.delete(t.id);
      queue();
      return;
    }
    return problem;
  }
  function status(t) {
    if (!t.sync) return '仅存本机';
    if (!navigator.onLine) return pending(t)?'离线 · 待同步':'离线 · 已存本机';
    if (issueFor(t)) return '同步需处理';
    if (pending(t)) return '待同步';
    return checked.has(t.sync.room)?'已同步':'等待更新';
  }
  function paintStatus() {
    if (!current()) {
      document.querySelectorAll('[data-journey-status]').forEach(el=>{
        const t=byId(el.dataset.journeyStatus);
        const label=t?.sync ? status(t) : '';
        el.textContent=label==='已同步'?'':label;
      });
      return;
    }
    document.querySelectorAll('[data-sync-state]').forEach(el=>el.textContent=status(current()));
    const notice=document.querySelector('#sync-warning');
    if(notice) {
      const err=issueFor(current());
      notice.hidden=!err;
      notice.querySelector('span').textContent=err?.message || '';
    }
  }
  function queue() {
    clearTimeout(timer);
    timer = setTimeout(tick,250);
  }
  const checked = new Map();
  function markFresh(room) {
    if (navigator.onLine && !document.hidden) checked.set(room,Date.now());
  }
  function replace(t, next, silent=false) {
    problems.delete(t.id);
    commit(s=>{
      const index=s.trips.findIndex(x=>x.id===t.id);
      if(index===-1) throw new Error('该账本已经移除。');
      s.trips[index]=next;
    },{fromSync:true,silent});
    return byId(t.id);
  }

  function combine(t, remote) {
    const {room,base,sending}=t.sync;
    const next=linked(t,room,remote);
    if (!pending(t)) return {next};
    // The phone may have kept editing after a previous write reached the server.
    // Only treat that snapshot as the common base if the corresponding receipt exists.
    const local = sharedData(t);
    const common = sending && remote.applied===true ? sending.data : base;
    const {merged,conflicts,duplicates,repeatedExpenses,ambiguous,otherPaymentDate} = mergeTrip(common,local,remote.trip);
    if (sending && remote.applied==null && remote.revision>t.sync.revision && (!same(local,sending.data) || !same(merged,remote.trip))) {
      conflicts.push('之前的保存状态');
    }
    const mergedTrip={...next,...merged};
    const selected=t.sync.chosen || t.me;
    if (merged.members.some(m=>m.id===selected)) {
      mergedTrip.me=selected;
      if (!t.sync.needsIdentity) delete mergedTrip.sync.needsIdentity;
    }
    try {validateState({version:1,active:t.id,trips:[mergedTrip]});}
    catch {conflicts.push('名单或分摊');}
    if (!conflicts.length) return {next:mergedTrip};
    const repeat = !ambiguous && conflicts.length===1 && duplicates.length+repeatedExpenses.length===1
      ? {entry:duplicates[0] || repeatedExpenses[0], key:duplicates.length?'transfers':'expenses', mergedTrip, otherPaymentDate}
      : null;
    return {issue:{message:conflicts.join('、')+'有不同修改，请核对。',conflict:remote,repeat,snapshot:t}};
  }

  async function sync(t) {
    if (!t?.sync || !navigator.onLine || busy.has(t.id) || dialog.open || issueFor(t)?.conflict) return;
    busy.add(t.id);
    const {room,revision}=t.sync;
    try {
      const keys=keysFor(room);
      if (pending(t) && !t.sync.sending) {
        const data=sharedData(t);
        const sending={id:uid(),data:structuredClone(data)};
        // Save before the request. A crash or offline reload must not forget a possible write.
        t=replace(t,{...t,sync:{...t.sync,sending}},true);
        try {
          const saved = await call(room,keys,'PUT',{revision,trip:data,writeId:sending.id});
          const latest=byId(t.id);
          if(latest?.sync?.room===room && latest.sync.sending?.id===sending.id) {
            const {sending:ignored,...sync}=latest.sync;
            const next={...latest,sync:{...sync,...saved,base:structuredClone(data)}};
            markFresh(room);
            replace(latest,next,true);
            if(pending(next)) queue();
          }
          return;
        } catch(error) {
          if(error.status!==409) throw error;
        }
      }
      const remote=await call(room,keys,'GET',null,revision,t.sync.sending?.id);
      if (!active(t)) return;
      if (remote.revision<revision) throw new Error('共享版本较旧，已保留本机账本。请稍后重试。');
      markFresh(room);
      if(remote.trip) {
        const {next,issue}=combine(t,remote);
        if(issue) {problems.set(t.id,issue);return;}
        replace(t,next);
        if(pending(next)) queue();
      } else if (t.sync.sending) {
        // Seeing the old revision does not rule out a delayed PUT. Advance it atomically
        // without changing the shared data before dropping the unconfirmed write.
        const saved=await call(room,keys,'PUT',{revision,trip:t.sync.base});
        const latest=byId(t.id);
        if (latest?.sync?.sending?.id!==t.sync.sending.id) return;
        const {sending:ignored,...sync}=latest.sync;
        const next=replace(latest,{...latest,sync:{...sync,...saved}},true);
        if(pending(next)) queue();
      }
      problems.delete(t.id);
    } catch(error) {
      if (byId(t.id)?.sync?.room===room) problems.set(t.id,{message:error.message});
    } finally {
      busy.delete(t.id);
      paintStatus();
    }
  }
  async function tick() {
    paintStatus();
    if (dialog.open) return;
    const viewing=current();
    const tasks=all().filter(t=>t.sync && (t===viewing || pending(t) ||
      (!viewing && Date.now()-(checked.get(t.sync.room)||0)>60000)));
    for (const task of tasks) await sync(byId(task.id));
  }
  function act(selector, run) {
    const button=dialog.querySelector(selector);
    if(!button) return;
    button.addEventListener('click',async()=>{
      button.disabled=true;
      try { await run(); }
      catch (error) { if(button.isConnected && dialog.open) formError(error); else notify(error.message); }
      finally { button.disabled=false; }
    });
  }
  function showIssue(t,err) {
    if (err.repeat) {
      const {entry,mergedTrip,key,otherPaymentDate}=err.repeat;
      const dates=otherPaymentDate ? `你记在 ${entry.date}，朋友记在 ${otherPaymentDate}，金额相同。`
        : `另一位朋友也登记了 ${entry.date} 的同额${key==='transfers'?'转账':'支出'}。`;
      const transfer=key==='transfers';
      const name=id=>esc(t.members.find(m=>m.id===id)?.name);
      openModal(transfer?'是否重复记了转账？':'是否重复记了支出？','',
        `<p>${esc(dates)}</p><p>${transfer?name(entry.from)+' 支付给 '+name(entry.to):esc(entry.title)+' · '+name(entry.payer)} · ${t.currency} ${(entry.amount/100).toFixed(2)}</p>`,
        '<button class="button" id="both">确有两笔</button><button class="button primary" id="one">同一笔，只算一次</button>');
      for(const id of ['one','both']) act('#'+id,()=>{
        if (byId(t.id)!==t) throw new Error('账本已变化，请关闭后重试。');
        const next = id==='one'
          ? {...mergedTrip, [key]:mergedTrip[key].filter(p=>p.id!==entry.id)}
          : mergedTrip;
        replace(t,next);closeModal();queue();
      });
      return;
    }
    openModal('两份修改需要核对','',`<p class="section-intro">${esc(err.message)}</p>
      <p>可以将本机内容另存为独立账本，再加载大家的最新版本。两份都能打开检查。</p>`,
      '<button class="button" data-action="close-modal">稍后</button><button class="button primary" id="resolve">保留两份并同步</button>');
    act('#resolve',()=>{
      const remote=linked(t,t.sync.room,err.conflict);
      const { sync: ignored, ...copy }=t;
      commit(s=>{
        if(s.trips.length>=100) throw new Error('请先导出备份并整理账本。');
        s.trips.push({...copy,id:uid(),name:t.name.slice(0,70)+'（本机修改）'});
        s.trips[s.trips.findIndex(x=>x.id===t.id)]=remote;
      },{fromSync:true});
      problems.delete(t.id);
      closeModal();paintStatus();notify('本机版本已另存，可在「我的旅程」核对');
    });
  }

  function manage() {
    const t=current(), err=issueFor(t);
    if (err?.conflict) return showIssue(t,err);
    if (!t.sync) {
      if(t.demo) {
        openModal('邀请朋友一起记账','', '<p>先创建自己的账本，发链接让朋友选自己的名字，一起记账。</p>',
          '<button class="button" data-action="close-modal">取消</button><button class="button primary" id="invite-create">新建旅程</button>');
        act('#invite-create',newTrip);
        return;
      }
      openModal('邀请朋友','',`<p>把「${esc(t.name)}」的链接发到群里，朋友可以选名字或添加自己。</p>
        <p>能打开站点且持链接的人可以查看和编辑这趟旅程。你可以更换链接或停止共享。</p>
        <p class="entry-hint">管理权仅在当前浏览器，清除网站数据后无法从备份恢复。</p>`,
        '<button class="button" data-action="close-modal">取消</button><button id="start-share" class="button primary">生成邀请链接</button>');
      const room=uid(), keys={owner:secret(),invite:secret()};
      act('#start-share',async()=>{
        saveKeys(room,keys);
        const data=sharedData(t);
        const trigger=dialog.querySelector('#start-share');
        const saved=await call(room,keys,'POST',{trip:data,invite:keys.invite});
        const remote=saved.retry?await call(room,keys):{...saved,trip:data};
        markFresh(room);
        const latest=byId(t.id);
        if(!latest || latest.sync) throw new Error('账本发生变化，请重新核对。');
        replace(latest,{...latest,sync:linked(t,room,remote).sync});
        if(dialog.open && trigger.isConnected) manage();
        queue();
      });
      return;
    }
    const { room,revision }=t.sync;
    const keys=keysFor(room);
    const link=location.origin+location.pathname+'#join='+room+'.'+keys.invite;
    const owner=!!keys.owner;
    const existing=!!keys.invite && !err;
    openModal('邀请朋友',esc(t.name),`<div class="share-body">
      <p>${esc(status(t))}</p>
      ${err?`<p class="warning">${esc(err.message)}</p>`:''}
      ${existing?`<div class="field"><label for="invite-link">邀请链接</label><input id="invite-link" readonly value="${esc(link)}">
       <small>朋友点开链接，选名字或添加自己就能记账。仅发给同行朋友。</small></div>
       <div class="share-buttons"><button class="button primary" id="copy-invite">复制邀请链接</button>${navigator.share?'<button class="button" id="native-share">系统分享</button>':''}</div>`:''}
       <div class="share-options"><button id="sync-now" class="text-button">立即同步</button>
       ${owner?'<button id="rotate-invite" class="text-button">更换邀请链接</button>':''}
       <button id="disconnect" class="text-button">${owner?'停止共享':'另存本机并退出共享'}</button></div>
       ${owner?'<small>你是发起人。更换链接会让旧链接和已加入设备失效，需重新邀请。已下载的本地副本将保留。</small>':''}</div>`,
       '<button class="button" data-action="close-modal">完成</button>');
    act('#copy-invite',async()=>{
      try { await navigator.clipboard.writeText(link);dialog.querySelector('#copy-invite').textContent='已复制'; }
      catch { dialog.querySelector('#invite-link').select();throw new Error('已选中链接，请手动复制。'); }
    });
    act('#native-share',async()=>{try{await navigator.share({title:t.name,text:'一起记滑雪账',url:link});}catch(e){if(e.name!=='AbortError')throw e;}});
    act('#sync-now',()=>{closeModal();queue();});
    for (const [selector, rotate] of [['#rotate-invite', true],['#disconnect', false]]) {
      act(selector,()=>{
        const title=rotate?'更换邀请链接':owner?'停止共享':'退出共享';
        const copy=rotate?'其他人需用新链接重新加入。':owner?'这会移除服务器上的共享账本并停用所有邀请链接。此设备保留当前本地账目。':'本机保留一份独立副本，后续更改不再同步。';
        openModal(title,'',`<p>${copy}</p>`,'<button class="button" data-action="close-modal">取消</button><button id="change-share" class="button primary">确认'+title+'</button>');
        act('#change-share',async()=>{
          const trigger=dialog.querySelector('#change-share');
          if(rotate) {
            const invite=secret();
            const updated=await call(room,keys,'PATCH',{revision,invite});
            saveKeys(room,{...keys,invite});
            const latest=byId(t.id);
            if(latest?.sync?.room!==room) return;
            replace(latest,{...latest,sync:{...latest.sync,...updated}});
            if(dialog.open && trigger.isConnected) manage();
          } else {
            if(owner) {
              try { await call(room,keys,'DELETE',{revision}); }
              catch (error) {
                // A prior attempt may already have deleted this room.
                if (error.status!==404) throw error;
              }
            }
            const latest=byId(t.id);
            if(latest?.sync?.room!==room) return;
            const {sync:ignored,...local}=latest;
            replace(latest,local); localStorage.removeItem(keyFor(room));
            if(dialog.open && trigger.isConnected) closeModal();
            notify('当前账本已转为本机保存');
          }
        });
      });
    }
  }

  let joining = 0;
  async function join() {
    if (!location.hash.startsWith('#join=')) return;
    const token = ++joining;
    const match=location.hash.match(invitation);
    history.replaceState(history.state,'',location.pathname + location.search);
    if(!match) {notify('邀请链接不完整，请检查后重试。');return;}
    const [,room,invite]=match;
    const lookup=()=>all().find(t=>t.sync?.room===room);
    const prior=lookup();
    const readRoom=async()=>{
      const sync=lookup()?.sync;
      const response=await call(room,{invite},'GET',null,sync?.sending?sync.revision:0,sync?.sending?.id);
      if (sync && response.revision<sync.revision) throw new Error('共享版本较旧，已保留本机记录，请稍后重试。');
      return response;
    };
    const valid=el=>token===joining && dialog.open && el.isConnected;
    openModal('正在打开邀请…','','<p class="hint">正在核对旅程。</p>');
    const heading=dialog.querySelector('#modal-title');

    function accept(remote, me) {
      const existing=lookup();
      const id=existing?.id || uid();
      let next, issue;
      if (!existing) {
        next=linked({id,me},room,remote);
      } else if (!remote.trip || existing.sync.revision>=remote.revision) {
        next={...existing,me,sync:{...existing.sync}};
      } else {
        ({next,issue}=combine({...existing,me,sync:{...existing.sync,chosen:me,needsIdentity:false}},remote));
      }
      if(issue) {
        // Keep the previous local changes until the user resolves a conflict.
        const present=existing.members.some(m=>m.id===me);
        const original=present ? {...existing,me,sync:{...existing.sync}}
          : {...existing,sync:{...existing.sync,chosen:me}};
        if (present) {
          delete original.sync.chosen;
          delete original.sync.needsIdentity;
        }
        issue.snapshot=original;
        next=original;
      } else {
        if (!next.members.some(m=>m.id===me)) throw new Error('成员名单已变化，请重新打开邀请。');
        delete next.sync.needsIdentity;
        delete next.sync.chosen;
      }
      saveKeys(room,{...keysFor(room),invite});
      commit(s=>{
        if(existing) s.trips[s.trips.findIndex(t=>t.id===id)]=next;
        else s.trips.push(next);
        s.active=id;
      },{silent:true});
      markFresh(room);
      if (issue) problems.set(id,issue); else problems.delete(id);
      closeModal();refresh();queue();
    }

    function pick(remote) {
      const data=remote.trip || lookup()?.sync.base;
      const options=data.members.map(m=>`<button type="button" aria-label="${esc(m.name)}" data-join="${m.id}">${esc(m.name)}</button>`).join('');
      openModal('你是哪一位？',`${esc(data.name)} · ${data.members.length} 人`,
        `<div id="join-people" class="pick-people">${options}</div>
         ${data.members.length<50?`<button id="join-other" class="button">＋ 名单里没有我</button>
           <form id="join-form" class="field" hidden>
             <label for="join-name">我的昵称</label>
             <div class="add-member">
               <input id="join-name" placeholder="输入朋友熟悉的昵称" maxlength="24" autocomplete="off" required>
               <button type="submit" class="button primary" id="join-submit">加入旅程</button>
             </div>
             ${data.expenses.length?'<small>你加入前的支出不会自动分给你。</small>':''}
           </form>`:'<small>旅程已满 50 人，无法新增成员。</small>'}
         <small class="join-note">点自己的名字加入。请保管好链接，持链接的人可以查看和编辑这趟旅程。</small>`);
      // Never accept a stale name button if someone edited the roster, or if the
      // host disabled this link while the guest was choosing a name.
      const picker=dialog.querySelector('#join-people');
      const controls=dialog.querySelectorAll('#join-people button,#join-other,#join-name,#join-submit');
      for (const m of data.members) act(`[data-join="${m.id}"]`,async()=>{
        for (const el of controls) el.disabled=true;
        try {
          const fresh=await readRoom();
          if (!valid(picker)) return;
          const members=(fresh.trip || lookup()?.sync.base).members;
          if (!members.some(row=>row.id===m.id && row.name===m.name)) {
            pick(fresh);
            formError('名单刚刚更新了，请重新选自己的名字。');
            return;
          }
          accept(fresh,m.id);
        } finally {
          for (const el of controls) el.disabled=false;
        }
      });
      const form=dialog.querySelector('#join-form');
      if (!form) return;
      const input=form.querySelector('#join-name');
      act('#join-other',()=>{
        dialog.querySelector('#join-other').hidden=true;
        form.hidden=false;
        input.focus();
      });
      input.oninput=()=>dialog.querySelector('#form-error').classList.remove('visible');
      const memberId=uid();
      let saving=false;
      form.onsubmit=async event=>{
        event.preventDefault();
        if (saving) return;
        const name=input.value.trim();
        const sameName=m=>nicknameKey(m.name)===nicknameKey(name);
        if (!name) return formError('请填写你的昵称。');
        if (data.members.some(sameName)) return formError('名单里已有这个昵称。请点上面的名字，或换个昵称。');
        saving=true;
        for (const el of controls) el.disabled=true;
        try {
          // Only append to the latest roster. Retry on a racing edit, never
          // recompute an existing expense or replace another late arrival.
          let latest=remote;
          for (let attempt=0; attempt<5; attempt++) {
            if (!valid(form)) return;
            const base=latest.trip || lookup()?.sync.base;
            if (base.members.some(m=>m.id===memberId)) return accept(latest,memberId);
            if (base.members.some(sameName) || base.members.length>=50) {
              pick(latest);
              formError('名单刚刚更新了，请核对你的名字。');
              return;
            }
            const trip={...base,members:[...base.members,{id:memberId,name}]};
            try {
              const saved=await call(room,{invite},'PUT',{revision:latest.revision,trip,writeId:uid()});
              if (valid(form)) accept({...latest,...saved,trip},memberId);
              return;
            } catch (error) {
              if (error.status!==409) throw error;
              latest=await readRoom();
            }
          }
          throw new Error('多人正在更新名单，请再点一次加入。');
        } catch(error) {
          if (valid(form)) formError(error);
        } finally {
          saving=false;
          for (const el of controls) el.disabled=false;
        }
      };
    }

    try {
      const remote=await readRoom();
      if (!valid(heading)) return;
      if (!prior && all().length>=100) throw new Error('本机已保存 100 趟旅程，请先整理后再加入。');
      const remembered=prior && keysFor(room).invite===invite && !prior.sync.chosen &&
        !prior.sync.needsIdentity && !pending(prior) && remote.trip?.members.some(m=>m.id===prior.me);
      if (remembered) accept(remote,prior.me);
      else pick(remote);
    } catch(error) {
      if(!valid(heading)) return;
      openModal('暂时无法加入','',`<p>${esc(error.message)}</p>`,
        '<button class="button" data-action="close-modal">关闭</button><button class="button primary" id="join-retry">重试</button>');
      act('#join-retry',()=>{location.hash=match[0];});
    }
  }
  function start() {
    window.addEventListener('hashchange',join);
    window.addEventListener('online',()=>{checked.clear();paintStatus();queue();});
    window.addEventListener('offline',()=>{checked.clear();paintStatus();});
    document.addEventListener('visibilitychange',()=>{checked.clear();paintStatus();if(!document.hidden)queue();});
    dialog.addEventListener('close',queue);
    setInterval(()=>{if(!document.hidden) tick();},7000);
    join();queue();
  }
  return { manage, queue, start, status, paintStatus };
}
