import { tr, english, messageIn, chooseLanguage, translatedError, day, listSeparator, displayTitle, personCount } from './i18n.js';
import { BUILD_VERSION } from './version.js';
import * as entries from './entry.js';
import { CATEGORIES, validateState, total, signed, splitNames, uid, toCents, allocate, balances, settlementPlan, validDate } from './ledger.js';

import { hasLegacy, legacySnapshot, readBackup, exportBackup } from './storage.js';
import { nicknameKey, same } from './shared.js';
import * as cloud from './sync.js';
const {request,forgetAccount,readTrip,listTrips,directory,createTrip,saveTrip,changeTrip,invitePattern,verifySuggestion,restoreExpense}=cloud;
import * as migration from './migration.js';
const {restoreBackup}=migration;
const $ = selector => document.querySelector(selector);
const esc = text => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const paths = {
  bed:'<path d="M3 4v16m18 0v-8a3 3 0 0 0-3-3h-6v7M3 16h18"/><circle cx="7.5" cy="11" r="2.2"/>',
  car:'<path d="M3 16v-4l2-3 1.6-4h10.8L19 9l2 3v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM5 9h14M6 13h2m8 0h2M5 17v2m14-2v2"/>',
  coffee:'<path d="M4 3v6a3 3 0 0 0 6 0V3M7 3v18M19 21V3c-3 2-4 6-4 11h4"/>',
  ticket:'<path d="M3 5h18v4a3 3 0 0 0 0 6v4H3v-4a3 3 0 0 0 0-6ZM14 5v2m0 4v2m0 4v2"/>',
  ski:'<path d="M4 20 16 4q2-2 4-1 0 2-1 4L8 21ZM20 20 8 4Q6 2 4 3q0 2 1 4l11 14ZM6 17l4 1m8-1-4 1"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.75"/><path d="m16 16 5 5"/>',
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
const icon = (name,kind='icon') => `<svg class="${kind}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
const avatarColors = [['#deedff','#1b5aca'],['#ffebd4','#9d510c'],['#e4f6ed','#117451'],['#efe7ff','#6542aa'],['#ffdfeb','#ae375e'],['#dcf5f9','#147084']];
const emptyBook = () => ({version:1,active:null,trips:[]});
let state=emptyBook(), profile=null, pendingInvite=null, reviewingExit=null;
const pageSize=8;
let visibleCount=pageSize, knownIds=new Set(), missed=new Set(), indexedAt=-1, indexReady=false;
let page='overview', expenseDraft=null, toastTimer, viewId=null;
let intent={}, edited=false, focusAfterClose, returnToEditor, modalJourney=null;
let saving=false, loading=false, epoch=0, offline=!navigator.onLine, uncertain=false;
let refreshQueued=false, reviewedExpense=null, pageChange=0, verifyExitReturn=false;
let lastRead=0, nextWelcomeCheck=0;
let hasOld=false, screen='loading', message='';
const sessionChannel = typeof BroadcastChannel==='function' ? new BroadcastChannel('snowshare-session') : null;
const trip = () => state.trips.find(t => t.id === (viewId || state.active));
const person = id => trip().members.find(m => m.id === id);
// A participant may literally be named “我”. Keep that nickname distinct
// from the reader on receipts and in statements forwarded to other people.
const receiptName = (id,useEnglish=english) => {
  const name=person(id).name;
  const key=nicknameKey(name);
  if (useEnglish && ['me','i','you'].includes(key)) return messageIn(true,'昵称「{0}」',name);
  return key==='我'?messageIn(useEnglish,'昵称「我」'):name;
};
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Keep the original local day when retrying an uncertain write after midnight.
function recordedDay() { return intent.recordedDay ??= today(); }
const formats = new Map();
function money(cents, currency = trip().currency) {
  if(!formats.has(currency)) formats.set(currency,new Intl.NumberFormat(currency==='USD'?'en-US':'zh-CN',{
    style:'currency', currency, minimumFractionDigits:2, maximumFractionDigits:2,
  }));
  return formats.get(currency).format(cents / 100);
}
const shortDate = date => day(date,true);

function languageButton() {
  return `<button type="button" class="language" data-action="language" lang="${english?'zh-CN':'en'}">${english?'中文':'English'}</button>`;
}

function switchLanguage() {
  // Keep the return channel and the pending invitation in memory, even
  // when sign-in has already opened a second tab.
  const login=$('a[href^="/signin-with-chatgpt"]')?.getAttribute('href');
  const nickname=$('#register-name')?.value;
  const warning=$('#account-error:not([hidden])')?.textContent;
  const join=intent.redrawJoin;
  const undo=$('#removed-expense');
  const neighbor=undo?.nextElementSibling?.dataset.editExpense;
  clearTimeout(toastTimer);
  $('#toast').classList.remove('visible');
  $('#toast').textContent='';
  chooseLanguage();
  updatePageLanguage();
  if (screen!=='ready') {
    renderAccount(login);
    if (nickname!==undefined) $('#register-name').value=nickname;
    if (warning && $('#account-error')) {
      $('#account-error').textContent=translatedError(warning);
      $('#account-error').hidden=false;
    }
  } else {
    render();
    // Only this synchronous redraw preserves the original undo operation,
    // including any in-memory image and pending receipt from an earlier try.
    if (undo) {
      const next=neighbor && $('.expense-row[data-edit-expense="'+CSS.escape(neighbor)+'"]');
      if (next) next.before(undo);
      else $('#expenses-region, .balances')?.prepend(undo);
      undo.dispatchEvent(new Event('languagechange'));
    }
    if (join) join();
  }
  const control=$('#modal[open] .language') || $('#app .language');
  control?.focus({preventScroll:true});
}

function updatePageLanguage() {
  document.documentElement.lang=english?'en':'zh-CN';
  document.title=english?'SnowShare · Split ski trip expenses':'雪伴 SnowShare · 一起分账';
  const appTitle=$('meta[name="apple-mobile-web-app-title"]');
  if (appTitle) appTitle.content=tr('雪伴');
  const skip=$('.skip-link'), progress=$('#progress');
  if (skip) skip.textContent=tr('跳转到主要内容');
  if (progress) progress.textContent=tr('正在连接云端…');
  const description=$('meta[name="description"]');
  if (description) description.content=tr('和朋友一起滑雪、一起分账。登录雪伴，换个设备也能接着记账。');
}

function avatar(id, t = trip()) {
  const i = t.members.findIndex(m => m.id === id), m = t.members[i], [bg, fg] = avatarColors[Math.max(0, i) % avatarColors.length];
  return `<span class="avatar" style="--avatar-bg:${bg};--avatar-fg:${fg}" aria-hidden="true">${esc(m && Array.from(m.name)[0] || '?')}</span>`;
}
function notify(message) {
  $('#toast').textContent = message; $('#toast').classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3600);
}
// A retry must submit the exact original ticket, including its image token.
// Leave preview and scrolling available. Restore only controls locked here.
function lockPendingEntry() {
  const form=$('#modal[open] #expense-form');
  if (!form) return;
  for (const el of form.querySelectorAll('input,textarea,select,button:not(#view-photo,#photo-preview)')) {
    const property=el.matches('textarea,input:not([type=checkbox],[type=file],[type=radio])')?'readOnly':'disabled';
    if (intent.pending && !el[property]) {
      el.dataset.waiting=property;
      el[property]=true;
    } else if (!intent.pending && el.dataset.waiting) {
      el[property]=false;
      delete el.dataset.waiting;
    }
  }
  expenseDraft?.refreshPhoto?.();
}
// This request can no longer be verified. Keep the amount and shares
// available for inspection until the user chooses to close the dialog.
function endRetry() {
  intent.receiptExpired=true;
  $('#edit-warning').hidden=true;
  for (const el of document.querySelectorAll('#modal .modal-body :is(input, textarea, select, button)')) {
    if (el.matches('textarea,input:not([type=checkbox],[type=file])')) el.readOnly=true;
    else el.disabled=true;
  }
  const footer=$('#modal .modal-foot');
  if (footer) footer.innerHTML=`<button type="button" class="button primary" data-action="close-modal">${tr('关闭后核对')}</button>`;
}
function showFailure(err) {
  if (err.status===401) return;
  if (err.comparison) return compareRecord(err.comparison);
  if (err.status===404 && viewId && screen==='ready') {
    closeModal();
    removeJourney(viewId);
    notify(tr('这趟旅程已删除或不再共享'));
    return;
  }
  lockPendingEntry();
  if (intent.pending) {
    uncertain=true;
    paintConnection();
    const button=document.querySelector('.save-expense, #confirm-button, .modal-foot [type=submit]');
    if (err.receiptExpired && $('#modal').open) endRetry();
    else if (button) button.textContent=tr('核对并重试');
  }
  if ($('#modal').open) formError(err);
  else if ($('#account-error')) {
    $('#account-error').textContent=translatedError(err.message);
    $('#account-error').hidden=false;
  } else notify(translatedError(err.message));
}
async function work(action) {
  if (saving) return;
  saving=true;
  epoch++;
  document.body.setAttribute('aria-busy','true');
  const form=document.querySelector('#modal[open] form, #account-form');
  if (form) form.inert=true;
  // An installed 1.x shell can briefly serve HTML without the progress element.
  const progress=$('#progress');
  const delay=setTimeout(()=>{ if (progress) progress.hidden=false; },250);
  try { await action(); }
  catch(err) { showFailure(err); }
  finally {
    if(form?.isConnected)form.inert=false;
    saving=false;
    document.body.removeAttribute('aria-busy');
    clearTimeout(delay);
    if (progress) progress.hidden=true;
    if (!openPendingInvite() && screen==='ready' &&
        (refreshQueued || (!$('#modal').open && indexedAt!==epoch))) refresh();
  }
}
function applyTrip(t) {
  knownIds.add(t.id);
  missed.delete(t.id);
  const index=state.trips.findIndex(item=>item.id===t.id);
  if(index<0) state.trips.push(t);
  else state.trips[index]=t;
  state.active=t.id;
  uncertain=false;
  render();
}
async function updateTrip(mutator) {
  const current=trip(), next=structuredClone(current);
  mutator(next);
  const updated = await saveTrip(current,next,intent,true);
  reviewedExpense=null;
  applyTrip(updated);
  if (intent.reviewed) notify(tr('已核对云端，显示最新记录。没有重复提交。'));
  return !intent.reviewed;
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
  return `<span class="brand"><img src="./favicon.svg" width="34" height="34" alt="">${english?'SnowShare':'雪伴<span>SnowShare</span>'}</span>`;
}
function notices() {
  const warning=offline ? tr('已离线，保留此页并联网后再保存。') : uncertain ? tr('云端暂时无法核对，当前内容可能不是最新的。') : '';
  return '<div class="storage-warning" id="sync-warning" role="status" '+(warning?'':'hidden')+'>'+warning+'</div>';
}
function footer() {
  return `<footer><button data-action="backup">${icon('download')}${tr('数据备份')}</button><button data-action="account">${tr('我的账号')}</button>
    <span aria-label="${tr('应用构建版本')}">v${esc(BUILD_VERSION.label)}</span></footer>`;
}
function cloudStatus() {
  if (offline) return tr('已离线');
  if (uncertain || intent.pending) return tr('待核对');
  return tr('已存云端');
}
function journeyCard(t, index) {
  const amount=money(total(t),t.currency);
  const all=balances(t), net=all[t.me].net;
  const settled = !net && !Object.values(all).some(b=>b.net);
  const peers=state.trips.filter(other=>other.name===t.name);
  const who=t.members.filter(m=>m.id!==t.me).map(m=>m.name);
  const detail=peers.length>1
    ? '<small class="journey-detail">'+esc([day(t.start),...who.slice(0,3),who.length>3?tr('等'):''].filter(Boolean).join(' · '))+' · '+tr('第 {0} 趟',peers.indexOf(t)+1)+'</small>'
    : '';
  const status=!t.expenses.length && !t.transfers.length ? tr('暂无支出')
    : !net ? (settled?tr('全员已结清'):tr('我已结清')) : `${net>0?tr('我待收'):tr('我待付')} ${money(Math.abs(net),t.currency)}`;
  const tone=!net ? '' : net>0?'positive':'negative';
  return `<button class="journey" data-trip="${t.id}">
    <svg class="summit summit-${index%4}" viewBox="0 0 60 60" aria-hidden="true">
      <circle cx="42" cy="17" r="7" fill="#ffbd53"/>
      <path fill="currentColor" opacity=".5" d="M0 43 14 28 29 41 44 24 60 40V60H0Z"/>
      <path fill="currentColor" d="M0 47 25 12 51 46 60 42V60H0Z"/>
      <path fill="#fff" d="M15 26 25 12 36 26 28 23 25 28 22 23ZM0 47Q30 38 60 51V60H0Z"/>
    </svg>
    <span class="journey-about"><strong>${esc(t.name)}</strong>
      ${detail}<small>${personCount(t.members.length)} ${tr('· 总支出')} ${amount}</small>
      ${t.sync.shared?`<small class="journey-sync">${tr('共同记账')}</small>`:''}
    </span>
    <span class="journey-balance ${tone}">${status}</span>${icon('chevron')}
  </button>`;
}

function journeys() {
  const create=`<button class="button primary create" data-action="new-trip">${icon('plus')}${tr('新建旅程')}</button>`;
  const more=Math.max(0,knownIds.size-visibleCount);
  const list=!indexReady
    ? `<p role="status">${uncertain?tr('暂时无法读取旅程。'):tr('正在读取旅程…')}</p><button data-action="refresh-books" class="button">${tr('重新加载')}</button>`
    : knownIds.size ? `<header class="list-head">${alpineScene()}<h1>${tr('我的旅程')}</h1>${create}</header>
    ${missed.size?`<p class="storage-warning" role="status">${tr('{0} 趟旅程暂时无法更新。',missed.size)}<button class="text-button" data-action="refresh-books">${tr('重试')}</button></p>`:''}
    <div class="journey-list">${[...state.trips].reverse().map(journeyCard).join('')}
    ${more?'<button class="button" data-action="older-trips">'+tr('显示更早的旅程（还有 {0} 趟）',more)+'</button>':''}</div>`
    : `<div class="new-book">${alpineScene()}
        <div class="welcome-body"><h1>${tr('我的旅程')}</h1>
          <p class="hint">${tr('朋友已建好旅程？请用这个浏览器打开朋友发来的邀请。')}</p>${create}</div>
      </div>`;
  return `<main id="main" class="home${state.trips.length?'':' first-trip'}">
    <header class="account-bar">${brand()}${languageButton()}<button data-action="account" class="profile-button" aria-label="${tr('我的账号，')}${esc(profile.nickname)}">
      <span aria-hidden="true" class="profile-badge">${esc(Array.from(profile.nickname)[0])}</span><span>${esc(profile.nickname)}</span></button></header>
    ${notices()}
    ${inviteHint?`<p class="storage-warning" role="status">${tr('请在同一浏览器里重新打开朋友发来的邀请链接，选择你的名字。')}</p>`:''}
    ${hasOld?`<aside class="legacy">${tr('发现旧版账本')}<button class="text-button" data-action="migrate">${tr('迁移到云端')}</button></aside>`:''}
    <section id="journeys">${list}</section>
    ${footer()}</main>`;
}

function ledgerHeader(t) {
  const names=[person(t.me),...t.members.filter(m=>m.id!==t.me)].map(m=>`<span class="member-tag">${esc(m.name)}${m.id===t.me?tr('（我）'):''}</span>`).join('');
  return `<header class="bar">
      <button class="ledger-switch" data-action="books">${icon('chevron')}${tr('我的旅程')}</button>
      ${languageButton()}
      <button class="button invite" data-action="share">${icon('invite')}${t.sync.owner?tr('邀请'):tr('共享')}</button>
    </header>
    ${notices()}
    <section class="hero">
      <div class="hero-main">
        <button class="book-title" data-action="edit-trip" aria-label="${tr('编辑旅程名称，')}${esc(t.name)}"><span>${esc(t.name)}</span>${icon('edit')}</button>
        ${t.sync?`<span class="sync" role="status"><span data-sync-state>${cloudStatus()}</span></span>`:''}
      </div>
      <button class="member-link" data-action="manage-members" aria-label="${tr('管理成员，{0}，我是{1}',personCount(t.members.length),esc(person(t.me).name))}">
        <span class="member-tags">${names}</span>
        <span class="more-members"><span>${tr('共 {0}',personCount(t.members.length))}</span>${icon('plus')}</span>
      </button>
    </section>`;
}

// Same-day lodging and its credits may share a title, price and payer.
// Show the roster difference only where it helps identify the receipt.
function splitHints(t) {
  const groups=new Map(),hints=new Map();
  for (const e of t.expenses) {
    const refund=e.kind==='refund';
    // Same receipt label and amount can describe two different cars.
    // A passenger on just one still needs to know which car was the other.
    const share=refund ? e.shares[t.me] : null;
    const key=JSON.stringify([e.date,refund,e.title,e.payer,e.amount,Object.keys(e.shares).length,share]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(e);
  }
  function describe(rows,truncated) {
    const count=new Map();
    for(const row of rows)for(const id of Object.keys(row.shares))count.set(id,(count.get(id)||0)+1);
    if(count.size===Object.keys(rows[0].shares).length)return;
    for(const row of rows){
      const names=t.members.filter(m=>Object.hasOwn(row.shares,m.id));
      // Prefer less common names before truncating a long list.
      const short=names.length<=3;
      const side=short?names:names.filter(m=>count.get(m.id)<rows.length)
        .sort((a,b)=>count.get(a.id)-count.get(b.id));
      const list=side.slice(0,3).map(m=>receiptName(m.id)).join(listSeparator());
      const label=short?(row.kind==='refund'?tr('抵扣人 '):tr('分摊人 ')):tr('其中有 ');
      hints.set(row.id,label+list+(side.length>3?tr(' 等'):''));
      if(truncated && side.length>3){
        if(!truncated.has(list))truncated.set(list,[]);
        truncated.get(list).push(row);
      }
    }
  }
  for(const rows of groups.values()){
    if(rows.length<2)continue;
    const truncated=new Map();
    describe(rows,truncated);
    // If the three visible names tie, compare just those rosters once.
    for(const tied of truncated.values())if(tied.length>1)describe(tied);
  }
  return hints;
}

function expenseMark(row) {
  const category=CATEGORIES[row.category];
  if (row.kind==='refund' || row.category==='other' || !category) return avatar(row.payer);
  return `<span class="category-mark" title="${tr(category.name)}" style="--category:${category.color}">
    ${icon(category.icon,'category-icon')}<span class="sr-only">${tr('分类')} ${tr(category.name)}</span>
  </span>`;
}

function expenses(t) {
  const hints=splitHints(t);
  const mine = balances(t)[t.me];
  const dateToday = today();
  const rows = [...t.expenses].reverse().sort((a,b)=>b.date.localeCompare(a.date));
  let last;
  const list = rows.map(e=>{
    const payer = person(e.payer);
    const who = payer.id === t.me ? tr('我') : esc(receiptName(payer.id));
    const n = Object.keys(e.shares).length;
    const splitLabel = e.mode==='equal' ? tr('{0} 人平分',n) : tr('{0} 人分摊',n);
    const named = e.title!=='支出';
    const summary = e.kind==='refund' ? tr('{0}收到了退款',who) : tr('由{0}支付',who);
    const personal = Object.hasOwn(e.shares,t.me) ? (e.kind==='refund'?tr('我抵扣 '):tr('我摊 '))+money(e.shares[t.me]) : tr('我未参与');
    const split = n===1 && e.mode==='equal' && t.members.length>1 && Object.hasOwn(e.shares,t.me) ? tr('仅你分摊 · 可修改') : n<t.members.length || e.mode!=='equal' ? `${personCount(n)} · ${personal}` : splitLabel;
    const date = last===e.date ? '' : `<h3 class="day">${e.date===dateToday?tr('今天'):(e.date.slice(0,4)===dateToday.slice(0,4)?shortDate(e.date):english?day(e.date):e.date.replaceAll('-','.'))}</h3>`;
    last=e.date;
    const marked=reviewedExpense?.row.id===e.id;
    return `${date}<button class="expense-row" data-edit-expense="${e.id}"${marked?' data-reconciled="true"':''}>
      ${expenseMark(e)}
      <span class="txn-title">${marked?`<small class="receipt-tag">${tr('本次核对')}</small>`:''}<strong>${named?esc(displayTitle(e,t)):summary}</strong>
        <small>${named?summary+' · ':''}${split}${e.photo?tr(' · 有小票'):''}</small>${hints.has(e.id)?'<small class="receipt-people">'+esc(hints.get(e.id))+'</small>':''}</span>
      <strong class="value">${money(signed(e))}</strong>${icon('chevron')}
      <span class="sr-only">${english?day(e.date):tr('{0}年{1}',e.date.slice(0,4),shortDate(e.date))}</span>
    </button>`;
  }).join('');
  return `<section id="expenses-region" aria-label="${tr('支出明细')}">
    ${rows.length ? `<div class="totals"><span>${tr('总支出')} <strong>${money(total(t))}</strong></span>
      <button data-bill="${t.me}">${tr('我的分摊')} <strong>${money(mine.owed)}</strong></button></div>${list}`
      : `<div class="empty">${icon('receipt')}<h2>${tr('还没有支出')}</h2><p>${t.members.length===1?`${tr('现在记账只算你。')}<br>${tr('要和朋友平分，先点姓名旁的 ＋ 添加同行人。')}`:tr('记下第一笔，默认大家平分。')}</p></div>`}
  </section>`;
}

function settlements(t) {
  const net = balances(t);
  const plan = settlementPlan(t).map((item,i)=>({...item,index:i}));
  const mine=net[t.me].net;
  const personal=mine?(mine>0?tr('你待收 '):tr('你待付 '))+money(Math.abs(mine)):tr('你已结清');
  const remaining=money(plan.reduce((sum,p)=>sum+p.amount,0));
  const involvesMe = p=>p.from===t.me || p.to===t.me;
  plan.sort((a,b)=>Number(involvesMe(b))-Number(involvesMe(a)));
  const name = id=>id===t.me?tr('我'):esc(receiptName(id));
  const payments = plan.map(p=>`<div class="payment">
    <span class="parties"><b>${name(p.from)}</b><span class="sr-only">${tr('支付给')}</span>${icon('arrow')}<b>${name(p.to)}</b></span>
    <span class="value">${money(p.amount)}</span>
    <button class="pill" aria-label="${tr('记录 {0} 支付给 {1} {2}',name(p.from),name(p.to),money(p.amount))}" data-settle="${p.index}">${tr('记转账')}</button>
  </div>`).join('');
  const members = t.members.map(m=>{
    const b = net[m.id].net;
    return `<button class="balance-row" data-bill="${m.id}">${avatar(m.id)}
      <span class="person-name">${esc(m.name)}${t.me===m.id?tr('（我）'):''}</span>
      <span class="value ${b>0?'positive':b<0?'negative':''}">${b ? `${b>0?tr('待收'):tr('待付')} ${money(Math.abs(b))}`:tr('已结清')}</span>${icon('chevron')}</button>`;
  }).join('');
  const records = [...t.transfers].reverse().map(p=>`<div class="payment history">
    <div class="txn-title"><strong>${name(p.from)} → ${name(p.to)}</strong><small>${shortDate(p.date)}</small></div>
    <span class="value">${money(p.amount)}</span><button class="text-button" aria-label="${tr('撤销 {0} {1} 支付给 {2} {3} 的记录',day(p.date),name(p.from),name(p.to),money(p.amount))}" data-undo-transfer="${p.id}">${tr('撤销')}</button></div>`).join('');
  return `<section class="balances" aria-label="${tr('余额')}">
    <div class="section-header"><h2>${tr('谁转给谁')}</h2>${plan.length?`<button class="text-button" data-action="copy-settlement">${tr('复制清单')}</button>`:''}</div>
    ${plan.length?`<p class="settlement-summary"><strong>${personal}</strong><span>${tr('全团还需转')} ${remaining}</span></p>`:''}
    ${payments || `<div class="settled">${icon('check')} ${tr('全员已结清')}</div>`}
    <div class="section-header"><h2>${tr('每人余额')}</h2></div>${members}
    <div class="section-header"><h2>${tr('转账记录')}</h2><button class="text-button" data-action="transfer">${tr('补记转账')}</button></div>
    ${records || `<p class="hint">${tr('还没有转账记录。')}</p>`}</section>`;
}

// Search stays on this screen. Match money in whole cents and leave the
// trip totals, source records and settlement calculation untouched.
function setupFind(t,prior) {
  const button=$('#find-expenses'),panel=$('#find-controls'),input=$('#expense-query');
  const count=$('#expense-matches');
  // A language toggle must not turn an active "refund 18" query into
  // a search for a purchase named "Refund". Reinterpret only on input.
  input.dataset.queryLanguage=prior?.lang || (english?'en':'zh');
  const data=new Map(t.expenses.map(e=>[e.id,e]));
  const rows=[...document.querySelectorAll('.expense-row')];
  let day;
  const entries=rows.map(row=>{
    if(row.previousElementSibling?.classList.contains('day')) day=row.previousElementSibling;
    const e=data.get(row.dataset.editExpense);
    return {row,day,e,title:nicknameKey(e.title)};
  });
  function filter() {
    const useEnglish=input.dataset.queryLanguage==='en';
    const members=new Map(t.members.map(m=>[m.id,nicknameKey(receiptName(m.id,useEnglish))]));
    const names=new Set(members.values());
    const query=nicknameKey(input.value).replace(/([$¥€])\s+/g,'$1');
    const words=query?query.split(' '):[];
    const refundWord=word=>word==='退款' || (useEnglish && word==='refund' && !names.has(word));
    const selfWord=word=>word==='我' || (useEnglish && ['me','you'].includes(word));
    const credit=words.some(refundWord);
    const checks=[],text=[];
    for (const word of words) {
      if (refundWord(word)) {checks.push(e=>e.kind==='refund');continue;}
      // Accept formatted prices only when looking up a receipt. Input on
      // the expense form still requires an unambiguous decimal amount.
      let price=word.replace(/^-?(?:ca\$|[$¥€])?/,'');
      if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(price)) price=price.replaceAll(',','');
      if (!/^(?:\d+|\d*[.,]\d{1,2})$/.test(price)) {text.push(word);continue;}
      let value;
      try {value=toCents(price,Number.MAX_SAFE_INTEGER);}
      catch {value=null;}
      const refund=credit || word.startsWith('-');
      checks.push(e=>e.amount===value && (e.kind==='refund')===refund);
    }
    const name=text.join(' ');
    if (names.has(name)) checks.push(e=>members.get(e.payer)===name);
    else for (const word of text) {
      if (selfWord(word)) checks.push(e=>e.payer===t.me);
      else if (names.has(word)) checks.push(e=>members.get(e.payer)===word);
      else checks.push((e,title)=>members.get(e.payer).includes(word) || title.includes(word));
    }
    const exactTitle=text.length && !names.has(name) && !text.some(selfWord) && !credit;
    const days=new Map();
    // WebKit otherwise reflows a long ledger for each changed row. Keep the
    // input in place and batch visibility updates on the detached list.
    const section=$('#expenses-region'), parent=section.parentNode;
    let n=0;
    if (rows.length>=200) section.remove();
    try {
      for (const {row,day,e,title} of entries) {
        const visible=!!(exactTitle && query===title) || checks.every(test=>test(e,title));
        if (row.hidden===visible) row.hidden=!visible;
        if (visible) n++;
        days.set(day,days.get(day) || visible);
      }
      for (const [heading,any] of days) if (heading.hidden===any) heading.hidden=!any;
    } finally {
      if (!section.parentNode) parent.append(section);
    }
    count.textContent=!query?tr('试试「小林 18」查付款人和整笔金额'):
      n?tr('找到 {0} / {1} 笔，合计仍为全程金额',n,rows.length):tr('没有找到这笔支出，试试其他金额或名字。');
  }
  function show(open) {
    panel.hidden=!open;
    button.setAttribute('aria-expanded',String(open));
    button.setAttribute('aria-label',open?tr('关闭查找'):tr('查找支出'));
    button.innerHTML=icon(open?'close':'search');
    if (!open) input.value='';
    filter();
  }
  button.onclick=()=>{
    show(panel.hidden);
    if (panel.hidden && rows.length<16) {
      button.remove();panel.remove();
      $('[data-page=overview]').focus();
    } else (panel.hidden?button:input).focus();
  };
  input.oninput=()=>{input.dataset.queryLanguage=english?'en':'zh';filter();};
  input.onfocus=()=>{
    if (window.innerHeight<=560) panel.scrollIntoView({block:'start',behavior:'instant'});
  };
  input.onkeydown=event=>{
    if (event.isComposing) return;
    if (event.key==='Escape') {event.preventDefault();button.click();}
    if (event.key==='Enter') {
      event.preventDefault();
      const match=input.value.trim() && rows.find(row=>!row.hidden);
      if (match) match.focus();
      else input.blur();
    }
  };
  if (prior) {
    input.value=prior.text;
    show(true);
    if (prior.cursor) {
      input.focus({preventScroll:true});
      input.setSelectionRange(...prior.cursor);
    }
  }
}

function render(resetFind=false) {
  // Keep the check visible across unrelated live additions, on this screen only.
  const t=trip();
  if (reviewedExpense && (screen!=='ready' || page!=='overview' || !viewId ||
      reviewedExpense.book!==viewId || reviewedExpense.me!==t?.me ||
      !same(reviewedExpense.row,t.expenses.find(e=>e.id===reviewedExpense.row.id)))) reviewedExpense=null;
  if (screen!=='ready') { renderAccount(); return; }
  if (verifyExitReturn) {
    $('#app').innerHTML=`<main id="main" class="home auth">${brand()}${languageButton()}
      <section class="new-book welcome-body"><p role="status">${tr('联网核对当前账号后即可查看旅程。')}</p>
      <button class="button primary" data-action="refresh-books">${tr('重新核对')}</button></section></main>`;
    return;
  }
  if (!viewId || !t) {
    viewId=null;
    reviewingExit=null;
    $('#app').innerHTML=journeys();
    return;
  }
  const costs = page==='overview';
  const key=t.id+'/'+t.me;
  const old=costs && !resetFind && $('#find-controls:not([hidden]) #expense-query');
  const prior=old && old.dataset.owner===key && {
    text:old.value,lang:old.dataset.queryLanguage,cursor:document.activeElement===old?[old.selectionStart,old.selectionEnd]:null,
  };
  const find=costs && (t.expenses.length>=16 || !!prior);
  $('#app').innerHTML=`<main id="main" class="ledger">
    ${ledgerHeader(t)}
    ${reviewingExit===t.id?`<aside class="exit-guide">${exitPath(t)} <button class="text-button" data-action="delete-account">${tr('返回清单')}</button></aside>`:''}
    <div class="sheet">
      <nav class="tabs" aria-label="${tr('账本')}">
        <button aria-pressed="${costs}" data-page="overview">${tr('支出')}</button>
        <button aria-pressed="${!costs}" data-page="settlements">${tr('余额')}</button>
        ${find?`<button class="icon-button" id="find-expenses" aria-label="${tr('查找支出')}" aria-expanded="false" aria-controls="find-controls">${icon('search')}</button>`:''}
        <div class="add-zone"><button class="button primary add" data-action="add-expense">${icon('plus')}${tr('记一笔')}</button></div>
      </nav>
      ${find?`<div id="find-controls" role="search" hidden>
        <input id="expense-query" type="search" data-owner="${key}" autocomplete="off" spellcheck="false"
          aria-label="${tr('查找金额、付款人或支出名称')}" placeholder="${tr('金额、付款人或名称')}" enterkeyhint="search">
        <small role="status" id="expense-matches"></small>
      </div>`:''}
      ${costs ? expenses(t) : settlements(t)}
    </div>
    ${footer()}
  </main>`;
  if (find) setupFind(t,prior);
}
function setPage(next) {
  page=next;
  render(true);
  window.scrollTo({top:0,behavior:'instant'});
}

function openModal(title, subtitle, body, footer = '', journey=viewId, back='') {
  intent.detail?.hidePhoto?.();
  dismissRestore();
  expenseDraft?.hidePhoto?.();
  modalJourney=journey;
  intent={};
  edited=false;
  const modal = $('#modal');
  if (!modal.open) {
    const origin=document.activeElement?.closest('#app button');
    const attr=origin?.getAttributeNames().find(k=>k.startsWith('data-'));
    focusAfterClose=attr?{selector:'['+attr+'="'+CSS.escape(origin.getAttribute(attr))+'"]'}:null;
    if (attr==='data-edit-expense' && origin.classList.contains('expense-row')) {
      const visible=[...document.querySelectorAll('.expense-row:not([hidden])')];
      const index=visible.indexOf(origin);
      if (index!==-1) focusAfterClose.nearby=[visible[index+1],visible[index-1]]
        .filter(Boolean).map(el=>'[data-edit-expense="'+CSS.escape(el.dataset.editExpense)+'"]');
    }
  }
  const controls=back
    ? `<button class="icon-button detail-back" data-action="close-modal" aria-label="${back}">${icon('chevron')}</button>
       <h2 id="modal-title">${title}</h2><button type="button" class="text-button" id="edit-expense">${tr('编辑')}</button>`
    : `<div><h2 id="modal-title">${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ''}</div><button class="icon-button" data-action="close-modal" aria-label="${tr('关闭弹窗')}">${icon('close')}</button>`;
  modal.innerHTML = `<div class="modal-head">${controls}</div><div class="modal-body"><div class="storage-warning" id="edit-warning" hidden role="status">${tr('旅程已更新，请核对最新内容。')}</div><div id="form-error" class="error-message" role="alert"></div>${body}</div>${footer ? `<div class="modal-foot">${footer}</div>` : ''}`;
  for (const form of modal.querySelectorAll('form')) form.autocomplete='off';
  if (!modal.open) modal.showModal();
  else modal.querySelector('.modal-head button').focus({preventScroll:true});
  modal.scrollTop=0;
}
function dismissModal() {
  if (!canDiscard()) return;
  const detail=intent.detail;
  if (detail?.from && !detail.paused && trip()?.me===detail.viewer && person(detail.from.id)) {
    personalBill(detail.from.id);
    const target=$('#modal .bill-expense[data-edit-expense="'+CSS.escape(detail.id)+'"]');
    $('#modal .modal-body').scrollTop=detail.from.top;
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'nearest',behavior:'instant'});
    return;
  }
  if (returnToEditor && !intent.pending) {
    const {restore}=returnToEditor;
    returnToEditor=null;
    restore();
    return;
  }
  closeModal();
}
function closeModal() { intent.detail?.hidePhoto?.(); expenseDraft?.hidePhoto?.(); modalJourney=null; returnToEditor=null; $('#modal').close(); expenseDraft=null; edited=false; intent={}; }
function canDiscard() {
  if (saving) return false;
  if (intent.receiptExpired) return window.confirm(tr('关闭会清空这次输入，不会重新提交。要关闭并核对最新账目吗？'));
  if (intent.pending) return window.confirm(tr('保存结果待核对。仍要关闭吗？请先查看最新记录再补记。'));
  return !edited || window.confirm(tr('关闭会丢失未保存的输入。确定放弃吗？'));
}
$('#modal').addEventListener('input',event=>{
  if (event.target.closest('#expense-form, #transfer-amount, #paid-by, #paid-to, #trip-form')) edited=true;
});
window.addEventListener('beforeunload',event=>{
  if (!edited && !returnToEditor?.dirty && !intent.pending) return;
  event.preventDefault();
  event.returnValue=true;
});
function formError(error) { const el=$('#form-error'); if (el && $('#modal').open) { el.textContent=translatedError(error.message || error); el.toggleAttribute('data-roster',!!error.roster); el.toggleAttribute('data-photo',!!error.photoRetry); el.classList.add('visible'); el.scrollIntoView({block:'nearest',behavior:'smooth'}); } else notify(translatedError(error.message || error)); }

function hasOtherCredits(t,row) {
  return row?.refundOf && t.expenses.some(e=>e.refundOf===row.refundOf && e.id!==row.id);
}

function applyCorrection(t,correction) {
  if (!correction) return;
  for (const row of t.expenses) {
    const change=correction.changes.get(row.id);
    if (change) row.shares=change.after;
  }
}

// Show only the saved shares. The person who paid may have no share, and
// equal display amounts cannot recover the rounding order of an old receipt.
function expenseDetail(id,from=null,notice='') {
  const t=trip(), row=t?.expenses.find(e=>e.id===id);
  if (!row) return notify(tr('这笔记录已删除，请核对当前旅程。'));
  const refund=row.kind==='refund', source=refund && t.expenses.find(e=>e.id===row.refundOf);
  const category=!refund && row.category!=='other' ? expenseMark(row) : '';
  const involved=member=>Object.hasOwn(row.shares,member);
  const priority=m=>m.id===t.me ? 0 : m.id===from?.id ? 1 : 2;
  const members=t.members.filter(m=>involved(m.id)).sort((a,b)=>priority(a)-priority(b));
  const split=refund?tr('抵扣'):row.mode==='equal'?tr('平分'):tr('分摊');
  const mine=involved(t.me)?'':row.payer===t.me?(refund?tr('我仅代收'):tr('我仅垫付')):(refund?tr('我未参与抵扣'):tr('我未参与分摊'));
  const label=member=>esc(receiptName(member))+(member===t.me?tr('（我）'):'');
  const lines=members.map(({id})=>`<li${id===t.me?' class="detail-mine"':''}>
    ${avatar(id)}<span>${label(id)}</span><strong>${money(row.shares[id])}</strong></li>`).join('');
  const payer=refund?tr('收到退款'):tr('垫付');
  openModal(refund?tr('退款详情'):tr('支出详情'),'',`
    <div id="expense-detail">
      <div class="detail-main">${category}<h3>${esc(displayTitle(row,t))}</h3>
        <strong>${money(signed(row))}</strong></div>
      <p class="detail-by"><time datetime="${row.date}">${day(row.date)}</time> · ${tr('{0}{1}',label(row.payer),payer)}</p>
      ${source?`<p class="detail-original">${tr('原单 ·')} ${day(source.date)} · ${esc(displayTitle(source))} <span class="whole-amount">${money(source.amount)}</span></p>`:''}
      <div class="detail-split"><h3>${tr('{0} 人{1}',members.length,split)}</h3>${mine?`<span>${mine}</span>`:''}</div>
      <ul>${lines}</ul>
      ${row.note.trim()?`<div class="detail-note"><h3>${tr('备注')}</h3><p>${esc(row.note)}</p></div>`:''}
      ${row.photo?`<button id="detail-photo" class="text-button" aria-controls="detail-image" aria-expanded="false">${tr('查看小票')}</button>
        <img id="detail-image" alt="${tr('这笔账的小票')}" hidden>`:''}
    </div>`,'',t.id,from?tr('返回个人账单'):tr('返回支出列表'));
  const detail=intent.detail={id,from,viewer:t.me,owner:profile};
  if (row.photo) wireDetailPhoto(detail,t,row);
  const edit=$('#edit-expense');
  edit.onclick=async()=>{
    if (saving || detail.paused || intent.detail!==detail) return;
    edit.disabled=true;
    const current=trip();
    try {
      // A delayed edit must never reopen a dismissed detail or turn a
      // deleted expense into a new one. Leave Back available during this read.
      const fresh=await liveSnapshot(()=>readTrip(current.id));
      if (intent.detail!==detail || detail.paused || trip()?.id!==t.id) return;
      if (fresh.sync.revision>trip().sync.revision) {
        epoch++;
        applyTrip(fresh);
        reconcileDetail(current,detail);
      }
      if (intent.detail===detail && fresh.sync.revision===trip().sync.revision) expenseModal(id);
    } catch(err) {
      if (err.status===404) return revokedDetail(detail,current,err);
      if (intent.detail===detail && !detail.paused) showFailure(err);
    } finally {
      if (edit.isConnected) edit.disabled=false;
    }
  };
  if (notice) detailNotice(notice);
  if (uncertain || offline) {
    detail.checking=true;
    detailNotice(tr('暂时无法核对最新账目。'));
    refresh();
  }
}

// Closing the detail invalidates its content, not an authoritative denial
// for the same account and unchanged snapshot. A new membership has a
// different snapshot even when it restores the same trip and nickname.
function revokedDetail(detail,base,err) {
  if (profile!==detail.owner || viewId!==base.id || trip()!==base) return;
  epoch++;
  if ($('#modal').open && modalJourney!==base.id) {
    // The visible dialog belongs to another invitation. Do not dismiss it
    // or navigate history just because the underlying trip disappeared.
    discardJourney(base.id);
    viewId=null;
    render();
    notify(tr('原旅程已删除或不再共享'));
    return;
  }
  showFailure(err);
}

function detailNotice(text) {
  const warning=$('#edit-warning');
  warning.textContent=text;
  warning.hidden=false;
}

// A preview has no draft to protect. Unlike a live editor, follow the current
// directory snapshot and require another explicit Edit if the receipt changed.
function reconcileDetail(before,detail) {
  const t=trip(), find=book=>book?.expenses.find(e=>e.id===detail.id);
  const row=find(t), previous=find(before);
  if (!row || t.me!==detail.viewer) {
    closeModal();
    notify(!row?tr('这笔记录已删除。'):tr('旅程中的身份已变更，请重新核对。'));
    return;
  }
  const source=(t,e)=>e?.refundOf && t.expenses.find(r=>r.id===e.refundOf);
  const changed=!same(row,previous) || !same(source(t,row),source(before,previous)) ||
    !same(t.members,before.members) || t.currency!==before.currency;
  if (changed || detail.paused) {
    expenseDetail(detail.id,detail.from,changed?tr('这笔账有更新，请核对最新内容。'):'');
  } else if (detail.checking) {
    detail.checking=false;
    $('#edit-warning').hidden=true;
  }
}

function pauseDetail() {
  const detail=intent.detail;
  if (!detail) return;
  detail.paused=true;
  detail.hidePhoto?.();
  $('#expense-detail').replaceChildren();
  $('#edit-expense').hidden=true;
  detailNotice(tr('请联网核对当前旅程。'));
}

function wireDetailPhoto(detail,t,row) {
  const button=$('#detail-photo'),img=$('#detail-image');
  let generation=0, url;
  detail.hidePhoto=()=>{
    generation++;
    if (url) URL.revokeObjectURL(url);
    url=null;
    img.hidden=true;
    img.removeAttribute('src');
    button.setAttribute('aria-expanded','false');
    button.textContent=tr('查看小票');
  };
  button.onclick=async()=>{
    if (detail.paused || intent.detail!==detail) return;
    if (button.getAttribute('aria-expanded')==='true') return detail.hidePhoto();
    const turn=++generation, current=trip();
    button.textContent=tr('取消查看');
    button.setAttribute('aria-expanded','true');
    $('#form-error').classList.remove('visible');
    try {
      const blob=await liveSnapshot(()=>cloud.readPhoto(t.id,row));
      if (intent.detail!==detail || generation!==turn) return;
      url=URL.createObjectURL(blob);
      img.src=url;
      img.hidden=false;
      button.textContent=tr('收起小票');
      img.scrollIntoView({block:'nearest'});
    } catch(err) {
      if (err.status===404) return revokedDetail(detail,current,err);
      if (intent.detail===detail && turn===generation) {
        detail.hidePhoto();
        formError(err);
        if (err.status===410) refresh();
      }
    }
  };
}

function expenseModal(id,refundOf) {
  const t=trip(), existing=t.expenses.find(e=>e.id===id);
  if (id && !existing) return notify(tr('这笔记录已删除，请核对当前旅程。'));
  const sourceId=refundOf || existing?.refundOf;
  const source=sourceId && t.expenses.find(e=>e.id===sourceId);
  if (sourceId && (!source || !entries.openRefund)) return notify(tr('请刷新旅程后再记退款。'));
  const open=source ? entries.openRefund : entries.openEntry;
  expenseDraft=open({
    t, existing, source, openModal, esc, avatar, money, receiptName, today:recordedDay,
    readPhoto:cloud.readPhoto && (()=>cloud.readPhoto(t.id,existing)),
    onLost(err) {
      if (viewId===t.id && modalJourney===t.id) {
        epoch++;
        showFailure(err);
      }
    },
    refundCorrection:cloud.refundCorrection,
    onRefund() {
      if (saving) return;
      if (intent.pending || edited) return formError(tr('请先保存或核对原支出，再记退款。'));
      expenseModal(null,id);
    },
    async onSave(expense,correction,attachment) {
      intent.attachment=attachment;
      // An older editor cannot preview a change to a related receipt.
      if (existing && existing.amount!==expense.amount && hasOtherCredits(t,existing) &&
          (!cloud.refundCorrection || correction===undefined)) {
        throw new Error(tr('页面刚更新，请刷新旅程后核对原单，再修改退款。'));
      }
      intent.adjustCredits=!!correction;
      if (source && (expense.kind!=='refund' || expense.refundOf!==source.id || expense.id===source.id)) {
        throw new Error(tr('未能核对原单，未记入退款。请刷新旅程。'));
      }
      // Older forms do not have the expense labels for a prior comparison.
      intent.checkProxy=!existing && !source;
      const checking=!!intent.pending || !!intent.comparison?.priorCount;
      await updateTrip(current=>{
        const index=current.expenses.findIndex(e=>e.id===expense.id);
        if(index<0) current.expenses.push(expense);
        else current.expenses[index]=expense;
        applyCorrection(current,correction);
      });
      const kept=intent.comparison && !intent.comparison.keep;
      const multiple=kept && intent.checkProxy && intent.comparison.priorCount>1 ? intent.comparison.priorCount : 0;
      const reference=kept?intent.comparison.row.id:expense.id;
      const present=checking && !multiple && trip().expenses.find(e=>e.id===reference);
      if (present) reviewedExpense={book:viewId,me:trip().me,row:present};
      const ignoredExtras=kept && (attachment?.blob || expense.note);
      const saved=trip().expenses.find(e=>e.id===expense.id);
      const changedPhoto=!kept && (expense.photo || attachment?.remove) && saved?.photo!==expense.photo;
      closeModal();
      if (ignoredExtras) notify(tr('只保留已有记录。本次备注和小票未添加。'));
      else if (changedPhoto && saved) notify(tr('账目已更新，请重新打开这笔账核对小票。'));
      if (!existing || present) setPage('overview');
      else if (!checking && $('.expense-row[data-edit-expense="'+CSS.escape(reference)+'"]')?.hidden) {
        notify(tr('已保存，修改后不再符合查找条件。'));
      }
      if (checking) {
        // Confirmation protects the whole set. It cannot identify one ticket.
        if (multiple) return notify(tr('已保留原来的 {0} 笔，没有新增。',multiple));
        if(!present) {
          notify(tr('已核对，这笔记录已不存在。没有重新记入。'));
          return;
        }
        const button=$('.expense-row[data-edit-expense="'+CSS.escape(reference)+'"]');
        button?.scrollIntoView({block:'nearest'});
      }
    },
  });
}

// Only navigation depth is written to browser history, never ledger or invite data.
function enterJourney(id,replace=false) {
  if (!replace && !viewId) history.pushState({inside:true},'',location.pathname);
  state.active=viewId=id;
  uncertain=missed.has(id);
  setPage('overview');
  pageChange++;
  refresh();
  checkFirstEntries();
}

// Both opening an invitation and sending one can start the first exchange.
// These optional reads never queue or accelerate ordinary idle polling.
function checkFirstEntries() {
  const visit=pageChange, id=viewId, start=performance.now();
  if (!id || !trip()?.sync?.shared || start<nextWelcomeCheck) return;
  nextWelcomeCheck=start+30000;
  for (const delay of [2500,5500]) setTimeout(()=>{
    const now=performance.now();
    if (visit!==pageChange || viewId!==id || !trip()?.sync?.shared ||
        now-start>delay+1000 || now-lastRead<1000 ||
        saving || loading || $('#modal').open) return;
    refresh();
  },delay);
}
function books() {
  reviewingExit=null;
  if (history.state?.inside) history.back();
  viewId=null;
  setPage('overview');
  refresh();
}
window.addEventListener('popstate',()=>{
  if (/^#join(?:=|$)/.test(location.hash)) return;
  if (saving) return;
  if ($('#modal').open) {
    if (viewId && !history.state?.inside) history.pushState({inside:true},'',location.pathname);
    dismissModal();
    return;
  }
  viewId=null;
  setPage('overview');
  refresh();
});

function nameForm() {
  const nickname=profile.nickname;
  return `<form id="trip-form" autocomplete="off">
    <div class="field">
      <label for="trip-name">${tr('旅程名称')}</label>
      <input id="trip-name" maxlength="80" placeholder="${tr('例如 Lake Tahoe 跨年')}" enterkeyhint="next" required>
    </div>
    <div class="field">
      <label for="my-name">${tr('我的昵称')}</label>
      <input id="my-name" maxlength="24" enterkeyhint="next" placeholder="${tr('朋友怎么称呼你？')}" value="${esc(nickname)}" required>
    </div>
    <div class="field">
      <label for="trip-members">${tr('同行朋友')}<span class="optional">${tr('（选填）')}</span></label>
      <div class="names-box">
        <div id="tokens"></div>
        <div class="name-line">
          <input id="trip-members" maxlength="1300" enterkeyhint="next" placeholder="${tr('输入或粘贴朋友的名字')}">
          <button class="icon-button" type="button" id="add-name" aria-label="${tr('添加名字')}">${icon('plus')}</button>
        </div>
      </div>
      <small>${tr('回车或逗号分隔，也可以稍后发链接让朋友加入。')}</small>
    </div>
  </form>`;
}

const splitNamesInput = text => text.split(/[\n\r,，、;；\t]+/).map(n=>n.trim()).filter(Boolean);
function setupNames() {
  const input = $('#trip-members'), tokens=$('#tokens'), add=$('#add-name');
  // The keyboard can shrink an already focused form. Wrapped names can
  // also push the same input below the scrollable part of the dialog.
  if (typeof ResizeObserver==='function') {
    const pane=input.closest('.modal-body');
    const size=new ResizeObserver(()=>{
      if (!input.isConnected || !$('#modal').open) return size.disconnect();
      if (document.activeElement===input && !pane.querySelector('#form-error.visible'))
        input.scrollIntoView({block:'nearest',behavior:'instant'});
    });
    size.observe(pane);
    size.observe(input.form);
  }
  const names=[], warning=$('#form-error');
  const pending={id:uid(),ids:[],day:today()};
  const rosterWarning=()=>warning.hasAttribute('data-roster');
  const checking=()=>pending.submitted && !rosterWarning();
  function draw() {
    tokens.innerHTML=names.map((name,i)=>`<button type="button" class="token" data-at="${i}" aria-label="${tr('移除{0}',esc(name))}">${esc(name)}${icon('close')}</button>`).join('');
    input.placeholder=names.length?tr('继续添加'):tr('输入或粘贴朋友的名字');
    add.disabled=!input.value.trim();
  }
  function validNames(more) {
    const issue=namesError([$('#my-name').value.trim(),...names,...more].filter(Boolean));
    if (issue) {if (!checking()) formError(issue);return false;}
    if (rosterWarning()) warning.classList.remove('visible');
    return true;
  }
  function addNames() {
    const more=splitNamesInput(input.value);
    if (!more.length || !validNames(more)) return;
    names.push(...more);
    edited=true;
    input.value='';
    draw();
    input.focus();
  }
  tokens.onclick=event=>{
    const token=event.target.closest('[data-at]');
    if(!token) return;
    names.splice(Number(token.dataset.at),1);
    edited=true;
    draw();
    input.focus();
    if (rosterWarning() && warning.classList.contains('visible')) validNames(splitNamesInput(input.value));
  };
  add.onclick=addNames;
  input.onkeydown=event=>{
    if (event.isComposing || event.keyCode===229) return;
    if(event.key==='Enter') {event.preventDefault();addNames();}
    if(event.key==='Backspace' && !input.value && names.length && !event.repeat) {
      event.preventDefault();input.value=names.pop();draw();
    }
  };
  // Clear the previous warning before a delimiter validates this name.
  $('#trip-form').addEventListener('input',()=>{
    if (!checking()) warning.classList.remove('visible');
  },true);
  const nickname=$('#my-name');
  $('#trip-name').onkeydown=nickname.onkeydown=event=>{
    if (event.key!=='Enter' || event.isComposing || event.keyCode===229) return;
    event.preventDefault();
    if (event.currentTarget!==nickname) { nickname.focus();nickname.select(); }
    else if (nickname.value.trim()) input.focus();
    else if (!checking()) formError(tr('请填写你的昵称。'));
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
    event.stopPropagation();
    work(()=>createBook([...names,...splitNamesInput(input.value)],pending));
  };
  draw();
}

function namesError(names) {
  const issue=message=>Object.assign(new Error(message),{roster:true});
  if (names.length>50) return issue(tr('一趟旅程最多 50 人。'));
  const seen=new Set();
  for (const name of names) {
    if (name.length>24) return issue(tr('每个名字最多 24 个字符。'));
    const key=nicknameKey(name);
    if (seen.has(key)) return issue(tr('有两位「{0}」，换个昵称区分一下。',name));
    seen.add(key);
  }
}

async function createBook(others,pending) {
  const {id,ids,day}=pending;
  const name=$('#trip-name').value.trim(), me=$('#my-name').value.trim();
  const names=[me,...others], input=JSON.stringify([name,...names]);
  let created;
  // Reading a previously submitted ID must also work when this was trip 100.
  if (pending.submitted) {
    try {created=await readTrip(id);}
    catch(err) {
      if (err.status!==404) throw err;
      if (pending.confirmed || knownIds.has(id)) {
        throw new Error(tr('这趟旅程已不在当前账号中，未重新创建。请返回列表核对。'));
      }
    }
  }
  if (!created) {
    if (!name) throw new Error(tr('请填写旅程名称。'));
    if (!me) throw new Error(tr('请填写你的昵称。'));
    const issue=namesError(names);
    if (issue) throw issue;
    if (knownIds.size>=100) throw new Error(tr('最多保存 100 趟旅程，请先整理。'));
    const members=names.map((name,i)=>({id:ids[i]??=uid(),name}));
    try {
      created=await createTrip({id,name,location:'滑雪',start:day,end:day,currency:'USD',members,me:members[0].id,expenses:[],transfers:[]},pending);
    } catch(err) {
      if (err.status===401 || !profile) throw err;
      if (pending.submitted && (err.status===409 || err.status===422)) {
        // The first request might have landed between the lookup and retry.
        try {created=await readTrip(id);}
        catch(readError) {throw readError.status===404?err:readError;}
      } else {
        if (!pending.confirmed && !err.unknown) throw err;
        pending.submitted=true;
        edited=true;
        $('#create-trip').textContent=tr('核对并重试');
        throw new Error(pending.confirmed?tr('旅程已创建。请联网后核对并打开。'):tr('还不能确认是否已创建。请保留本页，联网后核对并重试。'));
      }
    }
  }
  if (!created.sync.owner) throw new Error(tr('无法确认是你创建的旅程，请返回列表核对。'));
  pending.confirmed=true;
  const saved=JSON.stringify([created.name,...created.members.map(m=>m.name)]);
  if (input!==saved && pending.warned!==JSON.stringify([input,saved])){
    pending.submitted=true;
    pending.warned=JSON.stringify([input,saved]);
    $('#create-trip').textContent=tr('打开已建旅程');
    throw new Error(tr('「{0}」已创建。当前名称或名单与云端不同，请打开原旅程再修改。',created.name));
  }
  applyTrip(created);
  closeModal();
  enterJourney(id);
}

function tripModal(edit=false) {
  if (!edit) {
    openModal(tr('新建旅程'),'',nameForm(),
      `<button type="submit" id="create-trip" form="trip-form" class="button primary">${tr('创建旅程')}</button>`);
    setupNames();
    $('#trip-name').focus();
    return;
  }
  const t=trip();
  openModal(tr('旅程名称'),'',`<form id="rename-trip-form"><input aria-label="${tr('旅程名称')}" id="trip-name" maxlength="80" required value="${esc(t.name)}"></form>`,
    `${t.sync.owner && !t.sync.shared?`<button class="delete-button" data-action="delete-trip">${tr('删除旅程')}</button>`:''}
     <button class="button primary" type="submit" form="rename-trip-form">${tr('保存')}</button>`);
  $('#trip-name').select();
}
function canRemoveMember(t,id) {
  return id!==t.me && !t.sync.claimed.includes(id)
    && !t.expenses.some(e=>e.payer===id || Object.hasOwn(e.shares,id))
    && !t.transfers.some(p=>p.from===id || p.to===id)
    && !t.groups?.some(g=>g.people.includes(id));
}
function manageMembers() {
  const t=trip();
  const rows=t.members.map(m=>{
    const claimed=t.sync.claimed.includes(m.id);
    const mayRevoke=t.sync.owner && t.sync.canRevoke && t.sync.shared && claimed && m.id!==t.me;
    return `<div class="member-row">${avatar(m.id)}
      <span class="person-name">${esc(m.name)}${m.id===t.me?tr('（我）'):''}
        ${t.sync.shared && m.id!==t.me?`<small>${claimed?tr('已认领'):tr('未认领')}</small>`:''}</span>
      ${mayRevoke?`<button class="text-button reclaim" data-revoke="${m.id}" aria-label="${tr('收回认领{0}的账号的访问',esc(m.name))}">${tr('收回访问')}</button>`:''}
      <button class="icon-button" data-rename-member="${m.id}" aria-label="${tr('修改{0}的名字',esc(m.name))}">${icon('edit')}</button>
      ${canRemoveMember(t,m.id)?`<button class="icon-button" data-remove-member="${m.id}" aria-label="${tr('移除{0}',esc(m.name))}">${icon('close')}</button>`:''}
    </div>`;
  }).join('');
  openModal(tr('成员'),'',`<div class="payer-row identity"><label for="my-identity">${tr('我是谁')}</label><select id="my-identity">
    ${t.members.filter(m=>m.id===t.me||!t.sync.claimed.includes(m.id)).map(m=>`<option value="${m.id}" ${m.id===t.me?'selected':''}>${esc(m.name)}</option>`).join('')}
    </select></div>
    <p class="hint">${tr('选错人就在这里切换。改名只改称呼。')}</p>
    <form id="add-member-form" class="add-member">
      <input id="member-name" name="name" aria-label="${tr('新成员名字')}" maxlength="24" placeholder="${tr('新成员名字')}" required>
      <button class="button" type="submit">${tr('添加')}</button></form>
    ${rows}`,
    `<button class="button primary" data-action="close-modal">${tr('完成')}</button>`);
}

// Changing an account binding never edits the traveler's expenses. A lost
// reply must not let a second click target whoever claimed the name next.
function confirmBinding(member,action) {
  const t=trip(), who=esc(person(member).name), was=person(t.me).name;
  const revoke=action==='revoke';
  const title=revoke?tr('收回访问？'):tr('切换身份？');
  const detail=revoke
    ? `<p>${tr('当前认领「{0}」的账号将退出这趟旅程。名字和账目保留，其他人继续记账。','<strong>'+who+'</strong>')}</p>
       <p class="hint">${tr('原邀请会失效。需要加入的人请用新邀请，刚退出的人拿到新邀请也能再加入。')}</p>`
    : `<p>${esc(was)} → <strong>${who}</strong>${tr('，旧账不变。')}</p>
       <p class="hint">${tr('以后默认以新名字记账。旧账的付款人、分摊和转账请逐笔核对。')}</p>`;
  openModal(title,esc(t.name),detail,
    `<button class="button" data-action="manage-members">${tr('取消')}</button>
     <button id="confirm-binding" class="button primary${revoke?' destructive':''}">${revoke?tr('收回访问'):tr('确认切换')}</button>`);
  $('#confirm-binding').onclick=()=>work(async()=>{
    if (offline) throw new Error(tr('请联网核对最新名单后再操作。'));
    let result='confirmed';
    try {await changeTrip(t,action,member);}
    catch(err) {
      if (err.status===401) throw err;
      if (!err.unknown && ![404,409].includes(err.status)) throw err;
      result=err.unknown?'unknown':'stale';
    }
    await checkBinding(result);
  });
  $('.modal-foot [data-action=manage-members]').focus();

  async function checkBinding(result) {
    openModal(tr('正在核对成员'),esc(t.name),`<p role="status">${tr('正在读取最新名单…')}</p>`);
    let fresh;
    try {fresh=await readTrip(t.id);}
    catch(err) {
      if (err.status===401 || err.status===404) throw err;
    }
    if (fresh && result==='unknown' && fresh.sync.revision===t.sync.revision) {
      // Even a late original request cannot affect a successor. Do not repeat
      // it automatically or use a newer revision in its place.
      applyTrip(fresh);
      manageMembers();
      formError(tr('刚核对时名单仍未变化。上次请求可能延迟，请确认当前名字后再操作。'));
      return;
    }
    if (!fresh || (result!=='stale' && fresh.sync.revision<=t.sync.revision)) {
      uncertain=true;paintConnection();
      openModal(tr('结果待核对'),esc(t.name),
        `<p role="status">${tr('还不能确认结果。请联网核对名单，不要重复操作。')}</p>`,
        `<button class="button primary" id="check-binding">${tr('核对最新名单')}</button>`);
      $('#check-binding').onclick=()=>work(()=>checkBinding(result));
      return;
    }
    applyTrip(fresh);
    const confirmed=result!=='stale' && (revoke?!fresh.sync.claimed.includes(member):fresh.me===member);
    if (!confirmed) {
      manageMembers();
      formError(tr('名单已变化。请先核对当前身份和认领情况，再决定是否操作。'));
      return;
    }
    const current=fresh.members.find(m=>m.id===member);
    if (revoke) {
      manageMembers();
      const detail=result==='confirmed'?tr('原邀请已失效。请从「邀请」获取新链接。'):tr('未能确认已收回访问。对方可能换了名字，仍有访问权。请核对其他已认领名字和当前邀请。');
      const status=document.createElement('p');
      status.className='storage-warning';
      status.setAttribute('role','status');
      status.textContent=(current?tr('此名字现已空闲。'):tr('名单已变化。'))+detail;
      $('.modal-body').prepend(status);
    } else {
      const old=fresh.members.find(m=>m.id===t.me);
      const unused=old && old.name===was && canRemoveMember(fresh,old.id);
      openModal(tr('你现在是 ')+esc(current.name),esc(t.name),
        `<p>${tr('旧账不变。')}${old?`${tr('「{0}」仍参与全员平分。',esc(old.name))}`:''}</p>
        ${unused?`<p class="hint">${tr('若是多加的名字，可在成员名单里点 × 移除。')}</p>
          <button class="text-button" data-action="manage-members">${tr('管理成员')}</button>`
          :old?`<p class="hint">${tr('记错付款人或分摊人时，请打开那笔支出修改。')}</p>
          <button class="text-button" data-bill="${old.id}">${tr('查看{0}的账单',esc(old.name))}</button>`:''}`,
        `<button class="button primary" data-action="close-modal">${tr('完成')}</button>`);
    }
  }
}

function renameMember(id) {
  openModal(tr('修改成员名字'),tr('之前的费用与转账记录会保留。'),`<form id="rename-member-form" data-id="${id}"><div class="field"><label for="rename-name">${tr('成员名字')}</label><input id="rename-name" name="name" maxlength="24" required value="${esc(person(id).name)}"></div></form>`,`<button class="button" data-action="manage-members">${tr('返回')}</button><button class="button primary" type="submit" form="rename-member-form">${tr('保存名字')}</button>`);
}
function confirmModal(title, content, action, extra = '') {
  openModal(title,'',`<div class="confirm-copy">${content}</div>${extra}`,`<button class="button" data-action="close-modal">${tr('取消')}</button><button id="confirm-button" class="button primary">${tr('确认')}</button>`);
  const button=$('#confirm-button');
  button.onclick=()=>work(async()=>{await action();if(button.isConnected)closeModal();});
}
function confirmRemoval(title,detail,description,verb,action) {
  confirmModal(title,`<p class="removal-detail">${detail}</p><p class="hint">${description}</p>`,action);
  const button=$('#confirm-button');
  button.textContent=verb;
  button.classList.add('destructive');
  $('#modal .modal-foot [data-action="close-modal"]').focus({preventScroll:true});
}

function undoTransfer(id) {
  const item=trip().transfers.find(p=>p.id===id);
  if (!item) return;
  const people=esc(receiptName(item.from))+' → '+esc(receiptName(item.to));
  confirmRemoval(tr('撤销这笔转账记录？'),
    `<strong>${people}</strong><span>${day(item.date)} · ${money(item.amount)}</span>`,
    tr('余额会重新计算。实际转出的款项不会退回。'),tr('确认撤销'),
    ()=>updateTrip(t=>t.transfers=t.transfers.filter(p=>p.id!==id)));
}

function deleteExpense(id) {
  if (intent.pending) return formError(tr('上次保存结果待核对。请先核对再删除。'));
  const item=trip().expenses.find(e=>e.id===id);
  if (!item) return;
  if (trip().expenses.some(e=>e.refundOf===id)) return formError(tr('这笔支出已有退款。请先删除对应退款。'));
  if (!cloud.refundCorrection && hasOtherCredits(trip(),item))
    return formError(tr('页面刚更新，请刷新旅程后核对原单，再删除退款。'));
  const editor=holdEditor('[data-delete-expense]');
  const verb=item.kind==='refund'?tr('收到退款'):tr('支付');
  const warning=trip().transfers.length?tr('已记转账会保留，可能需要反向结算。'):tr('将从整趟旅程删除这笔记录。');
  const hint=splitHints(trip()).get(id);
  const correction=cloud.refundCorrection?.(trip(),item);
  const rounding=correction?tr('为平分原单净额，会调整同单其余退款的尾分。'):'';
  confirmRemoval(tr('删除这笔记录？'),
    `<strong>${esc(displayTitle(item,trip()))}</strong><span>${day(item.date)} · ${esc(receiptName(item.payer))}${verb} ${money(item.amount)}</span>`,
    warning+(item.photo?tr('小票也会一起删除。'):'')+rounding+esc(entries.balanceChange?.(trip().members,correction?.impact || item,null,money)),tr('确认删除'),
    async()=>{
      const before=trip(),index=before.expenses.findIndex(e=>e.id===id),visible=pageChange;
      intent.adjustCredits=!!correction;
      if (item.photo && !intent.attachment) {
        if (!cloud.readPhoto) throw new Error(tr('请刷新后重新核对小票。'));
        // Keep the photo only for this page's short-lived undo. Once the
        // delete succeeds there is no server endpoint for the removed image.
        const blob=await cloud.readPhoto(before.id,item);
        if (visible!==pageChange || document.hidden) throw new Error(tr('请回到页面后再确认删除。'));
        intent.attachment={remove:item.photo};
        intent.undoImage=blob;
      }
      const written=await updateTrip(t=>{
        t.expenses=t.expenses.filter(e=>e.id!==id);
        applyCorrection(t,correction);
      });
      const after=trip();
      // No replay, simultaneous deletion or merge can grant a stale undo.
      if (written && restoreExpense && index>=0 && !document.hidden && visible===pageChange &&
          after.id===before.id && after.me===before.me && after.sync.revision===before.sync.revision+1) {
        offerRestore(item,index,after.sync.revision,hint,correction?.changes,intent.undoImage);
      }
    });
  returnToEditor=editor;
}

// Keep the last removal only in this view. Rendering another screen, opening
// another editor or leaving the foreground discards the only action holding it.
function dismissRestore() { $('#removed-expense')?.remove(); }
function offerRestore(row,index,revision,hint,changes,blob) {
  const region=$('#expenses-region, .balances');
  if (!region) return;
  const panel=document.createElement('div'), operation={changes,attachment:blob?{blob}:undefined};
  const book=viewId, me=trip().me, owner=profile.account;
  // The previous success message may still cover the action on a short screen.
  clearTimeout(toastTimer);
  $('#toast').classList.remove('visible');
  $('#toast').textContent='';
  panel.id='removed-expense';
  panel.innerHTML=`<span role="status"></span>
    <button type="button" class="text-button" id="restore-expense"></button>`;
  const near=focusAfterClose?.nearby?.map(q=>$(q)).find(el=>el && !el.hidden);
  if (near) near.before(panel);else region.prepend(panel);
  const button=panel.querySelector('button');
  let mode='removed';
  function paint() {
    const status=panel.querySelector('span');
    if (mode==='removed') {
      status.innerHTML=`${tr('已删除')} ${money(signed(row))}<small>${day(row.date)}${hint?' · '+esc(hint):''}</small>`;
      button.textContent=tr('撤销删除');
    } else {
      status.textContent=mode==='photo'?tr('小票上传失败，尚未恢复'):tr('恢复结果待核对');
      button.textContent=mode==='photo'?tr('重试撤销'):tr('核对撤销');
    }
  }
  panel.addEventListener('languagechange',()=>{
    if (document.hidden || profile?.account!==owner || viewId!==book ||
        trip()?.me!==me || trip().sync.revision!==revision) return panel.remove();
    if (hint) hint=splitHints({...trip(),expenses:[...trip().expenses,row]}).get(row.id);
    paint();
  });
  paint();
  button.onclick=()=>work(async()=>{
    if (!panel.isConnected || document.hidden || profile?.account!==owner || viewId!==book ||
        trip()?.me!==me || trip().sync.revision!==revision) return panel.remove();
    try {
      const fresh=await restoreExpense(trip(),row,index,operation);
      if (!panel.isConnected) return;
      applyTrip(fresh);
      const restored=same(row,fresh.expenses.find(e=>e.id===row.id));
      notify(restored?tr('已恢复原记录'):tr('旅程刚有变化，请核对最新账目。'));
      if (restored) {
        const target=$('.expense-row[data-edit-expense="'+CSS.escape(row.id)+'"]');
        if (target && !target.hidden) target.focus();
      }
    } catch (err) {
      if (blob && !operation.pending && err.photoRetry && panel.isConnected) {
        mode='photo';
        paint();
        return;
      }
      if (!operation.pending || err.receiptExpired || err.status===401 || err.status===404) {
        panel.remove();
        throw err;
      }
      mode='pending';
      paint();
    }
  });
  requestAnimationFrame(()=>{if (panel.isConnected) button.scrollIntoView({block:'nearest',behavior:'instant'});});
}

// Suspend only the open form. Neither an account switch nor a lost journey
// can revive a detached editor after closeModal has cleared returnToEditor.
function holdEditor(focus) {
  const modal=$('#modal'), nodes=Array.from(modal.childNodes);
  const positions=['.modal-body','.participants'].map(selector=>[$(selector),$(selector)?.scrollTop]);
  const originalIntent=intent, dirty=edited;
  return {dirty,restore(moveFocus=true){
    modal.replaceChildren(...nodes);
    const form=modal.querySelector('form');
    if(form)form.inert=false;
    intent=originalIntent;
    edited=dirty;
    for (const [element,top] of positions) if (element) element.scrollTop=top;
    if (moveFocus) {
      const target=$(focus);
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:'nearest',behavior:'instant'});
    }
    refresh();
  }};
}

function compareRecord(comparison) {
  const {field,row,local}=comparison;
  const transfer=field==='transfers';
  const editor=holdEditor(transfer?'#transfer-amount':'#expense-amount');
  const credit=local.kind==='refund';
  const heading=transfer?tr('转账重复了吗？'):credit?tr('这笔退款记过了吗？'):tr('是同一笔吗？');
  const prior=comparison.priorCount;
  const proxy=prior && !transfer && !credit;
  const differentCents=!transfer && Object.keys(local.shares).some(id=>local.shares[id]!==row.shares[id]);
  const note=prior && credit?
    [tr('收款人和退款金额相同。'),!row.refundOf?tr('旧退款未关联原单。'):'',tr('请核对商家退款记录。')].filter(Boolean).join(english?' ':''):
    prior && transfer?tr('转账双方和金额相同。请对照实际转账回单，避免重复记账。'):
    differentCents?tr('付款人、金额和平分名单相同，尾分分给了不同的人。请核对是否同一张票。'):
    proxy?tr('付款人、金额和分摊名单都一样。请核对实际付款次数。'):
    tr('相同的')+(transfer?tr('转账双方和金额'):tr('付款人、金额和每人份额'))+tr('。若只有一笔，请保留已有记录。');
  const who=transfer?receiptName(local.from)+' → '+receiptName(local.to):
    receiptName(local.payer)+(local.kind==='refund'?tr('收退款'):tr('垫付'))+' · '+tr('{0} 人分摊',Object.keys(local.shares).length);
  const label=e=>esc(day(e.date)+(transfer?'':' · '+displayTitle(e,trip())));
  openModal(heading,'',`<div class="compare-rows">
    <strong>${money(local.amount)} · ${esc(who)}</strong>
    ${proxy?`<p>${tr('{0} 已有 {1} 笔相似支出',day(row.date),prior)} · ${esc(displayTitle(row,trip()))}</p><p>${tr('这次输入')}　${esc(displayTitle(local,trip()))}</p>`:
      `<p>${prior>1?tr('已有 {0} 笔，最近录入',prior):tr('已有记录')}　${label(row)}</p><p>${tr('这次输入')}　${label(local)}</p>`}
    <small>${note}${!transfer && (local.note || local.photo)?tr(' 只留已有记录时，这次的备注和小票不会附上。'):''}</small>
    <button id="compare-existing" class="button primary">${prior?tr('已记过，不再添加'):tr('只留已有一笔')}</button>
    <button id="compare-both" class="button">${prior?(credit?tr('另有一笔，保存退款'):transfer?tr('另有一笔，保存转账'):tr('另有一笔，保存支出')):tr('确有两笔，都保留')}</button>
    <button class="text-button" data-action="close-modal">${tr('返回修改')}</button>
    </div>`);
  returnToEditor=editor;
  const decide=keep=>{
    if(saving || returnToEditor!==editor)return;
    returnToEditor=null;
    editor.restore(false);
    intent.comparison={...comparison,keep};
    $(transfer?'#confirm-button':'.save-expense').click();
  };
  $('#compare-existing').onclick=()=>decide(false);
  $('#compare-both').onclick=()=>decide(true);
}

function confirmSettlement(index,whole) {
  const t=trip(), p=settlementPlan(t)[index];
  if(index!==undefined && !p) return;
  const options = id=>t.members.map(m=>`<option value="${m.id}" ${m.id===id?'selected':''}>${esc(m.name)}</option>`).join('');
  const parties = p ? `<strong>${esc(receiptName(p.from))}</strong> ${tr('支付给')} <strong>${esc(receiptName(p.to))}</strong>${tr('，待付')} ${money(p.amount)}${tr('。分次付款请逐笔记。')}`
    : `<div class="field-row"><div class="field"><label for="paid-by">${tr('付款人')}</label><select id="paid-by">${options(t.me)}</select></div>
      <div class="field"><label for="paid-to">${tr('收款人')}</label><select id="paid-to">${options(t.members.find(m=>m.id!==t.me)?.id)}</select></div></div>`;
  const transferId=uid();
  confirmModal(p?tr('确认已转账'):tr('补记转账'),parties,async()=>{
    const amount=toCents($('#transfer-amount').value, 1_000_000_000_000);
    const from=p?.from || $('#paid-by').value, to=p?.to || $('#paid-to').value;
    if(from===to || !from || !to) throw new Error(tr('请选不同的付款人和收款人。'));
    if (!amount) throw new Error(tr('请填写大于零的实付金额。'));
    if (p && amount>p.amount) {
      if (intent.pending || intent.writeId || intent.comparison || intent.receiptExpired)
        throw new Error(tr('上次转账仍待核对，请恢复原金额后重试，别重复补记。'));
      const next=$('#record-whole'), input=$('#transfer-amount');
      next.hidden=false;
      next.onclick=()=>work(async()=>{
        if (!next.isConnected || next.hidden || intent.writeId || trip()!==t) return;
        const fresh=await liveSnapshot(()=>readTrip(t.id));
        if (!next.isConnected || next.hidden || trip()!==t) return;
        if (fresh.me!==t.me || fresh.sync.revision!==t.sync.revision) {
          next.hidden=true;
          throw new Error(tr('账目或身份有变化，本次未记入。请关闭后核对最新余额。'));
        }
        if (toCents(input.value,1_000_000_000_000)===amount) confirmSettlement(undefined,{suggestion:p,amount});
      });
      throw new Error(tr('这里最多记 {0}。若一次付了 {1}，请点「去补记整笔」，核对双方后再确认。',money(p.amount),money(amount)));
    }
    // Invalid local input has not started a payment. Pin the date only for
    // a valid attempt, then keep it across any late or missing response.
    const date=recordedDay();
    if(!validDate(date)) throw new Error(tr('请填写转账日期。'));
    // Carry over the original debt check, not its suggested upper limit.
    // Once sent, the same receipt must resolve before any new decision.
    const suggestion=p || whole?.suggestion;
    if (suggestion && !intent.pending) {
      intent.suggestion=suggestion;
      const latest=await readTrip(t.id);
      if (latest.sync.revision!==t.sync.revision) {
        if (latest.transfers.some(item=>item.id===transferId)) {
          applyTrip(latest);
          notify(tr('已确认这笔转账'));
          return;
        }
        verifySuggestion(latest,suggestion);
      }
    }
    if (await updateTrip(current=>current.transfers.push({from,to,amount,id:transferId,date}))) {
      notify(tr('转账已记录，余额已更新'));
    }
  },`${p?`<button type="button" id="record-whole" class="text-button" hidden>${tr('去补记整笔')}</button>`:''}
    <div class="field"><label for="transfer-amount">${tr('实付金额 ·')} ${t.currency}</label><input id="transfer-amount" inputmode="decimal" value="${p?(p.amount/100).toFixed(2):''}" placeholder="0.00"></div>
    <small>${p?'':tr('一张回单记一笔。')}${tr('只记录已完成的转账，不会扣款。')}</small>`);
  if (p) {
    const next=$('#record-whole');
    $('#transfer-amount').oninput=()=>{
      if (!next.hidden) $('#form-error').classList.remove('visible');
      next.hidden=true;
    };
  } else if (whole) {
    $('#paid-by').value=whole.suggestion.from;
    $('#paid-to').value=whole.suggestion.to;
    $('#transfer-amount').value=(whole.amount/100).toFixed(2);
    $('#paid-by').focus({preventScroll:true});
    edited=true;
  }
}

// A delayed read started before a return to the foreground or a reconnect
// cannot authorize a download, clipboard write or system share afterwards.
async function liveSnapshot(read) {
  const atStart=pageChange;
  const value=await read();
  if (atStart!==pageChange || document.hidden || offline || !profile) {
    throw new Error(tr('页面或网络状态有变化。请核对当前账号后再试。'));
  }
  return value;
}
function download(name, content, mime) {
  const url=URL.createObjectURL(new Blob([content],{type:mime})), link=document.createElement('a');
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function completeList() {
  const trips=await listTrips(state.trips);
  // Recheck all pages before offering an export or account deletion.
  const {books}=await request('books');
  if (books.length!==trips.length || books.some(({id,revision},i)=>trips[i].id!==id || trips[i].sync.revision!==revision)) {
    throw new Error(tr('核对期间旅程有变化，请重试。'));
  }
  return trips;
}
async function exportJSON() {
  if (offline) throw new Error(tr('请联网核对旅程后再备份。'));
  const trips=await liveSnapshot(completeList);
  if (!trips.length) throw new Error(tr('当前账号没有可导出的旅程。'));
  const active=trips.some(t=>t.id===state.active)?state.active:trips.at(-1).id;
  const files=exportBackup({version:1,trips,active},{allowParts:true});
  if (Array.isArray(files) && files.length>1) {
    return offerBackupParts(files,trips.map(t=>({id:t.id,revision:t.sync.revision})));
  }
  download(`${tr('雪伴账本-')}${today()}.json`,typeof files==='string'?files:files[0].json,'application/json;charset=utf-8');
  notify(tr('已备份 {0} 趟旅程，请妥善保存',trips.length));
}

function offerBackupParts(files,snapshot) {
  const date=today();
  openModal(tr('分份下载备份'),tr('{0} 趟旅程 · {1} 份 JSON',snapshot.length,files.length),
    `<p>${tr('全部账目超过单个文件上限。请逐份下载并妥善保存，每趟旅程都在同一份里。')}</p>
    <div class="backup-options">${files.map((file,i)=>`<button class="backup-option" data-backup-part="${i}">${tr('下载第 {0} 份 · {1} 趟',i+1,file.count)}</button>`).join('')}</div>
    <p class="hint">${tr('恢复时分别导入这些文件即可。不会覆盖其他旅程。')}</p>`);
  for (const button of document.querySelectorAll('[data-backup-part]')) button.onclick=()=>work(async()=>{
    if (offline) throw new Error(tr('请联网核对旅程后再备份。'));
    const {books}=await liveSnapshot(()=>request('books'));
    if (!button.isConnected) return;
    if (books.length!==snapshot.length || books.some(({id,revision},i)=>id!==snapshot[i].id || revision!==snapshot[i].revision)) {
      backupModal();
      throw new Error(tr('旅程或访问权有变化，请重新下载全部备份。'));
    }
    const i=Number(button.dataset.backupPart);
    download(`${tr('雪伴账本-')}${date}-${i+1}of${files.length}.json`,files[i].json,'application/json;charset=utf-8');
    button.textContent=tr('重新下载第 {0} 份 · {1} 趟',i+1,files[i].count);
  });
}
function exportCSV() {
  const t=trip();
  const cell=value=>{let s=String(value);if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
  const lines=[[tr('记录类型'),tr('日期'),tr('费用名称 / 收款人'),tr('垫付人 / 付款人'),`${tr('金额 (')}${t.currency})`,tr('分摊方式'),tr('分摊明细'),tr('备注')]];
  for(const e of [...t.expenses].sort((a,b)=>a.date.localeCompare(b.date))) lines.push([e.kind==='refund'?tr('退款'):tr('费用'),e.date,e.title,person(e.payer).name,(signed(e)/100).toFixed(2),tr(splitNames[e.mode]),Object.entries(e.shares).map(([id,n])=>`${person(id).name}: ${(signed(e,n)/100).toFixed(2)}`).join(english?'; ':'；'),e.note]);
  for(const p of t.transfers) lines.push([tr('结算转账'),p.date,person(p.to).name,person(p.from).name,(p.amount/100).toFixed(2),'','',tr('不计入账本总支出')]);
  download(`${t.name.replace(/[\\/:*?"<>|]/g,'-')}${tr('-费用明细.csv')}`,'\uFEFF'+lines.map(row=>row.map(cell).join(',')).join('\r\n'),'text/csv;charset=utf-8');notify(tr('费用与转账明细已导出'));
}
function backupModal() {
  openModal(tr('数据备份'),'',`<div class="backup-options">
    ${knownIds.size?`<button class="backup-option" data-action="export-json">${tr('下载全部旅程 · JSON')}</button>
      ${viewId?`<button class="backup-option" data-action="export-csv">${tr('下载当前明细 · CSV')}</button>`:''}`:''}
    <button class="backup-option" data-action="import-json">${tr('从 JSON 导入云端')}</button>
    ${hasOld?`<button class="backup-option" data-action="migrate">${tr('迁移旧版账本')}</button>`:''}
  </div><p class="hint">${tr('导入会新增一份仅你可见的旅程。JSON 和 CSV 包含备注，不含小票照片。请妥善保管备份。')}</p>`);
}

async function importJSON(file) {
  const current=profile;
  const parsed=await readBackup(file);
  if (current!==profile || !profile) return;
  confirmModal(tr('导入云端'),tr('将 {0} 趟旅程另存到「{1}」的账号。原有旅程不会被覆盖。重复导入同一文件会核对已有副本。',parsed.trips.length,esc(profile.nickname)),async()=>{
    const skipped=[];
    const active=await restoreBackup(current.account,parsed,applyTrip,(index,name)=>skipped.push({index,name}));
    if (current!==profile) return;
    if (skipped.length) {
      openModal(tr('已核对 {0} 趟，跳过 {1} 趟',parsed.trips.length-skipped.length,skipped.length),'',
        `<p>${tr('以下副本已变更、共享或删除。已保留当前状态，没有覆盖或重新创建。')}</p>
         <ol id="import-skipped" class="migration-list">${skipped.map(row=>'<li value="'+row.index+'">'+esc(row.name)+'</li>').join('')}</ol>`,
        `<button class="button primary" data-action="close-modal">${tr('完成')}</button>`);
      return;
    }
    enterJourney(active);
    notify(tr('已核对并导入 {0} 趟旅程',parsed.trips.length));
  });
}

// Forwarded copies can arrive out of order. Only the checked revision of
// the same trip orders them, even if the senders' clocks disagree.
function statementText(t,[title,...lines]) {
  const revision=t.sync?.revision;
  if (!Number.isSafeInteger(revision) || revision<1) throw new Error(tr('无法核对账本版本，请刷新后再复制。'));
  const updated=new Date(t.sync.modified);
  const stamp=updated.getTime()>0
    ? tr('账本更新于 ')+updated.toISOString().slice(0,16).replace('T',' ')+' UTC · ' : '';
  return [title+' · '+tr('账本第{0}版',revision),...lines,
    stamp+tr('同一账本，版号越大越新')].join('\n');
}

function personalBill(id) {
  const t=trip(), m=person(id), info=balances(t)[id];
  if(!m) return;
  const pay=settlementPlan(t).filter(p=>p.from===id || p.to===id);
  const activity=t.expenses.filter(e=>e.payer===id || Object.hasOwn(e.shares,id));
  const transfers=t.transfers.filter(p=>p.from===id || p.to===id);
  const result=info.net===0?tr('已结清'):(info.net>0?tr('待收 '):tr('待付 '))+money(Math.abs(info.net));
  const simple=!transfers.length && activity.every(e=>e.mode==='equal' && e.kind!=='refund');
  const figures=simple && (!info.paid || !info.owed) ? '' : [[tr('净垫付'),info.paid],[tr('应摊'),info.owed],[tr('已转出'),info.sent],[tr('已收到'),info.received]]
    .filter(([,n])=>n!==0).map(([text,n])=>text+' '+money(n)).join(' · ');
  const one=pay.length===1 ? pay[0] : null;
  const counterpart=one ? (one.from===id ? tr('建议付给 {0}',receiptName(one.to)) : tr('由 {0} 支付',receiptName(one.from))) : '';
  const guidance=info.net<0?tr('按全团余额合并结算，收款人可能与垫付人不同。已转过账请先核对，别重复付款。'):'';
  const title=tr('{0}的账单',receiptName(id));
  const pending=one?[]:pay.map(p=>tr('{0} 还需付给 {1} {2}',receiptName(p.from),receiptName(p.to),money(p.amount)));
  const statement=[t.name+' · '+title+' · '+t.currency,result+(counterpart?' · '+counterpart:'')];
  if(pending.length) statement.push(tr('待结算'),...pending);
  if(guidance) statement.push(guidance);
  if(figures) statement.push(figures);
  statement.push('');
  const lines=[], splitLabels=new Map();
  const detail=activity.map(e=>{
    const credit=e.kind==='refund';
    const share=signed(e,e.shares[id] || 0) || 0, paid=e.payer===id?signed(e):0;
    const parts=(e.mode==='items'?e.items:[]).filter(line=>line.people.includes(id)).map(line=>{
      const n=allocate(line.amount,line.people)[id];
      return { n, label:shortDate(line.date)+' '+line.label+' · '+tr('{0} 人分 {1}，本人 {2}',line.people.length,money(line.amount),money(signed(e,n))) };
    });
    const diff=share-signed(e,parts.reduce((sum,row)=>sum+row.n,0));
    if(parts.length && diff) parts.push({label:tr('税费、小费和优惠分摊 ')+money(diff)});
    const extra=e.mode==='weights' && e.shares[id]!=null?' · '+tr('{0} 份',e.values[id]):'';
    const payer=paid?' · '+(paid<0?tr('已收退款 '):tr('已垫 '))+money(Math.abs(paid)):
      ' · '+receiptName(e.payer)+(e.kind==='refund'?tr('收退款'):tr('垫付'));
    const desc=day(e.date)+' '+displayTitle(e,t)+(credit && (english || e.title!=='退款')?tr('（退款）'):'');
    const involved=Object.hasOwn(e.shares,id);
    const split=!involved ? (credit?tr('仅代收'):tr('仅垫付')) : credit?tr('本人抵扣'):e.mode==='equal' ? tr('{0} 人平分',Object.keys(e.shares).length) : tr('应摊');
    const personal=credit?(!involved?tr('仅代收'):tr('本人抵扣 ')+money(Math.abs(share))):tr('应摊 ')+money(share);
    const line=desc+' · '+personal+payer+extra;
    // Keep personal copies short. A private itemized or unequal receipt may
    // include purchases the recipient had no part in. Never add its total.
    const label=!paid && !credit && e.mode==='equal'?tr('整笔 {0}（{1}）',money(e.amount),split):'';
    if (!splitLabels.has(line)) splitLabels.set(line,new Set());
    splitLabels.get(line).add(label);
    lines.push({line,label,parts});
    return `<button class="bill-row bill-expense" data-edit-expense="${e.id}"><span><strong>${esc(displayTitle(e,t))}</strong><small>${day(e.date)} · ${esc(receiptName(e.payer))}${e.kind==='refund'?tr('收退款'):tr('垫付')} <span class="whole-amount">${money(e.amount)}</span>${esc(extra)}</small>
      ${parts.map(part=>`<small>${esc(part.label)}</small>`).join('')}</span><span><strong>${money(share)}</strong><small>${split}</small></span></button>`;
  }).join('');
  for (const {line,label,parts} of lines) {
    const hint=label && splitLabels.get(line).size>1?' · '+label:'';
    statement.push(line+hint,...parts.map(part=>'  '+part.label));
  }
  const records=transfers.map(p=>day(p.date)+' '+tr('{0} 支付给 {1} {2}',receiptName(p.from),receiptName(p.to),money(p.amount)));
  if(records.length) statement.push('',tr('已转账'),...records);
  openModal(esc(title),esc(t.name)+' · '+esc(t.currency),
    `<div class="personal-summary"><strong>${result}</strong>${one?`<p>${esc(counterpart)}</p>`:pending.map(line=>`<p>${esc(line)}</p>`).join('')}
      ${guidance?`<p class="bill-totals">${esc(guidance)}</p>`:''}
      ${figures?`<p class="bill-totals">${esc(figures)}</p>`:''}
      ${t.sync?`<small data-sync-state>${cloudStatus()}</small>`:''}</div>
    <h3 class="bill-title">${tr('费用明细 · {0} 笔',activity.length)}</h3>${detail || `<p>${tr('尚未参与费用。')}</p>`}
    ${records.length?`<h3 class="bill-title">${tr('转账记录')}</h3>${records.map(line=>`<p>${esc(line)}</p>`).join('')}`:''}`,
    `<button class="button" data-action="close-modal">${tr('完成')}</button><button id="copy-bill" class="button primary">${tr('复制个人账单')}</button>`);
  intent.bill=id;
  $('#copy-bill').onclick=()=>work(async()=>{
    if (!await currentForCopy(t)) return;
    const text=statementText(t,[...statement,'']);
    try {await navigator.clipboard.writeText(text);if(profile && $('#copy-bill'))$('#copy-bill').textContent=tr('已复制');}
    catch {await manualCopy(t,text,true);}
  });
}

async function currentForCopy(t) {
  if (offline) throw new Error(tr('请联网核对最新账目后再复制。'));
  const fresh=await liveSnapshot(()=>readTrip(t.id));
  if (fresh.sync.revision!==t.sync.revision) {
    if ($('#modal').open) closeModal();
    applyTrip(fresh);
    notify(tr('账目刚有变化。请核对新余额，再复制。'));
    return false;
  }
  uncertain=false;
  paintConnection();
  return true;
}
async function manualCopy(t,text,personal) {
  // A clipboard permission prompt can stay open across a repayment.
  if (!profile || trip()!==t || !await currentForCopy(t)) return;
  const id=personal?'personal-copy':'settlement-text';
  openModal(personal?tr('个人账单'):tr('结算清单'),tr('长按文字即可复制'),
    `<div class="field"><textarea id="${id}" rows="12" readonly></textarea></div>`,
    personal?'':`<button class="button primary" data-action="close-modal">${tr('完成')}</button>`);
  const field=$('#'+id);
  field.value=text;
  field.select();
  intent.copy={field,text,checkedAt:pageChange};
}

function updateManualCopy() {
  const copy=intent.copy;
  if (!copy) return;
  const {field,text,checkedAt}=copy;
  const reason=!text?tr('清单已过期，请关闭后核对最新账目，再复制。'):
    offline || uncertain?tr('暂时无法核对清单，联网核对后可复制。'):
    document.hidden || checkedAt!==pageChange?tr('正在核对最新账目…'):'';
  const warning=$('#edit-warning');
  warning.hidden=!reason;
  $('#modal .modal-head p').hidden=!!reason;
  if(reason && warning.textContent!==reason) warning.textContent=reason;
  if(reason && !field.disabled) {
    copy.focused=document.activeElement===field;
    copy.range=[field.selectionStart,field.selectionEnd,field.selectionDirection];
    copy.scroll=field.scrollTop;
    field.value='';
    field.disabled=true;
  } else if(!reason && field.disabled) {
    field.value=text;
    field.disabled=false;
    if (copy.focused && (!document.activeElement || document.activeElement===document.body ||
        document.activeElement===$('#modal'))) field.focus({preventScroll:true});
    field.setSelectionRange(...copy.range);
    field.scrollTop=copy.scroll;
  }
}

async function copySettlement() {
  const t=trip();
  if (!await currentForCopy(t)) return;
  const plan=settlementPlan(t);
  const text=statementText(t,[
    tr('【雪伴 · {0}】',t.name),
    ...(offline||uncertain?[tr('云端尚未核对，转账前请联网确认。')]:[]),
    tr('{0} · 净支出 {1} · {2}同行',t.currency,money(total(t)),personCount(t.members.length)),
    ...(plan.length ? [
      tr('已转过请先核对，别重复付。'), tr('待结算：'),
      ...plan.map(p=>tr(english?'{0} 还需付给 {1} {2}':'{0} 支付给 {1} {2}',receiptName(p.from),receiptName(p.to),money(p.amount))),
      '', tr('转账后请记账，或请领队代记。')
    ] : ['', tr('所有人的账已结清。')])
  ]);
  try{await navigator.clipboard.writeText(text);notify(tr('结算清单已复制，可以发给朋友'));}
  catch {await manualCopy(t,text,false);}
}

const actions={
  language:switchLanguage,
  books,
  'new-trip':()=>tripModal(),
  'edit-trip':()=>tripModal(true),
  'add-expense':()=>expenseModal(),
  'manage-members':manageMembers,
  share:manageSharing,
  account:accountModal,
  help:helpModal,
  migrate:migrationModal,
  retry:()=>work(boot),
  'refresh-books':()=>verifyExitReturn?refresh():work(loadHome),
  'older-trips':()=>work(async()=>{
    visibleCount+=pageSize;
    await loadHome();
  }),
  'refresh-account':()=>location.reload(),
  'delete-account':()=>work(deleteAccount),
  transfer:()=>confirmSettlement(),
  'close-modal':dismissModal,
  'delete-trip':()=>{
    const t=trip();
    if (!t.sync.owner || t.sync.shared) return;
    confirmRemoval(tr('删除整趟旅程？'),`<strong>${esc(t.name)}</strong><span>${personCount(t.members.length)} · ${money(total(t))}</span>`,tr('将从云端永久删除这趟旅程及所有账目。'),tr('确认删除'),async()=>{
      await request('books/'+t.id,'DELETE',{revision:t.sync.revision});
      await removeJourney(t.id,true);
    });
  },
  'export-json':()=>work(exportJSON),
  'export-csv':()=>work(async()=>{ if (await currentForCopy(trip())) exportCSV(); }),
  'export-raw':()=>{
    const snapshot=intent.migration;
    snapshot.check();
    download(`${tr('雪伴账本-旧版-')}${today()}.json`,exportBackup(snapshot.data),'application/json');
  },
  'import-json':()=>{$('#import-file').value='';$('#import-file').click();},
  'copy-settlement':()=>work(copySettlement),
  backup:backupModal,
};

document.addEventListener('click',event=>{
  const el=event.target.closest('[data-action],[data-identity],[data-bill],[data-page],[data-trip],[data-edit-expense],[data-settle],[data-undo-transfer],[data-delete-expense],[data-remove-member],[data-revoke],[data-rename-member]');
  if(!el || el.disabled || saving) return;
  // Pointer activation does not focus buttons in every browser. Remember the
  // actual launcher so the dialog can return keyboard focus when it closes.
  if (!$('#modal').open && el.matches('#app button')) el.focus({preventScroll:true});
  event.preventDefault();
  try {
    if(el.dataset.action) actions[el.dataset.action]?.();
    else if(el.dataset.bill) personalBill(el.dataset.bill);
    else if(el.dataset.revoke) confirmBinding(el.dataset.revoke,'revoke');
    else if(el.dataset.page) setPage(el.dataset.page);
    else if(el.dataset.trip) enterJourney(el.dataset.trip);
    else if(el.dataset.editExpense) expenseDetail(el.dataset.editExpense,
      intent.bill ? {id:intent.bill,top:$('#modal .modal-body').scrollTop} : null);
    else if(el.dataset.settle!==undefined) confirmSettlement(Number(el.dataset.settle));
    else if(el.dataset.undoTransfer) undoTransfer(el.dataset.undoTransfer);
    else if(el.dataset.deleteExpense) deleteExpense(el.dataset.deleteExpense);
    else if(el.dataset.removeMember) {
      const id=el.dataset.removeMember;
      confirmRemoval(tr('移除成员？'),esc(person(id).name),tr('之后全员平分不再包含这个名字。'),tr('确认移除'),async()=>{
        if (await updateTrip(t=>t.members=t.members.filter(m=>m.id!==id))) notify(tr('成员已移除'));
      });
    }
    else if(el.dataset.renameMember) renameMember(el.dataset.renameMember);
  } catch(error){if($('#modal').open)formError(error);else notify(translatedError(error.message));}
});

document.addEventListener('change',event=>{
  const el=event.target;
  if (el.id==='my-identity' && !saving) confirmBinding(el.value,'identity');
});
document.addEventListener('submit',event=>{
  event.preventDefault();
  const form=event.target;
  if (intent.receiptExpired && form.closest('#modal')) return;
  work(async()=>{
    if(form.id==='account-form' || form.id==='rename-account') {
      const registering=form.id==='account-form';
      const nickname=form.elements.nickname.value.trim();
      try { profile=await request('account',registering?'POST':'PATCH',{nickname}); }
      catch (err) {
        if (!registering || err.status!==409) throw err;
        // Registration may have succeeded on another tab or lost its response.
        profile=await request('account');
        if (!profile.nickname) throw err;
      }
      if(registering) await loadHome();
      else {closeModal();render();notify(tr('昵称已更新'));}
    } else if(form.id==='expense-form') await expenseDraft.save();
    else if(form.id==='rename-trip-form'){
      const name=$('#trip-name').value.trim();
      if(!name) throw new Error(tr('请输入旅程名称。'));
      await updateTrip(t=>t.name=name);
      closeModal();
    } else if(form.id==='add-member-form'){
      const name=String(new FormData(form).get('name')).trim();
      if(!name)throw new Error(tr('请输入成员名字。'));
      if(trip().members.some(m=>nicknameKey(m.name)===nicknameKey(name)))throw new Error(tr('这个名字已在账本中，请换一个昵称。'));
      if(trip().members.length>=50)throw new Error(tr('一个旅程最多添加 50 位成员。'));
      await updateTrip(t=>t.members.push({id:intent.member??=uid(),name}));manageMembers();$('#member-name').focus();
    } else if(form.id==='rename-member-form'){
      const name=String(new FormData(form).get('name')).trim(), id=form.dataset.id;
      if(!name)throw new Error(tr('请输入成员名字。'));
      if(trip().members.some(m=>m.id!==id && nicknameKey(m.name)===nicknameKey(name)))throw new Error(tr('成员名字不能重复。'));
      await updateTrip(t=>t.members.find(m=>m.id===id).name=name);manageMembers();notify(tr('名字已更新'));
    }
  });
});
$('#import-file').addEventListener('change',event=>{const file=event.target.files[0];if(file)work(()=>importJSON(file));});
$('#modal').addEventListener('cancel',event=>{
  // A dismissed file chooser also bubbles a cancel event from its input.
  if (event.target===event.currentTarget) {
    event.preventDefault();
    dismissModal();
  }
});
$('#modal').addEventListener('click',event=>{
  if (event.target!==$('#modal') || saving) return;
  const r=$('#modal').getBoundingClientRect();
  if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dismissModal();
});
$('#modal').addEventListener('close',()=>{
  if (!$('#modal').open) {
    intent.detail?.hidePhoto?.();
    expenseDraft?.hidePhoto?.();
    returnToEditor=null;edited=false;intent={};expenseDraft=null;
    if ($('#invite-link')) checkFirstEntries();
    $('#modal').replaceChildren();
    // WebKit can still report the closed dialog as the active element.
    if (focusAfterClose && (!document.activeElement || document.activeElement===document.body ||
        document.activeElement===$('#modal'))) {
      let target=$(focusAfterClose.selector);
      if ((!target || target.hidden) && $('#find-controls:not([hidden])')) {
        target=focusAfterClose.nearby?.map(q=>$(q)).find(el=>el && !el.hidden) ||
          $('.expense-row:not([hidden])') || $('#find-expenses');
        target?.scrollIntoView({block:'nearest',behavior:'instant'});
      }
      (target || (verifyExitReturn && $('[data-action=refresh-books]')) || $('#restore-expense') || $('[data-action=add-expense]') || $('[data-action=new-trip]'))?.focus({preventScroll:true});
    }
    focusAfterClose=null;
    if (!openPendingInvite()) refresh();
  }
});

const returnPath = invited => encodeURIComponent(invited?'/?resume=invite':'/');
const signOutPath = invited => '/signout-with-chatgpt?return_to='+returnPath(invited);
const signOutLink = (label,invited=false) => `<a class="text-button logout" target="_top" href="${signOutPath(invited)}">${label}</a>`;
// An invited visitor signs in in a top-level tab. Only a one-use rendezvous
// name reaches the login redirect. The invitation stays in open page memory.
const returning=new URL(location.href).searchParams.get('resume');
let resumeChannel, inviteHint=!!returning;
function stopResume() {
  resumeChannel?.close();
  resumeChannel=null;
}
function loginLink() {
  stopResume();
  if (!pendingInvite) return '/signin-with-chatgpt?return_to='+returnPath(inviteHint);
  const nonce=sessionChannel ? uid() : 'invite';
  if (sessionChannel) {
    const channel=resumeChannel=new BroadcastChannel('resume-'+nonce);
    channel.onmessage=event=>{
      if (channel!==resumeChannel || screen!=='login' || !pendingInvite) return;
      if (event.data==='ready') return channel.postMessage(pendingInvite[0]);
      if (event.data!=='received') return;
      stopResume();
      pendingInvite=null;
      work(boot);
    };
  }
  return '/signin-with-chatgpt?return_to='+encodeURIComponent('/?resume='+nonce);
}
async function resumeInvite() {
  if (!returning || pendingInvite || !sessionChannel || !/^[0-9a-f-]{36}$/.test(returning)) return;
  const channel=new BroadcastChannel('resume-'+returning);
  // A mobile browser may briefly suspend the original tab during sign-in.
  const announce=()=>channel.postMessage('ready');
  const retry=setInterval(announce,350);
  try {
    const match=await new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(null),5000);
      channel.onmessage=event=>{
        const invite=String(event.data).match(invitePattern);
        if (!invite) return;
        clearTimeout(timer);
        resolve(invite);
      };
      announce();
    });
    if (match && profile && pendingInvite===null) {
      pendingInvite=match;
      inviteHint=false;
      channel.postMessage('received');
    }
  } finally {
    clearInterval(retry);
    channel.close();
  }
}
const incompleteInvite=()=>tr('邀请链接不完整。请从聊天里重新打开完整邀请，或请发起人重发。');
function registrationHint() {
  if (pendingInvite===false) return incompleteInvite();
  if (pendingInvite) return tr('已通过 ChatGPT 登录。填写昵称后，选择你的名字或直接加入旅程。');
  if (inviteHint) return tr('填写昵称后，请重新打开朋友发来的邀请链接。');
  return tr('已通过 ChatGPT 登录。填写朋友熟悉的名字，开始你的第一趟旅程。');
}
function renderAccount(existingLogin) {
  let body='';
  if (screen==='loading') body=`<p role="status">${tr('正在打开你的雪伴账号…')}</p>`;
  else if (screen==='error') body=`<h1>${tr('暂时无法连接')}</h1><p>${esc(translatedError(message))}</p><button class="button primary" data-action="retry">${tr('重新连接')}</button>`;
  else if (screen==='register') {
    body=`<h1>${tr('注册雪伴账号')}</h1>
      <p id="registration-hint">${registrationHint()}</p>
      <form id="account-form" autocomplete="off">
        <div class="field"><label for="register-name">${tr('我的昵称')}</label>
        <input id="register-name" name="nickname" placeholder="${tr('例如 小林')}" required maxlength="24" enterkeyhint="done"></div>
        <div id="account-error" class="storage-warning" role="alert" hidden></div>
        <button class="button primary" type="submit">${tr('注册并进入雪伴')}</button>
      </form>
      <div class="under-form">${signOutLink(tr('换一个账号登录'),pendingInvite || inviteHint)}</div>`;
  } else {
    const signIn=existingLogin || loginLink();
    const target=resumeChannel?'_blank':'_top';
    body=`<h1>${pendingInvite?tr('你收到了一份旅程邀请'):tr('一起滑雪，轻松分账')}</h1>
      <p>${pendingInvite===false?incompleteInvite():pendingInvite?
        tr('保留此页，登录后选择你的名字。没看到名单？在登录的浏览器里重开原邀请。'):
        inviteHint?tr('登录后，请在这个浏览器重新打开朋友发来的旅程邀请。'):
        tr('用同一个账号登录，在手机和电脑上查看所有旅程。')}</p>
      <a class="button primary" href="${signIn}" target="${target}" rel="noopener noreferrer">${tr('使用 ChatGPT 登录')}</a>
      <div class="under-form"><span>${tr('首次只需再填昵称')}</span><a class="text-button" href="${signIn}" target="${target}" rel="noopener noreferrer">${tr('注册雪伴账号')}</a></div>`;
  }
  $('#app').innerHTML=`<main class="welcome auth" id="main"><header class="welcome-bar">${brand()}${languageButton()}</header>
    <section class="new-book">${alpineScene()}<div class="welcome-body">${body}</div></section>
    <div class="auth-meta">${tr('账本保存在云端，加入旅程的朋友可以共同编辑。')}</div>
    <footer><button data-action="help">${tr('隐私与帮助')}</button><span>v${esc(BUILD_VERSION.label)}</span></footer></main>`;
}
function helpModal() {
  const draft=$('#profile-name')?.value;
  const answers=[
    [tr('朋友发了邀请，怎么没看到名单？'),tr('请用自己的 ChatGPT 账号登录，首次只需设置昵称。回到原邀请页，或在登录的浏览器里重新打开聊天中的完整邀请。只打开首页不会加入旅程。链接失效时，请发起人重发。')],
    [tr('选错人或找不到名字怎么办？'),tr('点旅程标题下的成员名单，在「我是谁」切换到空闲名字。付款人、分摊和转账不会跟着改，请核对原名字的账单。名字被占时，先请同行人改回，或找发起人核对。换账号后需重开邀请。')],
    [tr('如何选分类、补充备注或小票？'),tr('新支出填金额和简短描述即可保存。展开「分类、备注和小票」可选分类，支出列表会显示对应图标。选「不分类」恢复付款人头像。备注和小票均选填，点保存才上传。同团成员都能看到，转发文字清单不会包含备注和照片。')],
    [tr('保存失败，要再记一笔吗？'),tr('先保留此页。联网后点「核对并重试」，或打开原账核对金额、付款人和日期。若确实重复，再删除多出的记录。转账只作记录，撤销不会退回实际付款。')],
    [tr('谁可以看到账本？'),tr('由 ChatGPT 验证登录，平台管理会话。雪伴在云端保存账号标识、昵称、成员关系和账目。旅程默认私有。邀请可以转发，登录后凭邀请可见旅程名和待认领名字，加入后能查看和编辑整趟账。只发给同行人。')],
    [tr('设备上会留下什么？'),tr('手动选择的语言会保存在这个浏览器。')+tr('新账本和未提交的输入只在打开的页面中使用，不写入本机长期存储。关闭或刷新会丢失未保存输入。旧版账本在原浏览器手动迁移并核对后才清理。下载的备份和聊天里的邀请由你保管。')],
    [tr('退出、收回访问和注销有什么不同？'),tr('退出登录保留云端资料。退出旅程或被收回访问后，原名字和历史分摊仍在。发起人删除旅程会移除整本账，保留随机编号防止迟到请求重新创建。注销雪伴会删除账号资料，不影响 ChatGPT 账号、他人的账本或已下载的文件。')]
  ];
  openModal(tr('隐私与帮助'),'',`<section class="help-topics">${answers.map(([q,a])=>
    `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</section>`,
    draft===undefined?`<button class="button primary" data-action="close-modal">${tr('完成')}</button>`:
      `<button class="button" id="back-account">${tr('返回我的账号')}</button>`);
  if (draft!==undefined) $('#back-account').onclick=()=>{
    accountModal();$('#profile-name').value=draft;
    $('#modal [data-action=help]').focus();
  };
}

function accountModal() {
  openModal(tr('我的账号'),tr('通过 ChatGPT 登录'),`
    <form id="rename-account" autocomplete="off"><div class="field"><label for="profile-name">${tr('默认昵称')}</label>
      <input id="profile-name" name="nickname" required maxlength="24" value="${esc(profile.nickname)}">
      <small>${tr('用于新旅程。不会改变已有旅程中的名字。')}</small></div>
    </form>
    <section class="privacy">
      <h3>${tr('账号与数据')}</h3>
      <p>${tr('{0} 趟旅程保存在云端。换设备登录同一个账号就能继续使用。',knownIds.size)}</p>
      <p>${tr('雪伴使用站点提供的账号标识，保存昵称和账目。未邀请的旅程仅自己可见。退出后，此页不保留账单。')}</p>
      <button class="text-button" data-action="help">${tr('隐私与帮助')}</button>
      <button class="text-button" data-action="backup">${tr('导入与备份')}</button>
      <button class="text-button danger" data-action="delete-account">${tr('注销雪伴账号')}</button>
    </section>`,`${signOutLink(tr('退出登录'))}<button class="button primary" form="rename-account" type="submit">${tr('保存昵称')}</button>`);
}
const exitPath=t=>!t.sync.owner?tr('我加入的 · 在「共享」中退出')
  :t.sync.shared?tr('我创建的 · 先在「邀请」停止共享'):tr('我创建的 · 点旅程名可删除');
function retryExit(message=tr('页面或网络状态有变化，请重新核对账号和旅程。')) {
  openModal(tr('注销雪伴账号'),'',`<p data-exit-retry role="alert">${esc(message)}</p>`,
    `<button class="button primary" data-action="delete-account">${tr('重新核对')}</button>`,null);
}

function invalidateExit() {
  if (!$('#modal[open] :is(#checking-exit,[data-review-book],#empty-review,[data-exit-retry])')) return;
  // The user can also dismiss the notice. Keep the previous account's
  // cards and open ledger out of reach until a new access check succeeds.
  verifyExitReturn=true;
  $('#toast').textContent='';
  epoch++;
  if (!$('#modal [data-exit-retry]')) retryExit();
  render();
}

async function deleteAccount() {
  if (!profile || document.hidden) return;
  const start=pageChange;
  const current=node=>node?.isConnected && $('#modal').open && profile && start===pageChange;
  openModal(tr('注销雪伴账号'),'',`<p id="checking-exit" role="status">${tr('正在核对所有旅程…')}</p>`,'',null);
  const checking=$('#checking-exit');
  let trips;
  try {
    if (offline) throw new Error();
    trips=await liveSnapshot(completeList);
  } catch(err) {
    if (err.status===401 || !current(checking)) return;
    return retryExit(tr('未能核对所有旅程，请联网后重试。账号未注销。'));
  }
  if (!current(checking)) return;
  if (trips.length) {
    const rows=trips.map((t,i)=>{
      const teammates=t.members.filter(m=>m.id!==t.me).slice(0,3).map(m=>m.name);
      return `<button class="exit-trip" data-review="${i}" data-review-book="${esc(t.id)}">
        <span><strong>${esc(t.name)}</strong><small>${tr('第 {0} 趟',i+1)} · ${esc(day(t.start))} · ${personCount(t.members.length)} · ${money(total(t),t.currency)}</small>
        ${teammates.length?`<small>${esc(teammates.join(listSeparator()))}</small>`:''}
        <small class="exit-path">${exitPath(t)}</small></span>${icon('chevron')}</button>`;
    }).reverse().join('');
    openModal(tr('处理旅程'),'',`<p>${tr('还有 {0} 趟旅程。请先备份需要的账目，再逐趟打开核对。',trips.length)}</p>
      <p class="hint">${tr('退出朋友的旅程会保留你的历史分摊。删除自己创建的旅程会移除整本账，无法恢复。')}</p>${rows}`,
      `<button class="button" data-action="backup">${tr('备份数据')}</button><button class="button primary" data-action="close-modal">${tr('稍后处理')}</button>`,null);
    for(const row of document.querySelectorAll('[data-review]'))row.onclick=()=>work(async()=>{
      if (!current(row) || offline || document.hidden) return;
      const selected=trips[Number(row.dataset.review)];
      let fresh;
      try {fresh=await liveSnapshot(()=>readTrip(selected.id));}
      catch(err) {
        if (err.status===401 || !current(row)) return;
        if (err.status===404) return deleteAccount();
        return retryExit(tr('无法核对这趟旅程，请联网后重试。'));
      }
      if (!current(row)) return;
      closeModal();
      applyTrip(fresh);
      reviewingExit=fresh.id;
      enterJourney(fresh.id);
    });
    return;
  }
  confirmRemoval(tr('注销雪伴账号？'),`<strong id="empty-review">${tr('永久删除雪伴账号和昵称')}</strong>`,
    tr('不影响 ChatGPT 账号、其他旅程保留的历史分摊或已下载的文件。此操作无法撤销。'),tr('确认注销'),async()=>{
      if (!current(confirmation) || offline || document.hidden) return;
      try {await request('account','DELETE',{confirm:true});}
      catch(err) {
        if (err.status!==409) throw err;
        if (current(confirmation)) return deleteAccount();
        return;
      }
      clearSession();
      sessionChannel?.postMessage('end');
      notify(tr('雪伴账号已注销'));
    });
  const confirmation=$('#empty-review');
}
function clearSession(reopenInvite=false) {
  pageChange++;
  epoch++;
  reviewingExit=null;
  verifyExitReturn=false;
  forgetAccount();
  profile=null;
  state=emptyBook();
  knownIds.clear();
  missed.clear();
  visibleCount=pageSize;
  indexReady=false;
  indexedAt=-1;
  refreshQueued=false;
  uncertain=false;
  viewId=null;
  page='overview';
  stopResume();
  pendingInvite=null;
  inviteHint=reopenInvite;
  hasOld=false;
  screen='login';
  if ($('#modal').open) closeModal();
  expenseDraft=null;
  edited=false;
  intent={};
  $('#modal').replaceChildren();
  $('#import-file').value='';
  clearTimeout(toastTimer);
  $('#toast').classList.remove('visible');
  $('#toast').textContent='';
  history.replaceState(null,'',location.pathname);
  render();
}
document.addEventListener('click',e=>{
  if(e.target.closest('.logout')) {
    if (saving) {e.preventDefault();return;}
    sessionChannel?.postMessage('end');
    clearSession();
  }
});
// Hand off only a generic "reopen" hint. Never transfer a key or names to
// a different account, including after expiry during the first invitation read.
function expiredSession() {
  const reopening=!!pendingInvite || !!$('#modal[open] :is(#checking-invite,#join-people,#join-retry)');
  clearSession(reopening);
}
sessionChannel?.addEventListener('message',({data})=>{
  if (data==='end' || (profile && data?.account && data.account!==profile.account)) expiredSession();
});
window.addEventListener('session-ended',expiredSession);
window.addEventListener('pagehide',()=>{clearSession();});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});

function migrationModal() {
  const snapshot=legacySnapshot();
  const names=snapshot.data.trips.map(t=>'<li>'+esc(t.name)+' · '+tr('{0} 人 · {1} 笔费用',t.members.length,t.expenses.length)+'</li>').join('');
  openModal(tr('迁移旧版账本'),'',`<p>${tr('请确认旧账属于你。会将它们作为私有旅程存到「')}<strong>${esc(profile.nickname)}</strong>${tr('」的账号中。')}</p><ul class="migration-list">${names}</ul>
    <p>${tr('清理本机旧账和对应邀请凭据前，会再核对本次迁移的全部云端副本。旧共享版本若有差异将分别保留。朋友需要新的邀请。')}</p>
    <p class="hint">${tr('请先关闭其他旧版雪伴页面。若在公用设备上使用，请确认登录的是自己的账号。')}</p>
    <button class="text-button" data-action="export-raw">${tr('下载旧账备份')}</button><p id="migration-progress" role="status"></p>`,
    `<button class="button" data-action="close-modal">${tr('稍后')}</button><button class="button primary" id="migrate-now">${tr('迁移并清理旧副本')}</button>`);
  intent.migration=snapshot;
  const progress=$('#migration-progress');
  $('#migrate-now').onclick=()=>work(async()=>{
    const account=profile.account, start=pageChange;
    function check() {
      if (pageChange!==start || document.hidden || offline || profile?.account!==account ||
          !progress.isConnected || !$('#modal').open) {
        throw new Error(tr('页面、账号或网络已变化。本机旧账已保留，请先下载旧账备份再核对。'));
      }
      snapshot.check();
    }
    if (!migration.verifyMigration) throw new Error(tr('本机旧账已保留。请刷新页面后再迁移。'));
    try {
      const count=await migration.verifyMigration(account,(i,n)=>{
        progress.textContent=tr('正在核对 ')+i+' / '+n;
      },{...snapshot,check});
      check();
      snapshot.clear();
      hasOld=false;
      closeModal();
      render();
      notify(count?tr('已迁移并核对 {0} 趟旅程',count):tr('旧版示例已清理'));
    } finally {progress.textContent='';}
  });
}

function discardJourney(id) {
  knownIds.delete(id);
  missed.delete(id);
  state.trips=state.trips.filter(t=>t.id!==id);
  state.active=state.trips.at(-1)?.id || null;
}
async function removeJourney(id,completed=false) {
  const returnToList=completed && reviewingExit===id;
  discardJourney(id);
  books();
  if (returnToList) await deleteAccount();
}
function manageSharing() {
  const t=trip();
  if (!t.sync.owner) {
    openModal(tr('共同记账'),esc(t.name),`<p>${tr('你已使用雪伴账号加入，可以查看和修改这趟旅程。退出后，你之前的账目会保留，重新加入需要有效邀请。')}</p>`,
      `<button class="delete-button" id="leave">${tr('退出旅程')}</button><button class="button primary" data-action="close-modal">${tr('完成')}</button>`);
    $('#leave').onclick=()=>confirmModal(tr('退出旅程'),tr('这趟旅程将从你的账号移除。'),async()=>{
      await changeTrip(t,'leave');
      await removeJourney(t.id,true);
    });
    return;
  }
  if (!t.sync.shared) {
    openModal(tr('邀请朋友'),esc(t.name),`<p>${tr('现在只有你能查看这趟旅程。朋友收到邀请后，可以登录并加入，一起记账。')}</p><p class="hint">${tr('链接可以转发，请只发给同行朋友。')}</p>`,
      `<button data-action="close-modal" class="button">${tr('取消')}</button><button id="start-share" class="button primary">${tr('生成邀请链接')}</button>`);
    $('#start-share').onclick=()=>work(()=>invitePanel(t,'invite'));
    return;
  }
  openModal(tr('邀请朋友'),esc(t.name),`<p>${tr('正在获取邀请…')}</p>`);
  work(()=>invitePanel(t,'invite'));
}
// Verify the explicit response here. A 2.0 client module can still be
// finishing an upgrade and its readTrip() does not verify invitations.
async function verifiedInvite(id,key) {
  const {trip,inviteValid}=await request('books/'+id,'GET',undefined,key);
  if (inviteValid!==true || trip?.id!==id || !trip.sync.owner) throw new Error(tr('邀请不可用，请更新页面。'));
  validateState({version:1,active:id,trips:[trip]});
  return trip;
}
function invalidateInvite(shared) {
  const input=$('#invite-link');
  if (!input) return;
  input.value='';
  input.disabled=true;
  for (const button of document.querySelectorAll('.share-buttons button,.share-options button')) button.disabled=true;
  const warning=$('#edit-warning');
  warning.textContent=shared?tr('旅程有更新，请重新获取邀请。'):tr('共享已关闭。此邀请已失效。');
  warning.hidden=false;
  $('#reload-invite').hidden=!shared;
}
async function reloadInvite(id) {
  const current=await readTrip(id);
  applyTrip(current);
  if (!current.sync.shared) {
    closeModal();notify(tr('共享已关闭，原邀请已失效。'));return;
  }
  await invitePanel(current,'invite');
}
async function invitePanel(t,action) {
  let key,fresh;
  try {
    ({key}=await changeTrip(t,action));
    if (!key) throw new Error(tr('邀请不可用。'));
    fresh=await verifiedInvite(t.id,key);
  } catch(err) {
    if ([401,404].includes(err.status)) throw err;
    openModal(tr('请核对当前邀请'),esc(t.name),
      `<p>${tr('旅程有更新或网络中断。请联网后核对最新邀请，不要重复更换链接。')}</p>`,
      `<button class="button primary" id="reload-invite">${tr('核对邀请')}</button>`);
    $('#reload-invite').onclick=()=>work(()=>reloadInvite(t.id));
    return;
  }
  applyTrip(fresh);
  const link=location.origin+'/#join='+t.id+'.'+key;
  const others=fresh.sync.claimed.length-1;
  openModal(tr('邀请朋友'),esc(fresh.name),`<p>${tr('链接可转发，仅发给同行朋友。加入后大家都能查看和编辑账目。')}</p>
    <div class="field"><label for="invite-link">${tr('旅程邀请链接')}</label><input id="invite-link" readonly value="${esc(link)}"></div>
    <button class="text-button" id="reload-invite" hidden>${tr('重新获取邀请')}</button>
    <div class="share-buttons"><button class="button primary" id="copy-invite">${tr('复制邀请链接')}</button>${navigator.share?`<button class="button" id="native-share">${tr('系统分享')}</button>`:''}</div>
    <div class="share-options"><button class="text-button" id="rotate-invite">${tr('更换链接')}</button><button class="text-button danger" id="disconnect">${tr('停止共享')}</button></div>
    <p class="hint">${tr('更换或停止共享会收回所有同行人的访问权。')}${others?tr('只处理一人，请点旅程里的成员名单。'):''}</p>`,
    `<button class="button primary" data-action="close-modal">${tr('完成')}</button>`);
  $('#reload-invite').onclick=()=>work(()=>reloadInvite(t.id));
  async function shareCurrent(native) {
    // An owner can open a journey even from an expired invitation. Check the
    // exact key with the server before handing it to the OS or the clipboard.
    try {
      if (offline) throw new Error(tr('请联网后核对邀请。'));
      await liveSnapshot(()=>verifiedInvite(t.id,key));
    } catch(err) {
      if ([401,404].includes(err.status)) throw err;
      invalidateInvite(true);
      $('#edit-warning').textContent=tr('无法确认邀请仍有效。请联网后重新获取。');
      return;
    }
    if ($('#invite-link')?.value!==link) return;
    try {
      if (native) await navigator.share({title:fresh.name,url:link});
      else {
        await navigator.clipboard.writeText(link);
        if ($('#copy-invite')) $('#copy-invite').textContent=tr('已复制');
      }
    } catch(err) {
      if (err.name==='AbortError' || !profile) return;
      $('#invite-link')?.select();
      formError(tr('已选中链接，请手动复制。'));
    }
  }
  $('#copy-invite').onclick=()=>work(()=>shareCurrent(false));
  if ($('#native-share')) $('#native-share').onclick=()=>work(()=>shareCurrent(true));
  const impact=others?tr('其他 {0} 位已加入的朋友将失去访问权。',others):'';
  $('#rotate-invite').onclick=()=>confirmModal(tr('更换邀请链接'),impact+tr('原链接会失效，朋友需用新链接加入。'),()=>invitePanel(fresh,'rotate'));
  $('#disconnect').onclick=()=>confirmModal(tr('停止共享'),impact+tr('只剩你能访问，原链接会失效。'),async()=>{
    await changeTrip(fresh,'stop');applyTrip(await readTrip(t.id));notify(tr('已停止共享'));
  });
}

function takeInvite() {
  if (!/^#join(?:=|$)/.test(location.hash)) return false;
  pendingInvite=location.hash.match(invitePattern) || false;
  inviteHint=false;
  history.replaceState(viewId?{inside:true}:null,'',location.pathname);
  return true;
}
function openPendingInvite() {
  if (screen!=='ready' || pendingInvite===null || saving || $('#modal').open) return false;
  work(()=>joinInvite(pendingInvite));
  return true;
}
async function joinInvite(match) {
  pendingInvite=null;
  if (!match) {
    openModal(tr('邀请链接不完整'),'', `<p>${tr('请从聊天里重新打开完整邀请，或请发起人重发。')}</p>`,
      `<button class="button primary" data-action="close-modal">${tr('知道了')}</button>`);
    return;
  }
  const [,id,key]=match;
  const path='join/'+id;
  let newlyJoined=false;
  openModal(tr('正在核对邀请'),'', `<p id="checking-invite">${tr('请稍候…')}</p>`,'',id);
  async function showPicker(hint='',previous) {
    const options=await request(path,'GET',undefined,key);
    if (options.joined) return finish();
    // A new expense alone advances the trip version. Never auto-claim,
    // or assume that the same button position still means the same guest.
    if (previous) {
      hint=options.members.some(m=>m.id===previous.id && m.name===previous.name)
        ? tr('旅程刚更新，请再点一次自己的名字。')
        : tr('刚才的身份已不可选，请先和发起人核对。');
    }
    drawPicker(options,hint);
  }
  function drawPicker(options,hint,draft) {
    openModal(options.members.length?tr('你是哪一位？'):tr('加入旅程'),esc(options.name),`
      <div class="join-account">${languageButton()}<span>${tr('当前昵称 ·')} <strong>${esc(profile.nickname)}</strong></span>${signOutLink(tr('换账号'),true)}</div>
      <div class="pick-people" id="join-people">${options.members.map(m=>
        `<button data-join="${m.id}" class="${nicknameKey(m.name)===nicknameKey(profile.nickname)?'matched':''}">${esc(m.name)}</button>`).join('')}</div>
      <p class="hint">${options.members.length?tr('点自己的名字加入，一起查看和编辑账目。'):tr('现有名字都已被认领。')}${english?' ':''}${tr('若之前有人替你记过账，请先找发起人核对名字，避免重复添加。')}</p>
      <button id="join-other" class="text-button">${tr('名单里没有我')}</button>
      <form id="join-form" hidden autocomplete="off">
        <label for="join-name">${tr('我的昵称')}</label><input id="join-name" maxlength="24" required value="${esc(profile.nickname)}">
        <button class="button primary" id="join-submit" type="submit">${tr('加入旅程')}</button>
      </form>`,'',id);
    if (hint) formError(translatedError(hint));
    intent.redrawJoin=()=>{
      const field=$('#join-name');
      const note=$('#form-error.visible')?.textContent;
      drawPicker(options,note,$('#join-form').hidden?undefined:field.value);
    };
    async function submit(selection) {
      newlyJoined=true;
      try {await request(path,'POST',{...selection,revision:options.revision},key);}
      catch(err) {
        if(err.status===409 || err.unknown) {
          // Query membership before offering another choice after a lost reply.
          try {
            if(err.status===409) return await showPicker(tr('旅程刚更新，请重新核对名单。'),
              options.members.find(m=>m.id===selection.member));
            return await showPicker(tr('还未确认加入，请先核对名单。'));
          } catch(checkError) {return retryJoin(checkError);}
        }
        if (err.status===404) return retryJoin(err);
        throw err;
      }
      try {await finish();}
      catch(err) {retryJoin(err);}
    }
    for (const b of document.querySelectorAll('[data-join]')) b.onclick=()=>work(()=>submit({member:b.dataset.join}));
    $('#join-other').onclick=()=>{ $('#join-form').hidden=false;$('#join-other').hidden=true;$('#join-name').select(); };
    $('#join-form').onsubmit=e=>{
      e.preventDefault();e.stopPropagation();
      const name=$('#join-name').value.trim();
      if (!name) return formError(tr('请填写昵称。'));
      const taken=options.members.find(m=>nicknameKey(m.name)===nicknameKey(name));
      if (taken) {
        formError(tr('名单里已有这个名字。请核对后点上方的名字加入。'));
        $('#join-people [data-join="'+CSS.escape(taken.id)+'"]').focus();
        return;
      }
      work(()=>submit({name}));
    };
    if(!options.members.length || draft!==undefined) {
      if (draft!==undefined) $('#join-name').value=draft;
      $('#join-form').hidden=false;
      $('#join-other').hidden=true;
    }
  }
  async function finish() {
    const fresh=await readTrip(id);
    applyTrip(fresh);closeModal();enterJourney(id,true);
    if (newlyJoined) notify(tr('你是 {0}。选错了？点成员名单改回。',person(fresh.me).name));
  }
  function retryJoin(err) {
    if (err.status===401) return;
    const hint=err.status===404?tr('请向发起人索取最新邀请链接。'):tr('联网后点重试，将先核对是否已经加入。');
    openModal(tr('暂时无法核对旅程'),'',`<p>${esc(translatedError(err.message))}</p><p class="hint">${hint}</p>`,
      `<button class="button" data-action="close-modal">${tr('关闭')}</button><button class="button primary" id="join-retry">${tr('重试')}</button>`,id);
    $('#join-retry').onclick=()=>work(()=>joinInvite(match));
  }
  try {await showPicker();}
  catch(err) {retryJoin(err);}
}

function paintConnection() {
  updateManualCopy();
  const notice=$('#sync-warning');
  if (notice) {
    notice.hidden=!offline&&!uncertain;
    notice.textContent=offline?tr('已离线，保留此页并联网后再保存。'):tr('云端暂时无法核对，当前内容可能不是最新的。');
  }
  document.querySelectorAll('[data-sync-state]').forEach(el=>el.textContent=cloudStatus());
}
function adoptDirectory({trips,ids,failed},home,checkedAt=pageChange) {
  const resumeReview=verifyExitReturn;
  const detail=intent.detail;
  if ((detail || resumeReview) && (checkedAt!==pageChange || offline || document.hidden)) return;
  verifyExitReturn=false;
  const lostView=viewId && !ids.has(viewId);
  const modal=$('#modal').open;
  let changed=resumeReview || lostView || knownIds.size!==ids.size || (home && !indexReady) || missed.size!==failed.size;
  if (home) indexReady=true;
  knownIds=ids;
  missed=failed;
  const current=trip();
  const latest=trips.find(t=>t.id===viewId);
  // A review can show trips outside the visible page. Drop the entire list if
  // its access set changes, even when the user did not enter the revoked trip.
  const reviewing=modal && $('#modal [data-review-book], #empty-review');
  if (reviewing) {
    const rows=document.querySelectorAll('#modal [data-review-book]');
    if (rows.length!==ids.size || [...rows].some(row=>!ids.has(row.dataset.reviewBook))) {
      retryExit(tr('可访问的旅程已变化，请重新核对。'));
    }
  }
  uncertain=failed.has(viewId);
  if (lostView) {
    // Only a revoked active journey may dismiss its editor.
    if (modal && modalJourney===viewId) closeModal();
    viewId=null;
    notify(tr('这趟旅程已删除或不再共享'));
  } else if (modal && !detail && viewId && modalJourney===viewId && latest) {
    // Keep the edit's base snapshot until it closes. Other trips must still
    // disappear from memory promptly when access is withdrawn.
    trips[trips.indexOf(latest)]=current;
    uncertain ||= latest.sync.revision!==current.sync.revision;
    const warning=$('#edit-warning');
    if (intent.copy) {
      intent.copy.checkedAt=checkedAt;
      if (latest.sync.revision!==current.sync.revision) intent.copy.text='';
    } else if (warning) {
      warning.hidden=!uncertain || !!intent.receiptExpired;
      if (latest.me!==current.me) {
        warning.hidden=false;
        warning.textContent=tr('你在另一处切换了名字。请关闭窗口，核对身份后再记账。');
      } else if (!intent.receiptExpired && $('#expense-title') && !$('#modal [data-delete-expense]')) {
        // Other receipts do not change the participants in an open entry.
        warning.hidden=same(latest.members,current.members);
        warning.textContent=tr('名单已更新，这笔仍按你勾选的人分摊。');
      }
    }
    if (uncertain) {
      expenseDraft?.hidePhoto?.();
      const invite=$('#invite-link');
      if (invite) invalidateInvite(latest.sync.shared);
    }
  }
  changed ||= state.trips.length!==trips.length || trips.some((t,i)=>t!==state.trips[i]);
  state.trips=trips;
  if (!trips.some(t=>t.id===state.active)) state.active=trips.at(-1)?.id || null;
  if (changed || screen!=='ready' || !$('#journeys') && !viewId) render();
  if (detail && intent.detail===detail) {
    if (uncertain) {
      detail.checking=true;
      detailNotice(tr('暂时无法核对这笔记录，请联网后再试。'));
    } else reconcileDetail(current,detail);
  }
}
async function refresh() {
  if (screen!=='ready' || document.hidden || offline) return;
  // A visibility or reconnect signal after a request starts may reflect a new
  // login or permission change. Coalesce that burst into one trailing read.
  if (loading || saving) {refreshQueued=true;return;}
  refreshQueued=false;
  lastRead=performance.now();
  const token=epoch, focus=viewId, checkedAt=pageChange;
  loading=true;
  try {
    const result=await directory(state.trips,{limit:visibleCount,focus});
    if (token!==epoch || screen!=='ready' || focus!==viewId) return;
    adoptDirectory(result,!focus,checkedAt);
  } catch {
    if (token===epoch && screen==='ready') {
      uncertain=true;
      if (!indexReady && !viewId) render();
    }
  } finally {
    loading=false;
    paintConnection();
    const again=refreshQueued || focus!==viewId;
    refreshQueued=false;
    if (again && screen==='ready') refresh();
  }
}
async function loadHome() {
  try {
    hasOld=hasLegacy();
    if (pendingInvite) {
      // Sign-in from an invitation never waits for unrelated past journeys.
      screen='ready';
      render();
      await joinInvite(pendingInvite);
      return;
    }
    const result=await directory(state.trips,{limit:visibleCount});
    indexedAt=epoch;
    screen='ready';
    adoptDirectory(result,true);
    if (pendingInvite!==null) await joinInvite(pendingInvite);
  } catch (err) {
    if(err.status===401) return;
    if (indexReady) {
      uncertain=true;
      paintConnection();
      notify(tr('未能刷新全部旅程，请稍后重试。'));
      return;
    }
    screen='error';message=err.message;render();
  }
}
async function boot() {
  screen='loading';render();
  try {profile=await request('account');}
  catch(err) {screen=err.status===401?'login':'error';message=err.message;render();return;}
  sessionChannel?.postMessage({account:profile.account});
  if (returning) await resumeInvite();
  if (!profile) return;
  if(!profile.nickname){screen='register';render();return;}
  await loadHome();
}
window.addEventListener('hashchange',()=>{
  if (!takeInvite()) return;
  if (screen==='login') renderAccount();
  else if (screen==='register') {
    $('#registration-hint').textContent=registrationHint();
    $('a.logout').href=signOutPath(true);
  }
  else if (screen==='ready') openPendingInvite();
});
// Do not leave a stale closure confirmation or another account's trip list
// on screen while a foreground refresh is still queued behind the old read.
for(const event of ['pagehide','offline','online']) window.addEventListener(event,invalidateExit);
document.addEventListener('visibilitychange',invalidateExit);
for(const event of ['pagehide','offline','online']) window.addEventListener(event,dismissRestore);
document.addEventListener('visibilitychange',dismissRestore);
for (const event of ['pagehide','offline']) window.addEventListener(event,()=>expenseDraft?.hidePhoto?.());
document.addEventListener('visibilitychange',()=>expenseDraft?.hidePhoto?.());
document.addEventListener('visibilitychange',pauseDetail);
window.addEventListener('offline',pauseDetail);
window.addEventListener('online',()=>{pageChange++;offline=false;uncertain=true;paintConnection();refresh();});
window.addEventListener('offline',()=>{pageChange++;offline=true;paintConnection();});
document.addEventListener('visibilitychange',()=>{pageChange++;updateManualCopy();if(!document.hidden)refresh();});
setInterval(refresh,10000);
updatePageLanguage();
takeInvite();
if (returning) history.replaceState(null,'',location.pathname);
work(boot);
