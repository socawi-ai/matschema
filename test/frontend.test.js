const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.NODE_ENV = 'test';
process.env.MATSCHEMA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'matschema-frontend-'));

const app = require('../src/app');
const store = require('../src/data/store');
const { fillSchedule } = require('../src/schedule/fill');
const { normalizeRules } = require('../src/utils/rules');

test('the public pages show the schedule, also before there is one', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const get = (url) => fetch(`http://127.0.0.1:${server.address().port}${url}`, { redirect: 'manual' });
  const html = async (url) => {
    const res = await get(url);
    assert.equal(res.status, 200, url);
    return res.text();
  };

  assert.match(await html('/frontend'), /Ej schemalagd ännu/);
  await html('/frontend/ha');

  // A name that would break out of the page if it weren't escaped.
  await store.addMeal('</script><b>Gryta</b>', ['Lök & "vitlök"'], ['regular']);
  await store.saveRules(normalizeRules({ fishMealsPerWeek: 0, vegetarianMealsPerWeek: 0, specialDays: [] }));
  assert.equal((await fillSchedule({})).ok, true);

  for (const url of ['/frontend', '/frontend/ha']) {
    const page = await html(url);
    assert.match(page, /<button type="button" class="meal" data-meal-id="[^"]+">&lt;\/script&gt;&lt;b&gt;Gryta/, url);
    assert.doesNotMatch(page, /<b>Gryta/, url);
    const data = JSON.parse(page.match(/id="meal-data">(.*?)<\/script>/s)[1]);
    assert.deepEqual(Object.values(data)[0].ingredients, ['Lök & "vitlök"']);
    for (const [, file] of page.matchAll(/(?:href|src)="(\/[\w./-]+\.(?:css|js|webp))"/g)) {
      assert.equal((await get(file)).status, 200, file);
    }
  }

  const old = await get('/frontend/ny');
  assert.deepEqual([old.status, old.headers.get('location')], [302, '/frontend']);
});
