// Lidl: offers are national. They're read from the product search that
// lidl.se's own pages use, which lists this and next week's campaign
// products, a page at a time. Prices are given per region, but have been
// identical across regions, so the first region with a price is used.
const { fetchJson, formatSek, toIso } = require('../util');

const BASE = 'https://www.lidl.se';
const PAGE_SIZE = 60; // the most the search returns at once
const MAX_PAGES = 30; // guards against paging forever; about 8 are needed

// Categories seen: Food, F+V (fruit & vegetables), P+F (plants & flowers), NonFood.
const NOT_GROCERIES = ['NonFood', 'P+F'];

const searchUrl = (offset) =>
  `${BASE}/q/api/search?assortment=SE&locale=sv_SE&version=v2.0.0&fetchsize=${PAGE_SIZE}&offset=${offset}`;

// The period the offer is in store, e.g. "I butik 12/10 - 18/10". A product
// can list several periods (past and upcoming campaigns); use the one that
// ends with the offer price, else the next upcoming one. The price's own
// startDate is when the price was published, not when the offer starts.
// Returns null without periods, and false when they're all over.
function inStorePeriod(item, priceEnd, now) {
  const periods = ((item.stockAvailability && item.stockAvailability.badgeInfoV2) || [])
    .filter((p) => Number.isFinite(p.validFrom) && Number.isFinite(p.validUntil))
    .map((p) => ({ from: p.validFrom * 1000, to: p.validUntil * 1000 }));
  const end = priceEnd ? Date.parse(priceEnd) : NaN;
  const matching = periods.find((p) => Math.abs(p.to - end) < 60 * 60 * 1000);
  const upcoming = periods.filter((p) => p.to >= now).sort((a, b) => a.from - b.from)[0];
  return matching || upcoming || (periods.length ? false : null);
}

function parseOffers(json, now = Date.now()) {
  const products = [];
  for (const result of json.items || []) {
    const item = result.gridbox && result.gridbox.data;
    if (!item || NOT_GROCERIES.includes(item.category)) continue;

    const region = Object.values(item.regionsPrices || {}).find((r) => r.currentPrice || r.currentLidlPlusPrice);
    if (!region) continue;
    // Ordinary offers hold the price fields directly; Lidl Plus (member)
    // offers wrap them in an extra { price: {...} }.
    const memberOnly = !region.currentPrice;
    const price = region.currentPrice || (region.currentLidlPlusPrice && region.currentLidlPlusPrice.price) || {};
    if (typeof price.price !== 'number') continue;

    // basePrice is either a unit ("/kg (ca 720 g)") or a comparison price ("42,72 kr/kg").
    const baseText = ((price.basePrice && price.basePrice.text) || '').trim();
    const unitText = baseText.startsWith('/') ? baseText : '';
    const packaging = price.packaging || (item.price && item.price.packaging) || {};
    const categoryPath = (item.keyfacts && item.keyfacts.wonCategoryPrimary) || '';
    const period = inStorePeriod(item, price.endDate, now);
    // Leftovers from a past campaign, or no end date: not an offer to plan for.
    if (period === false || (!period && !price.endDate)) continue;
    products.push({
      externalId: `${item.productId}:${price.endDate || ''}`,
      name: item.fullTitle || item.title,
      brand: (item.brand && item.brand.name) || null,
      size: packaging.text || null,
      dealText: `${formatSek(price.price)} kr${unitText}`,
      price: price.price,
      regularPrice: typeof price.oldPrice === 'number' ? `${formatSek(price.oldPrice)} kr` : null,
      comparePrice: unitText ? null : baseText || null,
      memberOnly,
      limitText: null,
      category: categoryPath.split('/').pop() || null,
      validFrom: period ? toIso(period.from) : toIso(price.startDate),
      validTo: period ? toIso(period.to) : toIso(price.endDate),
      imageUrl: (item.imageList_V1 && item.imageList_V1[0] && item.imageList_V1[0].image) || null,
      url: item.canonicalUrl ? BASE + item.canonicalUrl : null
    });
  }
  return products;
}

// Offers are the same everywhere, so there's one "store" for all of Sweden.
async function fetchStores() {
  return [{ id: 'lidl:se', externalId: 'se', name: 'Lidl (hela Sverige)', address: '', city: '', national: true }];
}

async function fetchDeals() {
  const byId = new Map();
  let total = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const json = await fetchJson(searchUrl(page * PAGE_SIZE));
    if (!Array.isArray(json.items)) {
      throw new Error('oväntat svar från Lidl');
    }
    total = Number(json.numFound) || 0;
    for (const deal of parseOffers(json)) byId.set(deal.externalId, deal);
    if (!json.items.length || (page + 1) * PAGE_SIZE >= total) break;
  }
  if (!total) {
    throw new Error('hittade inga erbjudanden på lidl.se (sidan kan ha ändrats)');
  }
  return [...byId.values()];
}

module.exports = { fetchDeals, fetchStores, parseOffers };
