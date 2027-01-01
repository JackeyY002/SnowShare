// Run in test_main after npm run build. Requires local Chrome and playwright-core
// (npm install --no-save --prefix .cache/browser playwright-core).
// node tests/browser.mjs [create|split|legacy|storage|tabs|backup|mobile ...] [--screenshots]
// CHROME_PATH and PLAYWRIGHT_CORE_PATH can point to another Chrome binary and package.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const key = 'snowshare-ledger-v1';
const scenarios = { create, split, legacy, storage, tabs, backup, mobile };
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
const tab = (page, name) => page.locator('#main [data-page="' + name + '"]').click();
const entries = page => page.locator('#expenses-region [data-edit-expense]');

async function openJourney(page, id) {
  await page.locator('[data-trip="' + id + '"]').click();
  await page.locator('#expenses-region').waitFor();
  assert.equal((await saved(page)).active, id);
}

async function home(page) {
  await page.locator('#main [data-action="books"]').click();
  await page.locator('#journeys').waitFor();
  assert.equal(await page.locator('#expenses-region:visible').count(), 0);
}

async function newJourney(page, title, me) {
  await click(page, '[data-action="new-trip"]:visible');
  const form = page.locator('#modal[open] #trip-form');
  await form.locator('#trip-name').fill(title);
  await form.locator('#my-name').fill(me);
  return form.locator('#trip-members');
}

async function submitJourney(page) {
  await page.locator('#modal #create-trip').click();
  await page.locator('#modal').waitFor({ state: 'hidden' });
  await page.locator('#expenses-region').waitFor();
}

async function storage(run) {
  await run(book(trip()), async page => {
    await tab(page, 'settlements');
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
    await tab(page, 'settlements');
    const payments = active(await saved(page)).transfers;
    assert.equal(payments.length, 1, '原弹窗重试只记一笔');
    assert.equal(payments[0].amount, 125);
    assert.equal(payments[0].to, 'a');
    assert.ok(['b', 'c'].includes(payments[0].from));
    assert.equal(await page.locator('[data-undo-transfer]').count(), 1);
    assert.match(await page.innerText('#main'), /0\.75/, '分次付款后应保留未付的 0.75 元');
  });
}

async function tabs(run) {
  const a = trip('east', '东坡周末', [expense('east-stay', '东坡住宿')]);
  const b = trip('west', '西坡周末', [expense('west-stay', '西坡住宿')]);
  b.me = 'b';
  b.transfers.push({ id: 'paid', from: 'b', to: 'a', amount: 125, date: '2027-01-03' });
  const archive = trip('archive', '上个雪季');
  // The harness opens the last trip (A). Both tabs share storage, but each owns its view.
  await run(book(archive, b, a), async first => {
    await startExpense(first, '东坡接驳', '18.01');
    const second = await first.context().newPage();
    second.setDefaultTimeout(5000);
    const errors = [];
    second.on('pageerror', err => errors.push(err.message));
    try {
      await second.goto(new URL('/', first.url()).href);
      await second.locator('#journeys').waitFor();
      await openJourney(second, b.id);
      await startExpense(second, '西坡停车', '24.02');
      await submitExpense(second);
      const afterB = await saved(second);
      const parking = afterB.trips.find(t => t.id === b.id).expenses.find(e => e.title === '西坡停车');
      assert.ok(parking?.id);
      assert.equal(parking.amount, 2402);
      assert.equal(parking.payer, b.me);
      assert.deepEqual(parking.shares, { a: 801, b: 801, c: 800 });
      const west = { ...b, expenses: [...b.expenses, parking] };
      assert.deepEqual(afterB.trips, [archive, west, a], '第二页保存时不得提前写入第一页的草稿');

      await first.bringToFront();
      assert.equal(await first.inputValue('#modal[open] #expense-title'), '东坡接驳');
      assert.equal(await first.inputValue('#expense-amount'), '18.01');
      assert.equal(await first.inputValue('#expense-payer'), a.me);
      await submitExpense(first);
      const afterA = await saved(first);
      const shuttle = afterA.trips.find(t => t.id === a.id).expenses.find(e => e.title === '东坡接驳');
      assert.ok(shuttle?.id);
      assert.equal(shuttle.amount, 1801);
      assert.equal(shuttle.payer, a.me);
      assert.deepEqual(shuttle.shares, { a: 601, b: 600, c: 600 });
      const east = { ...a, expenses: [...a.expenses, shuttle] };
      assert.deepEqual(afterA.trips, [archive, west, east], '两笔各记一次，保留旧费用、转账及其他旅程');

      for (const [page, own, other] of [[first, shuttle, parking], [second, parking, shuttle]]) {
        await page.reload();
        const list = await page.innerText('#expenses-region');
        assert.ok(list.includes(own.title) && !list.includes(other.title), '刷新后仍显示各自的旅程');
        assert.deepEqual((await saved(page)).trips, afterA.trips);
      }
      assert.deepEqual(errors, []);
    } finally { await second.close(); }
  });
}

