import { BUILD_VERSION } from './version.js';
import { openEntry } from './entry.js';
import { total, signed, splitNames, uid, toCents, allocate, balances, settlementPlan, validDate, validateState, demoState } from './ledger.js';

import { STORAGE_KEY, persist, planImport, readBackup, exportBackup } from './storage.js';
import { nicknameKey, same } from './shared.js';
import { setupSharing } from './sync.js';
const $ = selector => document.querySelector(selector);
const esc = text => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const paths = {
  plus:'<path d="M12 5v14M5 12h14"/>',
  close:'<path d="M6 6l12 12M18 6 6 18"/>',
  check:'<path d="m4 12 5 5L20 6"/>',
  chevron:'<path d="m9 5 7 7-7 7"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  arrow:'<path d="M3 12h17m-7-7 7 7-7 7"/>',
  invite:'<circle cx="9" cy="7.5" r="4"/><path d="M2 20a7 7 0 0 1 14 0m3-13v6m-3-3h6"/>',
  edit:'<path d="m15.5 5.5 3 3M4 20l4.5-1 12-12a2.1 2.1 0 0 0-3-3l-12 12z"/>',
  receipt:'<path d="m5 4 2-1 2.5 1 2.5-1 2.5 1 2.5-1 2 1v17l-3-1.5-4 1.5-4-1.5L5 21zM9 9h6m-6 4h4"/>',
  download:'<path d="M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5"/>',
  upload:'<path d="M4 16v4h16v-4M12 15V3m-5 5 5-5 5 5"/>',
  file:'<path d="M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4"/>',
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
const avatarColors = [['#deedff','#1b5aca'],['#ffebd4','#9d510c'],['#e4f6ed','#117451'],['#efe7ff','#6542aa'],['#ffdfeb','#ae375e'],['#dcf5f9','#147084']];
const emptyBook = () => ({version:1,active:null,trips:[]});
function readLocal(raw) {
  if (raw === null) return emptyBook();
  const data=validateState(JSON.parse(raw));
  // The old app shipped an untouched example. Never hide an edited copy.
  return data.trips.length===1 && data.trips[0].demo && JSON.stringify(data)===JSON.stringify(demoState())
    ? emptyBook() : data;
}

let rawSnapshot = null, storageWarning = '', corruptRaw = null;
let state;
try {
  rawSnapshot = localStorage.getItem(STORAGE_KEY);
  state = readLocal(rawSnapshot);
} catch (error) {
  state = emptyBook();
  if (rawSnapshot !== null) { corruptRaw = rawSnapshot; storageWarning = '原有账本读取失败，已保留原始数据。请在“数据备份”中下载原始备份后，再导入有效账本。'; }
  else storageWarning = '浏览器未允许本地保存，请先允许本网站使用本机存储。';
}
let page = 'overview', expenseDraft = null, toastTimer;
let viewId = history.state?.journey || null;
const trip = () => state.trips.find(t => t.id === (viewId || state.active));
const person = id => trip().members.find(m => m.id === id);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const formats = new Map();
function money(cents, currency = trip().currency) {
  if(!formats.has(currency)) formats.set(currency,new Intl.NumberFormat(currency==='USD'?'en-US':'zh-CN',{
    style:'currency', currency, minimumFractionDigits:2, maximumFractionDigits:2,
  }));
  return formats.get(currency).format(cents / 100);
}
const shortDate = date => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;

function avatar(id, t = trip()) {
  const i = t.members.findIndex(m => m.id === id), m = t.members[i], [bg, fg] = avatarColors[Math.max(0, i) % avatarColors.length];
  return `<span class="avatar" style="--avatar-bg:${bg};--avatar-fg:${fg}" aria-hidden="true">${esc(m && Array.from(m.name)[0] || '?')}</span>`;
}
function notify(message) {
  $('#toast').textContent = message; $('#toast').classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3600);
}
function commit(mutator, { recovery = false, fromSync = false, silent = false, editing } = {}) {
  if (corruptRaw !== null && !recovery) throw new Error('请先下载原始备份，并导入有效账本，以免覆盖原有数据。');
  let base=state, snapshot=rawSnapshot;
  if (editing) {
    // Another tab may have worked on a different trip while this form was open.
    // Use its newer snapshot only if the whole trip being edited is unchanged.
    const raw=localStorage.getItem(STORAGE_KEY);
    if (raw!==snapshot && raw) {
      const fresh=readLocal(raw);
      if (same(editing,fresh.trips.find(t=>t.id===editing.id))) {
        base=fresh;
        snapshot=raw;
      }
    }
  }
  const next = structuredClone(base);
  mutator(next);
  rawSnapshot = persist(next, snapshot);
  storageWarning = '';
  corruptRaw = null;
  state = next;
  if (!silent) render();
  if(!fromSync) sharing.queue();
}
function updateTrip(mutator) {
  const editing=trip();
  commit(s=>{
    s.active=editing.id;
    mutator(s.trips.find(t=>t.id===editing.id));
  },{editing});
}

