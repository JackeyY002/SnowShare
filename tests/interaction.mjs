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
async function openJourney(page, name, me) {
  await page.locator('#journeys').waitFor();
  await page.locator('[data-action="new-trip"]:visible').first().tap();
  const form = page.locator('#modal[open] #trip-form');
  await form.locator('#trip-name').fill(name);
  await form.locator('#my-name').fill(me);
  return form.locator('#trip-members');
}
async function createJourney(page) {
  await page.locator('#create-trip').tap();
  await closed(page);
  await page.locator('#expenses-region').waitFor();
  return trip(page);
}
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
  const input = await openJourney(p, '太浩湖跨年滑雪', names[0]);
  // Exercise the paste handler without reading or changing the machine's clipboard.
  await input.tap();
  await input.evaluate((input, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, names.slice(1).join('\r\n'));
  assert.equal(await input.inputValue(), '');
  await shot(p, 'names');
  const book = await createJourney(p);
  const ids = book.members.map(m => m.id);
  assert.equal(book.name, '太浩湖跨年滑雪');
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
  assert.match(await p.innerText('#split-count'), /8 人/);
  const headBottom = await p.locator('.modal-head').evaluate(e => e.getBoundingClientRect().bottom);
  const amountBox = await p.locator('#expense-amount').boundingBox();
  assert.ok(amountBox.y >= headBottom - 1, '挑选最后几名成员时金额仍完整可见');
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
  assert.equal(detail.match(/22\.00/g)?.length, 1);
  assert.match(detail, /12 人平分/);
  assert.match(detail, /8 人平分/);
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

async function partialSettlement(p) {
  const input = await openJourney(p, '周末租板', '小安');
  await input.fill('阿博，林雪，大白');
  const { members } = await createJourney(p);
  assert.equal(members.length, 4);
  const [an, bo] = members.map(m => m.id);
  const overview = p.locator('[data-page="overview"]');
  const balances = p.locator('[data-page="settlements"]');
  const settle = p.locator('[data-settle]');
  const undo = p.locator('[data-undo-transfer]');
  const confirm = p.locator('#confirm-button');
  const dismiss = async () => {
    await p.locator('#modal [data-action="close-modal"]').first().tap();
    await closed(p);
  };
  const checkDue = async amount => {
    assert.equal(await settle.count(), 1);
    assert.equal(await p.innerText('.payment:not(.history) .value'), amount);
    const byMember = await Promise.all(members.map(m => p.innerText('[data-bill="' + m.id + '"] .value')));
    assert.deepEqual(byMember,
      ['待收 ' + amount, '待付 ' + amount, '已结清', '已结清']);
  };

  // 小安只垫付，雪板租金全部由阿博承担。
  await start(p, '60');
  await p.fill('#expense-title', '租雪板');
  await p.locator('#toggle-all').tap();
  await p.locator('label.participant').nth(1).tap();
  assert.deepEqual(await checked(p), [bo]);
  await save(p);
  const { expenses } = await trip(p);
  assert.equal(expenses.length, 1);
  assert.equal(expenses[0].payer, an);
  assert.deepEqual(expenses[0].shares, { [bo]: 6000 });
  assert.deepEqual(await p.locator('.totals strong').allTextContents(), ['$60.00', '$0.00']);
  await balances.tap();
  await checkDue('$60.00');
  await shot(p, 'balance-before');

  await settle.tap();
  assert.equal(await p.inputValue('#transfer-amount'), '60.00');
  await p.fill('#transfer-amount', '60.01');
  await confirm.tap();
  await p.locator('#form-error:visible').waitFor();
  assert.deepEqual((await trip(p)).transfers, []);
  await p.fill('#transfer-amount', '40,00');
  await confirm.tap();
  await closed(p);
  const paid = await trip(p);
  assert.deepEqual(paid.transfers.map(t => [t.from, t.to, t.amount]), [[bo, an, 4000]]);
  assert.deepEqual(paid.expenses, expenses);
  await checkDue('$20.00');
  assert.equal(await p.innerText('.history .value'), '$40.00');
  if (capture) {
    await p.waitForFunction(() => !document.querySelector('#toast.visible') &&
      getComputedStyle(document.querySelector('#toast')).opacity === '0');
    await undo.evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
    await shot(p, 'balance-partial');
  }

  // Keep the copied group statement in this browser context only.
  await p.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) { this.copied = text; } } });
  });
  await p.locator('[data-action="copy-settlement"]').tap();
  const statement = await p.evaluate(() => navigator.clipboard.copied);
  assert.match(statement, /USD.*\$60\.00/);
  assert.match(statement, /阿博.*小安.*\$20\.00/);
  await p.locator('[data-bill="' + bo + '"]').tap();
  assert.equal(await p.innerText('.personal-summary strong'), '待付 $20.00');
  assert.match(await p.innerText('.bill-totals'), /\$60\.00.*\$40\.00/);
  await dismiss();

  await overview.tap();
  assert.deepEqual(await p.locator('.totals strong').allTextContents(), ['$60.00', '$0.00']);
  await balances.tap();
  await undo.tap();
  await confirm.tap();
  await closed(p);
  await checkDue('$60.00');
  assert.equal(await undo.count(), 0);
  assert.deepEqual((await trip(p)).transfers, []);

  await overview.tap();
  const row = p.locator('[data-edit-expense="' + expenses[0].id + '"]');
  await row.tap();
  await p.fill('#expense-amount', '99');
  await dismiss();
  assert.deepEqual((await trip(p)).expenses, expenses);
  await row.tap();
  assert.equal(await p.inputValue('#expense-amount'), '60.00');
  assert.deepEqual(await checked(p), [bo]);
  await p.fill('#expense-amount', '65.25');
  await save(p);
  assert.deepEqual(await p.locator('.totals strong').allTextContents(), ['$65.25', '$0.00']);
  await balances.tap();
  await checkDue('$65.25');
  await overview.tap();
  await row.tap();
  await p.locator('[data-delete-expense]').tap();
  await confirm.tap();
  await closed(p);
  assert.deepEqual((await trip(p)).expenses, []);
  await p.locator('#expenses-region .empty').waitFor();
  await balances.tap();
  await p.locator('.balances .settled').waitFor();
  assert.equal(await settle.count(), 0);
  assert.deepEqual(await p.locator('.balance-row .value').allTextContents(), Array(4).fill('已结清'));
}

