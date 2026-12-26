const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.NODE_ENV = 'test';
process.env.MATSCHEMA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'matschema-stores-'));

const bcrypt = require('bcryptjs');
const app = require('../src/app');
const { createUser } = require('../src/db');
const { getCurrentDeals, getDealStores } = require('../src/data/deals');
const { getRules, saveRules } = require('../src/data/store');
const { SOURCES } = require('../src/deals');
const { addStore, matchStores, removeStore, searchStores } = require('../src/deals/stores');

// Trimmed copies of the chains' real store lists (December 2026).
const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', 'stores', name), 'utf8');
const LISTS = {
  willys: SOURCES.willys.parseStores(JSON.parse(fixture('willys.json'))),
  ica: SOURCES.ica.parseStores(fixture('ica.html')),
  coop: SOURCES.coop.parseStores(JSON.parse(fixture('coop.json')))
};

// Never the network: the lists come from the fixtures, the offers from here.
let fetchDeals = async () => [{ externalId: 'a', name: 'Kycklingbröstfilé', dealText: '89 kr/kg' }];
for (const [chain, source] of Object.entries(SOURCES)) {
  if (LISTS[chain]) source.fetchStores = async () => LISTS[chain];
  source.fetchDeals = (store) => fetchDeals(store);
}

test('store lists are read from each chain, with the ids already in use', () => {
  const byId = (chain, id) => LISTS[chain].find((store) => store.id === id);
  assert.deepEqual(byId('willys', 'willys:2120'), {
    id: 'willys:2120', externalId: '2120', name: 'Willys Östersund Storsjö', address: 'Minnesgärdsgränd 3', city: 'Östersund'
  });
  assert.equal(byId('willys', 'willys:2002'), undefined, 'the nameless placeholder is skipped');
  assert.deepEqual(byId('ica', 'ica:1003733'), {
    id: 'ica:1003733', externalId: 'maxi-ica-stormarknad-ostersund-1003733', name: 'Maxi ICA Stormarknad Östersund', address: 'Arenavägen 19', city: 'Östersund'
  });
  assert.deepEqual(byId('coop', 'coop:231900'), {
    id: 'coop:231900', externalId: '231900', name: 'Stora Coop Östersund', address: 'Chaufförvägen 27', city: 'Östersund'
  });
});

test('searching matches every word in chain, name, address and town', () => {
  const ids = (query) => matchStores(LISTS.ica.map((s) => ({ ...s, chain: 'ica' })), query).map((s) => s.id);
  assert.deepEqual(ids('ÖSTERSUND').sort(), ['ica:1003733', 'ica:1004224']);
  assert.deepEqual(ids('ica östersund hagvägen'), ['ica:1004224']);
  assert.deepEqual(ids('willys östersund'), []);
  assert.deepEqual(ids('  '), []);
});

test('a chain whose list fails is reported, and tried again next time', async () => {
  const original = SOURCES.coop.fetchStores;
  SOURCES.coop.fetchStores = async () => { throw new Error('coop.se svarade 503'); };
  const first = await searchStores('östersund');
  SOURCES.coop.fetchStores = original;
  assert.deepEqual(first.failed, ['coop']);
  assert.deepEqual(first.stores.map((s) => s.id).sort(), ['ica:1003733', 'ica:1004224', 'lidl:se', 'willys:2120']);
  const second = await searchStores('östersund');
  assert.deepEqual(second.failed, []);
  assert.ok(second.stores.some((s) => s.id === 'coop:231900'));
});

test('adding a store fetches its offers first; removing it cleans up', async () => {
  const working = fetchDeals;
  fetchDeals = async () => { throw new Error('ica.se svarade 404'); };
  const failed = await addStore('ica:1003733');
  fetchDeals = working;
  assert.equal(failed.status, 502);
  assert.deepEqual(await getDealStores(), [], 'a store that does not work is not saved');

  assert.equal((await addStore('nope:1')).status, 400);
  assert.equal((await addStore('constructor:1')).status, 400);
  assert.equal((await addStore('ica:999')).status, 404);

  assert.deepEqual(await addStore('ica:1003733'), { ok: true, name: 'Maxi ICA Stormarknad Östersund', count: 1 });
  assert.equal((await addStore('ica:1003733')).status, 400, 'already added');
  await addStore('willys:2120');
  assert.deepEqual((await getRules()).shoppingStores, ['ica:1003733', 'willys:2120']);
  assert.equal((await getCurrentDeals()).length, 2);

  await saveRules({ ...(await getRules()), shoppingStore: 'ica:1003733' });
  assert.equal(await removeStore('ica:1003733'), true);
  assert.equal(await removeStore('ica:1003733'), false);
  const rules = await getRules();
  assert.deepEqual([rules.shoppingStores, rules.shoppingStore], [['willys:2120'], 'auto']);
  assert.deepEqual((await getCurrentDeals()).map((d) => d.storeId), ['willys:2120'], 'its offers are gone');
  await removeStore('willys:2120');
});

const DEALS_HIDDEN = /id="menu-erbjudanden"[^>]* hidden>/;

test('the admin hides offers until a store is added', async (t) => {
  await createUser({ username: 'admin', passwordHash: await bcrypt.hash('correct-horse', 4) });
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const search = `${base}/backend/deals/stores/search?q=`;
  assert.equal((await fetch(`${search}umeå`, { redirect: 'manual' })).status, 302, 'needs login');

  const login = await fetch(`${base}/auth/login`, {
    method: 'POST', redirect: 'manual', body: new URLSearchParams({ username: 'admin', password: 'correct-horse' })
  });
  const headers = { cookie: login.headers.get('set-cookie').split(';')[0], 'X-Requested-With': 'fetch' };
  const page = async () => (await fetch(`${base}/backend`, { headers })).text();
  const post = async (url, body = {}) =>
    (await fetch(base + url, { method: 'POST', headers, body: new URLSearchParams(body) })).json();

  let html = await page();
  assert.match(html, DEALS_HIDDEN);
  assert.match(html, /id="deal-rules" class="settings-form" hidden/);
  assert.doesNotMatch(html, /id="replan-button"|id="shopping-store"/);

  assert.equal((await fetch(`${search}x`, { headers })).status, 400);
  const found = await (await fetch(search + encodeURIComponent('willys östersund'), { headers })).json();
  assert.deepEqual(found.stores.map((s) => [s.id, s.added]), [['willys:2120', false], ['lidl:se', false]]);

  assert.equal((await post('/backend/deals/stores', { id: 'willys:2120' })).ok, true);
  html = await page();
  assert.doesNotMatch(html, DEALS_HIDDEN);
  assert.match(html, /id="replan-button"/);

  assert.equal((await post('/backend/deals/stores/willys%3A2120', {})).ok, true, 'the on/off switch still works');
  assert.equal((await getDealStores())[0].enabled, false);
  assert.equal((await post('/backend/deals/stores/willys%3A2120/delete')).ok, true);
  assert.match(await page(), DEALS_HIDDEN);
});
