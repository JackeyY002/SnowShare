import {assert,run,url,click,action,ready,device,register,newBook,expense,save,shot,fit,inspect,close,modalClosed,payment} from './cloud-fixture.mjs';

const names=['博','晨','冬','玉','林','Lin Zhang','Mia','George','阿东','雪松','小满'];
await run(async()=>{
  const p=await device('drafts',320);
  await p.goto(url);await register(p,'安');await newBook(p,'北美滑雪周末',names.join('、'));
  assert.match(await p.getAttribute('.member-link','aria-label'),/12 人，我是安/);
  assert.match(await p.getAttribute('.book-title','aria-label'),/北美滑雪周末/);
  await expense(p,'36','雪场停车',3,[0,5,11]);
  assert.equal(await p.innerText('#split-preview'),'参与 · 我、林、小满');
  await fit(p);await shot(p,'selection');await save(p);
  await click(p,'[data-edit-expense]');
  await p.fill('#expense-amount','55.21');
  await p.fill('#expense-title','改过的停车记录');
  await p.selectOption('#expense-payer',{index:4});
  await p.locator('.participant').last().click();
  const position=await p.locator('.participants').evaluate(n=>n.scrollTop);
  assert(position>0);
  for(const via of ['button','escape','outside']){
    await click(p,'[data-delete-expense]');
    const text=await p.innerText('.removal-detail');
    assert.match(text,/雪场停车/);assert.match(text,/冬支付 \$36\.00/);
    assert(!text.includes('55.21'));
    await fit(p);
    if(via==='button') {
      assert.equal(await p.locator('#confirm-button').evaluate(n=>getComputedStyle(n).backgroundColor),'rgb(181, 45, 49)');
      await shot(p,'delete');await click(p,'.modal-foot [data-action=close-modal]');}
    if(via==='escape')await p.keyboard.press('Escape');
    if(via==='outside')await p.mouse.click(1,1);
    await p.waitForSelector('#expense-form');
    assert.equal(await p.inputValue('#expense-amount'),'55.21');
    assert.equal(await p.inputValue('#expense-title'),'改过的停车记录');
    assert.equal(await p.locator('#expense-payer').evaluate(n=>n.selectedIndex),4);
    assert.equal(await p.innerText('#split-preview'),'参与 · 我、林');
    assert.equal(await p.locator('.participants').evaluate(n=>n.scrollTop),position);
    assert(await p.locator('[data-delete-expense]').evaluate(n=>n===document.activeElement));
  }
  await save(p);assert.match(await p.innerText('.expense-row'),/55\.21/);
  await action(p,'add-expense');await click(p,'#same-people');
  assert.equal(await p.innerText('#split-preview'),'参与 · 我、林');
  await click(p,'#toggle-all');assert(await p.isHidden('#split-preview'));
  await p.locator('.participant').last().click();
  assert.equal(await p.innerText('#split-preview'),'未参与 · 小满');
  await p.fill('#expense-amount','12');await save(p);
  await click(p,'[data-page=settlements]');await payment(p,'1');
  await click(p,'[data-undo-transfer]');
  const note=await p.innerText('.removal-detail');
  assert.match(note,/\d{4}-\d{2}-\d{2}/);assert.match(note,/ → /);assert.match(note,/\$1\.00/);
  await close(p);assert.equal(await p.locator('[data-undo-transfer]').count(),1);
  await click(p,'[data-undo-transfer]');await click(p,'#confirm-button');await modalClosed(p);
  assert.equal(await p.locator('[data-undo-transfer]').count(),0);
  await fit(p);await inspect(p);await shot(p,'balances');
  await p.reload();await p.waitForSelector('.journey');await ready(p);
  await fit(p);await shot(p,'phone-home');
  await p.evaluate(()=>document.documentElement.style.fontSize='200%');
  await fit(p);await shot(p,'phone-large-home');
  await click(p,'.journey');await fit(p);
  await action(p,'add-expense');await fit(p);await shot(p,'phone-large-form');
  await p.setViewportSize({width:320,height:440});
  await fit(p);await p.fill('#expense-amount','44');await shot(p,'phone-keyboard');
  await p.context().close();
  console.log('PASS clear selection, attendee summary, delete cancel by button, Escape and outside, same draft and focus, undo details');

  // Verify the same trip after a fresh desktop sign-in.
  const laptop=await device('drafts',1280);
  await laptop.goto(url);await laptop.waitForSelector('.journey');await ready(laptop);
  await shot(laptop,'desktop-home');
  await click(laptop,'.journey');await fit(laptop);
  assert.equal(await laptop.locator('.expense-row').count(),2);
  assert.equal(await laptop.locator('.totals>span strong').innerText(),'$67.21');
  await shot(laptop,'desktop-ledger');
  await click(laptop,'[data-page=settlements]');await shot(laptop,'desktop-balance');await inspect(laptop);
  console.log('PASS desktop sign-in sees the edited expense, exact total and no revoked transfer');
});