// The illustration stays outside the controls and works offline.
function alpineScene() {
  const tree = (x,y,size) => `<g transform="translate(${x} ${y}) scale(${size})"><path d="M0-68 -10-45 -6-46 -15-27 -9-29 -20-6 -3-9 -3 0 3 0 3-9 20-6 9-29 15-27 6-46 10-45Z"/></g>`;
  return `<svg class="alps" aria-hidden="true" viewBox="0 0 600 174" preserveAspectRatio="xMidYMax slice">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#c8e7ff"/><stop offset="1" stop-color="#eff9ff"/></linearGradient>
      <linearGradient id="ice" x2=".3" y2="1"><stop stop-color="#92c8fa"/><stop offset="1" stop-color="#639be2"/></linearGradient>
    </defs>
    <path fill="url(#sky)" d="M0 0h600v174H0z"/>
    <circle cx="411" cy="62" r="30" fill="#ffca69"/>
    <path fill="white" opacity=".72" d="M29 54q11-14 28-10 19-24 41-5 15-3 22 7 13-2 23 8zM456 38q13-9 26-7 13-17 31-4 17-4 26 11z"/>
    <path fill="#aad7fc" d="M0 109 125 52 179 94 239 70 351 105 431 72 467 92 516 57 600 96V174H0Z"/>
    <path fill="#fff" d="m104 62 21-10 36 29-32-14-14 4 4-10zM474 82l42-25 39 18-33-6-13 5-2-5z"/>
    <path fill="#ecf8ff" d="M0 150 96 114 189 61 206 70 287 14 353 70 373 61 485 123 565 74 600 96v78H0Z"/>
    <path fill="url(#ice)" d="M0 150 128 99 189 61 171 91 206 70 287 14 269 53 244 60 218 94 258 77 301 87 284 61 299 52 287 14 353 70 373 61 485 123 565 74 600 96v78H0Z"/>
    <path fill="#c0e1ff" d="m287 14 66 56-23-5 7 18-30-23-17-6 13-5zM373 61l112 62-52-15-28 5-15-29-35 5zM565 74l35 22v53l-26-34-25 4z"/>
    <path fill="#fff" d="m134 97 55-36-6 18-14-1-12 15-1-7zM206 70l81-56-29 40-21 2-22 20 5-13zM332 85l41-24-19 21-18 9z"/>
    <path fill="#4c85cc" d="M0 82q103 15 205 48 112 29 191-22 69-37 204 12v54H0z"/>
    <path fill="#3472bc" d="M600 93q-69-11-141 22-79 46-189 35T0 106v68h600z"/>
    <g fill="#3472bc">${[6,24,55,68,74,91,116,141,158,480,493,515,528,537,554,581].map((x,i)=>tree(x,x>360?112:120,.28+(i%4)/15)).join('')}</g>
    <path fill="#e5f5ff" d="M0 113c163-19 296 83 600 6v55H0Z"/>
    <path fill="#fff" d="M0 159c142-47 235-5 327-11s195-45 273-32v58H0Z"/>
    <path stroke="#235895" stroke-width="2" d="M376 117Q502 80 604 15" fill="none"/>
    <g transform="translate(493 72)"><path d="M-4-3h8M0-2V9" fill="none" stroke="#173c72" stroke-width="3"/>
      <rect x="-17" y="8" width="34" height="31" rx="10" fill="#1851b8"/><rect x="-15" y="9" width="31" height="27" rx="9" fill="#2978ed"/>
      <path d="M-9 12H8Q13 12 14 24H-14Q-13 12-9 12Z" fill="#e6f9ff"/><path d="M-6 12 -12 24H-9L-3 12ZM10 12 4 24H7L13 14Z" fill="#add9fc"/>
      <path stroke="#2978ed" stroke-width="2.5" d="M0 12v12"/><path stroke="#f9fcff" stroke-width="2" d="M-14 28h28"/>
    </g>
    <path stroke="#235895" stroke-width="3" d="M405 143v-38M395 106h20"/>
    <g fill="#245c9e">${tree(578,143,1)}${tree(542,147,.67)}${tree(81,150,.62)}${tree(100,142,.43)}</g>
    <g fill="#133f79">${tree(26,158,1.23)}${tree(55,151,.77)}${tree(598,153,1.2)}${tree(564,156,.5)}</g>
    <path fill="white" d="M0 151q71-10 132 6 290 18 468-11v28H0Z"/>
  </svg>`;
}

function brand() {
  return `<span class="brand"><img src="./favicon.svg" width="34" height="34" alt="">雪伴<span>SnowShare</span></span>`;
}
function notices() {
  return `${storageWarning ? `<div class="storage-warning" role="alert">${esc(storageWarning)} <button class="text-button" data-action="backup">数据备份</button></div>` : ''}
    <div id="sync-warning" class="storage-warning" hidden role="alert"><span></span> <button class="text-button" data-action="share">查看同步</button></div>`;
}
function footer() {
  return `<footer><button data-action="backup">${icon('download')}数据备份</button><span aria-label="应用构建版本">v${esc(BUILD_VERSION.label)}</span></footer>`;
}
function journeyCard(t, index) {
  const amount=money(total(t),t.currency);
  const net=balances(t)[t.me].net;
  const needsName=t.sync?.chosen || t.sync?.needsIdentity;
  const status=needsName ? '核对身份' : !t.expenses.length && !t.transfers.length ? '暂无支出'
    : !net ? '已结清' : `我${net>0?'待收':'待付'} ${money(Math.abs(net),t.currency)}`;
  const tone=needsName || !net ? '' : net>0?'positive':'negative';
  return `<button class="journey" data-trip="${t.id}">
    <svg class="summit summit-${index%4}" viewBox="0 0 60 60" aria-hidden="true">
      <circle cx="42" cy="17" r="7" fill="#ffbd53"/>
      <path fill="currentColor" opacity=".5" d="M0 43 14 28 29 41 44 24 60 40V60H0Z"/>
      <path fill="currentColor" d="M0 47 25 12 51 46 60 42V60H0Z"/>
      <path fill="#fff" d="M15 26 25 12 36 26 28 23 25 28 22 23ZM0 47Q30 38 60 51V60H0Z"/>
    </svg>
    <span class="journey-about"><strong>${esc(t.name)}</strong>
      <small>${t.members.length} 人 · 总支出 ${amount}</small>
      ${t.sync?`<small class="journey-sync" data-journey-status="${t.id}"></small>`:''}
    </span>
    <span class="journey-balance ${tone}">${status}</span>${icon('chevron')}
  </button>`;
}

