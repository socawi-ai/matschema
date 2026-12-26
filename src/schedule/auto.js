// Automatic weekly planning (the rule `autoPlan`), for a household that gets
// new offers on Monday and does one big shop a week, on `shoppingDay` at the
// latest, for the `shoppingCoversDays` days after it (see shoppingPeriod):
//
//   From Monday through the shopping day, once this week's offers are in (by
//   Tuesday 06:00 at the latest, or Monday 06:00 for a Monday shop), the
//   generated days in the period are planned again with the store that has
//   offers for the most meals ("Planera om med erbjudanden", generated days
//   only). Once per week.
//
//   From 00:00 after the shopping day the shop is assumed done: the generated
//   days that week's period covers are locked as bought (see lockBoughtDays),
//   so the next planning doesn't replace food that's already in the fridge. A
//   missed lock (the server was down) is caught up before the next planning.
//
// What has been done is kept in the settings row 'autoPlan':
//   { lockedWeek, lockedAt, lockedUntil, lockedCount,
//     plannedWeek, plannedAt, plannedStore, plannedError }
// where the *Week values are the Monday ('YYYY-MM-DD') of the week it was for.

const { getCurrentDeals, getDealStores } = require('../data/deals');
const { getRules, getSetting, saveSetting, updateSchedules } = require('../data/store');
const { shoppingPeriod } = require('../deals/meal-deals');
const { DAYS, lockBoughtDays, startOfWeek, toISODate } = require('../utils/scheduler');
const { DEFAULT_RULES, normalizeRules } = require('../utils/rules');
const { fillSchedule } = require('./fill');

const CHECK_EVERY_MS = 15 * 60 * 1000;
// Plan with whatever offers there are from this time (see fallbackDay).
const FALLBACK_HOUR = 6;

const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

// The locking due at `now`, or null: the days bought for in the latest
// shopping period that has started, unless that week is already locked.
// Returns { week, until } ('YYYY-MM-DD'; until = the end of that period,
// exclusive).
function lockDue(now, state = {}, rules = DEFAULT_RULES) {
  const monday = startOfWeek(now);
  const weekStart = now >= shoppingPeriod(monday, rules).start ? monday : addDays(monday, -7);
  const week = toISODate(weekStart);
  if (state.lockedWeek && state.lockedWeek >= week) return null;
  return { week, until: toISODate(shoppingPeriod(weekStart, rules).end) };
}

// Whether this week's offers seem to be in: every shopping store has been
// fetched since Monday 00:00, and at least one of their deals is new since
// last Friday (next week's offers often show up over the weekend). New means
// a product name not seen before, or a deal valid from that Friday on.
function offersArrived(now, stores, deals, shoppingStores) {
  const monday = startOfWeek(now);
  const since = addDays(monday, -3);
  const shopping = stores.filter((store) => store.enabled && shoppingStores.includes(store.id));
  if (!shopping.length) return false;
  const fetched = shopping.every((store) => store.last_success_at && Date.parse(store.last_success_at) >= monday.getTime());
  const isNew = (deal) =>
    (deal.firstSeenAt && Date.parse(deal.firstSeenAt) >= since.getTime()) ||
    (deal.validFrom && Date.parse(deal.validFrom) >= since.getTime());
  return fetched && deals.some((deal) => shoppingStores.includes(deal.storeId) && isNew(deal));
}

// When planning happens at the latest: Tuesday FALLBACK_HOUR, or Monday when
// that's the shopping day. As a day index (0 = Monday).
const fallbackDay = (rules) => Math.min(DAYS.indexOf(rules.shoppingDay), 1);

// Whether to plan now: from Monday through the shopping day, not yet this
// week, and the offers are in or it's past the fallback time.
function planDue(now, state = {}, offersIn = false, rules = DEFAULT_RULES) {
  const monday = startOfWeek(now);
  if (now >= shoppingPeriod(monday, rules).start) return false;
  if (state.plannedWeek === toISODate(monday)) return false;
  const fallback = new Date(addDays(monday, fallbackDay(rules)).setHours(FALLBACK_HOUR));
  return offersIn || now >= fallback;
}

// When the planning happens, for the schedule tab: "måndag–torsdag när
// veckans erbjudanden har kommit, senast tisdag kl. 06".
function planningTimeText(rules) {
  const last = rules.shoppingDay.toLowerCase();
  const days = last === 'måndag' ? 'måndag' : `måndag–${last}`;
  const hour = String(FALLBACK_HOUR).padStart(2, '0');
  return `${days} när veckans erbjudanden har kommit, senast ${DAYS[fallbackDay(rules)].toLowerCase()} kl. ${hour}`;
}

// Does whatever is due at `now`. Returns the new state, or null when
// automatic planning is off or there are no stores to plan around.
async function runAutoPlan(now = new Date()) {
  const rules = normalizeRules(await getRules());
  if (!rules.autoPlan) return null;
  const stores = await getDealStores();
  if (!stores.length) return null;
  let state = (await getSetting('autoPlan')) || {};

  const lock = lockDue(now, state, rules);
  if (lock) {
    let lockedCount = 0;
    await updateSchedules((schedules) => {
      const locked = lockBoughtDays(schedules, lock.until);
      lockedCount = locked.flatMap((s) => s.entries).filter((e) => e.source === 'bought').length -
        schedules.flatMap((s) => s.entries).filter((e) => e.source === 'bought').length;
      return locked;
    });
    state = { ...state, lockedWeek: lock.week, lockedAt: now.toISOString(), lockedUntil: lock.until, lockedCount };
    await saveSetting('autoPlan', state);
    console.log(`Matschema: ${lockedCount} dagar t.o.m. ${lock.until} markerade som handlade.`);
  }

  const offersIn = offersArrived(now, stores, await getCurrentDeals(now), rules.shoppingStores);
  if (planDue(now, state, offersIn, rules)) {
    const result = await fillSchedule({ replan: true, scope: 'generated', chosenStore: 'auto', now });
    state = {
      ...state,
      plannedWeek: toISODate(startOfWeek(now)),
      plannedAt: now.toISOString(),
      plannedStore: result.ok ? result.storeName : null,
      plannedError: result.ok ? null : result.error
    };
    await saveSetting('autoPlan', state);
    console.log(`Matschema: automatisk planering: ${result.ok ? result.message : result.error}`);
  }
  return state;
}

// Checks every CHECK_EVERY_MS while the app runs; does nothing unless
// `autoPlan` is on in the rules and stores have been added.
function startAutoPlanner() {
  let running = false;
  const check = async () => {
    if (running) return;
    running = true;
    try {
      await runAutoPlan();
    } catch (err) {
      console.warn('Matschema: automatisk planering:', err.message);
    } finally {
      running = false;
    }
  };
  setTimeout(check, 60 * 1000).unref();
  setInterval(check, CHECK_EVERY_MS).unref();
}

module.exports = { lockDue, offersArrived, planDue, planningTimeText, runAutoPlan, startAutoPlanner };
