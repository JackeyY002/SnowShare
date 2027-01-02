// Two browsers may use different languages in the same trip. Only the preference is local.
import {assert,run,url,device,register,newBook,expense,save,click,action,close,ready,
  latest,editExpense,fit,shot,inspect,bucket} from './cloud-fixture.mjs';

const language=p=>p.getAttribute('html','lang');
const preferences=p=>p.evaluate(()=>[Object.entries(localStorage),sessionStorage.length]);
const toggle=async(p,lang)=>{
  await action(p,'language');
  await p.waitForSelector('html[lang="'+lang+'"]');
  await fit(p);
};
const extra=async p=>{
  await click(p,'.entry-extras summary');
  assert(await p.isVisible('#choose-photo'));
  assert(!await p.locator('#photo-warning,[aria-describedby~="photo-warning"]').count());
};
const title='保存',note='待付 · Private note';
const checkEnglish=async p=>{
  await ready(p);await fit(p);
  // Authored values remain in Chinese, regardless of the UI locale.
  const own=await p.evaluate(()=>[document.title,document.body.innerText,
    ...Array.from(document.querySelectorAll('[aria-label],[placeholder],[title],[alt]'),e=>
      ['aria-label','placeholder','title','alt'].map(k=>e.getAttribute(k)||'').join(' '))].join('\n'));
  assert.doesNotMatch(own.replaceAll(note,'').replaceAll('中文','').replaceAll(title,''),/\p{Script=Han}/u);
};
await run(async()=>{
  const owner=await device('leader',390),guest=await device(null,320,{locale:'en-US'});
  await owner.goto(url);await register(owner,'Avery');await newBook(owner,'Snow days','Bea、Cam');
  await expense(owner,'18.01',title,null);await extra(owner);
  await owner.fill('#expense-note',note);await owner.selectOption('#expense-category','travel');
  const png=await owner.evaluate(()=>{
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    ctx.fillText('SAMPLE $18.01',8,18);return canvas.toDataURL().split(',')[1];
  });
  await owner.setInputFiles('#photo-file',{name:'demo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await owner.waitForSelector('#photo-preview img');assert.equal(bucket.writes,0);await save(owner);
  await action(owner,'share');await click(owner,'#start-share');
  const link=await owner.inputValue('#invite-link'),id=new URL(link).hash.slice(6).split('.')[0];await close(owner);
  await guest.goto(link);await guest.waitForSelector('a.button[target="_blank"]');
  assert.equal(await language(guest),'en');await checkEnglish(guest);await inspect(guest);
  assert.match(await guest.innerText('a.button'),/ChatGPT/);
  await toggle(guest,'zh-CN');assert.match(await guest.innerText('main'),/登录/);
  await toggle(guest,'en');assert(!guest.url().includes('#join'));
  assert(!/join=|Snow days|Avery/.test(await guest.innerText('main')));
  await shot(guest,'invite');
  await guest.context().setExtraHTTPHeaders({'x-fixture':'guest'});
  const next=guest.context().waitForEvent('page',{timeout:7500});
  await guest.click('a.button');
  const p=await next;p.setDefaultTimeout(8500);
  await p.waitForSelector('#register-name');await p.fill('#register-name','Bea');
  await toggle(p,'zh-CN');assert.equal(await p.inputValue('#register-name'),'Bea');
  await toggle(p,'en');await click(p,'#account-form button');await p.waitForSelector('#join-people');
  await checkEnglish(p);await shot(p,'join');
  await p.getByRole('button',{name:'Bea',exact:true}).click();await p.waitForSelector('.expense-row');
  await checkEnglish(p);
  assert.equal(await language(owner),'zh-CN');assert.equal(await p.locator('.member-tag').count(),3);
  assert.equal(await p.innerText('.txn-title strong'),title);
  await click(p,'.expense-row');await p.waitForSelector('#expense-detail');await checkEnglish(p);
  assert((await p.innerText('#expense-detail')).includes(note));await close(p);
  await expense(p,'12.00','',null);await click(p,'.save-expense');await p.waitForSelector('#form-error.visible');
  assert.match(await p.innerText('#form-error'),/[A-Za-z]/);await checkEnglish(p);
  await p.fill('#expense-title','Food');await extra(p);await checkEnglish(p);await shot(p,'entry');
  await save(p);
  const trip=await latest(owner,id);assert.equal(trip.expenses.length,2);
  const [parking,food]=trip.expenses;
  assert.equal(parking.title,title);assert.equal(parking.note,note);assert.equal(parking.category,'travel');
  assert.equal(food.title,'Food');assert.equal(food.payer,trip.members[1].id);
  assert.deepEqual(Object.values(parking.shares),[601,600,600]);assert.deepEqual(Object.values(food.shares),[400,400,400]);
  await click(p,'[data-page=settlements]');await checkEnglish(p);await shot(p,'balances');
  await action(p,'copy-settlement');
  const summary=await p.evaluate(()=>navigator.clipboard.copy);
  assert.match(summary,/8\.00/);assert.match(summary,/2\.00/);
  assert.doesNotMatch(summary,/Private note|join=|https?:/);
  await click(p,'.balance-row:nth-of-type(3)');await click(p,'#copy-bill');
  const bill=await p.evaluate(()=>navigator.clipboard.copy);
  assert(bill.includes(title));assert.doesNotMatch(bill,/Private note|join=|https?:/);
  assert.doesNotMatch((summary+bill).replaceAll(title,''),/\p{Script=Han}/u);await close(p);
  let posts=0;p.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))posts++;});
  await toggle(p,'zh-CN');assert(await p.isVisible('.balances'));
  assert.deepEqual(await preferences(p),[[['snowshare-language','zh']],0]);
  await p.reload();await p.waitForSelector('.journey');assert.equal(await language(p),'zh-CN');
  await toggle(p,'en');assert.equal(posts,0);
  assert.deepEqual((await latest(p,id)).expenses,trip.expenses);await inspect(owner);
  console.log('PASS en-US invitation and login, retained nickname, two locales, originals, odd cents, statements and persistence');
  const row='[data-edit-expense="'+parking.id+'"]';
  await latest(p,id);await editExpense(p,row);await extra(p);await click(p,'#view-photo');
  await p.waitForSelector('#photo-preview img');assert(parking.photo);
  await click(p,'[data-delete-expense]');await click(p,'#confirm-button');await p.waitForSelector('#restore-expense');
  assert.equal(bucket.objects.size,0);await toggle(p,'zh-CN');assert.equal(await p.innerText('#restore-expense'),'撤销删除');
  await click(p,'#restore-expense');await p.waitForSelector(row);
  assert.equal(bucket.objects.size,1);assert.deepEqual((await latest(owner,id)).expenses,trip.expenses);
  await click(owner,row);await click(owner,'#detail-photo');await owner.waitForSelector('#detail-image[src]');
  await owner.locator('#detail-image').evaluate(img=>img.decode());
  console.log('PASS undo across language switch restores original ID, shares and attachment');
  const locked=await device(null,390,{locale:'fr-FR'});
  await locked.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Denied','SecurityError');}}));
  await locked.goto(url);await locked.waitForSelector('a.button');assert.equal(await language(locked),'zh-CN');
  await toggle(locked,'en');await checkEnglish(locked);
  console.log('PASS non-English fallback and switching with local storage blocked');
});
