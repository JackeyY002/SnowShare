import { tr, day, english, listSeparator, displayTitle, personCount } from './i18n.js';
import * as ledger from './ledger.js';
import { attachExtras, extrasMarkup } from './photo.js';
const {allocate, balances, toCents, uid, refundShares}=ledger;

const $ = selector => document.querySelector(selector);

// Only this expense's effect is shown. An unrelated repayment or another
// skier's new expense can change the total, never the difference shown here.
export function balanceChange(members,original,updated,money) {
  const forRow=row=>balances({members,expenses:row?[row]:[],transfers:[]});
  const before=forRow(original),after=forRow(updated);
  const groups=new Map();
  for (const {id,name} of members) {
    const delta=after[id].net-before[id].net;
    if (!delta) continue;
    if (!groups.has(delta)) groups.set(delta,[]);
    groups.get(delta).push(name);
  }
  if (!groups.size) return '';
  const lines=Array.from(groups,([delta,names])=>
    names.join(listSeparator())+(names.length>1?tr(' 各'):' ')+(delta>0?'+':'−')+money(Math.abs(delta)));
  return tr('本笔引起的余额变化 · ')+lines.join(' · ');
}

// A car, another car and a room can alternate. This is just a view of the
// existing receipts. Never copy a payer, price or fixed shares into a new one.
export function recentRosters(t) {
  const choices=[];
  for (let i=t.expenses.length-1;i>=0 && choices.length<3;i--) {
    const row=t.expenses[i];
    if (row.mode!=='equal' || row.kind==='refund') continue;
    const ids=new Set(Object.keys(row.shares));
    if (ids.size<2 || ids.size>=t.members.length ||
        choices.some(c=>c.ids.size===ids.size && [...ids].every(id=>c.ids.has(id)))) continue;
    if (t.members.filter(m=>ids.has(m.id)).length===ids.size) choices.push({ids,title:row.title});
  }
  return choices;
}