function journeys() {
  const create=`<button class="button primary create" data-action="new-trip">${icon('plus')}新建旅程</button>`;
  const list=state.trips.length ? `<header class="list-head"><h1>我的旅程</h1>${create}</header>
    <div class="journey-list">${[...state.trips].reverse().map(journeyCard).join('')}</div>`
    : `<div class="new-book">${alpineScene()}
        <div class="welcome-body"><h1>我的旅程</h1>
          <p class="hint">创建第一趟旅程，和朋友一起分账。</p>${create}</div>
      </div>`;
  return `<main id="main" class="home${state.trips.length?'':' first-trip'}">
    ${brand()}
    ${storageWarning?notices():''}
    <section id="journeys">${list}</section>
    ${footer()}</main>`;
}

function ledgerHeader(t) {
  const names=[person(t.me),...t.members.filter(m=>m.id!==t.me)].map(m=>`<span class="member-tag">${esc(m.name)}${m.id===t.me?'（我）':''}</span>`).join('');
  return `<header class="bar">
      <button class="ledger-switch" data-action="books">${icon('chevron')}我的旅程</button>
      <button class="button invite" data-action="share">${icon('invite')}邀请</button>
    </header>
    ${notices()}
    <section class="hero">
      <div class="hero-main">
        <button class="book-title" data-action="edit-trip" aria-label="编辑旅程名称"><span>${esc(t.name)}</span>${icon('edit')}</button>
        ${t.sync?`<button class="sync" data-action="share"><span data-sync-state>${esc(sharing.status(t))}</span></button>`:''}
      </div>
      <button class="member-link" data-action="manage-members" aria-label="管理成员，${t.members.length} 人">
        <span class="member-tags">${names}</span>
        <span class="more-members"><span>共 ${t.members.length} 人</span>${icon('plus')}</span>
      </button>
    </section>`;
}

function expenses(t) {
  const mine = balances(t)[t.me];
  const dateToday = today();
  const rows = [...t.expenses].reverse().sort((a,b)=>b.date.localeCompare(a.date));
  let last;
  const list = rows.map(e=>{
    const payer = person(e.payer);
    const who = payer.id === t.me ? '我' : esc(payer.name);
    const n = Object.keys(e.shares).length;
    const verb = e.kind==='refund' ? '收到了退款' : '支付';
    const people = e.mode==='equal' ? `${n} 人平分` : `${n} 人分摊`;
    const named = e.title!=='支出';
    const summary = e.kind==='refund' ? `${who}${verb}` : `由${who}${verb}`;
    const personal = Object.hasOwn(e.shares,t.me) ? `我摊 ${money(signed(e,e.shares[t.me]))}` : '我未参与';
    const split = n<t.members.length || e.mode!=='equal' ? `${n} 人 · ${personal}` : people;
    const date = last===e.date ? '' : `<h3 class="day">${e.date===dateToday?'今天':(e.date.slice(0,4)===dateToday.slice(0,4)?shortDate(e.date):e.date.replaceAll('-','.'))}</h3>`;
    last=e.date;
    return `${date}<button class="expense-row" data-edit-expense="${e.id}">
      ${avatar(payer.id)}
      <span class="txn-title"><strong>${named?esc(e.title):summary}</strong>
        <small>${named?summary+' · ':''}${split}</small></span>
      <strong class="value">${money(signed(e))}</strong>${icon('chevron')}
    </button>`;
  }).join('');
  return `<section id="expenses-region" aria-label="支出明细">
    ${rows.length ? `<div class="totals"><span>总支出 <strong>${money(total(t))}</strong></span>
      <button data-bill="${t.me}">我的分摊 <strong>${money(mine.owed)}</strong></button></div>${list}`
      : `<div class="empty">${icon('receipt')}<h2>还没有支出</h2><p>${t.members.length===1?'现在记账只算你。<br>要和朋友平分，先点姓名旁的 ＋ 添加同行人。':'记下第一笔，默认大家平分。'}</p></div>`}
  </section>`;
}

function settlements(t) {
  const net = balances(t);
  const plan = settlementPlan(t).map((item,i)=>({...item,index:i}));
  const involvesMe = p=>p.from===t.me || p.to===t.me;
  plan.sort((a,b)=>Number(involvesMe(b))-Number(involvesMe(a)));
  const name = id=>id===t.me?'我':esc(person(id).name);
  const payments = plan.map(p=>`<div class="payment">
    <span class="parties"><b>${name(p.from)}</b><span class="sr-only">支付给</span>${icon('arrow')}<b>${name(p.to)}</b></span>
    <span class="value">${money(p.amount)}</span>
    <button class="pill" aria-label="记录 ${name(p.from)} 支付给 ${name(p.to)} ${money(p.amount)}" data-settle="${p.index}">记转账</button>
  </div>`).join('');
  const members = t.members.map(m=>{
    const b = net[m.id].net;
    return `<button class="balance-row" data-bill="${m.id}">${avatar(m.id)}
      <span class="person-name">${esc(m.name)}${t.me===m.id?'（我）':''}</span>
      <span class="value ${b>0?'positive':b<0?'negative':''}">${b ? `${b>0?'待收':'待付'} ${money(Math.abs(b))}`:'已结清'}</span>${icon('chevron')}</button>`;
  }).join('');
  const records = [...t.transfers].reverse().map(p=>`<div class="payment history">
    <div class="txn-title"><strong>${name(p.from)} → ${name(p.to)}</strong><small>${shortDate(p.date)}</small></div>
    <span class="value">${money(p.amount)}</span><button class="text-button" aria-label="撤销 ${p.date} ${name(p.from)} 支付给 ${name(p.to)} ${money(p.amount)} 的记录" data-undo-transfer="${p.id}">撤销</button></div>`).join('');
  return `<section class="balances" aria-label="余额">
    <div class="section-header"><h2>谁转给谁</h2>${plan.length?'<button class="text-button" data-action="copy-settlement">复制清单</button>':''}</div>
    ${payments || `<div class="settled">${icon('check')} 已结清</div>`}
    <div class="section-header"><h2>每人余额</h2></div>${members}
    <div class="section-header"><h2>转账记录</h2><button class="text-button" data-action="transfer">补记转账</button></div>
    ${records || '<p class="hint">还没有转账记录。</p>'}</section>`;
}

