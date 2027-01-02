import {editExpense} from './cloud-fixture.mjs';
// Same payment across two members. All identities, photos and storage are isolated.
import {assert,run,url,click,action,close,device,register,newBook,expense,save,latest,shot,fit,inspect,bucket,net,modalClosed,bookId,ready,shots} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';

const field='#expense-category', title='#expense-title', amount='#expense-amount';
const toggle=p=>click(p,'.entry-extras summary');
const edit=(p,row)=>editExpense(p,'[data-edit-expense="'+row.id+'"]');
const parking='北坡停车', note='仅供同团核对', categories={stay:'住宿',travel:'交通',food:'餐饮',gear:'装备租赁',lift:'雪票'};
const capture=async(p,name)=>{
  await ready(p);await fit(p);
  await p.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  await shot(p,'category-'+name);
};
async function grouped(p,name) {
  const grouped=await p.locator('#extras-state').evaluate((n,name)=>{
    return [name,'有备注','有小票'].every(text=>{
      const i=n.textContent.indexOf(text);if(i<0)return false;
      const range=document.createRange();
      range.setStart(n.firstChild,i);range.setEnd(n.firstChild,i+text.length);
      return range.getClientRects().length===1;
    });
  },name);
  assert(grouped,'Avoid breaking a single phrase over two lines');
}
async function image(p) {
  const png=await p.evaluate(()=>{
    const c=document.createElement('canvas');c.width=480;c.height=260;
    const d=c.getContext('2d');d.fillStyle='white';d.fillRect(0,0,480,260);
    d.fillStyle='#183665';d.font='bold 28px system-ui';d.fillText('DEMO · PARKING    $18.01',26,68);
    return c.toDataURL().split(',')[1];
  });
  await p.setInputFiles('#photo-file',{name:'sample.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await p.waitForSelector('#photo-preview img');
  await p.locator('#photo-preview img').evaluate(img=>img.decode());
}
async function expectMark(p,row) {
  const button=p.locator('[data-edit-expense="'+row.id+'"]');
  const marked=row.kind!=='refund' && row.category!=='other';
  assert.equal(await button.locator('.category-icon').isVisible(),marked);
  assert.equal(await button.locator('.avatar').count(),marked?0:1);
  if(marked){
    const name=categories[row.category];
    assert.equal(await button.locator('.category-mark').getAttribute('title'),name);
    assert((await button.ariaSnapshot()).includes('分类 '+name));
  }
}
async function backup(p) {
  await action(p,'backup');
  const d=p.waitForEvent('download');await action(p,'export-json');
  const file=await d,stream=await file.createReadStream(),parts=[];
  for await(const part of stream)parts.push(part);
  await file.delete();await close(p);
  return Buffer.concat(parts);
}
async function legacy() {
  const t=demoState().trips[0];
  t.expenses[0].title='  旧房费  ';t.expenses[0].note='分两晚\r\n注意核对';
  t.expenses.push({...t.expenses[0],id:'old',category:'other',title:'支出'});
  await seedBooks('past',1,t);
  const p=await device('past',1120);
  await p.setViewportSize({width:1120,height:1290});
  await p.goto(url);await p.waitForSelector('.journey');
  const id=await bookId(p);await click(p,'.journey');
  for(const row of t.expenses)await expectMark(p,row);
  const shapes=await p.locator('.category-icon').evaluateAll(nodes=>nodes.map(n=>n.innerHTML));
  assert.equal(new Set(shapes).size,5);
  await capture(p,'five-desktop');
  await p.locator('#expenses-region').screenshot({path:shots+'/category-five.png'});
  await p.setViewportSize({width:390,height:844});
  await capture(p,'five-mobile');
  await edit(p,t.expenses[0]);await toggle(p);
  assert.equal(await p.inputValue(field),'stay');
  await p.selectOption(field,'travel');await save(p);
  assert.deepEqual((await latest(p,id)).expenses[0],{...t.expenses[0],category:'travel'});
  const old=t.expenses.at(-1);
  await edit(p,old);await toggle(p);assert.equal(await p.inputValue(field),'other');
  await p.selectOption(field,'stay');await save(p);
  assert.deepEqual((await latest(p,id)).expenses.at(-1),{...old,category:'stay'});
  await expense(p,'18.01','北坡回程拼车',null,[0,4,5]);
  await toggle(p);await p.selectOption(field,'travel');await save(p);
  await expense(p,'8','途中补给',null,[0,4,5],true);
  assert.equal(await p.inputValue(field),'other');await save(p);
  assert.equal((await latest(p,id)).expenses.at(-1).category,'other');
  await p.setViewportSize({width:320,height:725});
  const long='太浩湖北坡停车场返程拼车费（第二辆车）'+'雪场至住宿'.repeat(11);
  await expense(p,'1000000',long,1,[0,1,3,5]);
  await toggle(p);await p.selectOption(field,'travel');await image(p);await save(p);
  const last=(await latest(p,id)).expenses.at(-1);assert(last.photo);assert.equal(last.title,long);
  const row=p.locator('[data-edit-expense="'+last.id+'"]');await expectMark(p,last);
  assert.match(await row.innerText(),/由阿泽支付.*有小票/);
  assert.match(await row.innerText(),/1,000,000\.00/);
  await row.evaluate(n=>n.scrollIntoView({block:'center'}));await capture(p,'long-320');
  await inspect(p);
  console.log('PASS legacy placeholder, five shapes, preserving original text and CRLF, partial roster reuse without category');
}
await run(async()=>{
  console.log('build',BUILD_VERSION.label);
  const a=await device('owner',320), b=await device('driver',390);
  await a.goto(url);await register(a,'小满');await newBook(a,'太浩湖滑雪','阿泽、可可');
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link'),id=new URL(link).hash.slice(6).split('.')[0];await close(a);
  await b.goto(link);await register(b,'阿泽');await b.getByRole('button',{name:'阿泽',exact:true}).click();
  await b.waitForSelector('#expenses-region');await latest(a,id);
  // Two fields and Enter. Do not infer a category even with a matching description.
  await action(b,'add-expense');
  assert.equal(await b.locator('.quick-titles,[aria-label=常用描述]').count(),0);
  assert.equal(await b.innerText('#extras-state'),'选填');assert(await b.isHidden(field));
  await b.fill(amount,'18.01');await b.press(amount,'Enter');assert(await b.isVisible(title));
  assert(await b.locator(title).evaluate(n=>document.activeElement===n));
  await b.fill(title,parking);await capture(b,'entry-390');
  await b.press(title,'Enter');await modalClosed(b);
  const initial=(await latest(a,id)).expenses[0];
  assert.equal(initial.category,'other');assert.equal(initial.title,parking);
  assert.deepEqual(Object.values(initial.shares),[601,600,600]);await expectMark(a,initial);
  await capture(a,'plain-320');
  await edit(b,initial);await toggle(b);
  assert(await b.isVisible('#choose-photo'));
  assert.equal(await b.locator('#photo-warning,[aria-describedby~="photo-warning"]').count(),0);
  await b.fill('#expense-note',note);
  await image(b);assert.equal(bucket.writes,0);await save(b);
  const base=(await latest(a,id)).expenses[0];
  assert(base.photo);assert.deepEqual(base,{...initial,photo:base.photo,note});
  await edit(a,base);await toggle(a);
  assert.equal(await a.getByRole('combobox',{name:'分类',exact:true}).count(),1);
  assert.deepEqual(await a.locator(field+' option').allTextContents().then(x=>x.sort()),['不分类',...Object.values(categories)].sort());
  await a.selectOption(field,'travel');assert.equal(await a.inputValue(title),parking);
  assert(await a.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true}))));
  let warned=false;a.once('dialog',async d=>{warned=d.message().includes('未保存');await d.dismiss();});
  await close(a);assert(warned);assert.equal(await a.inputValue(field),'travel');
  await capture(a,'choice-320');await toggle(a);assert.match(await a.innerText('#extras-state'),/交通.*有备注.*有小票/);
  await grouped(a,'交通');
  await save(a);const travel={...base,category:'travel'};
  assert.deepEqual((await latest(b,id)).expenses,[travel]);assert.deepEqual((await latest(a,id)).expenses,[travel]);
  await expectMark(a,travel);await expectMark(b,travel);
  assert.equal(await a.getByRole('button',{name:/分类 交通.*北坡停车.*由阿泽支付.*有小票.*18\.01.*年/}).count(),1);
  await capture(a,'car-320');await capture(b,'car-390');
  await net(a,[-601,1201,-600]);await click(a,'[data-page=overview]');
  console.log('PASS two fields and Enter, two members, accessible names, category-only discard guard, $18.01 split 601/600/600');
  await edit(b,base);await toggle(b);await b.selectOption(field,'gear');await toggle(b);
  await capture(b,'summary-390');await save(b);
  const gear={...base,category:'gear'};
  assert.deepEqual((await latest(a,id)).expenses,[gear]);
  await edit(a,gear);await toggle(a);await a.selectOption(field,'other');await save(a);
  for(const p of [a,b]){assert.deepEqual((await latest(p,id)).expenses,[base]);await expectMark(p,base);}
  assert.equal(bucket.writes,1);
  // Reject stale category writes to the same receipt.
  await edit(b,base);await toggle(b);await b.selectOption(field,'stay');
  await edit(a,base);await toggle(a);await a.selectOption(field,'travel');await save(a);
  await click(b,'.save-expense');await b.waitForSelector('#form-error.visible');
  assert.deepEqual((await latest(a,id)).expenses,[travel]);
  b.once('dialog',d=>d.accept());await close(b);await modalClosed(b);await latest(b,id);
  assert.equal(bucket.writes,1);
  console.log('PASS change, clear, stale edit, identical receipt token, note and shares, one photo upload');
  // A category must not fill a description, or suppress a duplicate warning.
  for(const keepBoth of [false,true]){
    await expense(a,'18.01','  ',1);await toggle(a);
    assert.equal(await a.inputValue(field),'other');await a.selectOption(field,'food');
    assert.equal(await a.inputValue(title),'  ');await click(a,'.save-expense');
    await a.waitForSelector('#form-error.visible');await a.waitForSelector('#expense-title:focus');
    assert.equal(await a.inputValue(amount),'18.01');assert.equal(await a.inputValue(field),'food');
    assert.equal(await a.inputValue('#expense-payer'),travel.payer);assert.equal(await a.locator('[name=participant]:checked').count(),3);
    await a.fill(title,parking);await click(a,'.save-expense');await a.waitForSelector('#compare-existing');
    await click(a,keepBoth?'#compare-both':'#compare-existing');await modalClosed(a);
    const rows=(await latest(b,id)).expenses;
    assert.equal(rows.length,keepBoth?2:1);assert.deepEqual(rows[0],travel);
    if(keepBoth){
      assert.notEqual(rows[1].id,travel.id);assert.equal(rows[1].category,'food');
      assert.equal(rows[1].amount,1801);assert.deepEqual(rows[1].shares,travel.shares);
      await edit(a,rows[1]);await click(a,'[data-delete-expense]');await click(a,'#confirm-button');
      await click(a,'#restore-expense');await a.waitForSelector('[data-edit-expense="'+rows[1].id+'"]');
      assert.deepEqual((await latest(b,id)).expenses,rows);
    }
  }
  assert.equal(bucket.writes,1);
  console.log('PASS blank description rejected, cross-category duplicate retained once or twice, deletion undo');
  await net(b,[-1202,2402,-1200]);await click(b,'[data-settle]');
  assert.equal(await b.locator(field).count(),0);await b.fill('#transfer-amount','1');await click(b,'#confirm-button');await modalClosed(b);
  await latest(b,id);await edit(b,travel);await click(b,'#record-refund');await toggle(b);
  assert.equal(await b.locator(field).count(),0);await b.fill(amount,'3');await b.selectOption('#expense-payer',{index:1});await save(b);
  const credited=await latest(a,id);assert.equal(credited.transfers.length,1);assert.equal(credited.expenses[2].refundOf,travel.id);
  await expectMark(a,credited.expenses[2]);
  await edit(a,travel);await toggle(a);await a.selectOption(field,'gear');await save(a);
  const final=await latest(b,id);assert.deepEqual(final.transfers,credited.transfers);
  assert.deepEqual(final.expenses,[{...credited.expenses[0],category:'gear'},...credited.expenses.slice(1)]);
  assert.equal(bucket.writes,1);
  const json=await backup(a), restored=JSON.parse(json).trips[0].expenses;
  assert.equal(restored[0].category,'gear');assert.equal(restored[0].note,note);
  assert(!json.includes(travel.photo));assert(!Object.hasOwn(restored[0],'photo'));
  const c=await device('restored',1080);await c.goto(url);await register(c,'北山');await action(c,'backup');
  await c.setInputFiles('#import-file',{name:'demo.json',mimeType:'application/json',buffer:json});
  await ready(c);await click(c,'#confirm-button');await modalClosed(c);
  for(const entry of restored) await expectMark(c,entry);
  console.log('PASS partial settlement, refund, original transfer unchanged, JSON download and restoration');
  await latest(a,id);await a.setViewportSize({width:320,height:560});
  await a.evaluate(()=>document.documentElement.style.fontSize='200%');
  assert(await a.evaluate(()=>parseFloat(getComputedStyle(document.documentElement).fontSize)>=32));
  await expectMark(a,gear);
  const big=a.locator('[data-edit-expense="'+gear.id+'"]');
  await big.evaluate(n=>n.scrollIntoView({block:'center'}));await capture(a,'large-320');
  await big.focus();await a.keyboard.press('Enter');await editExpense(a);await toggle(a);
  await a.locator(field).evaluate(n=>n.scrollIntoView({block:'center'}));
  await grouped(a,'装备租赁');await capture(a,'large-choice-320');
  await close(a);await modalClosed(a);
  for(const p of [a,b,c])await inspect(p);
  await legacy();
  // A day of grouped expenses and one unclassified row, on a single screen.
  const sample=demoState().trips[0];
  const names=['湖畔木屋','北坡拼车','双日雪票','雪板和雪鞋','晚餐','停车'];
  sample.expenses=sample.expenses.map((row,i)=>({...row,title:names[i],date:'2027-01-01',
    category:i===5?'other':row.category}));
  await seedBooks('day',1,sample);const day=await device('day',390);
  await day.setViewportSize({width:390,height:960});
  await day.goto(url);await click(day,'.journey');await day.waitForSelector('.expense-row');
  await capture(day,'day-390');
  await day.setViewportSize({width:1080,height:997});await capture(day,'day-desktop');
  await inspect(day);
});