export function openEntry({t, existing, openModal, esc, avatar, money, receiptName, today, onSave, onRefund, readPhoto, onLost}) {
  const id = existing?.id || uid();
  const refund = existing?.kind === 'refund';
  // A previous itemized or unequal bill must keep its amounts when editing its name or payer.
  const returned=existing?t.expenses.reduce((n,e)=>n+(e.refundOf===id?e.amount:0),0):0;
  const fixed=existing && (existing.mode!=='equal' || returned>0);
  const canRefund=existing && !refund && returned<existing.amount && onRefund && refundShares;
  const original = existing ? Object.keys(existing.shares) : t.members.map(m => m.id);
  const selected = new Set(original);
  const symbol = new Intl.NumberFormat('en-US', {style:'currency', currency:t.currency})
    .formatToParts(0).find(part => part.type === 'currency').value;
  const payer = existing?.payer ?? t.me;
  const label = m => esc(m.name) + (m.id === t.me ? tr('（我）') : '');
  const options = t.members.map(m =>
    `<option value="${m.id}" ${m.id === payer ? 'selected' : ''}>${label(m)}</option>`).join('');
  const people = t.members.filter(m => !fixed || selected.has(m.id));
  const rosters=existing?[]:recentRosters(t);
  const [prior]=rosters, more=rosters.length>1;
  const previousName=prior?.title && prior.title!=='支出'?prior.title:tr('最近名单');
  function rosterText(ids,forChoice=false) {
    const include=ids.size<=people.length/2;
    const names=people.filter(m=>ids.has(m.id)===include).map(m=>!forChoice && m.id===t.me?tr('我'):receiptName?.(m.id) ?? m.name);
    return (include?tr('参与'):tr('未参与'))+' · '+names.join(listSeparator());
  }
  openModal(existing ? (refund ? tr('编辑退款') : tr('编辑支出')) : tr('记一笔'), day(existing?.date), `
    <form id="expense-form" novalidate>
      <div class="amount-box">
        <label for="expense-amount">${esc(symbol)}</label>
        <input id="expense-amount" inputmode="decimal" enterkeyhint="next" aria-label="${tr('金额（{0}）',t.currency)}"
          maxlength="16" autocomplete="off" placeholder="0.00" ${fixed?'readonly':''}
          value="${existing ? (existing.amount / 100).toFixed(2) : ''}">
      </div>
      <input id="expense-title" class="description" aria-label="${tr('简短描述（必填）')}" maxlength="80" required enterkeyhint="done"
        value="${esc(existing?displayTitle(existing,t):'')}" placeholder="${tr('简短描述（必填）')}" autocomplete="off">
      ${extrasMarkup()}
      <div class="payer-row">
        <label for="expense-payer">${refund ? tr('谁收的') : tr('谁付的')}</label>
        <select id="expense-payer">${options}</select>
      </div>
      <div class="people-heading">
        <span>${fixed ? tr('原分摊') : tr('分给谁')} <span id="split-count"></span></span>
        ${prior ? `<div class="reuse-roster">
          <button type="button" id="same-people" class="text-button" aria-label="${tr('沿用{0}的名单，共 {1} 人',esc(previousName),prior.ids.size)}">${tr('沿用')}${more?'':'<span class="reuse-title">'+esc(previousName)+' ·</span>'}<span>${personCount(prior.ids.size)}</span></button>
          ${more?`<button type="button" class="text-button" id="more-people" aria-label="${tr('查看最近名单')}" aria-controls="recent-rosters" aria-expanded="false"></button>`:''}
        </div>` : ''}
        ${fixed ? '' : '<button type="button" id="toggle-all" class="text-button"></button>'}
      </div>
      <div id="split-preview" role="status" aria-atomic="true" hidden></div>
      ${existing?'<div class="change-impact" id="edit-impact" role="status" aria-atomic="true" hidden></div>':''}
      ${!existing && t.members.length===1 ? `<p class="hint solo">${tr('这笔只计给你，之后加入的人不会自动分摊。')}</p>` : ''}
      ${returned ? '<p class="hint">'+tr('已退 {0}。先删除对应退款，才能改金额、名单或删除原单。',money(returned))+'</p>':
        fixed ? `<p class="hint">${tr('这笔旧账没有平分，保留原金额和每人的份额。')}</p>` : ''}
      <div class="participants">
        ${more?`<div id="recent-rosters" hidden role="group" aria-label="${tr('选择最近名单')}">
          ${rosters.map(({ids,title},i)=>`<button type="button" data-use-roster="${i}">
            <strong>${title && title!=='支出'?esc(title):english?tr('费用'):tr('支出')} · ${personCount(ids.size)}</strong>
            <span>${esc(rosterText(ids,true))}</span>
          </button>`).join('')}
        </div>`:''}
        ${people.map(m=>`<label class="participant">
          <input type="checkbox" name="participant" value="${m.id}" ${selected.has(m.id)?'checked':''} ${fixed?'disabled':''}>
          ${avatar(m.id)}<span class="person-name">${label(m)}</span><span class="share-value"></span>
        </label>`).join('')}
      </div>
    </form>`,
    `${existing ? `<button class="delete-button" data-delete-expense="${id}">${tr('删除')}</button>` : ''}
     ${canRefund?`<button id="record-refund" class="text-button" type="button" aria-label="${tr('记退款')}">${english?tr('退款'):tr('记退款')}</button>`:''}
     <button class="button primary save-expense" type="submit" form="expense-form">${tr('保存')}<span class="save-count"></span></button>`);
  if (canRefund) $('#record-refund').onclick=onRefund;

  const form = $('#expense-form');
  const input = $('#expense-amount');
  const extras=attachExtras(form,existing,readPhoto,onLost,!refund);
  const description=$('#expense-title');
  const initialTitle=description.value;
  input.addEventListener('keydown',event=>{
    if (event.key==='Enter' && !event.isComposing && event.keyCode!==229) {
      event.preventDefault();
      description.focus();
    }
  });
  description.oninput=()=>{
    description.removeAttribute('aria-invalid');
    $('#form-error').classList.remove('visible');
  };
  const checkboxes = [...form.querySelectorAll('input[name="participant"]')];
  const toggle = $('#toggle-all');
  const previewNames=$('#split-preview');
  const amount = () => toCents(input.value);
  function calculate() {
    const cents = amount();
    if (!cents) throw new Error(tr('金额要大于 0。'));
    if (!selected.size) throw new Error(tr('请选至少一人分摊。'));
    if (fixed) return existing.shares;
    const samePeople = original.length === selected.size && original.every(k=>selected.has(k));
    // Keep the original rounding order when a title or payer is edited.
    const ids = samePeople ? original : people.filter(m=>selected.has(m.id)).map(m=>m.id);
    // A few old backups use numeric-string IDs. Split in the same order
    // JSON object keys will have when the cloud verifies those cents.
    return allocate(cents,Object.keys(Object.fromEntries(ids.map(id=>[id,0]))));
  }
  function preview() {
    let shares = {};
    try { shares = calculate(); } catch { /* Show validation when saving, not while typing. */ }
    if (existing) {
      const impact=$('#edit-impact');
      const change=Object.keys(shares).length ? balanceChange(t.members,existing,
        {...existing,amount:amount(),payer:payerSelect.value,shares},money) : '';
      if (change!==impact.textContent) {
        impact.textContent=change;
        impact.hidden=!change;
        impact.scrollTop=0;
        if (impact.scrollHeight>impact.clientHeight) impact.tabIndex=0;
        else impact.removeAttribute('tabindex');
      }
    }
    const count='· '+personCount(selected.size);
    $('#split-count').textContent=count;
    const saveCount=$('.save-count');
    if (saveCount) saveCount.textContent=count;
    if (toggle) {
      const all=selected.size===people.length;
      toggle.textContent=all?tr('清空'):tr('全选');
      toggle.setAttribute('aria-label',all?tr('清空参与名单'):tr('全选参与人'));
      // Show whichever list is shorter. The original checklist stays in order.
      const summary=all?'':!selected.size?tr('请至少选一人分摊'):rosterText(selected);
      if (summary!==previewNames.textContent) {
        previewNames.textContent=summary;
        previewNames.hidden=!summary;
        previewNames.scrollTop=0;
        if (previewNames.scrollHeight>previewNames.clientHeight) previewNames.tabIndex=0;
        else previewNames.removeAttribute('tabindex');
      }
    }
    for (const box of checkboxes) {
      const part = shares[box.value];
      box.closest('.participant').querySelector('.share-value').textContent =
        box.checked && Number.isSafeInteger(part) ? money(part) : '';
    }
    $('#form-error').classList.remove('visible');
  }
  function selectPeople(ids) {
    selected.clear();
    for (const box of checkboxes) {
      box.checked = ids.has(box.value);
      if (box.checked) selected.add(box.value);
    }
    form.dispatchEvent(new Event('input',{bubbles:true}));
    preview();
  }
  if (prior) $('#same-people').onclick=()=>selectPeople(prior.ids);
  if (more) {
    const button=$('#more-people'), list=$('#recent-rosters');
    const show=open=>{
      // A bottom sheet should not move the control away from the user's thumb.
      if (open) list.style.setProperty('--list-height',list.parentElement.clientHeight+'px');
      list.hidden=!open;
      button.setAttribute('aria-expanded',String(open));
      button.setAttribute('aria-label',open?tr('收起最近名单'):tr('查看最近名单'));
      $('.save-expense').disabled=open;
      $('.participants').scrollTop=0;
      if (open) list.querySelector('button').focus();
    };
    button.onclick=()=>show(list.hidden);
    for (const option of list.querySelectorAll('button')) option.onclick=()=>{
      selectPeople(rosters[Number(option.dataset.useRoster)].ids);
      button.focus();
      previewNames.scrollIntoView({block:'nearest'});
    };
    form.addEventListener('input',()=>{if (!list.hidden)show(false);});
    form.addEventListener('keydown',event=>{
      if (event.key==='Escape' && !list.hidden) {
        event.preventDefault();
        show(false);
        button.focus();
      }
    });
  }
  if (toggle) toggle.onclick=()=>selectPeople(new Set(selected.size===people.length?[]:people.map(m=>m.id)));
  for (const box of checkboxes) {
    box.onchange=()=>{
      if (box.checked) selected.add(box.value);
      else selected.delete(box.value);
      preview();
    };
  }
  const payerSelect = $('#expense-payer');
  const payerHint = document.createElement('small');
  payerSelect.closest('.payer-row').after(payerHint);
  function showPayer() {
    const name = payerSelect.selectedOptions[0].text;
    payerHint.textContent = name.length>11 || payerSelect.offsetWidth<parseFloat(getComputedStyle(payerSelect).fontSize)*(name.length+1.8) ? tr('已选 ')+name : '';
    payerHint.hidden = !payerHint.textContent;
  }
  payerSelect.onchange=()=>{showPayer();preview();};
  showPayer();
  if (typeof ResizeObserver==='function') {
    const sizeObserver=new ResizeObserver(()=>{
      if (!payerSelect.isConnected) return sizeObserver.disconnect();
      showPayer();
    });
    sizeObserver.observe(payerSelect);
  }
  input.addEventListener('input', preview);
  preview();
  if (!fixed) input.focus({preventScroll:true});
  return {
    hidePhoto:extras.hide,refreshPhoto:extras.labels,
    save() {
      if (!input.value.trim()) {
        input.focus();
        throw new Error(tr('请填金额。'));
      }
      const shares=calculate();
      const title=description.value.trim();
      const legacy=existing && existing.title.trim()===title && !ledger.hasDescription?.(existing.title);
      if (!legacy && !ledger.hasDescription?.(title)) {
        description.setAttribute('aria-invalid','true');
        requestAnimationFrame(()=>{ if (description.isConnected) description.focus(); });
        throw new Error(ledger.hasDescription?tr('请填写简短描述，例如停车或住宿。'):tr('请刷新页面后再记账。'));
      }
      const row={
        ...(existing || {id,category:'other',date:today(),mode:'equal',values:{}}),
        title:existing && (legacy || description.value===initialTitle) ? existing.title : title,payer:payerSelect.value,
        amount:fixed?existing.amount:amount(),shares,
      };
      return onSave(row,null,extras.collect(row));
    }
  };
}

