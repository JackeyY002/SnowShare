import { CATEGORIES, uid, toCents, allocate, allocateItems, validDate } from './ledger.js';

const decimal = cents => (cents / 100).toFixed(2);
const nextDay = date => new Date(Date.parse(date + 'T12:00:00Z') + 86400000).toISOString().slice(0,10);

export function openEntry({ t, existing, category, itemize, refund, openModal, esc, icon, avatar, money, today, onSave }) {
  const ids = t.members.map(m => m.id);
  const previous = t.expenses.at(-1);
  const groups = t.groups || [];
  const shortcuts = groups.map(g => ({ name: g.name, people: g.people }));
  if (previous) shortcuts.push({ name: '同上一笔', people: Object.keys(previous.shares) });
  let mode = existing?.mode || (itemize ? 'items' : 'equal');
  const selected = new Set(existing ? Object.keys(existing.shares) : ids);
  let kind = existing?.kind || (refund ? 'refund' : 'expense');
  const values = {
    weights: existing?.mode === 'weights' ? { ...existing.values } : {},
    custom: existing?.mode === 'custom' ? Object.fromEntries(Object.entries(existing.shares).map(([id,n]) => [id,decimal(n)])) : {},
  };
  const initialCategory = existing?.category || category || previous?.category || 'lift';
  const initialDate = existing?.date || (itemize ? t.start : today());
  const lines = (existing?.items || []).map(line => ({ ...line, price: decimal(line.amount), people: [...line.people] }));
  const extras = Object.fromEntries(['tax','tip','discount'].map(key => [key,existing?.extras?.[key] ? decimal(existing.extras[key]) : '']));
  const participantOrder = people => {
    const prior = existing ? Object.keys(existing.shares) : [];
    // Preserve the rounding order on old bills when editing only their description.
    if (prior.length === people.size && prior.every(id => people.has(id))) return prior;
    return ids.filter(id => people.has(id));
  };
  const categoryOptions = Object.entries(CATEGORIES).map(([key,c]) =>
    `<option value="${key}" ${initialCategory === key ? 'selected' : ''}>${c.name}</option>`).join('');
  const payerOptions = t.members.map(m => `<option value="${m.id}" ${m.id === (existing?.payer || t.me) ? 'selected' : ''}>${esc(m.name)}${m.id===t.me?'（我）':''}</option>`).join('');
  const title = existing ? '编辑账目' : itemize && category === 'stay' ? '逐晚分房费' : itemize && category === 'travel' ? '分程记车费' : '记一笔';
  openModal(title, '', `<form id="expense-form">
    <div class="kind-tabs"><button type="button" data-kind="expense">支出</button><button type="button" data-kind="refund">商家退款</button></div>
    <div class="entry-money"><label for="expense-amount" id="amount-label">总金额</label>
      <div class="amount-input"><span>${t.currency}</span><input id="expense-amount" name="amount" inputmode="decimal" placeholder="0.00" autocomplete="off" value="${existing ? decimal(existing.amount) : ''}"></div></div>
    <div class="field-row"><div class="field"><label for="expense-category">分类</label><select id="expense-category" name="category">${categoryOptions}</select></div>
    <div class="field"><label id="payer-label" for="expense-payer">垫付人</label><select id="expense-payer" name="payer">${payerOptions}</select></div></div>
    <div class="field-row entry-basics"><div class="field"><label for="expense-title">名称</label><input id="expense-title" name="title" maxlength="80" value="${esc(existing?.title)}"></div>
    <div class="field"><label for="expense-date">日期</label><input id="expense-date" type="date" name="date" required value="${initialDate}"></div></div>
    <div class="segment-control" aria-label="分摊方式">${[['equal','均摊'],['weights','按份数'],['custom','定金额'],['items','逐项分']].map(([key,label])=>`<button type="button" data-mode="${key}">${label}</button>`).join('')}</div>
    <div id="participants"></div>
    <div id="split-summary" class="split-summary" aria-live="polite"></div>
    <div class="field entry-note"><label for="expense-note">备注（选填）</label><textarea id="expense-note" name="note" rows="2" maxlength="500" placeholder="例如包含停车费，不含油费">${esc(existing?.note)}</textarea></div>
  </form>`, `${existing ? `<button class="delete-button" data-delete-expense="${existing.id}">删除</button>` : ''}<button class="button" data-action="close-modal">取消</button><button class="button primary" type="submit" form="expense-form">${icon('check')}保存费用</button>`);

  const form = document.querySelector('#expense-form');
  const $ = selector => form.querySelector(selector);
  const cat = () => $('#expense-category').value;
  const label = () => CATEGORIES[cat()].name + (kind==='refund' ? '退款' : '');
  let manualAmount = $('#expense-amount').value;
  const lineName = i => cat()==='stay' ? '第 ' + (i + 1) + ' 晚' : cat()==='travel' ? ['去程','返程'][i] || '第 ' + (i+1) + ' 段' : '第 ' + (i+1) + ' 项';
  function newLine(copy = false) {
    const last = lines.at(-1);
    const base = $('#expense-date').value || t.start;
    const date = last && cat()==='stay' && validDate(last.date) ? nextDay(last.date)
      : cat()==='travel' && lines.length===1 ? t.end : base;
    return { label: lineName(lines.length), date, price: copy && last ? last.price : '', people: [...(last?.people || selected)] };
  }
  function quickPeople(index) {
    return `<div class="people-presets"><button type="button" data-choose="all" data-index="${index}">全员</button>${shortcuts.map((g,i)=>`<button type="button" data-choose="${i}" data-index="${index}">${esc(g.name)}</button>`).join('')}<button type="button" data-choose="none" data-index="${index}">清空</button></div>`;
  }
  function lineEditor(line, i) {
    return `<fieldset class="item-line">
      <legend>${lineName(i)}</legend>
      <div class="line-top"><input type="date" aria-label="第 ${i+1} 项日期" data-line="${i}" data-field="date" required value="${line.date}">
        <input inputmode="decimal" required aria-label="第 ${i+1} 项金额" data-line="${i}" data-field="price" placeholder="金额" value="${esc(line.price)}">
        <button type="button" class="icon-button" aria-label="移除第 ${i+1} 项" data-remove-line="${i}" ${lines.length===1?'disabled':''}>${icon('trash')}</button></div>
      <input class="line-title" aria-label="第 ${i+1} 项名称" data-line="${i}" data-field="label" placeholder="${lineName(i)}" maxlength="80" value="${esc(line.label)}">
      ${shortcuts.length ? quickPeople(i) : ''}
      <div class="line-people">${t.members.map(m=>`<button type="button" data-line-person="${m.id}" data-index="${i}" aria-pressed="${line.people.includes(m.id)}">${esc(m.name)}</button>`).join('')}</div>
      <div data-line-summary="${i}" class="line-summary"></div>
    </fieldset>`;
  }
  function draw() {
    const isItems = mode==='items', isRefund = kind==='refund';
    $('#expense-title').placeholder=label();
    $('#expense-amount').readOnly=isItems;
    $('#expense-amount').required=!isItems;
    $('#amount-label').textContent=(isRefund?'收到退款':'总金额')+(isItems?' · 按下方分项计算':'');
    $('#payer-label').textContent=isRefund?'谁收到退款':'谁先垫付';
    form.querySelectorAll('[data-kind],[data-mode]').forEach(button=>{
      const active=button.dataset.kind===kind || button.dataset.mode===mode;
      button.classList.toggle('selected',active);
      button.setAttribute('aria-pressed',String(active));
      if(button.dataset.mode==='items') button.textContent=({stay:'逐晚分',travel:'按路段',food:'按菜品'})[cat()] || '逐项分';
    });
    if (isItems) {
      if (!lines.length) {
        const first = newLine();
        first.price = manualAmount;
        lines.push(first);
        const nights = Math.min(120, Math.max(1, (Date.parse(t.end) - Date.parse(t.start)) / 86400000));
        const count = cat()==='stay' ? nights : cat()==='travel' ? 2 : 1;
        while (lines.length < count) lines.push(newLine());
      }
      const intro = cat()==='stay'?'共 '+lines.length+' 晚，按每晚房价和入住名单平分。整单按累计人晚分，请选「按份数」。'
        :cat()==='travel'?'分别填写去程、返程的费用，只选乘坐这一程的雪友。':'每项由所选成员平分。税、小费和优惠按每人小计占比分配。';
      $('#participants').innerHTML=`<p class="entry-hint">${intro}</p>${lines.map(lineEditor).join('')}
        <div class="add-line"><button type="button" class="button" data-add-line="blank">${icon('plus')}${({stay:'加一晚',travel:'加一段'})[cat()]||'加一项'}</button><button type="button" class="button" data-add-line="copy">复制上一项</button></div>
        <details class="extras" ${cat()==='food'||Object.values(extras).some(Boolean)?'open':''}><summary>税费、小费与优惠</summary><div>${Object.entries({tax:'税费',tip:'小费',discount:'优惠'}).map(([key,name])=>`<label>${name}<input data-extra="${key}" inputmode="decimal" value="${esc(extras[key])}" placeholder="0.00"></label>`).join('')}</div></details>`;
    } else {
      $('#expense-amount').value=manualAmount;
      $('#participants').innerHTML=`<div class="participants-head"><strong>${isRefund?'退款分给谁':'哪些人参与'}</strong><span>${selected.size} / ${ids.length}</span></div>
        ${mode==='weights'?'<p class="entry-hint">按每人的总份数分摊，例如每人住几晚或滑几天。</p>':''}
        ${quickPeople(-1)}<div class="participants">${t.members.map(m=>{
          const checked=selected.has(m.id);
          const value=values[mode]?.[m.id] ?? (mode==='weights'?'1':'');
          return `<div class="participant-row"><label><input type="checkbox" data-participant="${m.id}" ${checked?'checked':''}>${avatar(m.id)}<span>${esc(m.name)}</span></label>
            ${mode==='equal'?'':`<input class="share-input" data-share-input="${m.id}" aria-label="${esc(m.name)}的${mode==='weights'?'份数':'金额'}" value="${esc(value)}" inputmode="${mode==='weights'?'numeric':'decimal'}" placeholder="0" ${checked?'':'disabled'}>`}
            ${mode==='custom'?`<small>${t.currency}</small>`:`<span class="share-amount" data-share="${m.id}"></span>`}</div>`;
        }).join('')}</div>`;
    }
    preview();
  }
  function compute() {
    if (mode==='items') {
      const items=lines.map((line,i)=>{
        if(!validDate(line.date)) throw new Error('请填写每一项的日期。');
        if(!line.price || !line.people.length) throw new Error('请补齐'+lineName(i)+'的金额和参与人。');
        return { date:line.date, label:line.label.trim()||lineName(i), amount:toCents(line.price), people:line.people };
      });
      const charges=Object.fromEntries(Object.entries(extras).map(([key,value])=>[key,toCents(value||'0')]));
      const {amount,shares}=allocateItems(items,charges);
      return {amount,shares,items,extras:charges};
    }
    if(!manualAmount) throw new Error('输入金额，即可查看每人分摊。');
    const amount=toCents(manualAmount);
    const people=participantOrder(selected);
    const weights = mode==='equal' ? {} : Object.fromEntries(people.map(id=>[id,values[mode][id] || (mode==='weights' ? '1' : '0')]));
    if (!people.length) throw new Error('请至少选择一位成员。');
    if (mode==='custom') {
      const diff=amount-people.reduce((sum,id)=>sum+toCents(weights[id]),0);
      if(diff) throw new Error('已分配 '+money(amount-diff)+'，'+(diff>0?'还差':'超出')+money(Math.abs(diff))+'。');
    }
    return { amount, shares:allocate(amount,people,mode,weights), values:weights };
  }
  function preview() {
    const summary=$('#split-summary');
    const each=form.querySelectorAll('[data-share]');
    if (mode==='items') {
      $('#expense-amount').value='';
      lines.forEach((line,i)=>{
        const el=$('[data-line-summary="'+i+'"]');
        el.textContent=line.people.length+' 人参与';
        try {
          const parts=Object.values(allocate(toCents(line.price),line.people));
          el.textContent+=' · 每人 '+money(Math.min(...parts))+(Math.max(...parts)!==Math.min(...parts)?' 至 '+money(Math.max(...parts)):'');
        } catch {}
      });
    }
    try {
      const {amount,shares}=compute();
      if(mode==='items') $('#expense-amount').value=decimal(amount);
      each.forEach(node=>node.textContent=Object.hasOwn(shares,node.dataset.share)?money(shares[node.dataset.share]):'不参与');
      summary.className='split-summary';
      const previewRows=mode==='items'?t.members.filter(m=>Object.hasOwn(shares,m.id)).map(m=>`<div><span>${esc(m.name)}</span><strong data-share="${m.id}">${money(shares[m.id])}</strong></div>`).join(''):'';
      summary.innerHTML=`${Object.keys(shares).length} 人参与 · ${kind==='refund'?'退款':'合计'} ${money(amount)}${previewRows || (mode!=='custom'?' · 尾分按余数和名单顺序分配':'')}`;
    } catch (error) {
      each.forEach(node=>node.textContent=selected.has(node.dataset.share)?'—':'不参与');
      summary.className='split-summary invalid';
      summary.textContent=error.message;
    }
  }
  form.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button) return;
    const d=button.dataset;
    if (d.mode) mode=d.mode;
    else if (d.kind) kind=d.kind;
    else if (d.choose) {
      const people=d.choose==='all'?ids:d.choose==='none'?[]:shortcuts[Number(d.choose)].people;
      if(d.index==='-1'){selected.clear();people.forEach(id=>selected.add(id));}
      else lines[Number(d.index)].people=ids.filter(id=>people.includes(id));
    } else if (d.linePerson) {
      const line=lines[Number(d.index)];
      line.people=ids.filter(id=>line.people.includes(id)!==(id===d.linePerson));
      button.setAttribute('aria-pressed',String(line.people.includes(d.linePerson)));
      preview();
      return;
    } else if (d.addLine) {
      if(lines.length>=120) return;
      lines.push(newLine(d.addLine==='copy'));
    } else if (d.removeLine!==undefined) lines.splice(Number(d.removeLine),1);
    else return;
    draw();
    if (d.addLine) form.querySelectorAll('input[data-field="price"]')[lines.length-1].focus();
  });
  form.addEventListener('change',event=>{
    const el=event.target;
    if(el.dataset.participant) {
      if(el.checked) selected.add(el.dataset.participant);
      else selected.delete(el.dataset.participant);
      draw();
    } else if(el.id==='expense-category') draw();
  });
  form.addEventListener('input',event=>{
    const el=event.target, d=el.dataset;
    if(d.shareInput) values[mode][d.shareInput]=el.value;
    else if(d.extra) extras[d.extra]=el.value;
    else if(d.field) lines[Number(d.line)][d.field]=el.value;
    else if(el.id==='expense-amount') manualAmount=el.value;
    else return;
    preview();
  });
  draw();
  if (!existing && mode!=='items') $('#expense-amount').focus({preventScroll:true});
  return {
    save() {
      const data=new FormData(form);
      const date=data.get('date');
      if(!validDate(date)) throw new Error('请填写有效日期。');
      const expense={
        id:existing?.id || uid(), title:data.get('title').trim() || label(), date, category:cat(),
        payer:data.get('payer'), kind, mode, ...compute(), note:data.get('note').trim(),
      };
      onSave(expense);
    },
  };
}
