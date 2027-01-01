import {allocate, balances, toCents, uid} from './ledger.js';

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
    names.join('、')+(names.length>1?' 各':' ')+(delta>0?'+':'−')+money(Math.abs(delta)));
  return '本笔引起的余额变化 · '+lines.join(' · ');
}

export function openEntry({t, existing, openModal, esc, avatar, money, today, onSave}) {
  const id = existing?.id || uid();
  const refund = existing?.kind === 'refund';
  // A previous itemized or unequal bill must keep its amounts when editing its name or payer.
  const fixed = existing && existing.mode !== 'equal';
  const original = existing ? Object.keys(existing.shares) : t.members.map(m => m.id);
  const selected = new Set(original);
  const symbol = new Intl.NumberFormat('en-US', {style:'currency', currency:t.currency})
    .formatToParts(0).find(part => part.type === 'currency').value;
  const payer = existing?.payer ?? t.me;
  const label = m => esc(m.name) + (m.id === t.me ? '（我）' : '');
  const options = t.members.map(m =>
    `<option value="${m.id}" ${m.id === payer ? 'selected' : ''}>${label(m)}</option>`).join('');
  const people = t.members.filter(m => !fixed || selected.has(m.id));
  // A shared receipt may have come in between two expenses for the same car.
  const prior = !existing && t.expenses.findLast(e=>{
    const ids=Object.keys(e.shares);
    return e.mode==='equal' && e.kind!=='refund' && ids.length<people.length
      && ids.length>1 && ids.every(id=>people.some(m=>m.id===id));
  });
  const previous = prior && people.filter(m=>Object.hasOwn(prior.shares, m.id)).map(m=>m.id);
  const reuse = previous && previous.length && previous.length < people.length;
  const previousName = reuse && prior.title!=='支出' ? prior.title : '最近名单';
  openModal(existing ? (refund ? '编辑退款' : '编辑支出') : '记一笔', '', `
    <form id="expense-form">
      <div class="amount-box">
        <label for="expense-amount">${esc(symbol)}</label>
        <input id="expense-amount" inputmode="decimal" enterkeyhint="done" aria-label="金额（${t.currency}）"
          maxlength="16" autocomplete="off" placeholder="0.00" ${fixed?'readonly':''}
          value="${existing ? (existing.amount / 100).toFixed(2) : ''}">
      </div>
      <input id="expense-title" class="description" aria-label="支出名称（选填）" maxlength="80"
        value="${esc(existing?.title || '')}" placeholder="写点什么（选填）" autocomplete="off">
      <div class="payer-row">
        <label for="expense-payer">${refund ? '谁收的' : '谁付的'}</label>
        <select id="expense-payer">${options}</select>
      </div>
      <div class="people-heading">
        <span>${fixed ? '原分摊' : '分给谁'} <span id="split-count"></span></span>
        ${reuse ? `<button type="button" id="same-people" class="text-button" aria-label="沿用${esc(previousName)}的名单，共 ${previous.length} 人">沿用<span class="reuse-title">${esc(previousName)} ·</span><span>${previous.length} 人</span></button>` : ''}
        ${fixed ? '' : '<button type="button" id="toggle-all" class="text-button"></button>'}
      </div>
      <div id="split-preview" role="status" aria-atomic="true" hidden></div>
      ${existing?'<div class="change-impact" id="edit-impact" role="status" aria-atomic="true" hidden></div>':''}
      ${!existing && t.members.length===1 ? '<p class="hint solo">这笔只计给你，之后加入的人不会自动分摊。</p>' : ''}
      ${fixed ? '<p class="hint">这笔旧账没有平分，保留原金额和每人的份额。</p>' : ''}
      <div class="participants">
        ${people.map(m=>`<label class="participant">
          <input type="checkbox" name="participant" value="${m.id}" ${selected.has(m.id)?'checked':''} ${fixed?'disabled':''}>
          ${avatar(m.id)}<span class="person-name">${label(m)}</span><span class="share-value"></span>
        </label>`).join('')}
      </div>
      ${existing?.note?`<p class="hint old-note">${esc(existing.note)}</p>`:''}
    </form>`,
    `${existing ? `<button class="delete-button" data-delete-expense="${id}">删除</button>` : ''}
     <button class="button primary save-expense" type="submit" form="expense-form">保存<span class="save-count"></span></button>`);

  const form = $('#expense-form');
  const input = $('#expense-amount');
  const checkboxes = [...form.querySelectorAll('input[name="participant"]')];
  const toggle = $('#toggle-all');
  const previewNames=$('#split-preview');
  const amount = () => toCents(input.value);
  function calculate() {
    const cents = amount();
    if (!cents) throw new Error('金额要大于 0。');
    if (!selected.size) throw new Error('请选至少一人分摊。');
    if (fixed) return existing.shares;
    const samePeople = original.length === selected.size && original.every(k=>selected.has(k));
    // Keep the original rounding order when a title or payer is edited.
    const ids = samePeople ? original : people.filter(m=>selected.has(m.id)).map(m=>m.id);
    return allocate(cents, ids);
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
    const count='· '+selected.size+' 人';
    $('#split-count').textContent=count;
    const saveCount=$('.save-count');
    if (saveCount) saveCount.textContent=count;
    if (toggle) {
      const all=selected.size===people.length;
      toggle.textContent=all?'清空':'全选';
      toggle.setAttribute('aria-label',all?'清空参与名单':'全选参与人');
      // Show whichever list is shorter. The original checklist stays in order.
      const included=selected.size<=people.length/2;
      const visible=people.filter(m=>selected.has(m.id)===included);
      const summary=all?'':!selected.size?'请至少选一人分摊':
        (included?'参与':'未参与')+' · '+visible.map(m=>m.id===t.me?'我':m.name).join('、');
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
  if (reuse) $('#same-people').onclick=()=>selectPeople(new Set(previous));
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
    payerHint.textContent = name.length>11 || payerSelect.offsetWidth<parseFloat(getComputedStyle(payerSelect).fontSize)*(name.length+1.8) ? '已选 '+name : '';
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
    save() {
      const title = $('#expense-title').value.trim() || (refund ? '退款' : '支出');
      const payer = $('#expense-payer').value;
      if (fixed) return onSave({...existing, title, payer});
      if (!input.value.trim()) {
        input.focus();
        throw new Error('请填金额。');
      }
      const shares = calculate();
      return onSave({
        ...(existing || {id, category:'other', date:today(), note:'', mode:'equal', values:{}}),
        title, payer, amount:amount(), shares,
      });
    }
  };
}
