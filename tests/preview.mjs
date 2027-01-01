import {editExpense} from './cloud-fixture.mjs';
// Optional, user-started, isolated walkthrough. This file never enters the Worker.
import {once} from 'node:events';
import {start,stop,url,device,assert,register,newBook,expense,save,action,click,ready,inspect} from './cloud-fixture.mjs';
const check=process.argv.includes('--check');
const visitors=['领队','朋友甲','朋友乙'];
const pages=[];
try {
  await start({interactive:!check});
  for(const [index,label] of visitors.entries()) {
    const page=await device('local-guest-'+index,[1080,390,430][index]);
    if (!check) await page.addInitScript(role=>{
      document.addEventListener('DOMContentLoaded',()=>{
        document.title='本机模拟 · '+role+' · 雪伴';
        const ribbon=document.createElement('div');
        ribbon.textContent='本机模拟 · '+role+' · 仅用虚构数据，关闭后失效';
        ribbon.style.cssText='color:white;background:#24476d;text-align:center;padding:7px;font:13px system-ui;';
        document.body.prepend(ribbon);
      });
    },label);
    await page.goto(url);await page.waitForSelector('#register-name');await ready(page);pages.push(page);
  }
  const [owner,...friends]=pages;
  if(check) {
    await register(owner,'领队');await newBook(owner,'本机演练','朋友甲、朋友乙');
    await expense(owner,'60','停车',null);
    await click(owner,'.entry-extras summary');
    await owner.selectOption('#expense-category','travel');
    await owner.fill('#expense-note','仅限本机演练');
    const data=await owner.evaluate(()=>{
      const canvas=document.createElement('canvas');canvas.width=300;canvas.height=200;
      canvas.getContext('2d').fillText('PARKING   $60    DEMO',18,70);
      return canvas.toDataURL().split(',')[1];
    });
    await owner.setInputFiles('#photo-file',{name:'test.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
    await owner.waitForSelector('#photo-preview img');await save(owner);
    await action(owner,'share');await click(owner,'#start-share');
    const invite=await owner.inputValue('#invite-link');
    for(const [i,p] of friends.entries()){
      const name=visitors[i+1];
      await p.goto(invite);await register(p,name);await p.getByRole('button',{name,exact:true}).click();
      await p.waitForSelector('#expenses-region');assert.match(await p.innerText('.totals button'),/20\.00/);
      assert(await p.isVisible('.expense-row .category-icon'));
      await editExpense(p,'.expense-row');await click(p,'.entry-extras summary');
      assert.equal(await p.inputValue('#expense-category'),'travel');
      assert.equal(await p.inputValue('#expense-note'),'仅限本机演练');
      await click(p,'#view-photo');await p.waitForSelector('#photo-preview img');
      await p.locator('#photo-preview img').evaluate(img=>img.decode());
      await inspect(p);
    }
    console.log('PASS local preview with three distinct synthetic accounts, both friends saw the photo, note and $20 share');
  } else {
    await owner.bringToFront();
    console.log('领队窗口先填写昵称，新建旅程并记一笔。将邀请链接粘贴到另外两个演练窗口，分别认领同行人。');
    console.log('新支出需要金额和简短描述。展开「分类、备注和小票」可选一张演练图片，保存后在朋友窗口打开原单查看。');
    console.log('演练只用内存。仅填写虚构资料，关闭全部演练窗口即可结束。');
    await Promise.all(pages.map(page=>once(page,'close')));
  }
} finally { await stop(); }