function render() {
  const t = trip();
  if (!viewId || !t) {
    viewId=null;
    $('#app').innerHTML=journeys();
    sharing.paintStatus();
    return;
  }
  if (t.sync?.chosen) {
    $('#app').innerHTML=`<main id="main" class="welcome">${brand()}
      <section class="sheet pick-again"><h1>核对账本</h1><p class="hint">正在核对之前的记录和新名单。</p>
      <small data-sync-state></small>${notices()}
      <button class="text-button" data-action="books">我的旅程</button></section>${footer()}</main>`;
    sharing.paintStatus();
    return;
  }
  if (t.sync?.needsIdentity) {
    $('#app').innerHTML=`<main id="main" class="welcome">${brand()}${notices()}
      <section class="sheet pick-again"><h1>你是哪一位？</h1>
      <p class="hint">成员名单有变化，重新选一下自己的名字。</p>
      <div class="pick-people">${t.members.map(m=>`<button data-identity="${m.id}">${esc(m.name)}</button>`).join('')}</div>
      <button class="text-button" data-action="books">我的旅程</button>
      </section>${footer()}</main>`;
    sharing.paintStatus();
    return;
  }
  const costs = page==='overview';
  $('#app').innerHTML=`<main id="main" class="ledger">
    ${ledgerHeader(t)}
    <div class="sheet">
      <nav class="tabs" aria-label="账本">
        <button aria-pressed="${costs}" data-page="overview">支出</button>
        <button aria-pressed="${!costs}" data-page="settlements">余额</button>
        <div class="add-zone"><button class="button primary add" data-action="add-expense">${icon('plus')}记一笔</button></div>
      </nav>
      ${costs ? expenses(t) : settlements(t)}
    </div>
    ${footer()}
  </main>`;
  sharing.paintStatus();
}
function setPage(next) {
  page=next;
  render();
  window.scrollTo({top:0,behavior:'instant'});
}

function openModal(title, subtitle, body, footer = '') {
  const modal = $('#modal');
  modal.innerHTML = `<div class="modal-head"><div><h2 id="modal-title">${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ''}</div><button class="icon-button" data-action="close-modal" aria-label="关闭弹窗">${icon('close')}</button></div><div class="modal-body"><div id="form-error" class="error-message" role="alert"></div>${body}</div>${footer ? `<div class="modal-foot">${footer}</div>` : ''}`;
  if (!modal.open) modal.showModal();
  modal.scrollTop=0;
}
function closeModal() { $('#modal').close(); expenseDraft=null; }
function formError(error) { const el=$('#form-error'); if (el && $('#modal').open) { el.textContent=error.message || error; el.classList.add('visible'); el.scrollIntoView({block:'nearest',behavior:'smooth'}); } else notify(error.message || error); }

function expenseModal(id) {
  const t=trip(), existing=t.expenses.find(e=>e.id===id);
  expenseDraft=openEntry({
    t, existing, openModal, esc, avatar, money, today,
    onSave(expense) {
      updateTrip(current=>{
        const index=current.expenses.findIndex(e=>e.id===expense.id);
        if(index<0) current.expenses.push(expense);
        else current.expenses[index]=expense;
      });
      closeModal();
      if (!existing) setPage('overview');
    },
  });
}

// Each tab owns its place in the app. A new visit starts at My trips, while a reload
// or browser Back restores the current screen. Invite credentials never go in this state.
function enterJourney(id, replace=false) {
  const fromHome=!viewId && !replace;
  history[replace?'replaceState':'pushState']({journey:id,fromHome},'',location.pathname+location.search);
  viewId=id;
  setPage('overview');
  sharing.queue();
}

function books() {
  if (history.state?.fromHome && history.length>1) { history.back(); return; }
  history.replaceState(null,'',location.pathname+location.search);
  viewId=null;
  setPage('overview');
  sharing.queue();
}

window.addEventListener('popstate',event=>{
  if (location.hash.startsWith('#join=')) return;
  if ($('#modal').open) closeModal();
  viewId=event.state?.journey || null;
  setPage('overview');
  sharing.queue();
});

function nameForm() {
  const latest=state.trips.find(t=>t.id===state.active);
  const nickname=latest && !latest.sync?.needsIdentity && !latest.sync?.chosen ?
    latest.members.find(m=>m.id===latest.me)?.name : '';
  return `<form id="trip-form" autocomplete="off">
    <div class="field">
      <label for="trip-name">旅程名称</label>
      <input id="trip-name" maxlength="80" placeholder="例如 Lake Tahoe 跨年" enterkeyhint="next" required>
    </div>
    <div class="field">
      <label for="my-name">我的昵称</label>
      <input id="my-name" maxlength="24" placeholder="朋友怎么称呼你？" value="${esc(nickname)}" required>
    </div>
    <div class="field">
      <label for="trip-members">同行朋友<span class="optional">（选填）</span></label>
      <div class="names-box">
        <div id="tokens"></div>
        <div class="name-line">
          <input id="trip-members" maxlength="1300" enterkeyhint="next" placeholder="输入或粘贴朋友的名字">
          <button class="icon-button" type="button" id="add-name" aria-label="添加名字">${icon('plus')}</button>
        </div>
      </div>
      <small>回车或逗号分隔，也可以稍后发链接让朋友加入。</small>
    </div>
  </form>`;
}

