// Token edits are not a receipt. They may clear only the roster error that
// the edit has actually corrected. Use one isolated account per branch.
import {assert,run,device,url,register,action,click,modalClosed,bookId,latest,fit,shot} from './cloud-fixture.mjs';
import {BUILD_VERSION} from '../dist/version.js';
const before=BUILD_VERSION.version==='2.7.25';
await run(async()=>{
  for(const mode of ['remove','add','type','nickname','blank']){
    const p=await device('first'+mode,320);
    await p.goto(url);await register(p,'安');await action(p,'new-trip');await p.fill('#trip-name','周末');
    await p.fill('#trip-members','博，');
    const warning='#form-error',create='#create-trip';
    if(mode==='nickname'){
      await p.fill('#my-name','博');await click(p,create);assert.match(await p.innerText(warning),/两位/);
      await click(p,'.token');const seen=await p.isVisible(warning);
      console.log('empty field, duplicate gone, warning',seen);assert.equal(seen,before);
    }else if(mode==='blank'){
      await p.fill('#trip-members','晨');await p.fill('#my-name','  ');await click(p,create);
      assert.match(await p.innerText(warning),/昵称/);await click(p,'.token');
      const seen=await p.isVisible(warning);console.log('blank nickname still invalid, warning',seen);
      assert.equal(seen,!before);
    }else{
      await p.fill('#trip-members','晨');let posts=0;
      await p.route('**/api/books/*',async r=>{
        if(r.request().method()!=='POST')return r.fallback();
        posts++;const res=await r.fetch();assert(res.ok());return r.abort();
      });
      await click(p,create);await p.waitForSelector('#form-error.visible');assert.equal(posts,1);
      const original=await p.innerText(warning);assert.match(original,/保留本页/);
      if(mode==='remove')await click(p,'.token');
      if(mode==='add')await click(p,'#add-name');
      if(mode==='type')await p.fill('#trip-members','丁');
      const seen=await p.isVisible(warning);console.log(mode,'pending receipt visible',seen);
      await fit(p);if(mode==='remove')await shot(p,'edited-while-pending');
      assert.equal(seen,!before);assert.equal(posts,1);
      if(!before){
        assert.equal(await p.innerText(warning),original);
        await click(p,create);
        if(mode!=='add'){
          assert.match(await p.innerText(warning),/名单与云端不同/);await click(p,create);
        }
        await modalClosed(p);await p.reload();await p.waitForSelector('.journey');
        const t=await latest(p,await bookId(p));assert.deepEqual(t.members.map(m=>m.name),['安','博','晨']);
        assert.equal(posts,1);console.log('PASS',mode,'accepted original roster, no second create');
      }
    }
    await p.context().close();
  }
});
