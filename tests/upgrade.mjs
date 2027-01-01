// Exercise an installed 1.1.2 shell and a real module Service Worker update on loopback.
// Run npm run build followed by node tests/upgrade.mjs in a full test_main clone.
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
const baseline = '73e851129273fb5661f24bb7d33b8aa6ca81d83e';
const key = 'snowshare-ledger-v1';
const current = loadAssets(), old = {};
for (const [path, {type}] of Object.entries(current)) {
  const content = path === '/version.js'
    ? 'export const BUILD_VERSION={label:"1.1.2+73e8511", version:"1.1.2"};'
    : execFileSync('git', ['show', baseline+':dist'+path], {encoding:'utf8'});
  old[path] = { type, content };
}
let assets = old, url, browser;
const server = createServer(async (req, res) => {
  const response = await respond(new Request(new URL(req.url,url)), null, assets);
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
  for (const edited of [false, true]) {
    assets = old;
    const context = await browser.newContext({locale:'zh-CN'});
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const errors=[];
    page.on('pageerror', e=>errors.push(e.name));
    await page.goto(url);
    await page.getByText('v1.1.2+73e8511').first().waitFor();
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    const stored=await page.evaluate(async ([key,edited])=>{
      const {demoState}=await import('/ledger.js');
      const s=demoState();
      if (edited) s.trips[0].name='保留的旧账';
      localStorage.setItem(key,JSON.stringify(s));
      return s;
    },[key,edited]);
    await page.reload();
    await page.locator('[data-action="new-trip"]:visible').first().click();
    await page.fill('#trip-name','输入中的新行程');
    assets = current;
    await page.evaluate(async ()=>{
      const r = await navigator.serviceWorker.ready;
      window.oldController = navigator.serviceWorker.controller;
      await r.update();
    });
    await page.waitForFunction(()=>navigator.serviceWorker.controller && navigator.serviceWorker.controller!==window.oldController);
    assert.equal(await page.inputValue('#trip-name'),'输入中的新行程');
    await context.setOffline(true);
    await page.reload();
    await page.getByText('v'+BUILD_VERSION.label).first().waitFor();
    await page.locator('#journeys').waitFor();
    assert.deepEqual(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key),stored);
    if (edited) {
      const journey = page.locator('[data-trip="'+stored.active+'"]');
      assert.match(await journey.innerText(),/保留的旧账/);
      await journey.click();
      await page.locator('#expenses-region').waitFor();
      assert.match(await page.innerText('.book-title'),/保留的旧账/);
      assert.equal(await page.locator('[data-edit-expense]').count(),stored.trips[0].expenses.length);
      await page.reload();
      await page.locator('#expenses-region').waitFor();
      assert.equal(await page.locator('[data-edit-expense]').count(),stored.trips[0].expenses.length);
      assert.deepEqual(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key),stored);
    } else {
      assert.equal(await page.locator('[data-trip]').count(),0);
      assert.equal(await page.locator('[data-edit-expense]').count(),0);
      await page.locator('[data-action="new-trip"]:visible').first().click();
      const form = page.locator('#modal[open] #trip-form');
      for (const field of ['#trip-name', '#my-name', '#trip-members']) {
        await form.locator(field).waitFor();
      }
      assert.ok(await page.locator('#modal #create-trip').isVisible());
      assert.deepEqual(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key),stored);
    }
    const cached=await page.evaluate(async ()=>({
      names:await caches.keys(), urls:(await (await caches.open((await caches.keys())[0])).keys()).map(r=>new URL(r.url).pathname),
    }));
    assert.deepEqual(cached.names,['snowshare-shell-'+BUILD_VERSION.label]);
    assert.ok(cached.urls.includes('/app.js') && cached.urls.every(path=>!path.startsWith('/api/')));
    assert.deepEqual(errors,[]);
    await context.close();
    console.log('PASS 1.1.2 upgrade with open form, offline reload and '+(edited?'edited ledger preserved':'pristine example hidden'));
  }
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
}
