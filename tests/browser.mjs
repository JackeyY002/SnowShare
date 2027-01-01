// Run in test_main after npm run build. Requires local Chrome and playwright-core
// (npm install --no-save --prefix .cache/browser playwright-core).
// node tests/browser.mjs [storage|filters|split|backup|mobile ...] [--screenshots]
// CHROME_PATH and PLAYWRIGHT_CORE_PATH can point to another Chrome binary and package.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const key = 'snowshare-ledger-v1';
const scenarios = { storage, filters, split, backup, mobile };
const args = process.argv.slice(2);
const capture = args.includes('--screenshots');
const names = args.filter(arg => arg !== '--screenshots');
if (!names.length) names.push(...Object.keys(scenarios));
if (names.includes('--help') || names.some(name => !Object.hasOwn(scenarios, name))) {
  console.log('node tests/browser.mjs [' + Object.keys(scenarios).join('|') + ' ...] [--screenshots]');
  process.exit(names.includes('--help') ? 0 : 1);
}

function expense(id, title = '松林住宿', category = 'stay') {
  return { id, title, category, amount: 600, payer: 'a', date: '2027-01-02',
    mode: 'equal', values: {}, shares: { a: 200, b: 200, c: 200 }, note: '' };
}

function trip(id = 'ski', name = '松林滑雪行程', expenses = [expense('e1')]) {
  return { id, name, location: '松林雪场', start: '2027-01-01', end: '2027-01-03',
    me: 'a', currency: 'CNY', demo: false, expenses, transfers: [],
    members: [{ id: 'a', name: '雪松' }, { id: 'b', name: '山茶' }, { id: 'c', name: '木棉' }] };
}

const book = (...trips) => ({ version: 1, trips, active: trips.at(-1).id });
const saved = page => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const active = data => data.trips.find(t => t.id === data.active);
const click = (page, selector) => page.locator(selector).first().click();
const action = (page, name) => click(page, '[data-action="' + name + '"]');
const confirm = page => click(page, '#confirm-button');

async function storage(run) {
  await run(book(trip()), async page => {
    await click(page, '.sidebar [data-page="settlements"]');
    await click(page, '[data-settle]');
    await page.fill('#transfer-amount', '1.25');
    const before = await saved(page);
    // Reject just this ledger write, then restore normal storage for a real retry.
    await page.evaluate(k => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (this === localStorage && name === k) {
          Storage.prototype.setItem = original;
          throw new DOMException('Test storage quota', 'QuotaExceededError');
        }
        return original.call(this, name, value);
      };
    }, key);
    await confirm(page);
    assert.deepEqual(await saved(page), before, '写入失败不得改变原账本');
    assert.ok(await page.isVisible('#modal #form-error'), '保存失败应保留转账弹窗并展示错误');
    assert.ok((await page.innerText('#form-error')).trim());
    assert.equal(await page.inputValue('#transfer-amount'), '1.25');
    assert.equal(await page.locator('[data-undo-transfer]').count(), 0, '未保存的转账不可显示为已完成');
    await confirm(page);
    await page.locator('#modal').waitFor({ state: 'hidden' });
    await page.reload();
    await click(page, '.sidebar [data-page="settlements"]');
    const payments = active(await saved(page)).transfers;
    assert.equal(payments.length, 1, '原弹窗重试只记一笔');
    assert.equal(payments[0].amount, 125);
    assert.equal(payments[0].to, 'a');
    assert.ok(['b', 'c'].includes(payments[0].from));
    assert.equal(await page.locator('[data-undo-transfer]').count(), 1);
    assert.match(await page.innerText('#main'), /0\.75/, '分次付款后应保留未付的 0.75 元');
  });
}

async function filters(run) {
  const rows = Array.from({ length: 7 }, (_, i) => expense('e' + i, '松林住宿 ' + i));
  rows.push(expense('lunch', '松林午餐', 'food'), expense('other', '别处住宿'));
  await run(book(trip('filter', '筛选行程', rows)), async page => {
    const region = page.locator('#expenses-region');
    await region.locator('[data-filter="stay"]').click();
    await region.locator('#expense-search').fill('松林');
    const summary = (await region.locator('.panel-foot').innerText()).replace(/\s/g, '');
    assert.match(summary, /7笔/);
    assert.match(summary, /42\.00/, '七笔各 6 元应合计 42 元，不能仅统计前六笔');
    await region.locator('[data-page="expenses"]').click();
    assert.equal(await region.locator('#expense-search').inputValue(), '松林');
    assert.equal(await region.locator('[data-filter="stay"]').getAttribute('aria-pressed'), 'true');
    const visibleIds = await region.locator('[data-edit-expense]').evaluateAll(els =>
      [...new Set(els.filter(el => el.getClientRects().length).map(el => el.dataset.editExpense))].sort());
    assert.deepEqual(visibleIds, rows.slice(0, 7).map(e => e.id), '查看全部应继承分类和搜索');
  });
}

