// Run in test_main after npm run build: node tests/interaction.mjs [--screenshots]
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH ||
  require.resolve('playwright-core', { paths: [join(root, '.cache/browser'), root] }));
const shots = join(root, '.cache/interaction');
const capture = process.argv.includes('--screenshots');
const shot = async (p, name) => {
  if (capture) await p.screenshot({ path: join(shots, name + '.png') });
};
const dist = await realpath(join(root, 'dist'));
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = await realpath(resolve(dist, path === '/' ? 'index.html' : '.' + decodeURIComponent(path)));
    const type = mime[extname(file)];
    if (req.method !== 'GET' || !type || !file.startsWith(dist + sep)) return res.writeHead(404).end();
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(content);
  } catch { res.writeHead(404).end(); }
});

const trip = page => page.evaluate(() => {
  const state = JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
  return state.trips.find(t => t.id === state.active);
});
const checked = page => page.locator('#expense-form input[name="participant"]:checked')
  .evaluateAll(boxes => boxes.map(box => box.value));
const closed = page => page.locator('#modal').waitFor({ state: 'hidden' });
async function start(page, amount) {
  await page.locator('[data-action="add-expense"]:visible').tap();
  await page.waitForFunction(() => document.activeElement.id === 'expense-amount');
  await page.keyboard.type(amount);
}
async function save(page) {
  await page.locator('[type="submit"][form="expense-form"]').tap();
  await closed(page);
}

async function twelvePeople(p) {
  const names = ['小满', '阿泽', '林雪', '小米', '陈风', 'Alex', '阿冬', 'Mia', '大白', '一诺', '小鹿', '小乔'];
  // Exercise the paste handler without reading or changing the machine's clipboard.
  await p.locator('#trip-members').tap();
  await p.locator('#trip-members').evaluate((input, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, names.join('\r\n'));
  await shot(p, 'names');
  await p.locator('#create-trip').tap();
  await p.locator('#expenses-region').waitFor();
  const book = await trip(p);
  const ids = book.members.map(m => m.id);
  assert.deepEqual(book.members.map(m => m.name), names);
  assert.equal(book.currency, 'USD');
  assert.equal(book.me, ids[0]);

  await start(p, '120');
  await p.keyboard.press('Enter');
  await closed(p);
  const first = (await trip(p)).expenses;
  assert.equal(first.length, 1);
  assert.equal(first[0].payer, book.me);
  assert.equal(first[0].amount, 12_000);
  assert.deepEqual(first[0].shares, Object.fromEntries(ids.map(id => [id, 1_000])));

  const toggle = i => p.locator('label.participant').nth(i).tap();
  await start(p, '96.03');
  await p.fill('#expense-title', '去程车费');
  for (const i of [8, 9, 10, 11]) await toggle(i);
  const outbound = ids.slice(0, 8);
  assert.deepEqual(await checked(p), outbound);
  await save(p);

  await start(p, '80.04');
  assert.deepEqual(await checked(p), ids);
  await p.fill('#expense-title', '返程车费');
  await p.selectOption('#expense-payer', ids[3]);
  await p.locator('#same-people').tap();
  assert.deepEqual(await checked(p), outbound);
  assert.equal(await p.inputValue('#expense-payer'), ids[3]);
  assert.equal(await p.inputValue('#expense-amount'), '80.04');
  for (const i of [6, 7, 8, 9]) await toggle(i);
  const inbound = [...ids.slice(0, 6), ids[8], ids[9]];
  assert.deepEqual(await checked(p), inbound);
  await shot(p, 'return');
  await save(p);
  const { expenses } = await trip(p);
  assert.equal(expenses.length, 3);
  assert.deepEqual(expenses[1].shares, Object.fromEntries(outbound.map((id, i) => [id, i < 3 ? 1201 : 1200])));
  assert.deepEqual(expenses[2].shares, Object.fromEntries(inbound.map((id, i) => [id, i < 4 ? 1001 : 1000])));
  assert.equal(expenses[2].payer, ids[3]);
  assert.equal(expenses[2].amount, 8004);

  await p.locator('[data-page="settlements"]').tap();
  await p.locator('[data-bill="' + ids[6] + '"]').tap();
  assert.ok((await p.innerText('#modal-title')).includes(names[6]));
  const detail = await p.innerText('#modal');
  assert.ok(detail.includes('去程车费') && !detail.includes('返程车费'));
  assert.match(detail, /22\.00/); // $10 all-group expense plus $12 outbound only.
  await shot(p, 'other-member');
  await p.locator('#modal [data-action="close-modal"]').first().tap();
  await p.locator('[data-page="overview"]').tap();

  // Grow the list through the UI. A locator click could auto-scroll a covered row.
  for (let i = 0; i < 7; i++) {
    await start(p, String(15 + i));
    await p.keyboard.press('Enter');
    await closed(p);
  }
  const rows = p.locator('#expenses-region [data-edit-expense]');
  assert.equal(await rows.count(), 10);
  await p.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  const last = rows.last();
  assert.equal(await last.getAttribute('data-edit-expense'), first[0].id);
  const hit = await last.evaluate(el => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const visible = scrollY > 0 && r.top >= 0 && r.bottom <= innerHeight + 1;
    const clear = [r.top + 4, y, r.bottom - 4].every(v => el.contains(document.elementFromPoint(x, v)));
    return { x, y, visible, clear };
  });
  await shot(p, 'last-row');
  assert.ok(hit.visible && hit.clear, '末笔账目应完整可见，不被固定操作栏遮挡');
  await p.touchscreen.tap(hit.x, hit.y);
  await p.locator('#modal[open] #expense-amount').waitFor();
  assert.equal(Number(await p.inputValue('#expense-amount')), 120);
  assert.deepEqual(await checked(p), ids);
}

async function narrowScreen(p) {
  const names = ['SnowboarderFromTheValley', '来自山另一边的单板滑雪爱好者', '小满'];
  const input = p.locator('#trip-members');
  await input.fill(names.slice(0, 2).join('，'));
  await input.press('Enter');
  await input.fill(names[0]);
  await p.locator('#create-trip').tap();
  await p.locator('#start-error').waitFor();
  assert.ok((await p.innerText('#start-error')).includes(names[0]));
  assert.equal(await input.inputValue(), names[0]);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await shot(p, 'duplicate-320');
  await input.fill(names[2]);
  await p.locator('#create-trip').tap();
  await p.locator('#expenses-region').waitFor();
  assert.deepEqual((await trip(p)).members.map(m => m.name), names);
  await start(p, '1234.56');
  await shot(p, 'names-320');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
    [...document.querySelectorAll('#modal, #expense-form, label.participant')].every(el => el.scrollWidth <= el.clientWidth + 1)));
  await save(p);
  assert.equal((await trip(p)).expenses[0].amount, 123456);
}

let browser;
try {
  if (capture) await mkdir(shots, { recursive: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  for (const [width, height, run] of [[390, 844, twelvePeople], [320, 680, narrowScreen]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, locale: 'zh-CN' });
    try {
      await context.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
      const p = await context.newPage();
      const errors = [];
      p.on('pageerror', error => errors.push(error.message));
      p.setDefaultTimeout(6000);
      await p.goto(url);
      await run(p);
      assert.deepEqual(errors, []);
      console.log('PASS', width + 'px', run.name);
    } finally { await context.close(); }
  }
} finally {
  try { await browser?.close(); }
  finally {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
  }
}