const splitNamesInput = text => text.split(/[\n\r,，、;；\t]+/).map(n=>n.trim()).filter(Boolean);
function setupNames() {
  const input = $('#trip-members'), tokens=$('#tokens'), add=$('#add-name');
  const names=[];
  function draw() {
    tokens.innerHTML=names.map((name,i)=>`<button type="button" class="token" data-at="${i}" aria-label="移除${esc(name)}">${esc(name)}${icon('close')}</button>`).join('');
    input.placeholder=names.length?'继续添加':'输入或粘贴朋友的名字';
    add.disabled=!input.value.trim();
  }
  function addNames() {
    const more = splitNamesInput(input.value);
    if (!more.length) return;
    const issue = namesError([$('#my-name').value.trim(),...names,...more].filter(Boolean));
    if (issue) {formError(issue);return;}
    names.push(...more);
    input.value='';
    draw();
    input.focus();
  }
  tokens.onclick=event=>{
    const token=event.target.closest('[data-at]');
    if(!token) return;
    names.splice(Number(token.dataset.at),1);
    draw();
    input.focus();
  };
  add.onclick=addNames;
  input.onkeydown=event=>{
    if (event.isComposing || event.keyCode===229) return;
    if(event.key==='Enter') {event.preventDefault();addNames();}
    if(event.key==='Backspace' && !input.value && names.length && !event.repeat) {
      event.preventDefault();input.value=names.pop();draw();
    }
  };
  $('#trip-form').oninput=()=>$('#form-error').classList.remove('visible');
  $('#trip-name').onkeydown=event=>{
    if(event.key==='Enter' && !event.isComposing && event.keyCode!==229){
      event.preventDefault();$('#my-name').focus();$('#my-name').select();
    }
  };
  input.oninput=event=>{
    add.disabled=!input.value.trim();
    if (!event.isComposing && /[,，、;；]$/.test(input.value)) addNames();
  };
  input.onpaste=event=>{
    const text=event.clipboardData?.getData('text');
    if (!text || !/[\n\r\t]/.test(text)) return;
    event.preventDefault();
    input.setRangeText(text.replace(/[\n\r\t]+/g,'，'),input.selectionStart,input.selectionEnd,'end');
    addNames();
  };
  $('#trip-form').onsubmit=event=>{
    event.preventDefault();
    try {createBook([...names,...splitNamesInput(input.value)]);}
    catch(error){formError(error);}
  };
  draw();
}

function namesError(names) {
  if (names.length>50) return '一趟旅程最多 50 人。';
  const seen=new Set();
  for (const name of names) {
    if (name.length>24) return '每个名字最多 24 个字符。';
    const key=nicknameKey(name);
    if (seen.has(key)) return `有两位「${name}」，换个昵称区分一下。`;
    seen.add(key);
  }
}

function createBook(others) {
  const name=$('#trip-name').value.trim(), me=$('#my-name').value.trim();
  if (!name) throw new Error('请填写旅程名称。');
  if (!me) throw new Error('请填写你的昵称。');
  const names=[me,...others];
  const issue=namesError(names);
  if (issue) throw new Error(issue);
  if (state.trips.length>=100) throw new Error('最多保存 100 趟旅程，请先整理。');
  const members=names.map(name=>({id:uid(),name})), id=uid();
  const day=today();
  commit(s=>{
    s.trips.push({id,name,location:'滑雪',start:day,end:day,currency:'USD',members,me:members[0].id,expenses:[],transfers:[]});
    s.active=id;
  });
  closeModal();
  enterJourney(id);
}

function tripModal(edit=false) {
  if (!edit) {
    openModal('新建旅程','',nameForm(),
      '<button type="submit" id="create-trip" form="trip-form" class="button primary">创建旅程</button>');
    setupNames();
    $('#trip-name').focus();
    return;
  }
  const t=trip();
  openModal('旅程名称','',`<form id="rename-trip-form"><input aria-label="旅程名称" id="trip-name" maxlength="80" required value="${esc(t.name)}"></form>`,
    `${!t.sync && state.trips.length>1?'<button class="delete-button" data-action="delete-trip">删除旅程</button>':''}
     <button class="button primary" type="submit" form="rename-trip-form">保存</button>`);
  $('#trip-name').select();
}
function manageMembers() {
  const t=trip();
  const rows=t.members.map(m=>{
    const used=t.expenses.some(e=>e.payer===m.id || Object.hasOwn(e.shares,m.id))
      || t.transfers.some(p=>p.from===m.id || p.to===m.id)
      || t.groups?.some(g=>g.people.includes(m.id));
    return `<div class="member-row">${avatar(m.id)}
      <span class="person-name">${esc(m.name)}${m.id===t.me?'（我）':''}</span>
      <button class="icon-button" data-rename-member="${m.id}" aria-label="修改${esc(m.name)}的名字">${icon('edit')}</button>
      ${!used&&m.id!==t.me?`<button class="icon-button" data-remove-member="${m.id}" aria-label="移除${esc(m.name)}">${icon('close')}</button>`:''}
    </div>`;
  }).join('');
  openModal('成员','',`<div class="payer-row identity"><label for="my-identity">我是谁</label><select id="my-identity">
    ${t.members.map(m=>`<option value="${m.id}" ${m.id===t.me?'selected':''}>${esc(m.name)}</option>`).join('')}
    </select></div>
    <form id="add-member-form" class="add-member">
      <input id="member-name" name="name" aria-label="新成员名字" maxlength="24" placeholder="新成员名字" required>
      <button class="button" type="submit">添加</button></form>
    ${rows}`,
    '<button class="button primary" data-action="close-modal">完成</button>');
}