async function startExpense(page, title, amount) {
  await action(page, 'add-expense');
  await page.fill('#expense-title', title);
  await page.fill('#expense-amount', amount);
}

async function submitExpense(page) {
  await click(page, '[type="submit"][form="expense-form"]');
  await page.locator('#modal').waitFor({ state: 'hidden' });
}

async function split(run) {
  await run(book(trip('shares', '三人同行', [])), async page => {
    async function checkAmounts(expected) {
      for (const [id, amount] of Object.entries(expected)) {
        const el = page.locator('[data-share="' + id + '"]');
        assert.ok(await el.isVisible(), id + ' 的分摊金额必须可见');
        assert.equal((await el.innerText()).replace(/[^0-9.]/g, ''), (amount / 100).toFixed(2));
      }
    }
    const equal = { a: 34, b: 33, c: 33 };
    await startExpense(page, '储物柜', '1.00');
    await checkAmounts(equal);
    await click(page, '[data-participant="a"]');
    assert.equal(await page.isChecked('[data-participant="a"]'), false);
    await click(page, '[data-participant="a"]');
    await checkAmounts(equal);
    await submitExpense(page);
    await startExpense(page, '按份住宿', '10.01');
    await click(page, '[data-mode="weights"]');
    await page.fill('[data-share-input="a"]', '2');
    const weighted = { a: 501, b: 250, c: 250 };
    await checkAmounts(weighted);
    await submitExpense(page);
    await page.reload();
    const { expenses } = active(await saved(page));
    assert.equal(expenses.length, 2);
    assert.deepEqual(expenses.find(e => e.title === '储物柜').shares, equal);
    assert.deepEqual(expenses.find(e => e.title === '按份住宿').shares, weighted);
  });
}

async function download(page, kind) {
  const [file] = await Promise.all([page.waitForEvent('download'), action(page, 'export-' + kind)]);
  assert.equal(extname(file.suggestedFilename()), '.' + kind);
  const parts = [];
  for await (const chunk of await file.createReadStream()) parts.push(chunk);
  const buffer = Buffer.concat(parts);
  assert.ok(buffer.length > 0);
  return { name: file.suggestedFilename(), buffer };
}

async function backup(run) {
  const current = trip('second', '当前雪场');
  current.me = 'b';
  current.expenses[0].note = '房间 "A", 第二晚';
  current.transfers.push({ id: 'tx1', from: 'b', to: 'a', amount: 125, date: '2027-01-03' });
  const data = book(trip('first', '过去雪场', []), current);
  let file;
  await run(data, async page => {
    await action(page, 'backup');
    file = await download(page, 'json');
    const exported = JSON.parse(file.buffer.toString('utf8'));
    assert.equal(exported.trips.length, 2);
    assert.equal(active(exported).name, current.name);
    if (!await page.isVisible('[data-action="export-csv"]')) await action(page, 'backup');
    const csv = (await download(page, 'csv')).buffer.toString('utf8');
    assert.ok(csv.startsWith('\ufeff'), 'CSV 应包含 UTF-8 BOM');
    for (const part of ['CNY', '松林住宿', '6.00', '1.25', '山茶', '雪松', '"房间 ""A"", 第二晚"']) {
      assert.ok(csv.includes(part), 'CSV 缺少 ' + part);
    }
    assert.ok(!csv.includes('过去雪场'));
  }, 'export');
  // A separate, unseeded context must accept the actual file produced above.
  await run(null, async page => {
    await action(page, 'backup');
    await page.setInputFiles('#import-file', { ...file, mimeType: 'application/json' });
    await confirm(page);
    await page.locator('#modal').waitFor({ state: 'hidden' });
    await page.reload();
    const restored = await saved(page);
    const selected = active(restored);
    assert.equal(restored.trips.filter(t => !t.demo).length, 2);
    assert.ok(restored.trips.some(t => t.name.startsWith('过去雪场')));
    assert.ok(selected?.name.startsWith(current.name), '导入后应恢复原活动行程');
    assert.ok((await page.innerText('#main')).includes(current.name));
    for (const prop of ['me', 'currency', 'members', 'expenses', 'transfers']) {
      assert.deepEqual(selected[prop], current[prop], '往返后应保留 ' + prop);
    }
  }, 'import');
}