async function create(run) {
  await run(null, async page => {
    assert.equal(await page.locator('[data-trip]').count(), 0);
    assert.equal(await page.locator('#trip-form:visible').count(), 0);
    assert.equal(await entries(page).count(), 0);
    const names = ['雪松', '山茶', '木棉', '蓝桉', '白桦'];
    const journey = '滑雪周末 · 松林';
    const friends = await newJourney(page, journey, names[0]);
    await friends.fill(names.slice(1, 3).join(', '));
    await friends.press('Enter');
    assert.equal(await page.locator('#tokens > *').count(), 2);
    await friends.evaluate((input, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, names.slice(3).join('\r\n'));
    assert.equal(await page.locator('#tokens > *').count(), names.length - 1);
    await submitJourney(page);
    const state = await saved(page);
    assert.equal(state.trips.length, 1, '新建账本不应额外生成示例行程');
    const current = active(state);
    assert.equal(current.name, journey);
    assert.deepEqual(current.members.map(m => m.name), names);
    assert.equal(current.me, current.members[0].id);
    assert.equal(current.expenses.length, 0);
    const tabs = await page.locator('#main [data-page]').evaluateAll(els => els.map(el => el.dataset.page));
    assert.deepEqual(tabs.sort(), ['overview', 'settlements']);
    assert.equal(await page.locator('[data-action="add-expense"]:visible').count(), 1);
    assert.equal(await page.locator('#main [data-filter]:visible, #expense-search:visible').count(), 0);

    const title = '停车 & 热茶 · 2 杯 #7';
    await startExpense(page, title, '8.00');
    await submitExpense(page);
    await page.reload();
    await page.locator('#expenses-region').waitFor();
    assert.equal((await saved(page)).active, current.id, '同一标签页刷新应留在当前旅程');
    assert.equal(await entries(page).count(), 1);
    assert.ok((await page.innerText('#expenses-region')).includes(title));
    const [entry] = active(await saved(page)).expenses;
    assert.equal(entry.amount, 800);
    assert.equal(entry.title, title);
    assert.equal(entry.payer, current.me);

    await entries(page).first().click();
    assert.equal(await page.inputValue('#expense-title'), title);
    await page.fill('#expense-title', '停车 & 热茶 · 已核对');
    await submitExpense(page);
    const updated = active(await saved(page)).expenses;
    assert.equal(updated.length, 1);
    assert.equal(updated[0].id, entry.id);
    assert.equal(updated[0].title, '停车 & 热茶 · 已核对');
    assert.deepEqual(updated[0].shares, entry.shares);

    await home(page);
    const optional = await newJourney(page, '提前到雪场', '山茶');
    assert.equal(await optional.inputValue(), '');
    await submitJourney(page);
    const solo = active(await saved(page));
    assert.notEqual(solo.id, current.id);
    assert.equal(solo.name, '提前到雪场');
    assert.deepEqual(solo.members.map(m => m.name), ['山茶']);
    assert.equal(solo.me, solo.members[0].id);
    assert.deepEqual(solo.expenses, []);
    await home(page);
    assert.equal(await page.locator('[data-trip]').count(), 2);
    await openJourney(page, current.id);
    await page.reload();
    await page.locator('#expenses-region').waitFor();
    assert.equal((await saved(page)).active, current.id);
    assert.deepEqual(active(await saved(page)).expenses, updated);
    assert.equal(await entries(page).count(), 1);
  });
}

async function startExpense(page, title, amount) {
  await action(page, 'add-expense');
  if (title) await page.fill('#expense-title', title);
  await page.fill('#expense-amount', amount);
}

async function submitExpense(page) {
  await click(page, '[type="submit"][form="expense-form"]');
  await page.locator('#modal').waitFor({ state: 'hidden' });
}

async function split(run) {
  const initial = trip('shares', '三人同行', []);
  initial.me = 'b';
  await run(book(initial), async page => {
    const form = page.locator('#expense-form');
    const person = name => form.locator('label.participant').filter({ hasText: name });
    const checkbox = id => form.locator('input[name="participant"][value="' + id + '"]');
    await startExpense(page, '', '1.00');
    assert.equal(await page.inputValue('#expense-title'), '');
    assert.equal(await page.inputValue('#expense-payer'), 'b', '默认垫付人为当前身份');
    assert.equal(await form.locator('input[name="participant"]:checked').count(), 3);
    assert.equal(await form.locator('#expense-category:visible, [data-mode]:visible, [data-kind]:visible').count(), 0);
    await person('雪松').click();
    assert.equal(await checkbox('a').isChecked(), false);
    await person('雪松').click();
    assert.equal(await checkbox('a').isChecked(), true);
    await submitExpense(page);
    const [first] = active(await saved(page)).expenses;
    assert.equal(first.title, '支出');
    assert.equal(first.payer, 'b');
    assert.deepEqual(first.shares, { a: 34, b: 33, c: 33 }, '重选不得改变尾分归属');

    await startExpense(page, '代买雪蜡', '7.01');
    await page.selectOption('#expense-payer', 'c');
    await person('木棉').click();
    assert.equal(await checkbox('c').isChecked(), false);
    await submitExpense(page);
    await page.reload();
    const { expenses } = active(await saved(page));
    assert.equal(expenses.length, 2);
    const second = expenses.find(e => e.title === '代买雪蜡');
    assert.equal(second.payer, 'c');
    assert.deepEqual(second.shares, { a: 351, b: 350 }, '垫付人可以不参与平分');
    assert.deepEqual(expenses.find(e => e.id === first.id), first);
  });
}

async function legacy(run) {
  // A previously saved bill must keep its original allocations when a new equal split is added.
  const rows = [
    { ...expense('weighted', '租雪具', 'gear'), mode: 'weights', amount: 1001,
      values: { a: '2', b: '1', c: '1' }, shares: { a: 501, b: 250, c: 250 } },
    { ...expense('nights'), mode: 'items', shares: { a: 250, b: 250, c: 100 },
      items: [
        { date: '2027-01-01', label: '第一晚', amount: 300, people: ['a', 'b'] },
        { date: '2027-01-02', label: '第二晚', amount: 300, people: ['a', 'b', 'c'] },
      ] },
    { ...expense('refund', '退还押金'), kind: 'refund', mode: 'custom', amount: 300,
      values: { b: '1', c: '2' }, shares: { b: 100, c: 200 } },
  ];
  const initial = trip('legacy', '以前的账本', rows);
  initial.transfers.push({ id: 'paid', date: '2027-01-03', from: 'b', to: 'a', amount: 125 });
  await run(book(initial), async page => {
    assert.equal(await entries(page).count(), rows.length);
    await tab(page, 'settlements');
    const balances = await page.innerText('#main');
    assert.match(balances, /2\.75/, '原分摊扣除退款及已付转账后山茶仍欠 2.75');
    assert.match(balances, /1\.50/, '木棉原分摊扣除退款后仍欠 1.50');
    await tab(page, 'overview');
    await startExpense(page, '回程饮料', '3.00');
    await submitExpense(page);
    await page.reload();
    const current = active(await saved(page));
    assert.equal(current.expenses.length, rows.length + 1);
    assert.deepEqual(current.transfers, initial.transfers);
    for (const old of rows) assert.deepEqual(current.expenses.find(e => e.id === old.id), old);
    assert.deepEqual(current.expenses.find(e => e.title === '回程饮料').shares, { a: 100, b: 100, c: 100 });
  });
}

async function download(page, kind) {
  const [file] = await Promise.all([page.waitForEvent('download'), action(page, 'export-' + kind)]);
  assert.equal(extname(file.suggestedFilename()), kind === 'raw' ? '.json' : '.' + kind);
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
  // Exercise the actual download in both a clean browser and one with an unreadable ledger.
  for (const raw of [null, '{"version":1,"trips":[']) {
    await run(raw, async page => {
      await click(page, '[data-action="backup"]:visible');
      if (raw) {
        const original = await download(page, 'raw');
        assert.equal(original.buffer.toString('utf8'), raw);
        assert.equal(await page.evaluate(k => localStorage.getItem(k), key), raw);
      }
      await page.setInputFiles('#import-file', { ...file, mimeType: 'application/json' });
      await page.locator('#confirm-button').waitFor();
      if (raw) assert.equal(await page.evaluate(k => localStorage.getItem(k), key), raw);
      await confirm(page);
      await page.locator('#modal').waitFor({ state: 'hidden' });
      await page.locator('#expenses-region').waitFor();
      assert.equal(active(await saved(page)).name, current.name, '导入后应直接进入备份时的旅程');
      await page.reload();
      await page.locator('#expenses-region').waitFor();
      const restored = await saved(page);
      const selected = active(restored);
      assert.equal(restored.trips.filter(t => !t.demo).length, 2);
      assert.ok(restored.trips.some(t => t.name.startsWith('过去雪场')));
      assert.ok(selected?.name.startsWith(current.name), '导入后应恢复原活动行程');
      assert.ok((await page.innerText('#expenses-region')).includes(current.expenses[0].title));
      for (const prop of ['me', 'currency', 'members', 'expenses', 'transfers']) {
        assert.deepEqual(selected[prop], current[prop], '往返后应保留 ' + prop);
      }
    }, raw ? 'recover' : 'import');
  }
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
          for (const el of document.querySelectorAll('.stat-value, [aria-label="应用构建版本"], #modal[open], #main [data-page], #expenses-region [data-edit-expense], [data-action="add-expense"]')) {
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
      await tab(page, 'settlements');
      assert.ok(await page.locator('[data-settle]').first().isVisible());
      await layout();
      await tab(page, 'overview');
      assert.equal(await entries(page).count(), 2);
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
        const value = typeof data === 'string' ? data : JSON.stringify(data);
        const storageState = data ? { cookies: [], origins: [{ origin, localStorage: [{ name: key, value }] }] } : undefined;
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
            await page.locator('#journeys').waitFor();
            if (data?.active) await openJourney(page, data.active);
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
