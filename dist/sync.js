import { sharedData, mergeTrip, same } from './shared.js';
import { uid, validateState } from './ledger.js';

const keyFor = room => 'snowshare-invite-v1:' + room;
const secret = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2,'0')).join('');
const invitation = /^#join=([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.([0-9a-f]{64})$/;
const saveKeys = (room, keys) => localStorage.setItem(keyFor(room), JSON.stringify(keys));
const keysFor = room => JSON.parse(localStorage.getItem(keyFor(room)) || '{}');

async function call(room, keys, method='GET', input, since=0) {
  if (!keys.owner && !keys.invite) throw new Error('本机没有访问凭证，请重新打开邀请链接。');
  const url = '/api/trips/' + room + (since ? '?since=' + since : '');
  const options = {
    method, cache:'no-store', redirect:'error', referrerPolicy:'no-referrer',
    headers:{ 'X-Snowshare-Key': keys.owner || keys.invite, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(12000),
  };
  if(input) {
    options.body=JSON.stringify(input);
    if (new Blob([options.body]).size > 524288) throw new Error('这个行程超过 512 KB，同步前请精简备注或拆分行程。');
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
  const me=data.members.some(m=>m.id===t.me) ? t.me : data.members[0].id;
  // Edits may mutate arrays in place. A snapshot must never alias the live trip.
  return { ...t, ...data, me, demo:false, sync:{room, base:structuredClone(data), revision:remote.revision, modified:remote.modified} };
}
const pending = t => t.sync && !same(sharedData(t), t.sync.base);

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
    return pending(t) ? '已存本机 · 待同步':'共享中 · 已同步';
  }
  function paintStatus() {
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
  function replace(t, next) {
    problems.delete(t.id);
    commit(s=>{s.trips[s.trips.findIndex(x=>x.id===t.id)]=next;},{fromSync:true});
  }
  async function sync(t) {
    if (!t?.sync || !navigator.onLine || busy.has(t.id) || dialog.open || issueFor(t)?.conflict) return;
    busy.add(t.id);
    const {room,revision,base}=t.sync;
    try {
      const keys=keysFor(room);
      if (pending(t)) {
        const data=sharedData(t);
        try {
          const saved=await call(room,keys,'PUT',{revision,trip:data});
          const latest=byId(t.id);
          if(latest?.sync?.room===room && latest.sync.revision===revision) {
            const acknowledged={ ...latest, sync:{ room, ...saved, base:structuredClone(data) } };
            replace(latest, acknowledged);
            if(pending(acknowledged)) queue();
          }
          return;
        } catch(error) {
          if(error.status!==409) throw error;
        }
      }
      const remote=await call(room,keys,'GET',null,revision);
      if (!active(t)) return;
      if(remote.trip) {
        let next=linked(t,room,remote);
        if (pending(t)) {
          const {merged,conflicts,duplicates}=mergeTrip(base,sharedData(t),remote.trip);
          const mergedTrip={...next,...merged};
          try {validateState({version:1,active:t.id,trips:[mergedTrip]});}
          catch {conflicts.push('名单或分摊');}
          if (conflicts.length) {
            const repeat=duplicates.length===1 && conflicts.length===1 ? {entry:duplicates[0], mergedTrip} : null;
            problems.set(t.id,{message:conflicts.join('、')+'有不同修改。两份都已保留，请核对。',conflict:remote,repeat,snapshot:t});
            return;
          }
          next=mergedTrip;
        }
        replace(t,next);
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
    const tasks=all().filter(t=>t.sync && (t===current() || pending(t)));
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
      const {entry,mergedTrip}=err.repeat;
      const name=id=>esc(t.members.find(m=>m.id===id)?.name);
      openModal('是否重复记了转账？','',
        `<p>另一位雪友也登记了 ${entry.date} 的同额转账。</p><p>${name(entry.from)} 支付给 ${name(entry.to)} · ${t.currency} ${(entry.amount/100).toFixed(2)}</p>`,
        '<button class="button" id="both">确有两笔</button><button class="button primary" id="one">同一笔，只算一次</button>');
      for(const id of ['one','both']) act('#'+id,()=>{
        if (byId(t.id)!==t) throw new Error('账本已变化，请关闭后重试。');
        const next = id==='one'
          ? {...mergedTrip, transfers:mergedTrip.transfers.filter(p=>p.id!==entry.id)}
          : mergedTrip;
        replace(t,next);closeModal();queue();
      });
      return;
    }
    openModal('两份修改需要核对','',`<p class="section-intro">${esc(err.message)}</p>
      <p>可以将本机内容另存为独立行程，再加载大家的最新版本。两份都能打开检查。</p>`,
      '<button class="button" data-action="close-modal">稍后</button><button class="button primary" id="resolve">保留两份并同步</button>');
    act('#resolve',()=>{
      const remote=linked(t,t.sync.room,err.conflict);
      const { sync: ignored, ...copy }=t;
      commit(s=>{
        if(s.trips.length>=100) throw new Error('请先导出备份并整理行程。');
        s.trips.push({...copy,id:uid(),name:t.name.slice(0,70)+'（本机修改）'});
        s.trips[s.trips.findIndex(x=>x.id===t.id)]=remote;
      },{fromSync:true});
      problems.delete(t.id);
      closeModal();paintStatus();notify('本机版本已另存，可在「我的行程」核对');
    });
  }

  function manage() {
    const t=current(), err=issueFor(t);
    if (err?.conflict) return showIssue(t,err);
    if (!t.sync) {
      if(t.demo) {
        openModal('邀请雪友一起记账','', '<p>示例行程仅供体验。先创建自己的行程，填好大家的昵称，就能邀请朋友认领身份并一起记账。</p>',
          '<button class="button" data-action="close-modal">取消</button><button class="button primary" id="invite-create">新建行程</button>');
        act('#invite-create',newTrip);
        return;
      }
      openModal('邀请雪友','',`<p>开启后仅将「${esc(t.name)}」的成员、费用、转账及分组存入共享账本。其他行程仍只在本机。</p>
        <p>朋友需要能打开当前站点。拿到邀请链接的人可以查看、编辑和转发。请只发给同行朋友。你可以更换链接或停止共享。</p>
        <p class="entry-hint">管理权限保存在这台设备的当前浏览器。清除网站数据会丢失管理权限，JSON 备份只包含账目。</p>`,
        '<button class="button" data-action="close-modal">取消</button><button id="start-share" class="button primary">开启共享并生成链接</button>');
      const room=uid(), keys={owner:secret(),invite:secret()};
      act('#start-share',async()=>{
        saveKeys(room,keys);
        const data=sharedData(t);
        const trigger=dialog.querySelector('#start-share');
        const saved=await call(room,keys,'POST',{trip:data,invite:keys.invite});
        const remote=saved.retry?await call(room,keys):{...saved,trip:data};
        const latest=byId(t.id);
        if(!latest || latest.sync) throw new Error('行程发生变化，请重新核对。');
        replace(latest,{...latest,sync:linked(t,room,remote).sync});
        if(dialog.open && trigger.isConnected) manage();
        queue();
      });
      return;
    }
    const { room,revision,modified }=t.sync;
    const keys=keysFor(room);
    const link=location.origin+location.pathname+'#join='+room+'.'+keys.invite;
    const owner=!!keys.owner;
    const existing=!!keys.invite && !err;
    openModal('共享行程',esc(t.name),`<div class="share-body">
      <p>${esc(status(t))} · 版本 ${revision} · ${esc(new Date(modified).toLocaleString('zh-CN'))}</p>
      ${err?`<p class="warning">${esc(err.message)}</p>`:''}
      ${existing?`<div class="field"><label for="invite-link">邀请链接</label><input id="invite-link" readonly value="${esc(link)}">
       <small>持链接者可查看和编辑本行程。仅发给同行雪友。</small></div>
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
            if(owner) await call(room,keys,'DELETE',{revision});
            const latest=byId(t.id);
            if(latest?.sync?.room!==room) return;
            const {sync:ignored,...local}=latest;
            replace(latest,local); localStorage.removeItem(keyFor(room));
            if(dialog.open && trigger.isConnected) closeModal();
            notify('当前行程已转为本机保存');
          }
        });
      });
    }
  }

  async function join() {
    if (!location.hash.startsWith('#join=')) return;
    const match=location.hash.match(invitation);
    history.replaceState(null,'',location.pathname + location.search);
    if(!match) { notify('邀请链接不完整，请检查后重试。'); return; }
    const [,room,invite]=match;
    const keys={invite};
    try {
      const remote=await call(room,keys);
      const existing=all().find(t=>t.sync?.room===room);
      const data=remote.trip;
      openModal('加入共享行程',esc(data.name),
        `<p>${esc(data.location)} · ${data.members.length} 人 · ${esc(data.currency)}</p>
         <div class="field"><label for="join-member">你是哪位雪友？</label>
           <select id="join-member"><option value="">选择自己的昵称</option>${data.members.map(m=>`<option value="${m.id}" ${existing?.me===m.id?'selected':''}>${esc(m.name)}</option>`).join('')}</select>
           <small>身份只影响本机的个人账单。持链接者均可查看和编辑。若没有你的名字，请让朋友先添加。</small></div>`,
        '<button class="button" data-action="close-modal">取消</button><button id="join-confirm" class="button primary">加入并查看账单</button>');
      act('#join-confirm',()=>{
        const me=dialog.querySelector('#join-member').value;
        if(!me) throw new Error('先选择你的昵称。');
        const id=existing?.id || uid();
        saveKeys(room,{...keysFor(room),invite});
        commit(s=>{
          if(existing) s.trips.find(t=>t.id===id).me=me;
          else s.trips.push(linked({id,me},room,remote));
          s.active=id;
        });
        problems.delete(id);
        closeModal();refresh();queue();
      });
    } catch(error) {
      openModal('暂时无法加入','',`<p>${esc(error.message)}</p>`,
        '<button class="button" data-action="close-modal">关闭</button><button class="button primary" id="join-retry">重试</button>');
      act('#join-retry',()=>{location.hash=match[0];});
    }
  }
  function start() {
    window.addEventListener('hashchange',join);
    window.addEventListener('online',queue);
    window.addEventListener('offline',paintStatus);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)queue();});
    dialog.addEventListener('close',queue);
    setInterval(()=>{if(!document.hidden) tick();},7000);
    join();queue();
  }
  return { manage, queue, start, status, paintStatus };
}
