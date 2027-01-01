// Build the Worker first. Run once, or use --minutes=1 through --minutes=90.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { openDatabase } from '../services/sync/database.mjs';
import worker from '../dist/server/index.js';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !/^--minutes=(?:[1-9]|[1-8]\d|90)$/.test(args[0]))) {
  throw new Error('Usage: node tests/long-session.mjs [--minutes=1..90]');
}
const minutes = args.length ? Number(args[0].split('=')[1]) : 0;
const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright-core', { paths: ['.cache/browser', '.'] }));
const db = openDatabase(':memory:');
const server = createServer(async (req, res) => {
  try {
    const request = new Request('http://' + req.headers.host + req.url, {
      method: req.method, headers: req.headers,
      ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: req, duplex: 'half' }),
    });
    const response = await worker.fetch(request, { DB: db });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

const names = ['安', '柏', '晨', '冬', '方', '光', '河', '嘉', '凯', '林', '明', '宁'];
const journeyName = '太浩湖十二人滑雪';
const identities = [0, 4, 11];
const click = (page, selector) => page.locator(selector).filter({ visible: true }).first().click();
const active = page => page.evaluate(() => {
  const state = JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
  const { name, members, me, expenses, currency } = state.trips.find(t => t.id === state.active);
  return { name, members, me, expenses, currency };
});
const waitSynced = (page, count) => page.waitForFunction(n => {
  const state = JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
  const trip = state?.trips.find(t => t.id === state.active);
  return trip?.sync && trip.expenses.length === n &&
    JSON.stringify(trip.expenses) === JSON.stringify(trip.sync.base.expenses);
}, count, { timeout: 25_000, polling: 500 });

async function createGroup(url, pages) {
  const [host, ...guests] = pages;
  await host.goto(url);
  await host.locator('#journeys').waitFor();
  await click(host, '[data-action="new-trip"]');
  const form = host.locator('#modal[open] #trip-form');
  await form.locator('#trip-name').fill(journeyName);
  await form.locator('#my-name').fill(names[0]);
  await form.locator('#trip-members').fill(names.slice(1).join(','));
  await click(host, '#create-trip');
  await host.locator('#modal').waitFor({ state: 'hidden' });
  await host.locator('#expenses-region').waitFor();
  const { members } = await active(host);
  assert.deepEqual(members.map(m => m.name), names);
  await click(host, '[data-action="share"]');
  await click(host, '#start-share');
  const link = await host.inputValue('#invite-link');
  assert.ok(link.startsWith(url + '#join='));
  await click(host, '[data-action="close-modal"]');
  await Promise.all(guests.map(async (page, index) => {
    await page.goto(link);
    const name = names[identities[index + 1]];
    await page.locator('#join-people').getByRole('button', { name, exact: true }).click();
    await page.locator('#expenses-region').waitFor();
  }));
  return members.map(m => m.id);
}

async function record(page, device, round, members) {
  const title = ['住宿', '去程', '返程'][device] + '-' + (round + 1);
  const amount = [43_957, 7_524, 9_176][device] + round * 17;
  const payer = members[identities[device]];
  const absent = Array.from({ length: 1 + (device + round) % 4 }, (_, i) => (round + device * 4 + 1 + i) % 12);
  const people = members.filter((_, i) => !absent.includes(i));
  const shares = Object.fromEntries(people.map((id, i) => [
    id, Math.floor(amount / people.length) + Number(i < amount % people.length),
  ]));
  await click(page, '[data-action="add-expense"]');
  assert.equal(await page.inputValue('#expense-payer'), payer);
  assert.equal(await page.locator('#expense-form input[name="participant"]:checked').count(), 12);
  await page.fill('#expense-amount', (amount / 100).toFixed(2));
  await page.fill('#expense-title', title);
  for (const index of absent) await page.locator('label.participant').nth(index).click();
  await click(page, '[type="submit"][form="expense-form"]');
  await page.locator('#expense-form').waitFor({ state: 'hidden' });
  await page.waitForFunction(name => document.querySelector('#expenses-region')?.textContent.includes(name), title);
  const saved = (await active(page)).expenses.filter(e => e.title === title);
  assert.equal(saved.length, 1);
  return { id: saved[0].id, title, amount, payer, shares };
}

async function verify(pages, members, expected) {
  await Promise.all(pages.map(async (page, device) => {
    await waitSynced(page, expected.length);
    const trip = await active(page);
    assert.equal(trip.name, journeyName);
    assert.equal(trip.me, members[identities[device]]);
    assert.equal(trip.currency, 'USD');
    assert.deepEqual(trip.members.map(m => m.id), members);
    const byId = new Map(trip.expenses.map(e => [e.id, e]));
    assert.equal(byId.size, expected.length);
    for (const row of expected) {
      const actual = byId.get(row.id);
      assert.ok(actual);
      const { id, title, amount, payer, shares } = actual;
      assert.deepEqual({ id, title, amount, payer, shares }, row);
      assert.equal(Object.values(shares).reduce((a, b) => a + b, 0), amount);
    }
  }));
}

// Derive balances only from the entries we meant to submit. This scenario has no transfers.
function expectedBalances(members, expected) {
  const accounts = new Map(members.map(id => [id, { paid: 0, owed: 0 }]));
  for (const { payer, amount, shares } of expected) {
    accounts.get(payer).paid += amount;
    for (const [id, share] of Object.entries(shares)) accounts.get(id).owed += share;
  }
  let netTotal = 0;
  for (const account of accounts.values()) {
    account.net = account.paid - account.owed;
    netTotal += account.net;
  }
  assert.equal(netTotal, 0);
  return accounts;
}

// Read displayed USD amounts as integer cents, including values above $1,000.
function amounts(text) {
  return [...text.matchAll(/\$([\d,]+)\.(\d{2})(?!\d)/g)].map(([, dollars, cents]) =>
    Number(dollars.replaceAll(',', '')) * 100 + Number(cents));
}

function checkNet(text, net) {
  assert.ok(text.trim());
  assert.equal(text.includes('收'), net > 0);
  assert.equal(text.includes('付'), net < 0);
  assert.deepEqual(amounts(text), net ? [Math.abs(net)] : []);
}

async function verifyBalances(pages, members, expected, index) {
  const accounts = expectedBalances(members, expected);
  await Promise.all(pages.map(async (page, device) => {
    await click(page, '#main [data-page="settlements"]');
    const rows = await page.locator('#main [data-bill]').filter({ visible: true }).evaluateAll(buttons =>
      buttons.map(button => {
        const value = button.querySelector('.value');
        return {
          id: button.dataset.bill,
          name: button.querySelector('.person-name').innerText,
          text: value.innerText,
          positive: value.classList.contains('positive'),
          negative: value.classList.contains('negative'),
        };
      }));
    assert.equal(rows.length, names.length);
    assert.deepEqual(new Set(rows.map(r => r.id)), new Set(members));
    for (const row of rows) {
      const { net } = accounts.get(row.id);
      assert.ok(row.name.includes(names[members.indexOf(row.id)]));
      assert.equal(row.positive, net > 0);
      assert.equal(row.negative, net < 0);
      checkNet(row.text, net);
    }

    // Rotate through all eleven other members on each device, including non-payers.
    const other = (identities[device] + 1 + index % (members.length - 1)) % members.length;
    const id = members[other];
    const { paid, owed, net } = accounts.get(id);
    await click(page, '#main [data-bill="' + id + '"]');
    const modal = page.locator('#modal[open]');
    const summary = modal.locator('.personal-summary');
    await summary.waitFor();
    assert.ok((await modal.locator('#modal-title').innerText()).includes(names[other]));
    checkNet(await summary.locator('strong').innerText(), net);
    const totals = await summary.locator('.bill-totals').allInnerTexts();
    assert.deepEqual(amounts(totals.join(' ')), paid && owed ? [paid, owed] : []);

    const details = await modal.locator('.bill-row').evaluateAll(items => items.map(item => {
      const [title, share] = item.querySelectorAll('strong');
      return [title.innerText, share.innerText];
    }));
    const participating = expected.filter(e => e.payer === id || Object.hasOwn(e.shares, id));
    assert.equal(details.length, participating.length);
    assert.deepEqual(new Map(details.map(([title, share]) => [title, amounts(share)])),
      new Map(participating.map(e => [e.title, [e.shares[id] ?? 0]])));

    await click(page, '#modal [data-action="close-modal"]');
    await modal.waitFor({ state: 'hidden' });
    await click(page, '#main [data-page="overview"]');
    await page.locator('#expenses-region').waitFor();
  }));
}

let browser, phase = 'setup', pageErrors = 0, round = 0;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const pages = await Promise.all([[1440, 960], [390, 844], [412, 915]].map(async ([width, height], i) => {
    const context = await browser.newContext({
      viewport: { width, height }, isMobile: i > 0, hasTouch: i > 0, locale: 'zh-CN',
    });
    await context.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    page.on('pageerror', () => pageErrors++);
    return page;
  }));
  phase = 'invite';
  const members = await createGroup(url, pages);
  const expected = [];
  await verify(pages, members, expected);
  const end = performance.now() + minutes * 60_000;
  for (let i = 0; i < (minutes || 1); i++) {
    const start = performance.now();
    if (i && start >= end) break;
    round = i + 1;
    const offline = i % 3;
    const paused = pages[offline];
    phase = 'offline and concurrent entries';
    await paused.context().setOffline(true);
    await paused.waitForFunction(() => !navigator.onLine);
    const rows = await Promise.all(pages.map((page, j) => record(page, j, i, members)));
    assert.equal((await active(paused)).expenses.length, expected.length + 1);
    phase = 'online peers';
    await Promise.all(pages.filter(p => p !== paused).map(p => waitSynced(p, expected.length + 2)));
    phase = 'reconnection';
    await paused.context().setOffline(false);
    expected.push(...rows);
    await verify(pages, members, expected);
    if (i % 3 === 0) {
      phase = 'reload';
      const page = pages[Math.floor(i / 3) % 3];
      await page.reload();
      await page.locator('#expenses-region').waitFor();
      await verify(pages, members, expected);
    }
    phase = 'balances and personal bills';
    await verifyBalances(pages, members, expected, i);
    assert.equal(pageErrors, 0);
    console.log(`PASS round=${round} offline=${offline + 1} records=${expected.length} elapsed=${Math.round(performance.now() - start)}ms`);
    if (minutes) await sleep(Math.max(0, Math.min(start + 60_000, end) - performance.now()));
  }
  phase = 'final convergence';
  await verify(pages, members, expected);
  assert.equal(pageErrors, 0);
  console.log(`PASS devices=3 members=12 rounds=${round} records=${expected.length}`);
} catch (error) {
  // Browser diagnostics can include the invite URL. Report only these controlled fields.
  const kind = error.name === 'TimeoutError' ? 'timeout' : error.code === 'ERR_ASSERTION' ? 'mismatch' : 'error';
  const line = error.stack?.match(/long-session\.mjs:(\d+):/)?.[1] || '-';
  console.error(`FAIL round=${round} phase=${phase} reason=${kind} line=${line} pageErrors=${pageErrors}`);
  process.exitCode = 1;
} finally {
  try {
    await browser?.close();
  } finally {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
    db.close();
  }
}