async function narrowScreen(p) {
  const names = ['SnowboarderFromTheValley', '来自山另一边的单板滑雪爱好者', '小满'];
  const input = await openJourney(p, '山谷滑雪', names[0]);
  await input.fill(names[1]);
  await input.press('Enter');
  for (const duplicate of [names[1], names[0]]) {
    await input.fill(duplicate);
    await p.locator('#create-trip').tap();
    await p.locator('#modal[open] #form-error').filter({ hasText: duplicate }).waitFor();
    assert.equal(await input.inputValue(), duplicate);
    assert.equal(await p.inputValue('#my-name'), names[0]);
    assert.equal(await p.inputValue('#trip-name'), '山谷滑雪');
  }
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await shot(p, 'duplicate-320');
  await input.fill(names[2]);
  const book = await createJourney(p);
  assert.deepEqual(book.members.map(m => m.name), names);
  await start(p, '1234.56');
  await shot(p, 'names-320');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
    [...document.querySelectorAll('#modal, #expense-form, label.participant')].every(el => el.scrollWidth <= el.clientWidth + 1)));
  await save(p);
  assert.equal((await trip(p)).expenses[0].amount, 123456);
}

async function soloJourney(p) {
  await openJourney(p, '提前订房', '小满');
  const book = await createJourney(p);
  assert.deepEqual(book.members.map(m => m.name), ['小满']);
  assert.equal(book.me, book.members[0].id);
  await p.reload();
  await p.locator('#expenses-region').waitFor();
  const restored = await trip(p);
  assert.equal(restored.id, book.id);
  assert.equal(restored.name, '提前订房');
  assert.equal(restored.me, book.me);
  assert.deepEqual(restored.members, book.members);
}

let browser;
try {
  if (capture) await mkdir(shots, { recursive: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  for (const [width, height, run] of [
    [390, 844, twelvePeople], [390, 844, partialSettlement], [320, 680, narrowScreen],
    [390, 844, soloJourney],
  ]) {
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
