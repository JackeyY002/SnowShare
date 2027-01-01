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
let loseReply, holdWrite, browser, url;
const server = createServer(async (req, res) => {
  try {
    const request = new Request(new URL(req.url, url), {
      method: req.method, headers: req.headers,
      ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: req, duplex: 'half' }),
    });
    let response;
    if (holdWrite && req.url.startsWith('/api/trips/') &&
        (req.method === 'PUT' || request.headers.has('X-Snowshare-Write'))) {
      // Detach the first PUT from its socket. Keep retries offline until the device reloads.
      if (req.method === 'PUT' && !holdWrite.request) {
        holdWrite.request = new Request(request.url, {
          method: 'PUT', headers: request.headers, body: await request.arrayBuffer(),
        });
      }
      response = Response.json({ error: '模拟提交前连接中断' }, { status: 503 });
    } else {
      response = await worker.fetch(request, { DB: db });
    }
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
async function chooseInvite(p, link, name) {
  assert.ok(link.startsWith(url + '#join='));
  await p.goto(link);
  const people = p.locator('#join-people');
  await people.waitFor();
  await people.getByRole('button', { name, exact: true }).click();
  await p.locator('#modal').waitFor({ state: 'hidden' });
}
async function join(p, link, name) {
  await chooseInvite(p, link, name);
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
async function add(p, title, amount, payer) {
  await action(p, 'add-expense');
  await p.fill('#expense-amount', amount);
  await p.fill('#expense-title', title);
  if (payer) await p.selectOption('#expense-payer', payer);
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
  await guest.click('#edit-expense');await guest.waitForSelector('#expense-form');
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

async function delayedWrite(host, guest) {
  await guest.waitForFunction(() => !!navigator.serviceWorker.controller);
  const { base, revision } = (await active(guest)).sync;
  holdWrite = {};
  const [interrupted] = await Promise.all([
    guest.waitForResponse(r => r.request().method() === 'PUT' && r.url().startsWith(url + 'api/trips/')),
    add(guest, '雪场停车', '7.25'),
  ]);
  assert.equal(interrupted.status(), 503);
  await guest.locator('#sync-warning:visible').waitFor();
  const original = holdWrite.request;
  const attempt = await original.clone().json();
  assert.equal(attempt.revision, revision);
  assert.ok(attempt.writeId);
  assert.equal(attempt.trip.expenses.length, 1);
  assert.equal(attempt.trip.expenses[0].amount, 725);

  await guest.context().setOffline(true);
  await guest.waitForFunction(() => !navigator.onLine);
  await guest.click('[data-edit-expense]');
  await guest.click('#edit-expense');await guest.waitForSelector('#expense-form');
  await guest.click('[data-delete-expense]');
  await guest.click('#confirm-button');
  await guest.reload();
  await guest.locator('#expenses-region').waitFor();
  const offline = await active(guest);
  assert.deepEqual(offline.expenses, []);
  assert.equal(offline.sync.sending?.id, attempt.writeId);

  // GET still sees the original revision. A conditional write must retire it before the late PUT.
  holdWrite = null;
  const [probe, guard] = await Promise.all([
    guest.waitForResponse(r => r.request().method() === 'GET' && r.url() === original.url + '?since=' + revision),
    guest.waitForResponse(r => r.request().method() === 'PUT' && r.url() === original.url),
    guest.context().setOffline(false),
  ]);
  assert.equal(probe.status(), 200);
  assert.equal(probe.request().headers()['x-snowshare-write'], attempt.writeId);
  const unchanged = await probe.json();
  assert.equal(unchanged.revision, revision);
  assert.equal(Object.hasOwn(unchanged, 'trip'), false);
  assert.deepEqual(guard.request().postDataJSON(), { revision, trip: base });
  assert.equal(guard.status(), 200);
  assert.equal((await guard.json()).revision, revision + 1);

  const late = await worker.fetch(original, { DB: db });
  assert.equal(late.status, 409);
  const check = await worker.fetch(new Request(original.url, {
    headers: { 'X-Snowshare-Key': original.headers.get('X-Snowshare-Key') },
  }), { DB: db });
  assert.equal(check.status, 200);
  const remote = await check.json();
  assert.equal(remote.revision, revision + 1);
  assert.deepEqual(remote.trip, base);
  for (const page of [guest, host]) {
    await synced(page, 0, remote.revision);
    const trip = await active(page);
    assert.equal(trip.sync.revision, remote.revision);
    assert.ok(!trip.sync.sending);
    assert.deepEqual(trip.sync.base, remote.trip);
    assert.equal(await page.locator('[data-edit-expense]').count(), 0);
  }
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

async function reselectDuringDuplicate(host, guest, link) {
  const an = (await active(host)).me;
  await Promise.all([host, guest].map(async p => {
    await p.clock.setFixedTime(new Date('2026-01-18T12:00:00Z'));
    await p.context().setOffline(true);
    await p.waitForFunction(() => !navigator.onLine);
    await add(p, '雪场停车', '18.50', an);
  }));
  const { id: hostId, ...first } = (await active(host)).expenses[0];
  const { id: guestId, ...second } = (await active(guest)).expenses[0];
  assert.notEqual(hostId, guestId);
  assert.deepEqual(first, second);
  await action(host, 'manage-members');
  await host.fill('#member-name', '晨');
  await host.click('#add-member-form [type="submit"]');
  await close(host);
  await host.context().setOffline(false);
  await synced(host, 1, 2, 3);
  const remote = await active(host);

  // 晨只在远端名单上。在处理重复之前，改用两端都已有的安加入。
  await guest.context().setOffline(false);
  await chooseInvite(guest, link, '晨');
  await guest.locator('#sync-warning:visible').waitFor();
  await join(guest, link, '安');
  await guest.click('#sync-warning [data-action="share"]');
  await guest.click('#one');
  await guest.locator('#modal').waitFor({ state: 'hidden' });
  await synced(guest, 1, remote.sync.revision, 3);
  await guest.reload();
  await guest.locator('#expenses-region').waitFor();
  const restored = await active(guest);
  assert.equal(restored.me, an);
  assert.deepEqual(restored.expenses, remote.expenses);
  assert.equal(await guest.locator('[data-edit-expense]').count(), 1);
  await action(guest, 'add-expense');
  assert.equal(await guest.inputValue('#expense-payer'), an);
  await close(guest);
}

async function concurrentNickname(host, guest, link) {
  await host.context().setOffline(true);
  await host.waitForFunction(() => !navigator.onLine);
  await action(host, 'manage-members');
  await host.fill('#member-name', 'Mia');
  await host.click('#add-member-form [type="submit"]');
  await close(host);
  await add(host, '离线停车', '9.00');
  const offline = await active(host);
  assert.deepEqual(offline.members.map(m => m.name), ['安', '博', 'Mia']);
  assert.equal(offline.sync.base.members.length, 2);

  assert.ok(link.startsWith(url + '#join='));
  await guest.goto(link);
  await guest.click('#join-other');
  await guest.fill('#join-name', 'mIA');
  await guest.click('#join-submit');
  await guest.locator('#expenses-region').waitFor();
  await synced(guest, 0, 2, 3);
  const joined = await active(guest);
  assert.deepEqual(joined.members.map(m => m.name), ['安', '博', 'mIA']);
  assert.notEqual(joined.me, offline.members[2].id);
  assert.equal(joined.me, joined.members[2].id);

  await host.context().setOffline(false);
  const warning = host.locator('#sync-warning:visible').filter({ hasText: /昵称|成员|名字|姓名|名单|重名/ });
  await warning.waitFor();
  assert.deepEqual((await active(host)).expenses, offline.expenses);
  await warning.locator('[data-action="share"]').click();
  await host.click('#resolve');
  await host.locator('#modal').waitFor({ state: 'hidden' });
  await synced(host, 0, joined.sync.revision, 3);
  const trips = await host.evaluate(() => JSON.parse(localStorage.getItem('snowshare-ledger-v1')).trips);
  assert.equal(trips.length, 2);
  const copy = trips.find(t => !t.sync);
  assert.deepEqual(copy.members, offline.members);
  assert.deepEqual(copy.expenses, offline.expenses);
  assert.deepEqual((await active(host)).members, joined.members);

  // Verify the server itself before either device can replace the roster with a new expense.
  const row = await db.prepare('SELECT body FROM shared_trips WHERE id=?').bind(joined.sync.room).first();
  assert.deepEqual(JSON.parse(row.body).members, joined.members);
  await add(host, '拼车', '90.00');
  await synced(guest, 1, joined.sync.revision + 1, 3);
  assert.deepEqual((await active(guest)).expenses[0].shares,
    Object.fromEntries(joined.members.map(m => [m.id, 3000])));
}

async function staleRoster(host, guest, link) {
  assert.ok(link.startsWith(url + '#join='));
  await guest.goto(link);
  const people = guest.locator('#join-people');
  const bo = people.getByRole('button', { name: '博', exact: true });
  await bo.waitFor();
  const formerId = (await active(host)).members.find(m => m.name === '博').id;
  assert.equal(await bo.getAttribute('data-join'), formerId);

  await action(host, 'manage-members');
  await host.click('[data-rename-member="' + formerId + '"]');
  await host.fill('#rename-name', '晨');
  await host.click('[type="submit"][form="rename-member-form"]');
  await host.fill('#member-name', '博');
  await host.click('#add-member-form [type="submit"]');
  await close(host);
  await synced(host, 0, 2, 3);
  const updated = await active(host);
  const newId = updated.members.find(m => m.name === '博').id;
  assert.notEqual(newId, formerId);

  // The original button still says 博 but its ID now belongs to 晨.
  assert.equal(await bo.getAttribute('data-join'), formerId);
  await bo.click();
  const chen = people.getByRole('button', { name: '晨', exact: true });
  await chen.waitFor();
  assert.equal(await chen.getAttribute('data-join'), formerId);
  assert.equal(await bo.getAttribute('data-join'), newId);
  assert.equal(await guest.evaluate(() =>
    JSON.parse(localStorage.getItem('snowshare-ledger-v1'))?.trips.length ?? 0), 0);
  await bo.click();
  await guest.locator('#expenses-region').waitFor();
  assert.equal((await active(guest)).me, newId);
  await action(guest, 'add-expense');
  assert.equal(await guest.inputValue('#expense-payer'), newId);
  await guest.fill('#expense-amount', '12.00');
  await guest.click('[type="submit"][form="expense-form"]');
  await guest.locator('#modal').waitFor({ state: 'hidden' });
  await synced(host, 1, updated.sync.revision + 1, 3);
  assert.equal((await active(host)).expenses[0].payer, newId);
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

async function run(scenario, { joinGuest = true } = {}) {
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
    await action(host, 'new-trip');
    await host.fill('#trip-name', '周末滑雪');
    await host.fill('#my-name', '安');
    await host.fill('#trip-members', '博');
    await host.click('#create-trip');
    await action(host, 'share');
    await host.click('#start-share');
    const link = await host.inputValue('#invite-link');
    await close(host);
    if (joinGuest) await join(guest, link, '博');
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
    holdWrite = null;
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
  for (const scenario of [
    lostWrite, delayedWrite, rejoin, rejoinWithOfflineExpenses, reselectDuringDuplicate, lostDisconnect,
  ]) await run(scenario);
  for (const scenario of [concurrentNickname, staleRoster]) await run(scenario, { joinGuest: false });
} finally {
  try { await browser?.close(); } finally {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
    db.close();
  }
}
