// A friend gets only forwarded text. Copy twice on each coast, then read
// the messages in reverse order. No actual device clock or clipboard use.
import {assert,run,device,register,newBook,expense,save,url,net,action,click,close,
  modalClosed,inspect,fit,shot,latest} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.27';
const revision=msg=>Number(msg.split('\n')[0].match(/账本第 (\d+) 版/)?.[1]);
const stamp=msg=>msg.split('\n').at(-1);
async function copies(p,t,due,utc,name){
  const out=[];
  for(const personal of [true,false]){
    if(personal)await click(p,'[data-bill="'+t.members[2].id+'"]');
    const copy=()=>personal?click(p,'#copy-bill'):action(p,'copy-settlement');
    await copy();
    const text=await p.evaluate(()=>navigator.clipboard.copy),lines=text.split('\n');
    assert(!/https?:|join=|@/.test(text));
    for(const x of [t,...t.members,...t.expenses,...t.transfers])assert(!text.includes(x.id));
    if(personal){
      assert.match(lines[0],/晨的账单/);assert(!text.includes('博'));
      assert.equal(lines[1],'待付 $'+due+'.00 · 建议付给 安');
    }else{
      assert.match(lines[0],/雪伴 · 山间/);
      assert(text.includes('晨 支付给 安 $'+due+'.00'));
    }
    console.log(name,lines[0],due,stamp(text));
    if(!before){
      assert.equal(revision(text),t.sync.revision);
      assert(stamp(text).startsWith('截至 '+utc+' UTC'));
    }
    await p.evaluate(()=>{
      const c=navigator.clipboard;c.saved=c.writeText;
      c.writeText=async()=>{throw new DOMException('denied','NotAllowedError');};
    });
    await copy();
    const field=personal?'#personal-copy':'#settlement-text';
    await p.waitForSelector(field+':enabled');assert.equal(await p.inputValue(field),text);
    await fit(p);await shot(p,name+(personal?'-person':'-group'));
    await close(p);await modalClosed(p);
    await p.evaluate(()=>{navigator.clipboard.writeText=navigator.clipboard.saved;});
    out.push(text);
  }
  await inspect(p);return out;
}
await run(async()=>{
  const a=await device('denver',390,{timezoneId:'America/Denver'});
  const b=await device('tahoe',320,{timezoneId:'America/Los_Angeles'});
  await a.clock.setFixedTime(new Date('2027-01-01T07:30:00Z'));
  await b.clock.setFixedTime(new Date('2027-01-01T07:35:00Z'));
  await a.goto(url);await register(a,'安');await newBook(a,'山间','博、晨');
  await action(a,'share');await click(a,'#start-share');
  const link=await a.inputValue('#invite-link'),id=new URL(link).hash.slice(6).split('.')[0];await close(a);
  await b.goto(link);await register(b,'博');await b.getByRole('button',{name:'博',exact:true}).click();
  await b.waitForSelector('#expenses-region');await latest(a,id);
  await expense(a,'90');await save(a);
  const first=await latest(a,id);await net(a,[6000,-3000,-3000]);
  const old=await copies(a,first,30,'2027-01-01 07:30','denver');
  await action(a,'transfer');await a.selectOption('#paid-by',{index:2});await a.selectOption('#paid-to',{index:0});
  await a.fill('#transfer-amount','20');await click(a,'#confirm-button');await modalClosed(a);
  const second=await latest(b,id);await net(b,[4000,-3000,-1000]);
  assert.equal(second.sync.revision,first.sync.revision+1);
  assert.deepEqual(second.transfers.map(r=>r.amount),[2000]);
  const recent=await copies(b,second,10,'2027-01-01 07:35','tahoe');
  for(const i of [0,1]){
    if(before){
      assert.match(stamp(old[i]),/2027.*0:30/);assert.match(stamp(recent[i]),/2026.*23:35/);
      assert([recent[i],old[i]].every(m=>!revision(m)&&!/(UTC|GMT)/.test(stamp(m))));
    }else{
      for(const pair of [[recent[i],old[i]],[old[i],recent[i]]])
        assert.equal(pair.sort((x,y)=>revision(y)-revision(x))[0],recent[i]);
    }
  }
  // Same revision sent from a clock one year ahead is still the same bill.
  await a.clock.setFixedTime(new Date('2028-01-01T07:30:00Z'));
  const final=await latest(a,id);await net(a,[4000,-3000,-1000]);
  const again=await copies(a,final,10,'2028-01-01 07:30','skew');
  assert.equal(final.sync.revision,second.sync.revision);
  for(const i of [0,1])assert.equal(again[i].split('\n截至 ')[0],recent[i].split('\n截至 ')[0]);
  console.log(before?'REPRO old $30 looks newer than $10':'PASS 2 time zones, 2 copy types, 2 permission paths, skewed resend, no extra write');
});
