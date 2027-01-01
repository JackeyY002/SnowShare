import {assert,device,url,register,action,click,ready,close,modalClosed,bookId,latest,expense,save,net} from './cloud-fixture.mjs';

// Start each decision on a fresh, private copy of the exact six-expense trip.
export async function checkDoublePayment(source,keep){
  const {sync,...book}=source;
  book.me=book.members[0].id;
  const file=Buffer.from(JSON.stringify({version:1,active:book.id,trips:[book]}));
  const [a,w,r]=await Promise.all(['leader','winter','rain'].map(name=>device(name+String(keep))));
  await a.goto(url);await register(a,'安');
  await action(a,'backup');await a.setInputFiles('#import-file',{name:'copy.json',mimeType:'application/json',buffer:file});
  await click(a,'#confirm-button');await modalClosed(a);
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link');await close(a);
  for (const [p,name] of [[w,'冬'],[r,'雨']]){
    await p.goto(link);await register(p,name);
    await p.getByRole('button',{name,exact:true}).click();
    await p.waitForSelector('#expenses-region');await ready(p);
  }
  await a.reload();await a.waitForSelector('.journey');
  const id=await bookId(a);
  for(const p of [a,w]){
    await latest(p,id);await net(p,[29499,42000,-19599,-23000,-20400,-8500]);
    await action(p,'transfer');
    await p.selectOption('#paid-by',{index:3});await p.selectOption('#paid-to',{index:0});
    await p.fill('#transfer-amount','40');
  }
  await click(a,'#confirm-button');await modalClosed(a);
  const dialog=w.waitForEvent('dialog');
  const submit=w.locator('#confirm-button').click();
  const choice=await dialog;assert.match(choice.message(),/40\.00/);
  await latest(r,id);
  await expense(r,'10','核对期间新增',null,[1,4]);await save(r);
  if(keep)await choice.accept();else await choice.dismiss();
  await submit;await modalClosed(w);await ready(w);
  for(const p of [a,w,r]){
    const t=await latest(p,id);
    assert.equal(t.expenses.length,7);
    assert.equal(t.expenses.at(-1).title,'核对期间新增');
    assert.equal(t.transfers.length,keep?2:1);
    assert(t.transfers.every(x=>x.amount===4000 && x.from===t.members[3].id && x.to===t.members[0].id));
    await net(p,[keep?21499:25499,41500,-19599,keep?-15000:-19000,-19900,-8500]);
  }
  console.log('PASS two real forms, third editor while confirming, winter owes',keep?150:190);
  for(const p of [a,w,r])await p.context().close();
}