function renameMember(id) {
  openModal('修改成员名字','之前的费用与转账记录会保留。',`<form id="rename-member-form" data-id="${id}"><div class="field"><label for="rename-name">成员名字</label><input id="rename-name" name="name" maxlength="24" required value="${esc(person(id).name)}"></div></form>`,'<button class="button" data-action="manage-members">返回</button><button class="button primary" type="submit" form="rename-member-form">保存名字</button>');
}
function confirmModal(title, content, action, extra = '') {
  openModal(title,'',`<div class="confirm-copy">${content}</div>${extra}`,`<button class="button" data-action="close-modal">取消</button><button id="confirm-button" class="button primary">确认</button>`);
  $('#confirm-button').addEventListener('click',()=>{try{action();closeModal();}catch(error){formError(error);}});
}
function confirmSettlement(index) {
  const t=trip(), p=settlementPlan(t)[index];
  if(index!==undefined && !p) return;
  const options = id=>t.members.map(m=>`<option value="${m.id}" ${m.id===id?'selected':''}>${esc(m.name)}</option>`).join('');
  const parties = p ? `<strong>${esc(person(p.from).name)}</strong> 支付给 <strong>${esc(person(p.to).name)}</strong>，待付 ${money(p.amount)}。可分次记录。`
    : `<div class="field-row"><div class="field"><label for="paid-by">付款人</label><select id="paid-by">${options(t.me)}</select></div>
      <div class="field"><label for="paid-to">收款人</label><select id="paid-to">${options(t.members.find(m=>m.id!==t.me)?.id)}</select></div></div>`;
  confirmModal(p?'确认已转账':'补记转账',parties,()=>{
    const amount=toCents($('#transfer-amount').value, 1_000_000_000_000);
    const from=p?.from || $('#paid-by').value, to=p?.to || $('#paid-to').value;
    const date=today();
    if(!validDate(date)) throw new Error('请填写转账日期。');
    if(from===to || !from || !to) throw new Error('请选不同的付款人和收款人。');
    if(!amount || (p && amount>p.amount)) throw new Error('请填写大于零且不超过待付款的金额。超额部分可另行补记。');
    updateTrip(current=>current.transfers.push({from,to,amount,id:uid(),date}));
    notify('转账已记录，余额已更新');
  },`<div class="field"><label for="transfer-amount">实付金额 · ${t.currency}</label><input id="transfer-amount" inputmode="decimal" value="${p?(p.amount/100).toFixed(2):''}" placeholder="0.00"></div>
    <small>只记录已完成的转账，不会扣款。</small>`);
}