// Only reached from a saved purchase or its linked credit. A refund is not a
// settlement. The person who received the cash may be outside the original split.
export function openRefund({t,existing,source,openModal,esc,avatar,money,today,onSave,refundCorrection,readPhoto,onLost}) {
  if (!source || source.kind==='refund' || !refundShares) throw new Error(tr('请刷新旅程后从原支出记退款。'));
  const id=existing?.id || uid(), full=source.mode!=='equal';
  const previous=t.expenses.filter(e=>e.refundOf===source.id && e.id!==id).reduce((n,e)=>n+e.amount,0);
  const left=source.amount-previous;
  const amount=existing?.amount || (full?left:0);
  const beneficiaries=t.members.filter(m=>Object.hasOwn(source.shares,m.id));
  const title=ledger.hasDescription?.(source.title)?source.title:'原单退款';
  const label=m=>esc(m.name)+(m.id===t.me?tr('（我）'):'');
  const date=existing?tr('退款 ')+day(existing.date)+' · ':'';
  openModal(existing?tr('修改退款'):tr('记商家退款'),date+tr('原单 ')+day(source.date)+' · '+esc(displayTitle(source))+tr(' · 原付 ')+money(source.amount),
    `<form id="expense-form">
      <div class="field"><label for="expense-amount">${tr('实际退款 ·')} ${t.currency}</label>
        <input id="expense-amount" inputmode="decimal" placeholder="0.00" maxlength="16"
          value="${amount?(amount/100).toFixed(2):''}" ${full?'readonly':''}>
        <small>${full?tr('按原份额全额退回'):(previous?tr('已退 {0}，',money(previous)):'')+tr('最多可退 ')+money(left)}</small>
      </div>
      <div class="field"><label for="expense-payer">${tr('谁收到了退款')}</label>
        <select id="expense-payer">
          <option value="">${tr('选择实际收款人')}</option>
          ${t.members.map(m=>`<option value="${m.id}" ${existing?.payer===m.id?'selected':''}>${label(m)}</option>`).join('')}
        </select>
      </div>
      ${extrasMarkup()}
      <small id="rounding-change" role="status" hidden></small>
      <div class="people-heading">${tr('按原单抵扣 ·')} ${personCount(beneficiaries.length)}</div>
      <div class="participants">
        ${beneficiaries.map(m=>`<div class="participant credit-share">${avatar(m.id)}<span class="person-name">${label(m)}</span><span class="share-value"></span></div>`).join('')}
      </div>
    </form>`,
    `${existing?`<button class="delete-button" data-delete-expense="${id}">${tr('删除')}</button>`:''}
     <button class="button primary save-expense" type="submit" form="expense-form">${tr('保存退款')}</button>`);
  const input=$('#expense-amount'), receiver=$('#expense-payer');
  const extras=attachExtras($('#expense-form'),existing,readPhoto,onLost);
  const portions=[...document.querySelectorAll('.credit-share .share-value')];
  const split=cents=>existing?.amount===cents?existing.shares:refundShares(t,source,cents,id);
  const correctionFor=(cents,shares)=>existing && existing.amount!==cents && previous
    ? refundCorrection?.(t,existing,shares) || null : null;
  function preview(){
    let shares,cents;
    try {cents=toCents(input.value);shares=split(cents);} catch { /* Validate on submit. */ }
    const plan=shares && correctionFor(cents,shares);
    const note=$('#rounding-change');
    note.hidden=!plan;
    note.textContent=plan?tr('会调整同单其余退款的尾分。')+(receiver.value?balanceChange(t.members,
      plan.impact,{...existing,amount:cents,payer:receiver.value,shares},money):''):'';
    portions.forEach((el,i)=>el.textContent=shares?money(shares[beneficiaries[i].id]):'');
    $('#form-error').classList.remove('visible');
  }
  const receiverHint=document.createElement('small');
  receiver.after(receiverHint);
  function showReceiver() {
    const name=receiver.selectedOptions[0].text;
    const room=receiver.offsetWidth/parseFloat(getComputedStyle(receiver).fontSize);
    receiverHint.textContent=receiver.value && name.length+1.8>room?tr('已选 ')+name:'';
    receiverHint.hidden=!receiverHint.textContent;
  }
  input.oninput=preview;
  receiver.onchange=()=>{
    showReceiver();
    preview();
    receiver.scrollIntoView({block:'center',behavior:'instant'});
  };
  showReceiver();
  preview();(full?receiver:input).focus({preventScroll:true});
  return {hidePhoto:extras.hide,refreshPhoto:extras.labels,save(){
    const cents=toCents(input.value), shares=split(cents);
    if (previous && existing && cents!==existing.amount && !refundCorrection)
      throw new Error(tr('页面刚更新，请刷新旅程后核对原单，再修改退款。'));
    if (!receiver.value) { receiver.focus(); throw new Error(tr('请选择实际收到商家退款的人。')); }
    const row={
      ...(existing || {id,kind:'refund',refundOf:source.id,category:'other',date:today(),mode:'custom',note:'',title}),
      payer:receiver.value,amount:cents,shares,
    };
    return onSave(row,correctionFor(cents,shares),extras.collect(row));
  }};
}
