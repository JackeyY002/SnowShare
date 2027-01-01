import { BUILD_VERSION } from './version.js';
import { openEntry } from './entry.js';
import { total, signed, splitNames, CATEGORIES, CURRENCIES, uid, toCents, allocate, balances, settlementPlan, validDate, validateState, demoState } from './ledger.js';

import { STORAGE_KEY, persist, planImport, readBackup, exportBackup } from './storage.js';
import { setupSharing } from './sync.js';
const $ = selector => document.querySelector(selector);
const esc = text => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const paths = {
  mountain: '<path d="m2 19 7-13 5 9 3-5 5 9H2Z"/><path d="m6 11 3-5 3 5-3-1-3 1Z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 7h6M9 11h6M9 15h3"/>',
  wallet: '<path d="M20 8V5a1 1 0 0 0-1-1H6a3 3 0 0 0 0 6h15v10H6a3 3 0 0 1-3-3V7"/><path d="M21 13h-5v4h5"/>',
  users: '<circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M18 14a4 4 0 0 1 3 4v3"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18M7 14h2m4 0h2m-8 3h2"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  shield: '<path d="M12 3 4 6v5c0 5 8 10 8 10s8-5 8-10V6l-8-3Z"/><path d="m8 12 3 3 5-6"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 4h.01"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  ticket: '<path d="M4 5h16v5a2 2 0 0 0 0 4v5H4v-5a2 2 0 0 0 0-4V5Z"/><path d="M15 5v3m0 3v2m0 3v3"/>',
  bed: '<path d="M3 18v-5h18v5M3 21v-3h18v3M5 13V5h14v8M7 13V9h10v4"/>',
  ski: '<path d="M7 3c-1 3 1 6 3 9l5 8c2 3 5 2 6 0M3 8l6 11c2 3 5 2 6 0M14 3l-6 18M18 3l-6 18M6 17l4 2"/>',
  coffee: '<path d="M4 9h12v6a5 5 0 0 1-10 0V9M16 10h2a3 3 0 1 1 0 6h-2M3 21h16M7 3v3m4-4v4"/>',
  car: '<path d="m5 7 2-4h10l2 4 2 4v7H3v-7l2-4ZM5 18v3m14-3v3M5 8h14M6 13h2m8 0h2"/>',
  dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  trend: '<path d="M4 17V7m5 10v-4m5 4V4m5 13v-7M3 21h18"/>',
  exchange: '<path d="M4 8h16m-4-4 4 4-4 4M20 16H4m4-4-4 4 4 4"/>',
  snow: '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M3 10l4-1-1-4M18 19l-1-4 4-1M3 14l4 1-1 4M18 5l-1 4 4 1"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  edit: '<path d="m15 4 5 5M4 20l5-1L21 7l-4-4L5 15l-1 5ZM13 20h8"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  file: '<path d="M5 3h10l4 4v14H5V3Zm10 0v5h4M8 12h8m-8 4h8"/>',
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.snow}</svg>`;
const avatarColors = [['#e9eee2', '#6a805f'], ['#e3ecf1', '#6b91a2'], ['#f2e5df', '#bd8d79'], ['#eee7f0', '#9c83b0'], ['#f0ecdf', '#a39462'], ['#e1eeed', '#6b9d96']];
let rawSnapshot = null, storageWarning = '', corruptRaw = null;
let state;
try {
  rawSnapshot = localStorage.getItem(STORAGE_KEY);
  state = rawSnapshot ? validateState(JSON.parse(rawSnapshot)) : demoState();
} catch (error) {
  state = demoState();
  if (rawSnapshot) { corruptRaw = rawSnapshot; storageWarning = '原有账本读取失败，已保留原始数据。请在“数据备份”中下载原始备份后，再导入有效账本。'; }
  else storageWarning = '浏览器未允许本地保存，请先允许本网站使用本机存储。';
}
let page = 'overview', filter = 'all', query = '', expenseDraft = null, toastTimer;
const trip = () => state.trips.find(t => t.id === state.active) || state.trips[0];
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
const dateRange = t => t.start.replaceAll('-', '.') + (t.start===t.end ? '' : ' – ' +
  t.end.slice(t.start.slice(0,4)===t.end.slice(0,4)?5:0).replaceAll('-', '.'));
function avatar(id, t = trip()) {
  const i = t.members.findIndex(m => m.id === id), m = t.members[i], [bg, fg] = avatarColors[Math.max(0, i) % avatarColors.length];
  return `<span class="avatar" style="--avatar-bg:${bg};--avatar-fg:${fg}" aria-hidden="true">${esc(m?.name.slice(0, 1) || '?')}</span>`;
}
function notify(message) {
  $('#toast').textContent = message; $('#toast').classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3600);
}
function commit(mutator, { recovery = false, fromSync = false } = {}) {
  if (corruptRaw && !recovery) throw new Error('请先下载原始备份，并导入有效账本，以免覆盖原有数据。');
  const next = structuredClone(state);
  mutator(next);
  rawSnapshot = persist(next, rawSnapshot);
  storageWarning = '';
  corruptRaw = null;
  state = next;
  render();
  if(!fromSync) sharing.queue();
}
const updateTrip = mutator => commit(s => mutator(s.trips.find(t => t.id === trip().id)));

const mountainArt = `<svg class="hero-art" viewBox="0 0 800 270" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="#24434c"/><stop offset="1" stop-color="#70908f"/></linearGradient><linearGradient id="snow" x2=".3" y2="1"><stop stop-color="#d9e9e7"/><stop offset="1" stop-color="#7d9ca1"/></linearGradient><linearGradient id="fade"><stop stop-color="#1f3b43"/><stop offset=".65" stop-color="#1f3b43" stop-opacity="0"/></linearGradient></defs><rect width="800" height="270" fill="url(#sky)"/><circle cx="609" cy="63" r="29" fill="#d6e3da" opacity=".65"/><path d="m45 260 176-167 42 29 89-74 99 115 67-69 58 50 42-23 182 154" fill="#83a3a6"/><path d="m166 183 55-90 42 29 89-74 71 84-51-26-22 17-20-24-40 47-24-11-29 40-19-18-52 26Z" fill="#c2d9d8"/><path d="m170 270 191-122 61 27 104-126 189 221" fill="url(#snow)"/><path d="m526 49-37 104 55-32-20 64 72 85h119L526 49Z" fill="#829fa3"/><path d="m526 49 49 57-30-11-14 17-21-5-28 43 44-101Z" fill="#e4eeeb"/><path d="m250 270 119-91 46 10 110-79-54 79 114 81Z" fill="#b4ced1"/><path d="m0 270 221-69 110 21 112-28 134 76" fill="#31565d"/><path d="M420 270c72-31 84-65 118-75s69 3 107-17 84-14 155-1v93Z" fill="#66888b"/><path d="M484 270c81-49 72-52 131-59s51-47 112-55" fill="none" stroke="#c7dada" stroke-width="3" opacity=".4"/><g fill="#294951"><path d="m700 216 14-32 14 32h-28Zm4-12 10-26 10 26Zm-3 27 13-32 14 32Z"/><path d="m732 245 18-42 18 42h-36Zm6-22 12-32 12 32Zm-8 39 20-44 20 44Z"/><path d="m659 236 10-23 10 23h-20Zm2 11 8-25 10 25Z"/></g><g stroke="#28474e" fill="none"><path d="M426 79 805 135" stroke-width="2"/><path d="M650 112v81m-15-84h30" stroke-width="3"/><path d="M544 97v19m-5 0h17v16h-17Zm203 10v17m-6 0h17v16h-17Z" stroke-width="2"/></g><g fill="#c4d9d5"><rect x="542" y="119" width="11" height="7" rx="1"/><rect x="744" y="147" width="11" height="6" rx="1"/></g><rect width="800" height="270" fill="url(#fade)"/></svg>`;
const pageInfo = {
  overview: ['行程总览', '把账交给雪伴，把时间留给雪山。', 'TRIP OVERVIEW'],
  expenses: ['所有支出', '每一笔都记清，和滑雪搭子轻松分摊。', 'EXPENSES'],
  settlements: ['结算分账', '谁付给谁，一目了然。', 'SETTLE UP'],
  members: ['滑雪搭子', '一起上山，也把每个人的账算明白。', 'YOUR CREW'],
  trips: ['我的行程', '一趟行程，一本清清楚楚的账。', 'YOUR ADVENTURES'],
};
function sidebar() {
  const t = trip();
  const nav = [['overview','grid','行程总览'], ['expenses','receipt','所有支出'], ['settlements','exchange','结算分账'], ['members','users','滑雪搭子']];
  return `<div class="mobile-overlay" data-action="close-menu"></div><aside class="sidebar" aria-label="主要导航"><a class="brand" href="#" data-action="home"><span class="brand-mark">${icon('mountain')}</span><span><strong>雪伴</strong><small>SNOWSHARE</small></span></a><p class="nav-label">一起去滑雪</p><nav class="nav">${nav.map(([id, ic, label]) => `<button data-page="${id}" class="${page === id ? 'active' : ''}" ${page === id ? 'aria-current="page"' : ''}>${icon(ic)}${label}${id === 'expenses' ? `<span class="count">${t.expenses.length}</span>` : ''}</button>`).join('')}</nav><div class="sidebar-separator"></div><p class="nav-label">我的行程</p><div class="sidebar-trips">${state.trips.map(x => `<button class="trip-nav ${x.id === t.id ? 'selected' : ''}" data-trip="${x.id}" title="${esc(x.name)}"><span class="trip-dot"></span><span>${esc(x.name)}</span></button>`).join('')}</div><button class="new-trip" data-action="new-trip">${icon('plus')}开启新行程</button><nav class="nav"><button data-page="trips" class="${page === 'trips' ? 'active' : ''}">${icon('calendar')}查看全部行程</button></nav><div class="sidebar-bottom"><div class="sidebar-note">${icon('snow')}<strong>好朋友，只管尽兴滑。</strong>剩下的账，雪伴帮你算。</div><div class="sidebar-profile" data-action="manage-members">${avatar(t.me)}<span>${esc(person(t.me).name)}<small>切换我的身份</small></span>${icon('down')}</div></div></aside>`;
}
function pageHeading() {
  const [title, ,eyebrow] = pageInfo[page];
  let actions='';
  if (page==='trips') actions=`<button class="button primary" data-action="new-trip">${icon('plus')}新建行程</button>`;
  else if (page==='members') actions=`<button class="button" data-action="groups">${icon('car')}常用名单</button><button class="button primary" data-action="manage-members">${icon('users')}管理成员</button>`;
  else if (page==='settlements') actions=`<button class="button" data-action="copy-settlement">${icon('file')}复制结算清单</button>`;
  else actions=`<button class="button" data-action="share">${icon('users')}邀请雪友</button><button class="button primary" data-action="add-expense">${icon('plus')}记一笔</button>`;
  return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1></div><div class="heading-actions">${actions}</div></div>`;
}
function hero() {
  const t=trip();
  return `<section class="hero" aria-label="当前行程">${mountainArt}<div class="hero-content">
    <div class="hero-kicker">${t.demo?'示例行程':t.sync?'共享行程':'我的行程'} · ${esc(t.currency)}</div>
    <h2>${esc(t.name)}</h2>
    <div class="hero-meta"><span>${icon('pin')}${esc(t.location)}</span><span>${icon('calendar')}${dateRange(t)}</span></div>
    <div class="hero-bottom"><button class="avatar-stack" data-page="members" aria-label="查看成员">${t.members.slice(0,6).map(m=>avatar(m.id)).join('')}</button><p>${t.members.length} 位雪友</p>
      <button class="hero-action" data-action="${t.demo?'new-trip':'edit-trip'}">${icon(t.demo?'plus':'edit')}${t.demo?'开启自己的行程':'编辑行程'}</button></div>
    </div></section>`;
}
function stats() {
  const t=trip(), b=balances(t)[t.me];
  const cards=[
    ['行程净支出',total(t),'wallet',t.expenses.length+' 笔 · '+t.currency],
    ['我的分摊',b.owed,'users',person(t.me).name+' · 个人明细'],
    ['我的净垫付',b.paid,'receipt','垫付减去收到的退款'],
    [b.net>0?'我待收回':b.net<0?'我待支付':'我已结清',Math.abs(b.net),'exchange','已扣除转账记录'],
  ];
  return `<section class="stats" aria-label="费用汇总">${cards.map(([title,amount,ic,note],i)=>
    `<button class="stat" ${i===0?'data-page="expenses"':i===3?'data-page="settlements"':'data-bill="'+t.me+'"'}><span class="stat-top">${title}<span class="stat-icon">${icon(ic)}</span></span><span class="stat-value ${i===3?'green':''}">${money(amount)}</span><span class="stat-note">${esc(note)}</span></button>`).join('')}</section>`;
}
function shortcuts() {
  const items=[['lodging','bed','逐晚房费'],['rides','car','往返车费'],['meal','coffee','按菜分账'],['refund','exchange','记退款'],['groups','users','常用名单']];
  return `<nav class="ski-actions" aria-label="快捷记账">${items.map(([action,ic,label])=>
    `<button data-action="${action}">${icon(ic)}<span>${label}</span></button>`).join('')}</nav>`;
}

