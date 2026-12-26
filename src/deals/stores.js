// Finding and choosing stores. Each chain's module lists its stores
// (fetchStores); the household adds the ones it uses under Inställningar.

const { addDealStore, deleteDealStore, getDealStores, replaceStoreDeals } = require('../data/deals');
const { getRules, saveRules } = require('../data/store');
const { normalizeRules } = require('../utils/rules');
const { SOURCES, fetchErrorText, fetchStoreDeals } = require('./index');

// The chains' store lists change rarely and are large, so keep them a day.
const LIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Search results shown per chain; a big city has far more ICA stores.
const MAX_PER_CHAIN = 15;

const lists = new Map(); // chain -> { at, promise }

function getStoreList(chain) {
  const cached = lists.get(chain);
  if (cached && Date.now() - cached.at < LIST_MAX_AGE_MS) return cached.promise;
  const promise = SOURCES[chain].fetchStores().then((stores) => {
    if (!stores.length) throw new Error('hittade inga butiker (sidan kan ha ändrats)');
    return stores.map((store) => ({ ...store, chain }));
  });
  const entry = { at: Date.now(), promise };
  lists.set(chain, entry);
  // Don't remember a failure: the next search tries again.
  promise.catch(() => {
    if (lists.get(chain) === entry) lists.delete(chain);
  });
  return promise;
}

const normalized = (value) => String(value || '').toLocaleLowerCase('sv').normalize('NFC');

// The stores where every word of `query` is in the name, address or town,
// so "östersund" and "ica östersund" both work. National chains always match.
function matchStores(stores, query) {
  const words = normalized(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return stores
    .filter((store) => {
      const haystack = normalized([store.chain, store.name, store.address, store.city].join(' '));
      return store.national || words.every((word) => haystack.includes(word));
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'sv'));
}

// Searches every chain. Returns:
//   stores    – [{ id, name, address, city, national, added }]
//   truncated – whether a chain had more matches than are shown
//   failed    – chains whose store list couldn't be fetched
async function searchStores(query) {
  const added = new Set((await getDealStores()).map((store) => store.id));
  const chains = Object.keys(SOURCES);
  const results = await Promise.allSettled(chains.map(getStoreList));
  const stores = [];
  const failed = [];
  let truncated = false;
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.warn(`Matschema: kunde inte hämta butikslistan för ${chains[index]}: ${fetchErrorText(result.reason)}`);
      failed.push(chains[index]);
      return;
    }
    const matches = matchStores(result.value, query);
    if (matches.length > MAX_PER_CHAIN) truncated = true;
    stores.push(...matches.slice(0, MAX_PER_CHAIN));
  });
  return {
    stores: stores.map(({ id, name, address, city, national }) => ({
      id, name, address, city, national: Boolean(national), added: added.has(id)
    })),
    truncated,
    failed
  };
}

// Adds a store from the chains' lists by id ('<chain>:<number>'). Its offers
// are fetched first, so a store that doesn't work is never saved. A new
// store is also one to shop at, until unticked in the rules.
// Returns { ok: true, name, count } or { ok: false, status, error }.
async function addStore(id) {
  const chain = String(id).split(':')[0];
  if (!Object.hasOwn(SOURCES, chain)) {
    return { ok: false, status: 400, error: 'Okänd butik.' };
  }
  let store;
  let deals;
  try {
    store = (await getStoreList(chain)).find((item) => item.id === id);
    if (!store) return { ok: false, status: 404, error: 'Butiken kunde inte hittas. Sök igen.' };
    deals = await fetchStoreDeals({ chain, external_id: store.externalId });
  } catch (err) {
    const name = store ? store.name : 'butiken';
    return { ok: false, status: 502, error: `Kunde inte hämta erbjudanden för ${name}, så den lades inte till: ${fetchErrorText(err)}` };
  }

  if (!(await addDealStore(store))) {
    return { ok: false, status: 400, error: `${store.name} finns redan.` };
  }
  await replaceStoreDeals(store.id, deals);
  const rules = normalizeRules(await getRules());
  await saveRules({ ...rules, shoppingStores: [...new Set([...rules.shoppingStores, store.id])] });
  return { ok: true, name: store.name, count: deals.length };
}

// Removes a store with its offers, also as a store to shop at. The schedule
// is left as it is. Returns false when there's no such store.
async function removeStore(id) {
  if (!(await deleteDealStore(id))) return false;
  const rules = normalizeRules(await getRules());
  await saveRules({
    ...rules,
    shoppingStores: rules.shoppingStores.filter((storeId) => storeId !== id),
    shoppingStore: rules.shoppingStore === id ? 'auto' : rules.shoppingStore
  });
  return true;
}

module.exports = { addStore, matchStores, removeStore, searchStores };
