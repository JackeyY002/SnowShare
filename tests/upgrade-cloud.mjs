// Real module worker upgrade from the last offline version on loopback.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { respond } from '../services/sync/handler.js';
import { loadAssets } from '../services/sync/static.mjs';
import { BUILD_VERSION } from '../dist/version.js';

const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright-core', {paths:['.cache/browser','.']}));
const baseline = '552abebdd0b3fc7d8b21789cd15e33ce789b2d6e';
const key = 'snowshare-ledger-v1';
const current = loadAssets(), old = {};
const prior = new Set(execFileSync('git', ['ls-tree','-r','--name-only',baseline,'--','dist'], {encoding:'utf8'}).trim().split('\n'));
for (const [path, {type}] of Object.entries(current)) {
  if (path !== '/version.js' && !prior.has('dist'+path)) continue;
  const content = path === '/version.js'
    ? 'export const BUILD_VERSION={label:"1.3.1+552abeb", version:"1.3.1"};'
    : execFileSync('git', ['show', baseline+':dist'+path], {encoding:'utf8'});
  old[path] = { type, content };
}
let assets = old, url, browser, oldEntry = false;
const server = createServer(async (req, res) => {
  const active=assets;
  if(oldEntry && new URL(req.url,url).pathname==='/app.js') {
    oldEntry=false;
    assets=current;
  }
  const response = await respond(new Request(new URL(req.url,url)), null, active);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  url = 'http://127.0.0.1:'+server.address().port+'/';
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'}),
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const context=await browser.newContext({locale:'zh-CN'});
  const page=await context.newPage();
  page.setDefaultTimeout(8500);
  await page.goto(url);
  await page.waitForSelector('#journeys');
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  assert(await page.evaluate(async()=> (await caches.keys()).some(k=>k.startsWith('snowshare-shell-'))));
  await page.locator('[data-action="new-trip"]:visible').first().click();
  await page.fill('#trip-name','升级时保留输入');
  const source=await page.evaluate(k=>localStorage.getItem(k),key);
  assets=current;
  await page.evaluate(async()=>{const r=await navigator.serviceWorker.ready;await r.update();});
  await page.waitForFunction(async()=>!(await navigator.serviceWorker.getRegistrations()).length && !(await caches.keys()).length);
  assert.equal(await page.inputValue('#trip-name'),'升级时保留输入');
  await page.reload();await page.waitForSelector('a[href^="/signin-with-chatgpt"]');
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),source);
  async function checkFooter(target) {
    assert.equal(await target.innerText('footer > span'),'v'+BUILD_VERSION.label);
    assert.equal(await target.innerText('footer [data-action=help]'),'隐私与帮助');
    assert(await target.isVisible('footer > span'));
    assert(await target.isVisible('footer [data-action=help]'));
  }
  await checkFooter(page);
  for(const mixedEntry of [true,false]) {
    const clean=await browser.newContext({locale:'zh-CN'});
    const tab=await clean.newPage();
    const failures=[];
    tab.on('pageerror',e=>failures.push(e.name));
    tab.setDefaultTimeout(8500);
    await tab.addInitScript(k=>{
      if (performance.getEntriesByType('navigation')[0]?.type!=='reload') localStorage.setItem(k,JSON.stringify({version:1,active:null,trips:[]}));
    },key);
    assets={...current,'/index.html':old['/index.html']};
    if(mixedEntry) assets['/app.js']=old['/app.js'];
    oldEntry=mixedEntry;
    await tab.goto(url,{waitUntil:'commit'});
    await tab.waitForSelector('a[href^="/signin-with-chatgpt"]');
    assert.deepEqual(failures,[]);
    await checkFooter(tab);
    assert.equal(await tab.evaluate(k=>localStorage.getItem(k),key),JSON.stringify({version:1,active:null,trips:[]}));
    await clean.close();
  }
  assets=current;
  console.log('PASS mixed 1.3.1 HTML or entry with current modules recovers on first navigation without writing the old ledger');
  await context.setOffline(true);
  await page.reload({timeout:3000}).catch(()=>{});
  assert.equal(await page.locator('#journeys').count(),0);
  console.log('PASS installed 1.3.1 service worker retired and shell cache removed, old page keeps draft, offline has no ledger');
} finally {
  await browser?.close();server.closeAllConnections();server.close();
}