function renderExpenses(full = false) {
  const t = trip();
  const rows = [...t.expenses].reverse().sort((a, b) => b.date.localeCompare(a.date)).filter(e => (filter === 'all' || e.category === filter) && (!query || `${e.title} ${e.note} ${person(e.payer).name} ${Object.keys(e.shares).map(id=>person(id).name).join(" ")}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())));
  const shown = full ? rows : rows.slice(0, 6);
  const filteredTotal = rows.reduce((s, e) => s + signed(e), 0);
  return `<section class="panel ${full ? 'full-panel' : ''}"><div class="panel-header"><h2>${full ? '费用明细' : '最近支出'}<span>${t.expenses.length} 笔</span></h2>${full ? `<button class="text-button" data-action="export-csv">${icon('download')}导出明细</button>` : '<button class="text-button" data-page="expenses">查看全部</button>'}</div><div class="filters" aria-label="费用筛选">${[['all','全部'],...Object.entries(CATEGORIES).filter(([k]) => full || ['lift','stay','food'].includes(k)).map(([k,v]) => [k,v.name])].map(([id,label]) => `<button class="filter-chip ${filter === id ? 'selected' : ''}" data-filter="${id}" aria-pressed="${filter === id}">${label}</button>`).join('')}<label class="search-field">${icon('search')}<input id="expense-search" type="search" placeholder="搜索账单" value="${esc(query)}" aria-label="搜索账单"></label></div>${shown.length ? `<div class="table-wrap"><table class="expense-table"><thead><tr><th>费用</th><th>垫付人</th><th class="split-column">分摊</th><th style="text-align:right">金额</th><th><span class="hidden">操作</span></th></tr></thead><tbody>${shown.map(e => `<tr><td><div class="expense-name"><span class="category-icon" style="--category:${CATEGORIES[e.category].color}">${icon(CATEGORIES[e.category].icon)}</span><div><strong>${esc(e.title)}</strong><small>${shortDate(e.date)} · ${e.kind==='refund'?'退款 · ':''}${CATEGORIES[e.category].name}</small></div></div></td><td><div class="payer">${avatar(e.payer)}${esc(person(e.payer).name)}${e.payer === t.me ? ' <span style="color:#a2b0a6;font-size:10px">(我)</span>' : ''}</div></td><td class="split-column"><span class="pill">${Object.keys(e.shares).length} 人${splitNames[e.mode]}</span></td><td style="text-align:right"><span class="amount ${e.kind==='refund'?'is-refund':''}">${money(signed(e))}</span></td><td class="row-action"><button class="icon-button" data-edit-expense="${e.id}" title="编辑${esc(e.title)}" aria-label="编辑${esc(e.title)}">${icon('edit')}</button></td></tr>`).join('')}</tbody></table></div><div class="panel-foot"><span>${icon('check')}${filter !== "all" || query ? `筛选到 ${rows.length} 笔` : `全部 ${rows.length} 笔`}${rows.length > shown.length ? ` · 显示最近 ${shown.length} 笔` : ""}</span><span>合计 <strong>${money(filteredTotal)}</strong></span></div>` : `<div class="empty">${icon(query || filter !== 'all' ? 'search' : 'receipt')}<h3>${query || filter !== 'all' ? '没有找到这笔费用' : '第一笔雪山回忆，从这里开始'}</h3><p>${query || filter !== 'all' ? '换个关键词或费用分类试试。' : '雪票、住宿，或一杯山顶咖啡，都可以记下来。'}</p>${query || filter !== 'all' ? '<button class="button small" data-action="clear-filters">清除筛选</button>' : `<button class="button primary" data-action="add-expense">${icon('plus')}记第一笔</button>`}</div>`}</section>`;
}
function balancePanel() {
  const t = trip(), all = balances(t), plan = settlementPlan(t);
  return `<section class="panel"><div class="panel-header"><h2>大家的账</h2><button class="text-button" data-page="members">${t.members.length} 人同行</button></div><div class="member-balances">${t.members.map(m => `<button class="member-balance" data-bill="${m.id}">${avatar(m.id)}<span class="person">${esc(m.name)}${m.id === t.me ? '<small>我</small>' : ''}</span><div class="balance-value ${all[m.id].net > 0 ? 'positive' : all[m.id].net < 0 ? 'negative' : ''}">${all[m.id].net === 0 ? money(0) : `${all[m.id].net > 0 ? '+' : '−'}${money(Math.abs(all[m.id].net))}`}<span>${all[m.id].net > 0 ? '待收回' : all[m.id].net < 0 ? '待支付' : '已结清'}</span></div></button>`).join('')}</div><div class="settlement-footer"><button class="button" data-page="settlements">${icon('exchange')}查看结算方案</button><p>${plan.length ? `只需 ${plan.length} 笔转账，就能结清全部费用` : '所有人的余额都已结清'}</p></div></section>`;
}
function categoryPanel() {
  const t = trip(), sum = total(t);
  const list = Object.entries(CATEGORIES).map(([id, c]) => ({ ...c, amount: t.expenses.filter(e => e.category === id).reduce((s, e) => s+signed(e),0) })).filter(c => c.amount).sort((a,b) => b.amount-a.amount);
  const positive = list.reduce((sum,c)=>sum+Math.max(c.amount,0),0) || 1;
  return `<section class="panel"><div class="panel-header"><h2>钱花在哪儿</h2>${icon('trend')}</div><div class="category-body"><div class="category-bar" aria-hidden="true">${list.map(c => `<span class="category-segment" style="width:${Math.max(0,c.amount)/positive*100}%;background:${c.color}"></span>`).join('')}</div>${list.length ? list.map(c => `<div class="category-line"><span class="category-dot" style="background:${c.color}"></span><span class="category-name">${c.name}</span><span class="category-money">${money(c.amount)}</span><span class="category-percent">${c.amount>0 ? Math.round(c.amount/positive*100)+'%':'退款'}</span></div>`).join('') : '<p class="section-intro">记一笔后，就能看到费用分布。</p>'}</div></section>`;
}
function overview() {
  return `${hero()}${stats()}${shortcuts()}<div class="content-grid"><div><div id="expenses-region">${renderExpenses()}</div></div><aside class="right-column">${balancePanel()}${categoryPanel()}</aside></div>`;
}
function settlements() {
  const t = trip(), plan = settlementPlan(t);
  return `${stats()}<div class="settlement-grid"><div><section class="panel"><div class="panel-header"><div><h2>待结算 <span>${plan.length} 笔转账</span></h2><p>合并往来款项，减少互相转账。</p></div></div>${plan.length ? plan.map((p,i) => `<div class="transfer-card"><div class="transfer-people"><span class="transfer-person">${avatar(p.from)}${esc(person(p.from).name)}</span><span class="transfer-route">支付给</span><span class="transfer-person">${avatar(p.to)}${esc(person(p.to).name)}</span><strong class="transfer-amount">${money(p.amount)}</strong></div><div class="transfer-action"><span>请在实际转账后记录</span><button class="button small" data-settle="${i}">${icon('check')}记录已转账</button></div></div>`).join('') : `<div class="empty">${icon('check')}<h3>${t.expenses.length ? '账已结清，下次雪场见！' : '还没有需要结算的费用'}</h3><p>${t.expenses.length ? '所有成员的余额均为零。' : '记下费用后，这里会自动生成转账方案。'}</p></div>`}</section><section class="panel"><div class="panel-header"><h2>已记录转账 <span>${t.transfers.length} 笔</span></h2><button class="text-button" data-action="transfer">补记转账</button></div>${t.transfers.length ? [...t.transfers].reverse().map(p => `<div class="completed-row">${icon('check')}<span>${esc(person(p.from).name)} 支付给 ${esc(person(p.to).name)}<br><small>${shortDate(p.date)} · ${money(p.amount)}</small></span><button class="text-button" data-undo-transfer="${p.id}">撤销记录</button></div>`).join('') : '<div class="balance-note">暂无转账记录。记录后会自动更新每个人的余额。</div>'}</section></div><aside>${balancePanel()}<div class="tip">${icon('shield')}<div><strong>这里只记录转账</strong><p>请先通过 Zelle、Venmo 或银行等完成付款，再记录实际金额。</p></div></div></aside></div>`;
}
function members() {
  const t=trip(), all=balances(t);
  return `<p class="section-intro">${t.members.length} 位雪友 · 费用只分给实际参与的成员</p><div class="member-grid">${t.members.map(m=>{const b=all[m.id];return `<article class="member-card"><div class="member-card-top">${avatar(m.id)}<div><h3>${esc(m.name)}</h3><p>${m.id === t.me ? '这是我 · 当前身份' : '一起上山的搭子'}</p></div></div><div class="member-card-stats"><div><span>净垫付</span><strong>${money(b.paid)}</strong></div><div><span>实际应分摊</span><strong>${money(b.owed)}</strong></div></div><div class="member-card-bottom"><span>${b.net > 0 ? '待收回' : b.net < 0 ? '待支付' : '已结清'}</span><strong class="${b.net < 0 ? 'negative' : ''}">${money(Math.abs(b.net))}</strong></div><button class="text-button personal-action" data-bill="${m.id}">查看个人账单</button></article>`;}).join('')}</div>`;
}
function trips() {
  return `<div class="trip-grid">${state.trips.map(t => `<article class="trip-card"><div class="trip-card-top">${icon('mountain')}<span class="demo-tag">${t.demo ? '示例行程' : `${t.members.length} 位雪友`}</span><h3>${esc(t.name)}</h3><p>${esc(t.location)} · ${dateRange(t)}</p></div><div class="trip-card-body"><span>${t.expenses.length} 笔支出 · ${t.members.length} 人同行<strong>${money(total(t),t.currency)}</strong></span><button class="button small" data-trip="${t.id}">打开账本</button></div></article>`).join('')}<button class="add-trip-card" data-action="new-trip">${icon('plus')}<strong>下一站，去哪里滑？</strong><span>创建新的滑雪行程</span></button></div>`;
}
function render() {
  const t = trip();
  const mobile = [['overview','grid','总览'],['expenses','receipt','明细'],['new','plus','记一笔'],['settlements','exchange','结算'],['members','users','雪友']];
  $('#app').innerHTML=`${sidebar()}<div class="shell">
    <header class="topbar"><div class="breadcrumb"><button class="icon-button mobile-menu" data-action="open-menu" aria-label="打开导航">${icon('menu')}</button><span>我的行程</span>${icon('chevron')}<strong>${esc(t.name)}</strong></div>
    <div class="top-actions"><button class="save-status" data-action="${t.sync?'share':'backup'}">${icon(storageWarning?'help':'check')}<span data-sync-state>${sharing.status(t)}</span></button>
    <button class="icon-button" data-action="help" aria-label="使用帮助">${icon('help')}</button>
    <button class="avatar-action" data-bill="${t.me}" aria-label="我的账单">${avatar(t.me)}</button></div></header>
    <main id="main" class="main">
    ${storageWarning?`<div class="storage-warning" role="alert">${esc(storageWarning)} <button class="text-button" data-action="backup">数据备份</button></div>`:''}
    <div id="sync-warning" class="storage-warning" hidden role="alert"><span></span> <button class="text-button" data-action="share">查看同步</button></div>
    ${pageHeading()}${page==='overview'?overview():page==='expenses'?`<div id="expenses-region">${renderExpenses(true)}</div>`:page==='settlements'?settlements():page==='members'?members():trips()}
    <footer class="app-footer"><span class="footer-brand">${icon('mountain')} SNOWSHARE</span><span aria-label="应用构建版本">v${esc(BUILD_VERSION.label)}</span>
      <div class="footer-actions"><button data-action="backup">数据备份</button><button data-action="help">使用帮助</button></div></footer></main></div>
    <nav class="mobile-dock" aria-label="底部导航">${mobile.map(([id,ic,text])=>`<button ${id==='new'?'data-action="add-expense"':'data-page="'+id+'"'} class="${page===id?'active':''}">${icon(ic)}${text}</button>`).join('')}</nav>`;
  sharing.paintStatus();
}

function setPage(next, keepFilters = false) { page = next; if(!keepFilters){filter='all'; query='';} render(); window.scrollTo({top:0,behavior:'instant'}); }
function refreshExpenses() { if ($('#expenses-region')) $('#expenses-region').innerHTML=renderExpenses(page==='expenses'); }

function openModal(title, subtitle, body, footer = '') {
  const modal = $('#modal');
  modal.innerHTML = `<div class="modal-head"><div><h2 id="modal-title">${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ''}</div><button class="icon-button" data-action="close-modal" aria-label="关闭弹窗">${icon('close')}</button></div><div class="modal-body"><div id="form-error" class="error-message" role="alert"></div>${body}</div>${footer ? `<div class="modal-foot">${footer}</div>` : ''}`;
  if (!modal.open) modal.showModal();
  modal.scrollTop=0;
}
function closeModal() { $('#modal').close(); expenseDraft=null; }
function formError(error) { const el=$('#form-error'); if (el && $('#modal').open) { el.textContent=error.message || error; el.classList.add('visible'); el.scrollIntoView({block:'nearest',behavior:'smooth'}); } else notify(error.message || error); }

function expenseModal(id, options={}) {
  const t=trip(), existing=t.expenses.find(e=>e.id===id);
  expenseDraft=openEntry({
    t, existing, ...options, openModal, icon, esc, avatar, money, today,
    onSave(expense) {
      updateTrip(current=>{
        const index=current.expenses.findIndex(e=>e.id===expense.id);
        if(index<0) current.expenses.push(expense);
        else current.expenses[index]=expense;
      });
      closeModal();
      notify(expense.kind==='refund'?'退款已记入账本':'费用已保存');
    },
  });
}

function tripModal(edit = false) {
  const t = edit ? trip() : null;
  openModal(edit ? '编辑行程' : '开启新的雪山旅程', edit ? '行程信息会同步显示在这本账里。' : '先约好搭子，再一起把账记明白。', `<form id="trip-form" data-edit="${edit}"><div class="field"><label for="trip-name">行程名称</label><input id="trip-name" name="name" required maxlength="80" value="${esc(t?.name || '')}" placeholder="例如：周末太浩湖滑雪"></div><div class="field"><label for="trip-location">雪场 / 目的地</label><input id="trip-location" name="location" required maxlength="80" value="${esc(t?.location || '')}" placeholder="例如：Palisades Tahoe"></div><div class="field-row"><div class="field"><label for="trip-start">出发日期</label><input id="trip-start" name="start" type="date" required value="${t?.start || today()}"></div><div class="field"><label for="trip-end">返程日期</label><input id="trip-end" name="end" type="date" required value="${t?.end || today()}"></div></div><div class="field"><label for="trip-currency">记账币种</label><select id="trip-currency" name="currency" ${t?.expenses.length || t?.transfers.length || t?.sync ? 'disabled' : ''}>${Object.entries(CURRENCIES).map(([id,name])=>`<option value="${id}" ${(t?.currency || 'USD')===id?'selected':''}>${name}</option>`).join('')}</select><small>${t?.expenses.length || t?.transfers.length ? '已有费用的行程保留原币种，避免账目含义改变。' : '一本账使用一种币种，境外消费请先按约定汇率折算。'}</small></div>${edit ? '' : '<div class="field"><label for="trip-members">同行成员</label><textarea id="trip-members" name="members" required rows="4" maxlength="1300" placeholder="每行一个名字，也可以用逗号分隔\n第一位是你自己"></textarea><small>至少 2 人，最多 50 人。第一位默认是“我”，之后可在成员管理中切换。</small></div>'}</form>`, `${edit && !t.sync && state.trips.length > 1 ? '<button class="delete-button" data-action="delete-trip">删除行程</button>' : ''}<button class="button" data-action="close-modal">取消</button><button class="button primary" type="submit" form="trip-form">${edit ? '保存行程' : '创建行程'}</button>`);
  setTimeout(()=>$('#trip-name')?.focus(),50);
}
function saveTrip(form) {
  const data=new FormData(form), edit=form.dataset.edit==='true';
  const fields={name:String(data.get('name')).trim(),location:String(data.get('location')).trim(),start:String(data.get('start')),end:String(data.get('end')),currency:data.get('currency') || trip().currency};
  if(!fields.name || !fields.location) throw new Error('请填写行程名称和目的地。');
  if(!validDate(fields.start) || !validDate(fields.end) || fields.end < fields.start) throw new Error('返程日期不能早于出发日期。');
  if(edit) updateTrip(t=>Object.assign(t,fields));
  else if(state.trips.length>=100) throw new Error('最多保存 100 个行程，请先整理账本。');
  else {
    const names=String(data.get('members')).split(/[\n,，、;；]+/).map(n=>n.trim()).filter(Boolean);
    if(names.length<2 || names.length>50) throw new Error('请填写 2 至 50 位同行成员。');
    if(names.some(n=>n.length>24)) throw new Error('成员名字最多 24 个字符。');
    if(new Set(names).size!==names.length) throw new Error('成员名字不能重复，可以加一个昵称区分。');
    const members=names.map(name=>({id:uid(),name})), id=uid();
    commit(s=>{s.trips.push({id,...fields,members,me:members[0].id,expenses:[],transfers:[],demo:false});s.active=id;});
    page='overview';filter='all';query='';render();
  }
  closeModal();notify(edit?'行程信息已更新':'新行程已就绪，去记第一笔吧');
}
function manageMembers() {
  const t=trip();
  openModal('管理滑雪搭子', '新成员不会自动加入之前的费用分摊。', `<div>${t.members.map(m=>{const used=t.expenses.some(e=>e.payer===m.id || Object.hasOwn(e.shares,m.id)) || t.transfers.some(p=>p.from===m.id || p.to===m.id) || t.groups?.some(g=>g.people.includes(m.id));return `<div class="manage-member">${avatar(m.id)}<span class="person-name">${esc(m.name)} ${m.id===t.me?'<small>我</small>':''}</span><button class="icon-button" data-rename-member="${m.id}" aria-label="修改${esc(m.name)}的名字">${icon('edit')}</button><button class="icon-button" data-remove-member="${m.id}" ${used || m.id===t.me?'disabled':''} title="${used?'已参与账目的成员无法移除':m.id===t.me?'请先切换我的身份':'移除成员'}" aria-label="移除${esc(m.name)}">${icon('trash')}</button></div>`;}).join('')}</div><form id="add-member-form" class="manage-add"><div class="field"><label for="member-name">新成员</label><input id="member-name" name="name" maxlength="24" required placeholder="输入雪友的名字"></div><button class="button" type="submit">${icon('plus')}添加</button></form><div class="field" style="margin-top:24px"><label for="my-identity">我的身份</label><select id="my-identity">${t.members.map(m=>`<option value="${m.id}" ${m.id===t.me?'selected':''}>${esc(m.name)}</option>`).join('')}</select><small>切换后，“我已垫付”和“我待收回 / 支付”会按此成员显示。已参与账目的成员保留在账本中。</small></div>`, '<button class="button primary" data-action="close-modal">完成</button>');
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
  confirmModal(p?'记录已转账':'补记转账或预付',parties,()=>{
    const amount=toCents($('#transfer-amount').value, 1_000_000_000_000);
    const from=p?.from || $('#paid-by').value, to=p?.to || $('#paid-to').value;
    const date=$('#transfer-date').value;
    if(!validDate(date)) throw new Error('请填写转账日期。');
    if(from===to || !from || !to) throw new Error('请选不同的付款人和收款人。');
    if(!amount || (p && amount>p.amount)) throw new Error('请填写大于零且不超过待付款的金额。超额部分可另行补记。');
    updateTrip(current=>current.transfers.push({from,to,amount,id:uid(),date}));
    notify('转账已记录，余额已更新');
  },`<div class="field"><label for="transfer-amount">实付金额 · ${t.currency}</label><input id="transfer-amount" inputmode="decimal" value="${p?(p.amount/100).toFixed(2):''}" placeholder="0.00"></div>
    <div class="field"><label for="transfer-date">转账日期</label><input id="transfer-date" type="date" value="${today()}">
    <small>仅记录已经发生的付款，不会从任何账户扣款。</small></div>`);
}

function download(name, content, mime) {
  const url=URL.createObjectURL(new Blob([content],{type:mime})), link=document.createElement('a');
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function exportJSON() { download(`雪伴账本-${today()}.json`,exportBackup(state),'application/json;charset=utf-8');notify('备份已导出，请妥善保存'); }
function exportCSV() {
  const t=trip();
  const cell=value=>{let s=String(value);if(/^[\s]*[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
  const lines=[['记录类型','日期','费用名称 / 收款人','分类','垫付人 / 付款人',`金额 (${t.currency})`,'分摊方式','分摊明细','备注']];
  for(const e of [...t.expenses].sort((a,b)=>a.date.localeCompare(b.date))) lines.push([e.kind==='refund'?'退款':'费用',e.date,e.title,CATEGORIES[e.category].name,person(e.payer).name,(signed(e)/100).toFixed(2),splitNames[e.mode],Object.entries(e.shares).map(([id,n])=>`${person(id).name}: ${(signed(e,n)/100).toFixed(2)}`).join('；'),e.note]);
  for(const p of t.transfers) lines.push(['结算转账',p.date,person(p.to).name,'',person(p.from).name,(p.amount/100).toFixed(2),'','','不计入行程总支出']);
  download(`${t.name.replace(/[\\/:*?"<>|]/g,'-')}-费用明细.csv`,'\uFEFF'+lines.map(row=>row.map(cell).join(',')).join('\r\n'),'text/csv;charset=utf-8');notify('费用与转账明细已导出');
}
function backupModal() {
  openModal('数据备份','备份不包含邀请链接或管理权限。',`<div class="backup-options">${corruptRaw?`<button class="backup-option" data-action="export-raw">${icon('download')}<span><strong>下载原始账本</strong><small>保留无法读取的数据，便于之后恢复。</small></span></button>`:''}<button class="backup-option" data-action="export-json">${icon('download')}<span><strong>导出完整备份 · JSON</strong><small>包含所有行程、成员、费用和转账，可在其他设备导入。</small></span></button><button class="backup-option" data-action="export-csv">${icon('file')}<span><strong>导出当前行程 · CSV</strong><small>在 Excel 中查看账单明细，也方便发给搭子对账。</small></span></button><button class="backup-option" data-action="import-json">${icon('upload')}<span><strong>导入账本备份</strong><small>${corruptRaw?'导入有效备份以恢复使用，请先下载上方原始账本。':'导入的行程会作为独立副本，不恢复共享权限。'}</small></span></button></div><p class="section-intro" style="font-size:12px;margin:19px 0 0">清除浏览器数据会删除本地账本。建议定期导出；导入支持 24 MB 以内的 JSON 备份。</p>`, '<button class="button" data-action="close-modal">完成</button>');
}
async function importJSON(file) {
  const parsed = await readBackup(file);
  const recovery = !!corruptRaw;
  const { next, pristine, keepCount } = planImport(state, parsed, recovery);
  const detail = recovery ? '会替换原始损坏数据，请确认已下载原始备份。'
    : pristine ? '将移除未改动的示例，打开备份时选中的行程。' : '现有 ' + keepCount + ' 个行程会保留，新行程另存为副本。';
  const summary = parsed.trips.reduce((sum, t) => sum + t.expenses.length, 0);
  confirmModal(recovery ? '从备份恢复账本' : '导入账本副本',
    '将导入 <strong>' + parsed.trips.length + '</strong> 个行程、<strong>' + summary + '</strong> 笔费用。' + detail, () => {
      commit(s => Object.assign(s, next), { recovery });
      setPage('overview');
      notify('已导入备份');
    });
}
function showGroups() {
  const t=trip(), groups=t.groups || [];
  openModal('常用名单','按房间、去程车或返程车保存。更改名单不影响已记费用。',
    `<div class="saved-groups">${groups.map(g=>`<div class="saved-group"><div><strong>${esc(g.name)}</strong><p>${g.people.map(id=>esc(person(id).name)).join('、')}</p></div><button class="text-button" data-group-edit="${g.id}">编辑</button></div>`).join('')}</div>
    <form id="group-form"><div class="field"><label for="group-name">名单名称</label><input maxlength="32" required placeholder="例如：去程 1 号车" id="group-name"></div>
    <div class="participants">${t.members.map(m=>`<label class="group-check"><input type="checkbox" name="people" value="${m.id}">${avatar(m.id)}${esc(m.name)}</label>`).join('')}</div></form>`,
    '<button id="remove-group" hidden class="delete-button">删除名单</button><button class="button" data-action="close-modal">完成</button><button class="button primary" form="group-form" type="submit">保存名单</button>');
  let editing;
  document.querySelectorAll('[data-group-edit]').forEach(b=>b.onclick=()=>{
    editing=groups.find(g=>g.id===b.dataset.groupEdit);
    $('#group-name').value=editing.name;
    $('#remove-group').hidden=false;
    $('#group-form').querySelectorAll('input[type=checkbox]').forEach(el=>el.checked=editing.people.includes(el.value));
    $('#group-name').focus();
  });
  $('#remove-group').onclick=()=>{
    try {
      updateTrip(t=>t.groups=t.groups.filter(g=>g.id!==editing.id));
      showGroups();
    } catch(e) { formError(e); }
  };
  $('#group-form').onsubmit=event=>{
    event.preventDefault();
    const name=$('#group-name').value.trim(), people=new FormData(event.target).getAll('people');
    if (!name || !people.length) return formError('请填写名称和至少一位成员。');
    if (groups.some(g=>g.id!==editing?.id && g.name===name)) return formError('已有同名名单。');
    try {
      updateTrip(t=>{
        const group={name,people,id:editing?.id || uid()};
        if(!t.groups)t.groups=[];
        if(editing)t.groups[t.groups.findIndex(g=>g.id===editing.id)]=group;
        else t.groups.push(group);
      });
      showGroups();
      $('#group-name').placeholder='已保存，还可以继续添加';
    } catch(e) { formError(e); }
  };
}

function personalBill(id) {
  const t=trip(), m=person(id), info=balances(t)[id];
  if(!m) return;
  const pay=settlementPlan(t).filter(p=>p.from===id || p.to===id);
  const activity=t.expenses.filter(e=>e.payer===id || Object.hasOwn(e.shares,id));
  const transfers=t.transfers.filter(p=>p.from===id || p.to===id);
  const result=info.net===0?'已结清':(info.net>0?'待收 ':'待付 ')+money(Math.abs(info.net));
  const statement=[t.name+' · '+m.name+'的账单 · '+t.currency, '净垫付 '+money(info.paid)+' · 应摊 '+money(info.owed),
    '已转出 '+money(info.sent)+' · 已收到 '+money(info.received),result,''];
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
    statement.push(desc+' · 应摊 '+money(share)+payer+extra, ...parts.map(part=>'  '+part.label));
    return `<div class="bill-row"><div><strong>${esc(e.title)}</strong><small>${shortDate(e.date)} · ${esc(person(e.payer).name)}${e.kind==='refund'?'收退款':'垫付'} ${money(e.amount)}${esc(extra)}</small>
      ${parts.map(part=>`<small>${esc(part.label)}</small>`).join('')}</div><div><strong>${money(share)}</strong><small>${paid?'本人经手':'应摊'}</small></div></div>`;
  }).join('');
  const payment=p=>person(p.from).name+' 支付给 '+person(p.to).name+' '+money(p.amount);
  const records=transfers.map(p=>p.date+' '+payment(p));
  if(records.length) statement.push('','已转账',...records);
  if(pay.length) statement.push('','待结算',...pay.map(payment));
  statement.push('','截至 '+new Date().toLocaleString('zh-CN'));
  openModal(esc(m.name)+'的账单',esc(t.name)+' · '+esc(t.currency),
    `<div class="personal-summary"><strong>${result}</strong><p>净垫付 ${money(info.paid)} − 应摊 ${money(info.owed)}</p><p>＋ 已转出 ${money(info.sent)} − 已收到 ${money(info.received)}</p>${pay.map(p=>`<p>${esc(payment(p))}</p>`).join('')}</div>
    <h3 class="bill-title">我的分摊 · ${activity.length} 笔</h3>${detail || '<p>尚未参与费用。</p>'}
    ${records.length?`<h3 class="bill-title">转账记录</h3>${records.map(line=>`<p>${esc(line)}</p>`).join('')}`:''}`,
    '<button class="button" data-action="close-modal">完成</button><button id="copy-bill" class="button primary">复制个人账单</button>');
  $('#copy-bill').onclick=async()=>{
    try {await navigator.clipboard.writeText(statement.join('\n'));$('#copy-bill').textContent='已复制';}
    catch {openModal('个人账单','长按文字即可复制',`<div class="field"><textarea readonly id="personal-copy" rows="12">${esc(statement.join('\n'))}</textarea></div>`);$('#personal-copy').select();}
  };
}

function helpModal() {
  openModal('雪伴使用指南','',`<div class="help-content">
    <h3>1. 邀请朋友一起记</h3><p>创建行程并填写同行昵称，第一位是你。点「邀请雪友」开启共享，再将链接发到群里。其他人打开链接，选好自己的昵称即可。每个浏览器的身份独立。持链接者可编辑账本，请勿公开转发。</p>
    <h3>2. 每一晚、每一程单独算</h3><p>点「逐晚房费」或「往返车费」，为每行输入金额、点选参与人。可以用「常用名单」保存不同车次和房间。若整单按人晚比例分，选「按份数」。</p>
    <h3>3. 先对账，再转账</h3><p>点雪友姓名查看个人明细。分摊按整数分计算，余数较大者先分到尾分。自行完成转账后记录实付金额，支持部分转账、补记和撤销。商家退钱请选「记退款」，选择收到款项的人和享受退款的人。</p>
    <h3>4. 雪场信号不好时</h3><p>先在有网时打开行程。断网后可以本机记账，恢复网络后在打开的页面中自动同步。遇到冲突可保留两份核对。结算前请各自确认已同步。</p>
    <h3>5. 备份和隐私</h3><p>本机行程不会自动上传。关闭共享后，大家已保存的本机副本仍会保留。JSON 可备份账目，不能恢复邀请或管理权限。清除浏览器数据前请备份。一本账只用一种币种。</p>
    </div>`,'<button class="button primary" data-action="close-modal">知道了</button>');
}

async function copySettlement() {
  const t=trip(), plan=settlementPlan(t);
  const lines=[`【雪伴 · ${t.name}】`, `${t.currency} · 净支出 ${money(total(t))} · ${t.members.length} 人同行`, '', '待结算：', ...(plan.length?plan.map(p=>`${person(p.from).name} 支付给 ${person(p.to).name} ${money(p.amount)}`):['所有人的账已结清。']), '', '请实际转账后在账本里记录，以上方案会随新费用更新。','截至 '+new Date().toLocaleString('zh-CN')];
  const text=lines.join('\n');
  try{await navigator.clipboard.writeText(text);notify('结算清单已复制，可以发给雪友');}
  catch{openModal('结算清单','可选中下方文字手动复制。',`<div class="field"><textarea id="settlement-text" rows="12" readonly>${esc(text)}</textarea></div>`,'<button class="button primary" data-action="close-modal">完成</button>');$('#settlement-text').select();}
}

const actions={
  home:()=>setPage('overview'),
  'new-trip':()=>tripModal(),
  share:()=>sharing.manage(),
  groups:showGroups,
  'edit-trip':()=>tripModal(true),
  'add-expense':()=>{if(trip().members.length<1)manageMembers();else expenseModal();},
  'manage-members':manageMembers,
  transfer:()=>confirmSettlement(),
  lodging:()=>expenseModal(null,{category:'stay',itemize:true}),
  rides:()=>expenseModal(null,{category:'travel',itemize:true}),
  meal:()=>expenseModal(null,{category:'food',itemize:true}),
  refund:()=>expenseModal(null,{refund:true}),
  'close-modal':closeModal,
  'open-menu':()=>{$('.sidebar').classList.add('open');$('.mobile-overlay').classList.add('open');},
  'close-menu':()=>{$('.sidebar').classList.remove('open');$('.mobile-overlay').classList.remove('open');},
  'clear-filters':()=>{filter='all';query='';refreshExpenses();},
  'delete-trip':()=>{const t=trip();confirmModal('删除这次行程',`将删除“${esc(t.name)}”的所有成员、费用和转账记录。建议先导出备份，此操作无法撤销。`,()=>{commit(s=>{s.trips=s.trips.filter(x=>x.id!==t.id);s.active=s.trips[0].id;});notify('行程已删除');});},
  'export-json':exportJSON,
  'export-csv':exportCSV,
  'export-raw':()=>download(`雪伴原始账本-${today()}.json`,corruptRaw || rawSnapshot || '{}','application/json'),
  'import-json':()=>{$('#import-file').value='';$('#import-file').click();},
  'copy-settlement':copySettlement,
  backup:backupModal,
  help:helpModal,
};
document.addEventListener('click',event=>{
  const el=event.target.closest('[data-action],[data-bill],[data-page],[data-trip],[data-filter],[data-edit-expense],[data-settle],[data-undo-transfer],[data-delete-expense],[data-remove-member],[data-rename-member]');
  if(!el || el.disabled) return;
  event.preventDefault();
  try {
    if(el.dataset.action) actions[el.dataset.action]?.();
    else if(el.dataset.bill) personalBill(el.dataset.bill);
    else if(el.dataset.page) setPage(el.dataset.page, !!el.closest('#expenses-region'));
    else if(el.dataset.trip){const id=el.dataset.trip;commit(s=>s.active=id);setPage('overview');}
    else if(el.dataset.filter){filter=el.dataset.filter;refreshExpenses();}
    else if(el.dataset.editExpense) expenseModal(el.dataset.editExpense);
    else if(el.dataset.settle!==undefined) confirmSettlement(Number(el.dataset.settle));
    else if(el.dataset.undoTransfer){const id=el.dataset.undoTransfer;confirmModal('撤销转账记录','只撤销账本中的这条记录，并重新计算余额；不会撤回已实际支付的钱。',()=>{updateTrip(t=>t.transfers=t.transfers.filter(p=>p.id!==id));notify('转账记录已撤销');});}
    else if(el.dataset.deleteExpense){const id=el.dataset.deleteExpense;confirmModal('删除这笔费用','删除后会重新计算分摊和结算方案。已有转账记录会保留。',()=>{updateTrip(t=>t.expenses=t.expenses.filter(e=>e.id!==id));notify('费用已删除');});}
    else if(el.dataset.removeMember){const id=el.dataset.removeMember;confirmModal('移除成员',`确定从此行程移除 ${esc(person(id).name)} 吗？`,()=>{updateTrip(t=>t.members=t.members.filter(m=>m.id!==id));notify('成员已移除');});}
    else if(el.dataset.renameMember) renameMember(el.dataset.renameMember);
  } catch(error){if($('#modal').open)formError(error);else notify(error.message);}
});
document.addEventListener('input',event=>{
  const el=event.target;
  if(el.id==='expense-search') {
    query=el.value;
    const next=document.createElement('template');
    next.innerHTML=renderExpenses(page==='expenses');
    const filters=$('#expenses-region .filters');
    while(filters.nextSibling) filters.nextSibling.remove();
    const updated=next.content.querySelector('.filters');
    while(updated.nextSibling) filters.parentElement.append(updated.nextSibling);
  }
});
document.addEventListener('change',event=>{
  const el=event.target;
  if(el.id==='my-identity'){try{updateTrip(t=>t.me=el.value);notify('我的身份已切换');}catch(error){formError(error);}}
});
document.addEventListener('submit',event=>{
  event.preventDefault(); const form=event.target;
  try {
    if(form.id==='expense-form') expenseDraft.save();
    else if(form.id==='trip-form') saveTrip(form);
    else if(form.id==='add-member-form'){
      const name=String(new FormData(form).get('name')).trim();
      if(!name)throw new Error('请输入成员名字。');
      if(trip().members.some(m=>m.name===name))throw new Error('这个名字已在行程中，请换一个昵称。');
      if(trip().members.length>=50)throw new Error('一个行程最多添加 50 位成员。');
      updateTrip(t=>t.members.push({id:uid(),name}));manageMembers();notify('新雪友已加入');
    } else if(form.id==='rename-member-form'){
      const name=String(new FormData(form).get('name')).trim(), id=form.dataset.id;
      if(!name)throw new Error('请输入成员名字。');
      if(trip().members.some(m=>m.id!==id && m.name===name))throw new Error('成员名字不能重复。');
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
    state=validateState(JSON.parse(raw));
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
document.addEventListener('keydown',event=>{if(event.key==='Escape' && !$('#modal').open) actions['close-menu']();});
const sharing=setupSharing({
  current:trip,all:()=>state.trips,commit,openModal,closeModal,esc,notify,formError,
  refresh:()=>setPage('overview'),newTrip:()=>tripModal(),
});
render();
sharing.start();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js',{type:'module',updateViaCache:'none'}).catch(()=>{});
}
