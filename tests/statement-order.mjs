// A friend gets only forwarded text. Copy twice on each coast, then read
// the messages in reverse order. No actual device clock or clipboard use.
import {assert,run,device,register,newBook,expense,save,url,net,action,click,close,
  modalClosed,inspect,fit,shot,latest,payment} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.27';
const localClock=before||BUILD_VERSION.version==='2.7.28';
const revision=msg=>Number(msg.split('\n')[0].match(/账本第 ?(\d+) ?版/)?.[1]);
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
    if(!personal){
      assert(text.includes('博 支付给 安 $30.00'));
      if(!localClock)assert(lines[2].includes('转过请先核对'));
    }
    console.log(name,lines[0],due,stamp(text));
    if(!before){
      assert.equal(revision(text),t.sync.revision);
      if(localClock)assert(stamp(text).startsWith('截至 '+utc+' UTC'));
      else {
        const modified=new Date(t.sync.modified).toISOString().slice(0,16).replace('T',' ');
        assert.equal(stamp(text),'账本更新于 '+modified+' UTC · 同一账本，版号越大越新');
      }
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
  await expense(a,'90','住宿',null);await save(a);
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
  if(localClock)assert.notEqual(stamp(again[0]),stamp(recent[0]));
  else assert.deepEqual(again,recent);
  if(!localClock){
    await payment(a);await payment(a);await net(a,[0,0,0]);
    assert.equal(await a.locator('[data-action=copy-settlement]').count(),0);
    await click(a,'[data-bill="'+first.members[2].id+'"]');await click(a,'#copy-bill');
    const settled=await a.evaluate(()=>navigator.clipboard.copy);
    assert.equal(settled.split('\n')[1],'已结清');assert(!/待结算|转账后|还需付给|别重复付/.test(settled));
  }
  const p=await device('longCopy',320);await p.goto(url);await register(p,'安');
  await newBook(p,'山间','博、晨、丹、菲、枫、歌、彦、健、乐、萌、楠');
  await expense(p,'120','住宿',null);await save(p);await net(p,[11000,...Array(11).fill(-1000)]);
  await p.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
  await action(p,'copy-settlement');await p.waitForSelector('#settlement-text:enabled');
  const list=(await p.inputValue('#settlement-text')).split('\n');
  const height=await p.locator('#settlement-text').evaluate(el=>({
    top:el.scrollTop,firstLines:Math.floor(el.clientHeight/parseFloat(getComputedStyle(el).lineHeight))
  }));
  const warning=list.findIndex(s=>s.includes('别重复付'));
  console.log('12 people',height,'payment reminder line',warning+1);
  assert.equal(list.filter(s=>s.includes('支付给 安 $10.00')).length,11);
  assert.equal(list[4],'博 支付给 安 $10.00');
  if(localClock){assert.equal(warning,-1);assert(list.findIndex(s=>s.includes('实际转账'))>=height.firstLines);}
  else {assert.equal(warning,2);assert.equal(height.top,0);assert(warning<height.firstLines);}
  await fit(p);await shot(p,'twelve');await inspect(p);
  console.log(before?'REPRO old $30 looks newer than $10':'PASS 2 time zones, 2 copy types, 2 permission paths, skewed resend, no extra write');
});