function download(name, content, mime) {
  const url=URL.createObjectURL(new Blob([content],{type:mime})), link=document.createElement('a');
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function exportJSON() { download(`雪伴账本-${today()}.json`,exportBackup({...state,active:trip().id}),'application/json;charset=utf-8');notify('备份已导出，请妥善保存'); }
function exportCSV() {
  const t=trip();
  const cell=value=>{let s=String(value);if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
  const lines=[['记录类型','日期','费用名称 / 收款人','垫付人 / 付款人',`金额 (${t.currency})`,'分摊方式','分摊明细','备注']];
  for(const e of [...t.expenses].sort((a,b)=>a.date.localeCompare(b.date))) lines.push([e.kind==='refund'?'退款':'费用',e.date,e.title,person(e.payer).name,(signed(e)/100).toFixed(2),splitNames[e.mode],Object.entries(e.shares).map(([id,n])=>`${person(id).name}: ${(signed(e,n)/100).toFixed(2)}`).join('；'),e.note]);
  for(const p of t.transfers) lines.push(['结算转账',p.date,person(p.to).name,person(p.from).name,(p.amount/100).toFixed(2),'','','不计入账本总支出']);
  download(`${t.name.replace(/[\\/:*?"<>|]/g,'-')}-费用明细.csv`,'\uFEFF'+lines.map(row=>row.map(cell).join(',')).join('\r\n'),'text/csv;charset=utf-8');notify('费用与转账明细已导出');
}
function backupModal() {
  const hasData=!!trip();
  openModal('数据备份','',`<div class="backup-options">
    ${corruptRaw!==null?`<button class="backup-option" data-action="export-raw">${icon('download')}下载原始账本</button>`:''}
    ${hasData?`<button class="backup-option" data-action="export-json">${icon('download')}备份所有账本 · JSON</button>
      ${viewId?`<button class="backup-option" data-action="export-csv">${icon('file')}导出当前明细 · CSV</button>`:''}`:''}
    <button class="backup-option" data-action="import-json">${icon('upload')}导入账本 · JSON</button>
  </div>
  <p class="hint">${corruptRaw!==null?'请先下载原始账本。导入备份会替换损坏的数据。':'导入会生成本机副本。备份不包含邀请链接或管理权限。'}</p>`);
}

async function importJSON(file) {
  const parsed = await readBackup(file);
  const recovery = corruptRaw !== null;
  const { next, pristine, keepCount } = planImport(state, parsed, recovery);
  const detail = recovery ? '会替换原始损坏数据，请确认已下载原始备份。'
    : (pristine || !keepCount) ? '将打开备份时选中的账本。' : '现有 ' + keepCount + ' 个账本会保留，新账本另存为副本。';
  const summary = parsed.trips.reduce((sum, t) => sum + t.expenses.length, 0);
  confirmModal(recovery ? '从备份恢复账本' : '导入账本副本',
    '将导入 <strong>' + parsed.trips.length + '</strong> 个账本、<strong>' + summary + '</strong> 笔费用。' + detail, () => {
      commit(s => Object.assign(s, next), { recovery });
      enterJourney(state.active);
      notify('已导入备份');
    });
}

function personalBill(id) {
  const t=trip(), m=person(id), info=balances(t)[id];
  if(!m) return;
  const pay=settlementPlan(t).filter(p=>p.from===id || p.to===id);
  const activity=t.expenses.filter(e=>e.payer===id || Object.hasOwn(e.shares,id));
  const transfers=t.transfers.filter(p=>p.from===id || p.to===id);
  const result=info.net===0?'已结清':(info.net>0?'待收 ':'待付 ')+money(Math.abs(info.net));
  const simple=!transfers.length && activity.every(e=>e.mode==='equal' && e.kind!=='refund');
  const figures=simple && (!info.paid || !info.owed) ? '' : [['净垫付',info.paid],['应摊',info.owed],['已转出',info.sent],['已收到',info.received]]
    .filter(([,n])=>n!==0).map(([text,n])=>text+' '+money(n)).join(' · ');
  const one=pay.length===1 ? pay[0] : null;
  const counterpart=one ? (one.from===id ? '收款人 ' + person(one.to).name : '付款人 ' + person(one.from).name) : '';
  const statement=[t.name+' · '+m.name+'的账单 · '+t.currency,result+(counterpart?' · '+counterpart:''),...(figures?[figures]:[]),''];
  const detail=activity.map(e=>{
    const share=signed(e,e.shares[id] || 0), paid=e.payer===id?signed(e):0;
    const parts=(e.mode==='items'?e.items:[]).filter(line=>line.people.includes(id)).map(line=>{
      const n=allocate(line.amount,line.people)[id];
      return { n, label:shortDate(line.date)+' '+line.label+' · '+line.people.length+' 人分 '+money(line.amount)+'，本人 '+money(signed(e,n)) };
    });
    const diff=share-signed(e,parts.reduce((sum,row)=>sum+row.n,0));
    if(parts.length && diff) parts.push({label:'税费、小费和优惠分摊 '+money(diff)});
    const extra=e.mode==='weights' && e.shares[id]!=null?' · '+e.values[id]+' 份':'';
    const payer=paid?' · '+(paid<0?'已收退款 ':'已垫 ')+money(Math.abs(paid)):'';
    const desc=e.date+' '+e.title+(e.kind==='refund'?'（退款）':'');
    const split=!Object.hasOwn(e.shares,id) ? '仅垫付' : e.mode==='equal' ? Object.keys(e.shares).length+' 人平分' : '应摊';
    statement.push(desc+' · 应摊 '+money(share)+payer+extra, ...parts.map(part=>'  '+part.label));
    return `<div class="bill-row"><div><strong>${esc(e.title)}</strong><small>${shortDate(e.date)} · ${esc(person(e.payer).name)}${e.kind==='refund'?'收退款':'垫付'} ${money(e.amount)}${esc(extra)}</small>
      ${parts.map(part=>`<small>${esc(part.label)}</small>`).join('')}</div><div><strong>${money(share)}</strong><small>${split}</small></div></div>`;
  }).join('');
  const payment=p=>person(p.from).name+' 支付给 '+person(p.to).name+' '+money(p.amount);
  const records=transfers.map(p=>p.date+' '+payment(p));
  if(records.length) statement.push('','已转账',...records);
  if(pay.length>1) statement.push('','待结算',...pay.map(payment));
  statement.push('','截至 '+new Date().toLocaleString('zh-CN'));
  openModal(esc(m.name)+'的账单',esc(t.name)+' · '+esc(t.currency),
    `<div class="personal-summary"><strong>${result}</strong>${one?`<p>${esc(counterpart)}</p>`:pay.map(p=>`<p>${esc(payment(p))}</p>`).join('')}
      ${figures?`<p class="bill-totals">${esc(figures)}</p>`:''}
      ${t.sync?`<small data-sync-state>${esc(sharing.status(t))}</small>`:''}</div>
    <h3 class="bill-title">费用明细 · ${activity.length} 笔</h3>${detail || '<p>尚未参与费用。</p>'}
    ${records.length?`<h3 class="bill-title">转账记录</h3>${records.map(line=>`<p>${esc(line)}</p>`).join('')}`:''}`,
    '<button class="button" data-action="close-modal">完成</button><button id="copy-bill" class="button primary">复制个人账单</button>');
  $('#copy-bill').onclick=async()=>{
    try {await navigator.clipboard.writeText(statement.join('\n'));$('#copy-bill').textContent='已复制';}
    catch {openModal('个人账单','长按文字即可复制',`<div class="field"><textarea readonly id="personal-copy" rows="12">${esc(statement.join('\n'))}</textarea></div>`);$('#personal-copy').select();}
  };
}


async function copySettlement() {
  const t=trip(), plan=settlementPlan(t);
  const lines=[`【雪伴 · ${t.name}】`, `${t.currency} · 净支出 ${money(total(t))} · ${t.members.length} 人同行`, '', '待结算：', ...(plan.length?plan.map(p=>`${person(p.from).name} 支付给 ${person(p.to).name} ${money(p.amount)}`):['所有人的账已结清。']), '', '请实际转账后在账本里记录，以上方案会随新费用更新。','截至 '+new Date().toLocaleString('zh-CN')];
  const text=lines.join('\n');
  try{await navigator.clipboard.writeText(text);notify('结算清单已复制，可以发给朋友');}
  catch{openModal('结算清单','可选中下方文字手动复制。',`<div class="field"><textarea id="settlement-text" rows="12" readonly>${esc(text)}</textarea></div>`,'<button class="button primary" data-action="close-modal">完成</button>');$('#settlement-text').select();}
}

const actions={
  books,
  'new-trip':()=>tripModal(),
  'edit-trip':()=>tripModal(true),
  'add-expense':()=>expenseModal(),
  'manage-members':manageMembers,
  share:()=>sharing.manage(),
  transfer:()=>confirmSettlement(),
  'close-modal':closeModal,
  'delete-trip':()=>{
    const t=trip();
    if(t.sync || state.trips.length < 2) return;
    confirmModal('删除旅程',`将永久删除「${esc(t.name)}」及其账目。`,()=>{
      commit(s=>{s.trips=s.trips.filter(x=>x.id!==t.id);s.active=s.trips[0].id;});
      books();
      notify('旅程已删除');
    });
  },
  'export-json':exportJSON,
  'export-csv':exportCSV,
  'export-raw':()=>download(`雪伴原始账本-${today()}.json`,corruptRaw || rawSnapshot || '{}','application/json'),
  'import-json':()=>{$('#import-file').value='';$('#import-file').click();},
  'copy-settlement':copySettlement,
  backup:backupModal,
};

document.addEventListener('click',event=>{
  const el=event.target.closest('[data-action],[data-identity],[data-bill],[data-page],[data-trip],[data-edit-expense],[data-settle],[data-undo-transfer],[data-delete-expense],[data-remove-member],[data-rename-member]');
  if(!el || el.disabled) return;
  event.preventDefault();
  try {
    if(el.dataset.action) actions[el.dataset.action]?.();
    else if(el.dataset.identity) updateTrip(t=>{t.me=el.dataset.identity;delete t.sync.needsIdentity;});
    else if(el.dataset.bill) personalBill(el.dataset.bill);
    else if(el.dataset.page) setPage(el.dataset.page);
    else if(el.dataset.trip) {
      const id=el.dataset.trip;
      if (state.active!==id) commit(s=>s.active=id,{silent:true});
      enterJourney(id);
    }

    else if(el.dataset.editExpense) expenseModal(el.dataset.editExpense);
    else if(el.dataset.settle!==undefined) confirmSettlement(Number(el.dataset.settle));
    else if(el.dataset.undoTransfer){const id=el.dataset.undoTransfer;confirmModal('撤销转账记录','只撤销账本中的这条记录，并重新计算余额；不会撤回已实际支付的钱。',()=>{updateTrip(t=>t.transfers=t.transfers.filter(p=>p.id!==id));notify('转账记录已撤销');});}
    else if(el.dataset.deleteExpense){const id=el.dataset.deleteExpense;confirmModal('删除这笔费用','删除后会重新计算分摊和结算方案。已有转账记录会保留。',()=>{updateTrip(t=>t.expenses=t.expenses.filter(e=>e.id!==id));notify('费用已删除');});}
    else if(el.dataset.removeMember){const id=el.dataset.removeMember;confirmModal('移除成员',`确定从此账本移除 ${esc(person(id).name)} 吗？`,()=>{updateTrip(t=>t.members=t.members.filter(m=>m.id!==id));notify('成员已移除');});}
    else if(el.dataset.renameMember) renameMember(el.dataset.renameMember);
  } catch(error){if($('#modal').open)formError(error);else notify(error.message);}
});

document.addEventListener('change',event=>{
  const el=event.target;
  if(el.id==='my-identity'){try{updateTrip(t=>{t.me=el.value;if(t.sync)delete t.sync.chosen;});manageMembers();$('#my-identity').focus();}catch(error){formError(error);}}
});
document.addEventListener('submit',event=>{
  event.preventDefault(); const form=event.target;
  try {
    if(form.id==='expense-form') expenseDraft.save();
    else if(form.id==='rename-trip-form'){
      const name=$('#trip-name').value.trim();
      if(!name) throw new Error('请输入旅程名称。');
      updateTrip(t=>t.name=name);
      closeModal();
    }
    else if(form.id==='add-member-form'){
      const name=String(new FormData(form).get('name')).trim();
      if(!name)throw new Error('请输入成员名字。');
      if(trip().members.some(m=>nicknameKey(m.name)===nicknameKey(name)))throw new Error('这个名字已在账本中，请换一个昵称。');
      if(trip().members.length>=50)throw new Error('一个账本最多添加 50 位成员。');
      updateTrip(t=>t.members.push({id:uid(),name}));manageMembers();$('#member-name').focus();
    } else if(form.id==='rename-member-form'){
      const name=String(new FormData(form).get('name')).trim(), id=form.dataset.id;
      if(!name)throw new Error('请输入成员名字。');
      if(trip().members.some(m=>m.id!==id && nicknameKey(m.name)===nicknameKey(name)))throw new Error('成员名字不能重复。');
      updateTrip(t=>t.members.find(m=>m.id===id).name=name);manageMembers();notify('名字已更新');
    }
  }catch(error){formError(error);}
});
$('#import-file').addEventListener('change',async event=>{const file=event.target.files[0];if(!file)return;try{await importJSON(file);}catch(error){if($('#modal').open)formError(error);else notify(error.message);}});
$('#modal').addEventListener('click',event=>{if(event.target===$('#modal')){const r=$('#modal').getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeModal();}});
$('#modal').addEventListener('close',()=>{if(!$('#modal').open){expenseDraft=null;refreshFromStorage();}});
function refreshFromStorage() {
  if ($('#modal').open) return;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === rawSnapshot) return;
    if (raw === null) {
      storageWarning='另一页已清除本机数据。请先导出备份，再刷新此页。';
      render();
      return;
    }
    state=readLocal(raw);
    rawSnapshot=raw;
    corruptRaw=null;
    storageWarning='';
    render();
    notify('已加载其他标签页的最新账本');
  } catch {
    storageWarning='暂时无法读取最新账本。请先导出备份，再刷新。';
    render();
  }
}
window.addEventListener('storage',event=>{
  if(event.key===STORAGE_KEY || event.key===null) refreshFromStorage();
});
const sharing=setupSharing({
  current:()=>viewId?trip():null,all:()=>state.trips,commit,openModal,closeModal,esc,notify,formError,
  refresh:()=>enterJourney(state.active,true),newTrip:()=>tripModal(),
});
render();
sharing.start();
if ('serviceWorker' in navigator) {
  const cacheApp=()=>navigator.serviceWorker.register('./sw.js',{type:'module',updateViaCache:'none'}).catch(()=>{});
  cacheApp();
  window.addEventListener('online',cacheApp);
}
