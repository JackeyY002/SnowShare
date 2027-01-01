// One synthetic invitation. All eleven friends have the same initial picker.
// Two race to claim different names, then a third tries a just-claimed name.
import {setTimeout as delay} from 'node:timers/promises';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {assert,run,launchLocalChrome,url,device,register,newBook,expense,save,action,
  click,close,latest,net,inspect,shot,fit} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
assert.equal(process.env.SNOWSHARE_BROWSER,'webkit');
const seconds=process.argv[2]==='--check'?0:Number(process.argv[2]);
assert(Number.isInteger(seconds)&&seconds>=0&&seconds<=600);
const hash=()=>createHash('sha256').update(readFileSync(new URL('../dist/server/index.js',import.meta.url))).digest('hex');
const source=hash(),before=BUILD_VERSION.version==='2.7.31';
const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
const log=(...m)=>console.log(new Date().toISOString(),elapsed(),...m);
const names=['安','博','晨','丁','枫','歌','红','静','凯','琳','萌','宁'];
await run(async()=>{
  const chrome=await launchLocalChrome();
  try {
    log('start',BUILD_VERSION.label,source,seconds,chrome.version());
    const pages=[await device('organizer',1080,{client:chrome})],lead=pages[0];
    await lead.goto(url);await register(lead,names[0]);await newBook(lead,'下山集合',names.slice(1).join('、'));
    await expense(lead,'120','房费',null);await save(lead);
    await action(lead,'share');await click(lead,'#start-share');
    const link=await lead.inputValue('#invite-link'),id=new URL(link).hash.slice(6).split('.')[0];await close(lead);
    const base=await latest(lead,id),ids=base.members.map(m=>m.id);
    assert.deepEqual(base.members.map(m=>m.name),names);assert.equal(base.sync.claimed.length,1);
    assert.deepEqual(base.expenses[0].shares,Object.fromEntries(ids.map(k=>[k,1000])));
    const statuses=Array.from({length:12},()=>[]);
    for(let i=1;i<12;i++){
      const p=await device('guest'+i,i%2?320:390,i%2?{}:{client:chrome});pages.push(p);
      p.on('response',r=>{if(r.request().method()==='POST'&&r.url()===url+'api/join/'+id)statuses[i].push(r.status());});
      await p.goto(link);await register(p,names[i]);await p.waitForSelector('#join-people');
      assert.equal(await p.locator('[data-join]').count(),11);assert.equal(await p.locator('.expense-row').count(),0);
    }
    const pick=(i,j=i)=>click(pages[i],'[data-join="'+ids[j]+'"]');
    const accepted=async i=>{
      await pages[i].waitForSelector('#expenses-region');
      assert.equal(await pages[i].innerText('.member-tag:first-child'),names[i]+'（我）');
      await inspect(pages[i]);
    };
    const retry=async(i,who)=>{
      const p=pages[i];await p.waitForSelector('#form-error.visible');
      const notice=await p.innerText('#form-error');
      if(before)assert.match(notice,/名单有变化/);
      else if(i===3)assert.match(notice,/不可选.*发起人/);
      else assert.match(notice,/旅程.*更新.*再点一次/);
      if(i===3||i===6)log(i===3?'occupied':'only an expense changed',notice);
      assert.equal(await p.locator('.expense-row').count(),0);
      assert.equal(await p.locator('[data-join="'+ids[who]+'"]').count(),0);
      assert.equal(await p.locator('[data-join].matched').count(),1);
      assert.equal(await p.innerText('[data-join].matched'),names[i]);
      await fit(p);if(i===3)await shot(p,'occupied-name');
      await pick(i);await accepted(i);
    };
    await Promise.all([pick(1),pick(2)]);
    const winner=statuses[1][0]===200?1:2,second=3-winner;
    assert.deepEqual(statuses[winner],[200]);assert.deepEqual(statuses[second],[409]);
    await accepted(winner);await retry(second,winner);
    log('two different claims',winner,'won, second reselected');
    for(let i=3;i<12;i++){
      if(seconds)await delay(Math.max(0,seconds*1000*(i-2)/10-elapsed()));
      let available;
      if(i===6){
        // Fetch a fresh roster. A new expense alone advances its revision.
        await pages[i].goto('about:blank');await pages[i].goto(link);await pages[i].waitForSelector('[data-join]');
        available=await pages[i].locator('[data-join]').allInnerTexts();
        assert.deepEqual(available,names.slice(i));
        await expense(pages[1],'18.01','停车',null);await save(pages[1]);
      }
      await pick(i,i===3?winner:i);
      if(available){
        await pages[i].waitForSelector('#form-error.visible');
        assert.deepEqual(await pages[i].locator('[data-join]').allInnerTexts(),available);
        await shot(pages[i],'same-roster');
      }
      await retry(i,winner);assert.deepEqual(statuses[i],[409,200]);
      log('joined',i+1,'in group');
    }
    if(seconds)await delay(Math.max(0,seconds*1000-elapsed()));
    let saved;
    for(const [i,p] of pages.entries()){
      const t=await latest(p,id);assert.equal(t.me,ids[i]);assert.deepEqual(t.members,base.members);
      assert.equal(t.sync.revision,base.sync.revision+12);assert.deepEqual(new Set(t.sync.claimed),new Set(ids));
      assert.equal(t.expenses.length,2);assert.deepEqual(t.expenses[0],base.expenses[0]);assert.equal(t.transfers.length,0);
      const ride=t.expenses[1];saved??=ride;assert.deepEqual(ride,saved);assert.equal(ride.payer,ids[1]);assert.equal(ride.amount,1801);
      assert.deepEqual(ride.shares,Object.fromEntries(ids.map((k,j)=>[k,j===0?151:150])));
      await net(p,[10849,651,...Array(10).fill(-1150)]);await inspect(p);
    }
    assert.equal(hash(),source);assert.equal(statuses.flat().length,21);
    log('PASS 12 identities, 11 accepted, 10 rechecks, one wrong name blocked, all views agree, $138.01',BUILD_VERSION.label,source);
  }finally{await chrome.close();}
});
