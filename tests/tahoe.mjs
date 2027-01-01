import {editExpense} from './cloud-fixture.mjs';
import {checkDoublePayment} from './double-payment.mjs';
import {checkRecovery} from './tahoe-recovery.mjs';
// Independent integer-cent oracle. Never derive expected values from the ledger implementation.
import {assert,run,url,click,action,close,device,register,newBook,expense,save,inspect,modalClosed,
  net,latest,bookId,ready,fit,shot} from './cloud-fixture.mjs';
const names=['安','博','晨','冬','雨','林'];
const rows=[
  [0,60000,[12000,12000,12000,12000,12000,null]],
  [2,8401,[2801,null,2800,2800,null,null]],
  [1,66000,[11000,11000,11000,11000,11000,11000]],
  [4,3600,[1200,null,1200,1200,null,null]],
  [5,6000,[1000,1000,1000,1000,1000,1000]],
  [3,7500,[2500,null,null,2500,null,2500]],
  [4,2400,[null,600,600,null,600,600]]
];
const initial=[29499,42000,-19599,-23000,-20400,-8500];
const partial=[25499,42000,-19599,-19000,-20400,-8500];
const afterChen=[5900,42000,0,-19000,-20400,-8500];
const zero=[0,0,0,0,0,0],afterExtra=[0,-600,-600,0,1800,-600];
const sent=[[3,0,4000],[2,0,19599],[3,0,5900],[3,1,13100],[4,1,20400],[5,1,8500],[1,4,600],[2,4,600],[5,4,600]];
const sum=a=>a.reduce((v,x)=>v+x,0);
const show=a=>(a/100).toFixed(2);
function reconcile(trip,who,values,n,payments) {
  assert.equal(trip.currency,'USD');
  assert.deepEqual(trip.members.map(m=>m.name),names);
  const ids=trip.members.map(m=>m.id);
  assert.equal(trip.me,ids[who]);
  assert.equal(trip.expenses.length,n);
  assert.equal(trip.transfers.length,payments);
  const paid=zero.slice(),owed=zero.slice();
  for(const [person,cents,shares] of rows.slice(0,n)) {
    const expense=trip.expenses.find(e=>e.amount===cents);
    assert.equal(expense.payer,ids[person]);
    assert.deepEqual(expense.shares,Object.fromEntries(ids.flatMap((id,i)=>shares[i]===null?[]:[[id,shares[i]]])));
    assert.equal(sum(Object.values(expense.shares)),cents);
    paid[person]+=cents;
    shares.forEach((share,i)=>owed[i]+=share||0);
  }
  assert.equal(sum(paid),n===6?151501:153901);
  if(n===6){
    assert.deepEqual(paid,[60000,66000,8401,7500,3600,6000]);
    assert.deepEqual(owed,[30501,24000,28000,30500,24000,14500]);
  }
  const result=paid.map((v,i)=>v-owed[i]);
  for(const [i,p] of trip.transfers.entries()){
    const [from,to,cents]=sent[i];
    assert.deepEqual([p.from,p.to,p.amount],[ids[from],ids[to],cents]);
    result[from]+=p.amount;result[to]-=p.amount;
    assert.equal(sum(result),0);
  }
  assert.deepEqual(result,values);
  assert.equal(sum(result),0);
  assert.equal(new Set([...trip.expenses,...trip.transfers].map(x=>x.id)).size,n+payments);
  if(payments===0)assert.equal(sum(result.filter(x=>x>0)),71499);
  if(payments===1)assert.equal(sum(result.filter(x=>x>0)),67499);
  if(payments===2)assert.equal(sum(result.filter(x=>x>0)),47900);
  if(payments>=6)assert.equal(sum(trip.transfers.map(x=>x.amount)),payments===9?73299:71499);
}
async function settle(p,row,override) {
  const [from,to,value]=row;
  // Plan order can differ for each viewer, click the actual displayed parties.
  const label=i=>i===0?'我':names[i];
  const buttons=p.locator('.payment:not(.history)');
  for (let i=0;i<await buttons.count();i++) {
    const one=buttons.nth(i);
    if ((await one.locator('b').allInnerTexts()).join('/')!==label(from)+'/'+label(to)) continue;
    await one.locator('[data-settle]').click();
    assert.equal(await p.inputValue('#transfer-amount'),show(override||value));
    if (override) await p.fill('#transfer-amount',show(value));
    await click(p,'#confirm-button');await modalClosed(p);return;
  }
  assert.fail('missing repayment');
}
async function route(solo) {
  const make=async (who,w)=>{
    const p=await device((solo?'offline':'online')+who,w);
    await p.clock.setFixedTime(new Date('2027-01-02T19:00:00Z'));
    return p;
  };
  const a=await make(0,1280),c=await make(2,390),l=await make(5,430);
  await a.goto(url);await register(a,'安');
  await newBook(a,'Tahoe 周末',solo?'':'博、晨、冬、雨');
  await expense(a,'600','首晚房费',null);await save(a);
  if(solo) {
    await action(a,'manage-members');
    for(const name of names.slice(1,5)) {
      await a.fill('#member-name',name);await click(a,'#add-member-form button');
    }
    await close(a);
    assert.match(await a.innerText('.totals button'),/600\.00/);
    await editExpense(a,'[data-edit-expense]');assert.equal(await a.locator('input[name=participant]:checked').count(),1);
    await click(a,'#toggle-all');await save(a);
  }
  assert.match(await a.innerText('.totals button'),/120\.00/);
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link');await close(a);
  await a.reload();await a.waitForSelector('.journey');
  const id=await bookId(a);
  async function join(p,i) {
    await p.goto(link);await register(p,names[i]);
    if(i===5) {
      await click(p,'#join-other');await click(p,'#join-submit');
    } else await p.getByRole('button',{name:names[i],exact:true}).click();
    await p.waitForSelector('#expenses-region');await ready(p);
  }
  await join(c,2);
  await expense(c,'84.01','去程油费',null,[0,2,3]);await save(c);
  const first=(await latest(c,id)).expenses;
  await join(l,5);assert.match(await l.innerText('.totals button'),/0\.00/);
  assert.deepEqual((await latest(a,id)).expenses,first);
  await expense(a,'660','次晚房费',1);await save(a);
  await latest(c,id);await latest(l,id);
  if(solo)await c.context().setOffline(true);
  await expense(c,'36','停车',4,[0,2,3],true);
  if(solo) {
    await click(c,'.save-expense');await c.waitForSelector('#form-error.visible');
    assert.match(await c.innerText('#form-error'),/还没保存/);
    await inspect(c);
  } else await save(c);
  await expense(l,'60','停车',null);await save(l);
  if(solo) {
    assert.equal((await latest(l,id)).expenses.length,4);
    await c.context().setOffline(false);
    assert.equal(await c.inputValue('#expense-amount'),'36');await save(c);
  }
  await latest(a,id);await expense(a,'75','返程油费',3,[0,3,5]);await save(a);
  const viewers=[[a,0],[c,2],[l,5]];
  async function all(values,n,k) {
    let original;
    for(const [p,i] of viewers) {
      const t=await latest(p,id);reconcile(t,i,values,n,k);
      if(original) {
        assert.deepEqual(t.expenses,original.expenses);
        assert.deepEqual(t.transfers,original.transfers);
      }
      original=t;
      await net(p,values);await inspect(p);await fit(p);
      assert.equal(await p.locator('[data-undo-transfer]').count(),k);
      if(values===zero) {
        assert.equal(await p.locator('[data-settle]').count(),0);
        assert(await p.locator('.settled').isVisible());
        console.log('ZERO',solo?'solo':'prefill',i,n,k,sum(t.transfers.map(x=>x.amount)));
      }
    }
    return original;
  }
  const beforePayments=await all(initial,6,0);
  console.log('PASS',solo?'solo + offline':'prefill + online','3 fresh accounts; 151501 / 71499; exact cents');
  const winter=await make(3,320);await join(winter,3);await latest(a,id);await net(a,initial);
  await settle(a,sent[0],9900);await net(a,partial);
  reconcile(await latest(winter,id),3,partial,6,1);await net(winter,partial);
  await click(a,'[data-undo-transfer]');await click(a,'#confirm-button');
  reconcile(await latest(a,id),0,initial,6,0);await net(a,initial);
  await settle(a,sent[0],9900);await settle(a,sent[1]);await net(a,afterChen);
  await c.reload();await c.waitForSelector('.journey-balance');
  assert.equal(await c.innerText('.journey-balance'),'我已结清');
  reconcile(await latest(c,id),2,afterChen,6,2);await net(c,afterChen);
  assert.match(await c.innerText('.settlement-summary'),/你已结清[\s\S]*479\.00/);
  await click(c,'.balance-row:nth-of-type(3)');
  assert.match(await c.innerText('.personal-summary'),/已结清/);
  for (const value of ['84.01','280.00','195.99'])assert((await c.innerText('#modal')).includes(value));
  await close(c);await action(c,'copy-settlement');
  const text=await c.evaluate(()=>navigator.clipboard.copy);
  assert.match(text,/USD/);assert.match(text,/账本更新于/);assert(!text.includes('join='));
  assert.deepEqual(text.split('\n').filter(s=>s.includes(' 支付给 ')),['冬 支付给 安 $59.00','冬 支付给 博 $131.00','雨 支付给 博 $204.00','林 支付给 博 $85.00']);
  await c.evaluate(()=>window.scrollTo(0,0));
  await shot(c,'settled-person');
  for(const row of sent.slice(2,6))await settle(a,row);
  const settled=await all(zero,6,6);
  for(const [p] of viewers)await p.clock.setFixedTime(new Date('2027-01-03T19:00:00Z'));
  await expense(a,'24','次日停车',4,[1,2,4,5]);await save(a);await net(a,afterExtra);
  const extra=await latest(a,id);reconcile(extra,0,afterExtra,7,6);
  assert.deepEqual(extra.transfers,settled.transfers);
  assert.equal(extra.expenses.at(-1).date,'2027-01-03');
  await net(a,afterExtra);
  for(const row of sent.slice(6))await settle(a,row);
  const final=await all(zero,7,9);
  // Review only the effect of the changed row; real transfers stay untouched.
  const secondNight=final.expenses[2].id;
  const select='[data-edit-expense="'+secondNight+'"]';
  await latest(a,id);await editExpense(a,select);
  await a.fill('#expense-title','次晚房费（改名）');assert(await a.isHidden('#edit-impact'));
  await a.fill('#expense-amount','660.01');
  const penny=await a.innerText('#edit-impact');
  assert(penny.includes('安 −$0.01') && penny.includes('博 +$0.01') && !penny.includes('林'));
  await a.fill('#expense-amount','666');
  const effect=await a.innerText('#edit-impact');
  assert(effect.includes('安、晨、冬、雨、林 各−$1.00') && effect.includes('博 +$5.00'));
  await shot(a,'edit-paid');await save(a);
  for (const [p] of viewers) {
    const updated=await latest(p,id);
    assert.equal(updated.expenses.length,7);assert.equal(updated.expenses[2].amount,66600);
    assert.deepEqual(updated.transfers,final.transfers);
    await net(p,[-100,500,-100,-100,-100,-100]);
  }
  await latest(a,id);await editExpense(a,select);await a.fill('#expense-amount','660');
  await a.fill('#expense-title','次晚房费');await save(a);
  const restored=await all(zero,7,9);
  assert.deepEqual(restored.transfers,final.transfers);
  assert.deepEqual(restored.expenses,final.expenses);
  console.log('PASS edit after settlement: unchanged title amount, 1c remainder, 66600, reverse to zero, all nine payments unchanged');
  for(const p of [a,c,l,winter])await p.context().close();
  if(!solo){
    await checkRecovery(beforePayments,initial);
    await checkRecovery(final,zero);
    for(const keep of [false,true])await checkDoublePayment(beforePayments,keep);
  }
}
await run(async()=>{await route(false);await route(true);});
