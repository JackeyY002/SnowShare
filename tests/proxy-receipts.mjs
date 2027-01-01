import {editExpense} from './cloud-fixture.mjs';
// Real equal amount receipts and copied ones have no unique issuer key.
// Review only the exact proxy match, keep the original identity on either path.
import {assert,run,url,device,register,expense,save,action,click,close,latest,ready,
  modalClosed,net,inspect,fit,shot} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState,allocate} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const sample=demoState().trips[0],names=['安','博','晨','丁'];
const members=sample.members.slice(0,4).map((m,i)=>({...m,name:names[i]}));
const charges=Array.from({length:16},(_,i)=>({...sample.expenses[0],id:'solo'+i,amount:100,payer:'p1',
  shares:{p1:100},title:'暖贴',date:'2026-12-30'}));
const firstDay=new Date('2027-01-01T18:00:00Z'),later=new Date('2027-01-02T18:00:00Z');
const wake=async p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
const fail=async p=>{await p.waitForSelector('#form-error.visible');assert.match(await p.innerText('#form-error'),/变化|变更|撤销|核对/);};
await run(async()=>{
  const cases=['filtered','two','bothLost','another','edit','remove','different','named','self','late','absent','rounding','third','third-real'];
  for(const mode of process.argv[2]==='--many'?cases.slice(-2):cases){
    const user='host'+mode;
    const reverse=mode==='rounding';
    const old={...charges[0],id:'original',title:'支出',payer:'p2',date:'2027-01-01',amount:1801,
      shares:allocate(1801,['p4','p3','p2','p1'])};
    await seedBooks(user,1,{...sample,me:'p1',members,expenses:reverse?[...charges,old]:charges,transfers:[]});
    const a=await device(user,320),b=await device('payer'+mode,390);
    for(const p of [a,b])await p.clock.setFixedTime(firstDay);
    await a.goto(url);await click(a,'.journey');await action(a,'share');await click(a,'#start-share');
    const link=await a.inputValue('#invite-link'),id=new URL(link).hash.slice(6).split('.')[0];await close(a);
    await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
    await b.waitForSelector('#expenses-region');
    const payer=mode==='absent'?2:1,group=mode==='different'?[0,1,2]:undefined;
    if(!reverse){await expense(b,'18.01','停车',payer,group);await save(b);}
    if(mode.startsWith('third')){await expense(b,'18.01','停车',null);await save(b);}
    const book=await latest(a,id),ticket=book.expenses.at(-1);
    assert.equal(ticket.payer,members[payer].id);
    if(mode==='filtered'){
      await click(a,'#find-expenses');await a.fill('#expense-query','暖贴');
      assert.equal(await a.locator('.expense-row:visible').count(),16);
      assert(await a.locator('[data-edit-expense="'+ticket.id+'"]').isHidden());
    }
    const p=mode==='self'?b:a;
    if(mode==='late')await p.clock.setFixedTime(later);
    let puts=0;
    p.on('request',r=>{if(r.method()==='PUT')puts++;});
    await expense(p,'18.01',mode==='named'?'返程':'停车',mode==='self'?null:payer,mode==='different'?[1,2,3]:undefined);
    await click(p,'.save-expense');
    const extra=['different','named','self','late','two','bothLost','third-real'].includes(mode);
    if(!['different','named','self','late'].includes(mode)){
      await p.waitForSelector('#compare-existing');assert.equal(puts,0);await fit(p);
      const message=await p.innerText('.compare-rows');
      for(const word of [mode==='absent'?'晨':'博','18.01','保存支出','2027-01-01','已有 '+(mode.startsWith('third')?2:1)+' 笔'])assert(message.includes(word));
      assert(!message.includes('转账'));
      if(reverse)assert(message.includes('尾分'));
      if(mode==='filtered'){
        await shot(p,'proxy-filtered');await p.keyboard.press('Escape');
        assert.equal(await p.inputValue('#expense-amount'),'18.01');
        await click(p,'.save-expense');await p.waitForSelector('#compare-existing');
      }
      if(mode==='bothLost')await p.route('**/api/books/*',async r=>{
        if(r.request().method()!=='PUT')return r.fallback();
        assert((await r.fetch()).ok());return r.abort();
      });
      if(['another','edit','remove'].includes(mode)){
        if(mode==='another'){await expense(b,'18.01','停车',null);await save(b);}
        else {
          await editExpense(b,'[data-edit-expense="'+ticket.id+'"]');
          if(mode==='edit'){await b.fill('#expense-title','过路费');await save(b);}
          else {await click(b,'[data-delete-expense]');await click(b,'#confirm-button');await modalClosed(b);}
        }
        const mutation=await latest(b,id);
        await click(p,mode==='another'?'#compare-both':'#compare-existing');await fail(p);
        assert.equal(await p.inputValue('#expense-amount'),'18.01');
        assert.deepEqual((await latest(b,id)).expenses,mutation.expenses);
        console.log('PASS',mode,'changed during comparison, no new charge');
        await a.context().close();await b.context().close();continue;
      }
      await click(p,extra?'#compare-both':'#compare-existing');
      if(mode==='bothLost'){await p.waitForSelector('#form-error.visible');await click(p,'.save-expense');}
      if(mode==='third'){
        const marked=p.locator('[data-reconciled]'),actual=await marked.count();
        console.log('kept two, highlighted individual rows',actual);
        if(BUILD_VERSION.version==='2.7.10'){
          assert.equal(actual,1);assert.equal(await marked.getAttribute('data-edit-expense'),ticket.id);
        }else {
          assert.equal(actual,0);assert.match(await p.innerText('#toast'),/已保留.*2 笔/);
        }
        await shot(p,'kept-both');
      }
      if(mode==='third-real'){
        const identified=await p.getAttribute('[data-reconciled]','data-edit-expense');
        assert.equal(identified,(await latest(b,id)).expenses.at(-1).id);
        assert.notEqual(identified,ticket.id);
      }
      if(!extra && mode!=='third')assert.equal(await p.getAttribute('[data-reconciled]','data-edit-expense'),ticket.id);
    }
    await modalClosed(p);await ready(p);assert.equal(puts,extra?1:0);
    const n=book.expenses.length+Number(extra);
    for(const client of [a,b]){
      const fresh=await latest(client,id);assert.equal(fresh.expenses.length,n);
      assert.deepEqual(fresh.expenses.slice(0,book.expenses.length),book.expenses);
      assert.equal(new Set(fresh.expenses.map(e=>e.id)).size,n);
      if(mode==='absent')await net(client,[-451,-450,1351,-450]);
      if(!['different','absent','rounding'].includes(mode))await net(client,[-451,1351,-450,-450].map(c=>c*(n-16)));
      if(mode==='late')assert.notEqual(fresh.expenses.at(-1).date,ticket.date);
      await inspect(client);
    }
    console.log('PASS',mode,'rows',n-16,'host attempts',puts,'ticket IDs retained');
    await a.context().close();await b.context().close();
  }
});
