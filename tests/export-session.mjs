// When a page resumes, a delayed response from before the switch may refer to
// an earlier viewer. Hold only local requests and count actual copy/download calls.
import {run,assert,url,device,action,click,ready,inspect} from './cloud-fixture.mjs';
import {seedBooks} from './seed-books.mjs';
import {demoState} from '../dist/ledger.js';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.5.3';
await run(async()=>{
  await seedBooks('replacement',0);
  for(const mode of ['invite','json','parts','csv','personal','settlement','reconnect']){
    const user='prior-'+mode;
    const sample=demoState().trips[0];
    let count=1;
    if(mode==='parts'){
      const seed={...sample.expenses[0],note:'雪'.repeat(500)};
      sample.expenses=Array.from({length:250},(_,i)=>({...seed,id:'receipt'+i}));
      count=64;
    }
    await seedBooks(user,count,sample);
    const p=await device(user,390);p.setDefaultTimeout(30000);
    await p.goto(url);await p.waitForSelector('.journey');await ready(p);
    let path=url+'api/books',button,skip=0;
    if(mode==='json'||mode==='parts'){
      await action(p,'backup');
      if(mode==='parts'){
        await action(p,'export-json');await click(p,'[data-backup-part="0"]');
        button='[data-backup-part="1"]';
      }else{button='[data-action=export-json]';skip=1;}
    }else{
      const id=await p.locator('.journey').first().getAttribute('data-trip');
      await click(p,'.journey');await p.waitForSelector('#expenses-region');await ready(p);path+='/'+id;
      if(mode==='invite'){
        await action(p,'share');await click(p,'#start-share');await p.waitForSelector('#invite-link');button='#copy-invite';
      }
      if(mode==='csv'||mode==='reconnect'){await action(p,'backup');button='[data-action=export-csv]';}
      if(mode==='settlement'){await click(p,'[data-page=settlements]');button='[data-action=copy-settlement]';}
      if(mode==='personal'){await click(p,'[data-bill]');button='#copy-bill';}
    }
    await p.evaluate(()=>{
      window.filesRequested=0;
      const click=HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click=function(){if(this.download)window.filesRequested++;return click.call(this);};
      navigator.clipboard.copy=undefined;
    });
    let hold,release;
    const start=new Promise(resolve=>hold=resolve);
    const resume=new Promise(resolve=>release=resolve);
    let held=false;
    await p.route(path,async r=>{
      if(held || r.request().method()!=='GET' || skip-- > 0)return r.fallback();
      held=true;
      const response=await r.fetch();assert(response.ok());hold();await resume;await r.fulfill({response});
    });
    await p.locator(button).click();
    try {
      const timeout=new Promise((_,reject)=>setTimeout(()=>reject(Error('request not observed')),6000).unref());
      await Promise.race([start,timeout]);
      await p.context().setExtraHTTPHeaders({'x-fixture':'replacement'});
      if(mode==='reconnect')await p.evaluate(()=>{
        window.dispatchEvent(new Event('offline'));window.dispatchEvent(new Event('online'));
      });
      else await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    }finally{release();}
    await ready(p);await p.waitForSelector('a.button[href*="signin-with-chatgpt"]',{timeout:15000});
    const [files,copied]=await p.evaluate(()=>[window.filesRequested,!!navigator.clipboard.copy]);
    console.log(mode,'after foreground account switch',files,'downloads, copied',copied);
    assert.equal(files+Number(copied),before?1:0);await inspect(p);await p.context().close();
  }
});