async function mobile(run) {
  const version = (await readFile(join(root, 'VERSION'), 'utf8')).trim();
  const initial = trip('mobile', '元旦跨年滑雪 · 三天两晚');
  Object.assign(initial.expenses[0], { amount: 6123450, shares: { a: 2041150, b: 2041150, c: 2041150 } });
  for (const width of [320, 390, 430]) {
    await run(book(initial), async page => {
      async function layout() {
        const issues = await page.evaluate(() => {
          const failures = [];
          if (document.documentElement.scrollWidth > innerWidth + 1) failures.push('页面水平溢出');
          for (const el of document.querySelectorAll('.stat-value, [aria-label="应用构建版本"], #modal[open]')) {
            const rect = el.getBoundingClientRect();
            if (!rect.width) continue;
            if (rect.left < -1 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1) {
              failures.push(el.className || el.id || el.textContent);
            }
          }
          return failures;
        });
        assert.deepEqual(issues, [], width + 'px 不得裁切重要信息');
      }
      const footer = page.locator('[aria-label="应用构建版本"]');
      await footer.scrollIntoViewIfNeeded();
      assert.ok(await footer.isVisible() && (await footer.innerText()).includes(version));
      await layout();
      await startExpense(page, '山脚咖啡', '12.00');
      await layout();
      await submitExpense(page);
      await page.reload();
      assert.ok((await page.innerText('#main')).includes('山脚咖啡'));
      assert.equal(active(await saved(page)).expenses.length, 2);
      await layout();
    }, String(width), { viewport: { width, height: 800 }, hasTouch: true, isMobile: true });
  }
}

const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

async function main() {
  const require = createRequire(import.meta.url);
  const path = process.env.PLAYWRIGHT_CORE_PATH || require.resolve('playwright-core', { paths: [join(root, '.cache/browser'), root] });
  const { chromium } = require(resolve(path));
  const dist = await realpath(join(root, 'dist'));
  const shots = join(root, '.cache', 'browser-shots', String(Date.now()));
  if (capture) { await mkdir(shots, { recursive: true }); console.log('Screenshots:', shots); }
  const server = createServer(async (req, res) => {
    try {
      if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
      const url = new URL(req.url, 'http://127.0.0.1');
      const name = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
      const file = await realpath(resolve(dist, '.' + name));
      const type = types[extname(file)];
      if (!file.startsWith(dist + sep) || !type) return res.writeHead(404).end();
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch { res.writeHead(404).end(); }
  });
  let browser;
  try {
    await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const executablePath = process.env.CHROME_PATH;
    browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
    for (const name of names) {
      const run = async (data, exercise, label = '', options = {}) => {
        const storageState = data ? { cookies: [], origins: [{ origin, localStorage: [{ name: key, value: JSON.stringify(data) }] }] } : undefined;
        const context = await browser.newContext({ locale: 'zh-CN', acceptDownloads: true, storageState, ...options });
        try {
          const errors = [];
          await context.route('**/*', route => {
            const url = new URL(route.request().url());
            return url.origin === origin || url.protocol === 'data:' ? route.continue() : route.abort();
          });
          const page = await context.newPage();
          page.setDefaultTimeout(5000);
          page.on('pageerror', err => errors.push(err.message));
          try {
            await page.goto(origin);
            await page.locator('#main').waitFor();
            await exercise(page);
            assert.deepEqual(errors, [], '页面运行错误');
          } finally {
            if (capture && !page.isClosed()) {
              const file = [name, label].filter(Boolean).join('-') + '.png';
              await page.screenshot({ path: join(shots, file), fullPage: true });
            }
          }
        } finally { await context.close(); }
      };
      try {
        await scenarios[name](run);
        console.log('PASS', name);
      } catch (error) {
        console.error('FAIL', name, error);
        process.exitCode = 1;
      }
    }
  } finally {
    try { await browser?.close(); }
    finally {
      server.closeAllConnections();
      await new Promise(ok => server.close(ok));
    }
  }
}

await main();
