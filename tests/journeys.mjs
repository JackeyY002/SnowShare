// Run after npm run build. Only this loopback Worker and its in-memory database are used.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { openDatabase } from '../services/sync/database.mjs';
import worker from '../dist/server/index.js';

const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright-core', { paths: ['.cache/browser', '.'] }));
const db = openDatabase(':memory:');
let browser, url, phase = 'startup', errors = 0;
const server = createServer(async (req, res) => {
  try {
    const request = new Request(new URL(req.url, url), {
      method: req.method, headers: req.headers,
      ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: req, duplex: 'half' }),
    });
    const response = await worker.fetch(request, { DB: db });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    errors++;
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

async function shot(p,name) {
  if(!process.argv.includes('--screenshots')) return;
  await mkdir('.cache/journeys',{recursive:true});
  await p.screenshot({path:'.cache/journeys/'+name+'.png'});
}

async function device() {
  const context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  await context.route('**/*', r => r.request().url().startsWith(url) ? r.continue() : r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', () => errors++);
  return page;
}

const action = (p, name) => p.locator('[data-action="' + name + '"]:visible').first().click();
const closed = p => p.locator('#modal').waitFor({ state: 'hidden' });
const card = (p, id) => p.locator('#journeys [data-trip="' + id + '"]');
const active = p => p.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
  return s.trips.find(t => t.id === s.active);
});
async function opened(p, me) {
  await closed(p);
  await p.locator('#expenses-region').waitFor();
  const t = await active(p);
  assert.equal(await p.innerText('.book-title span'), t.name);
  assert.equal(await p.locator('#expenses-region [data-edit-expense]').count(), t.expenses.length);
  assert.equal(t.members.find(m => m.id === t.me)?.name, me);
  return t;
}
async function home(p, count) {
  await action(p, 'books');
  await p.locator('#journeys').waitFor();
  assert.equal(await p.locator('#journeys [data-trip]').count(), count);
}
async function checkCard(p, t, people, total, balance) {
  const row = card(p, t.id);
  assert.equal(await row.locator('strong').innerText(), t.name);
  const info = (await row.locator('.journey-about').innerText()).replace(/\s+/g, '');
  assert.ok(info.includes(people + '人') && info.includes(total));
  assert.ok((await row.locator('.journey-balance').innerText()).replace(/\s+/g, '').includes(balance));
}
async function create(p, title, me, friends = []) {
  await action(p, 'new-trip');
  await p.locator('#modal #trip-form').waitFor();
  await p.fill('#trip-name', title);
  await p.fill('#my-name', me);
  if (friends.length) await p.fill('#trip-members', friends.join('，'));
  await p.click('#create-trip');
  const t = await opened(p, me);
  assert.equal(t.name, title);
  assert.deepEqual(t.members.map(m => m.name), [me, ...friends]);
  assert.deepEqual(t.expenses, []);
  return t;
}
async function add(p, title, amount) {
  await action(p, 'add-expense');
  await p.fill('#expense-amount', amount);
  await p.fill('#expense-title', title);
  await p.click('[type="submit"][form="expense-form"]');
  await closed(p);
  return (await active(p)).expenses;
}
async function invite(p) {
  // A private test clipboard prevents the link reaching the machine's real clipboard.
  await p.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) { this.copy = text; } } });
  });
  await action(p, 'share');
  await p.click('#start-share');
  const link = await p.inputValue('#invite-link');
  assert.ok(link.startsWith(url + '#join='));
  await p.click('#copy-invite');
  assert.ok((await p.evaluate(() => navigator.clipboard.copy)) === link);
  await action(p, 'close-modal');
  return link;
}
async function prepareNew(p, link, name) {
  await p.goto(link);
  await p.locator('#join-people').waitFor();
  assert.ok(!p.url().includes('#join='));
  await shot(p,'invitation');
  await p.click('#join-other');
  if (name) await p.fill('#join-name', name);
}
async function submitNew(p, name, oldExpenses) {
  if(name==='晨') await shot(p,'new-friend');
  await p.click('#join-submit');
  const t = await opened(p, name);
  assert.deepEqual(t.expenses, oldExpenses);
  assert.ok(t.expenses.every(e => !Object.hasOwn(e.shares, t.me)));
  assert.match(await p.innerText('#expenses-region [data-bill]'), /\$0\.00/);
  return t;
}
async function waitForRoster(p, names, oldExpenses) {
  await p.evaluate(() => dispatchEvent(new Event('online')));
  await p.waitForFunction(n => {
    const s = JSON.parse(localStorage.getItem('snowshare-ledger-v1'));
    const t = s.trips.find(book => book.id === s.active);
    return t.members.length === n && t.sync.base.members.length === n &&
      JSON.stringify(t.members) === JSON.stringify(t.sync.base.members);
  }, names.length, { timeout: 20_000 });
  const t = await active(p);
  assert.deepEqual(t.members.map(m => m.name).sort(), [...names].sort());
  assert.deepEqual(t.expenses, oldExpenses);
}
async function revisit(p, link, id, name) {
  await home(p, 1);
  await p.goto(link);
  const t = await opened(p, name);
  assert.ok(!p.url().includes('#join='));
  assert.equal(await p.locator('#join-people:visible').count(), 0);
  assert.equal(t.id, id);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('snowshare-ledger-v1')).trips.length), 1);
}

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port + '/';
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });

  phase = 'journey-list';
  const host = await device();
  await host.goto(url);
  await host.locator('#journeys').waitFor();
  assert.equal(await host.locator('#journeys [data-trip]').count(), 0);
  await shot(host,'first');
  const solo = await create(host, '夜滑', '安');
  await shot(host,'solo');
  const personal = await add(host, '停车', '18.25');
  await home(host, 1);
  await checkCard(host, solo, 1, '$18.25', '已结清');

  const team = await create(host, '周末滑雪', '安', ['Mia', '博']);
  const previous = await add(host, '包车', '90.00');
  assert.equal(previous.length, 1);
  assert.equal(previous[0].payer, team.me);
  assert.deepEqual(previous[0].shares, Object.fromEntries(team.members.map(m => [m.id, 3000])));
  await home(host, 2);
  await host.reload();
  await host.locator('#journeys').waitFor();
  await checkCard(host, team, 3, '$90.00', '待收$60.00');
  await shot(host,'journeys');
  await card(host, solo.id).click();
  assert.deepEqual((await opened(host, '安')).expenses, personal);
  await home(host, 2);
  await card(host, team.id).click();
  assert.deepEqual((await opened(host, '安')).expenses, previous);
  const link = await invite(host);

  phase = 'existing-member';
  const early = await device();
  await prepareNew(early, link);
  for (const name of ['Mia', 'mIA']) {
    await early.fill('#join-name', name);
    const submit = early.locator('#join-submit');
    if (await submit.isEnabled()) {
      await submit.click();
      await early.locator('#form-error:visible, #join-error:visible, #join-name:invalid').first().waitFor();
    }
    assert.ok(await early.locator('#join-people').isVisible());
  }
  await early.locator('#join-people').getByRole('button', { name: 'Mia', exact: true }).click();
  const joined = await opened(early, 'Mia');
  assert.deepEqual(joined.members, team.members);
  assert.deepEqual(joined.expenses, previous);
  assert.match(await early.innerText('#expenses-region [data-bill]'), /\$30\.00/);
  await home(early, 1);
  await checkCard(early, joined, 3, '$90.00', '待付$30.00');
  await card(early, joined.id).click();
  await opened(early, 'Mia');

  phase = 'late-member';
  const late = await device();
  await prepareNew(late, link, '晨');
  const added = await submitNew(late, '晨', previous);
  const roster = ['安', 'Mia', '博', '晨'];
  await Promise.all([host, early, late].map(p => waitForRoster(p, roster, previous)));
  await home(host, 2);
  await checkCard(host, team, 4, '$90.00', '待收$60.00');
  await checkCard(host, solo, 1, '$18.25', '已结清');
  await card(host, team.id).click();
  await opened(host, '安');

  phase = 'return-and-switch';
  await revisit(late, link, added.id, '晨');
  await revisit(early, link, joined.id, 'Mia');
  await action(early, 'manage-members');
  const bo = team.members.find(m => m.name === '博').id;
  await early.selectOption('#my-identity', bo);
  await action(early, 'close-modal');
  await opened(early, '博');
  await revisit(early, link, joined.id, '博');
  await early.reload();
  await opened(early, '博');
  await action(early, 'add-expense');
  assert.equal(await early.inputValue('#expense-payer'), bo);
  await action(early, 'close-modal');
  assert.equal((await active(host)).me, team.me);
  assert.equal((await active(late)).me, added.me);

  // Both visitors see the same roster before either submits.
  phase = 'concurrent-joins';
  const [left, right] = await Promise.all([device(), device()]);
  await Promise.all([prepareNew(left, link, '可可'), prepareNew(right, link, '林雪')]);
  await Promise.all([submitNew(left, '可可', previous), submitNew(right, '林雪', previous)]);
  await Promise.all([host, early, late, left, right].map(p =>
    waitForRoster(p, [...roster, '可可', '林雪'], previous)));

  // Both devices start with no matching name. Either spelling can win the race.
  phase = 'concurrent-same-name';
  const contenders = await Promise.all([device(), device()]);
  const spellings = ['Nora', 'nORA'];
  await Promise.all(contenders.map(async (p, i) => {
    await p.goto(link);
    await p.locator('#join-people').waitFor();
    assert.equal(await p.locator('#join-people').getByRole('button', { name: /^nora$/i }).count(), 0);
    await p.click('#join-other');
    await p.fill('#join-name', spellings[i]);
  }));
  await Promise.all(contenders.map(p => p.click('#join-submit')));
  const accepted = await Promise.all(contenders.map(async p => {
    await p.locator('#expenses-region:visible, #modal[open] #form-error:visible').waitFor();
    return p.locator('#expenses-region').isVisible();
  }));
  assert.equal(accepted.filter(Boolean).length, 1);
  const winner = accepted.indexOf(true);
  const chosen = spellings[winner];
  const member = await opened(contenders[winner], chosen);
  const retry = contenders[1 - winner];
  assert.match(await retry.innerText('#modal #form-error'), /名单|昵称/);
  assert.ok(await retry.evaluate(() => !JSON.parse(localStorage.getItem('snowshare-ledger-v1'))?.trips.length));
  const matching = retry.locator('#join-people').getByRole('button', { name: /^nora$/i });
  assert.equal(await matching.count(), 1);
  await matching.click();
  assert.equal((await opened(retry, chosen)).me, member.me);
  await Promise.all([host, ...contenders].map(p =>
    waitForRoster(p, [...roster, '可可', '林雪', chosen], previous)));
  assert.equal(errors, 0);
  console.log('PASS journeys, invitations, identity, concurrent joins');
} catch (error) {
  // The error message or a Playwright call log could contain a link or ledger data.
  const line = error.stack?.match(/journeys\.mjs:(\d+):/)?.[1] || '-';
  console.error('FAIL', phase, error.name, 'line', line, 'errors', errors);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } finally {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
    db.close();
  }
}
