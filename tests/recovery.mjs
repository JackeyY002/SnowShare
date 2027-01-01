// Build the Worker first. Only the local Worker and an in-memory SQLite database are used.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { openDatabase } from '../services/sync/database.mjs';
import worker from '../dist/server/index.js';

const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright-core', { paths: ['.cache/browser', '.'] }));
const db = openDatabase(':memory:');
let loseReply, browser, url;
const server = createServer(async (req, res) => {
  try {
    const request = new Request(new URL(req.url, url), {
      method: req.method, headers: req.headers,
      ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: req, duplex: 'half' }),
    });
    let response = await worker.fetch(request, { DB: db });
    // Hide one successful response only AFTER the real write has committed.
    if (response.ok && loseReply === req.method && req.url.startsWith('/api/trips/')) {
      loseReply = null;
      response = Response.json({ error: '模拟回执丢失' }, { status: 503 });
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

const action = (p, name) => p.locator('[data-action="' + name + '"]:visible').first().click();
const close = p => action(p, 'close-modal');
const active = p => p.evaluate(() => {
  const state = JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
  return state.trips.find(t => t.id === state.active);
});
async function synced(p, count, revision, members = 2) {
  await p.evaluate(() => dispatchEvent(new Event('online')));
  await p.waitForFunction(([n, rev, people]) => {
    const s = JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
    const t = s.trips.find(book => book.id === s.active);
    return t.sync?.revision >= rev && t.expenses.length === n && t.members.length === people &&
      ['expenses', 'members'].every(k => JSON.stringify(t[k]) === JSON.stringify(t.sync.base[k]));
  }, [count, revision, members], { timeout: 20_000 });
}
async function join(p, link, name) {
  assert.ok(link.startsWith(url + '#join='));
  await p.goto(link);
  const people = p.locator('#join-people');
  await people.waitFor();
  await people.getByRole('button', { name, exact: true }).click();
  await p.locator('#modal').waitFor({ state: 'hidden' });
  const t = await active(p);
  assert.equal(t.members.find(m => m.id === t.me)?.name, name);
}
async function rejectedLink(p, link) {
  const [reply] = await Promise.all([
    p.waitForResponse(r => r.request().method() === 'GET' &&
      r.url().startsWith(url + 'api/trips/') && !r.url().includes('?')),
    p.goto(link),
  ]);
  assert.equal(reply.status(), 404);
  await p.locator('#join-retry').waitFor();
  assert.ok(p.url() === url);
  await close(p);
}
async function add(p, title, amount) {
  await action(p, 'add-expense');
  await p.fill('#expense-amount', amount);
  await p.fill('#expense-title', title);
  await p.click('[type="submit"][form="expense-form"]');
  await p.locator('#modal').waitFor({ state: 'hidden' });
}

async function lostWrite(host, guest) {
  await guest.waitForFunction(() => !!navigator.serviceWorker.controller);
  loseReply = 'PUT';
  await add(guest, '停车', '7.25');
  await guest.locator('#sync-warning:visible').waitFor();
  assert.equal(loseReply, null);
  await guest.context().setOffline(true);
  await guest.waitForFunction(() => !navigator.onLine);
  await synced(host, 1, 2);
  assert.equal((await active(host)).expenses[0].amount, 725);

  await guest.click('[data-edit-expense]');
  await guest.click('[data-delete-expense]');
  await guest.click('#confirm-button');
  await guest.reload();
  await guest.locator('#expenses-region').waitFor();
  assert.equal((await active(guest)).expenses.length, 0);
  await guest.context().setOffline(false);
  // The empty initial snapshot must not pass as a successful deletion.
  await synced(guest, 0, 3);
  await synced(host, 0, 3);
  for (const page of [guest, host]) assert.equal(await page.locator('[data-edit-expense]').count(), 0);
}

async function rotateAndAddMember(host, oldLink) {
  await action(host, 'share');
  await host.click('#rotate-invite');
  await host.click('#change-share');
  const link = await host.inputValue('#invite-link');
  assert.ok(link !== oldLink);
  await close(host);
  await action(host, 'manage-members');
  await host.fill('#member-name', '晨');
  await host.click('#add-member-form [type="submit"]');
  await close(host);
  await synced(host, 0, 3, 3);
  return link;
}

async function rejoin(host, guest, oldLink) {
  const previous = await active(guest);
  const link = await rotateAndAddMember(host, oldLink);
  await rejectedLink(guest, oldLink);
  assert.equal((await active(guest)).members.length, 2);
  await join(guest, link, '晨');
  assert.equal((await active(guest)).id, previous.id);
  assert.equal(await guest.evaluate(() => JSON.parse(localStorage.getItem('snowshare-ledger-v1')).trips.length), 1);
  await add(guest, '早餐', '12.00');
  await synced(guest, 1, 4, 3);
  await synced(host, 1, 4, 3);
  const trip = await active(host);
  assert.equal(trip.expenses[0].payer, trip.members.find(m => m.name === '晨').id);
  assert.equal(trip.expenses[0].shares[trip.me], 400);
}

async function rejoinWithOfflineExpenses(host, guest, oldLink) {
  await guest.context().setOffline(true);
  await guest.waitForFunction(() => !navigator.onLine);
  await add(guest, '停车', '12.34');
  await add(guest, '加油', '40.00');
  const offline = await active(guest);
  assert.equal(offline.expenses.length, 2);
  assert.equal(offline.sync.base.expenses.length, 0);

  const link = await rotateAndAddMember(host, oldLink);
  await add(host, '雪票', '90.00');
  await synced(host, 1, 4, 3);
  const remote = await active(host);
  await guest.context().setOffline(false);
  await guest.locator('#sync-warning:visible').waitFor();
  assert.deepEqual((await active(guest)).expenses, offline.expenses);

  await join(guest, link, '晨');
  await synced(guest, 3, 5, 3);
  await synced(host, 3, 5, 3);
  const owner = await active(host);
  const editor = await active(guest);
  assert.equal(owner.me, remote.me);
  assert.equal(editor.id, offline.id);
  assert.equal(editor.me, remote.members.find(m => m.name === '晨').id);
  assert.equal(await guest.evaluate(() => JSON.parse(localStorage.getItem('snowshare-ledger-v1')).trips.length), 1);
  // 重新选择身份不应更改博垫付的两笔费用，也不应把晨算进原来的分摊。
  for (const trip of [owner, editor]) {
    for (const entry of [...offline.expenses, ...remote.expenses]) {
      assert.deepEqual(trip.expenses.find(e => e.id === entry.id), entry);
    }
  }
}

async function lostDisconnect(host, guest, link) {
  await add(host, '晚餐', '32.50');
  await synced(host, 1, 2);
  await synced(guest, 1, 2);
  const before = await active(host);
  await action(host, 'share');
  await host.click('#disconnect');
  loseReply = 'DELETE';
  await host.click('#change-share');
  await host.locator('#modal #form-error:visible').waitFor();
  assert.equal(loseReply, null);
  await host.click('#change-share');
  await host.locator('#modal').waitFor({ state: 'hidden' });
  await host.reload();
  await host.locator('#expenses-region').waitFor();
  const local = await active(host);
  assert.ok(!local.sync);
  assert.equal(local.id, before.id);
  assert.deepEqual(local.expenses, before.expenses);
  await rejectedLink(guest, link);
}

async function run(scenario) {
  const contexts = [];
  let errors = 0;
  try {
    for (let i = 0; i < 2; i++) {
      const context = await browser.newContext({ locale: 'zh-CN' });
      contexts.push(context);
      await context.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(12_000);
      page.on('pageerror', () => errors++);
    }
    const [host, guest] = contexts.map(c => c.pages()[0]);
    await host.goto(url);
    await host.fill('#trip-members', '安,博');
    await host.click('#create-trip');
    await action(host, 'share');
    await host.click('#start-share');
    const link = await host.inputValue('#invite-link');
    await close(host);
    await join(guest, link, '博');
    await scenario(host, guest, link);
    assert.equal(errors, 0);
    console.log('PASS', scenario.name);
  } catch (error) {
    // Playwright diagnostics may contain an invitation URL.
    const line = error.stack?.match(/recovery\.mjs:(\d+):/)?.[1] || '-';
    console.error('FAIL', scenario.name, error.name, 'line', line, 'pageErrors', errors);
    process.exitCode = 1;
  } finally {
    loseReply = null;
    await Promise.all(contexts.map(c => c.close()));
  }
}

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port + '/';
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  for (const scenario of [lostWrite, rejoin, rejoinWithOfflineExpenses, lostDisconnect]) await run(scenario);
} finally {
  try { await browser?.close(); } finally {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
    db.close();
  }
}
