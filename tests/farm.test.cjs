const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../dashboard/model.js');
const model = globalThis.RadarModel;
const snapshot = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../kit/input/snapshot.json'), 'utf8'));
const radar = model.runRadar(snapshot, model.DEFAULT_SCENARIO);
test('all 198 plans reconcile their costs, exact hours and net returns', () => {
  assert.equal(radar.rows.length, 198);
  for (const scenario of [model.DEFAULT_SCENARIO, {...model.DEFAULT_SCENARIO,ticket:2000,horizonDays:42}]) {
    for (const row of model.rescoreScenario(radar.rows, scenario)) {
      const minutes = row.farm_plan.reduce((sum, step) => sum + step.minutes, 0);
      const gasCents = row.farm_plan.reduce((sum, step) => sum + Math.round(step.gas_usd * 100), 0);
      assert.equal(minutes, row.total_minutes, row.slug + ' minutes');
      assert.equal(gasCents / 100, row.total_gas_usd, row.slug + ' gas');
      assert.equal(minutes / 60, row.total_hours, row.slug + ' exact hours');
      assert.ok(Math.abs(row.net_per_hour - row.net_usd / (minutes / 60)) < 1e-8, row.slug + ' hourly return');
      for (const step of row.farm_plan) {
        assert.ok(step.text.endsWith(`($${step.gas_usd.toFixed(2)} gas; ${step.minutes} min).`), row.slug + ' displayed step');
      }
      const expected = row.net_usd > 0 && row.net_per_hour >= 15 && row.token_presence_score >= 0.25 ? 'FARM' : row.net_usd > 0 ? 'MARGINAL' : 'SKIP';
      assert.equal(row.verdict, expected, row.slug + ' verdict');
    }
  }
});
test('Firelight charges 20 minutes for the three activity transactions', () => {
  const row = radar.rows.find(item => item.slug === 'firelight');
  assert.deepEqual(row.farm_plan.map(step => step.minutes), [6,4,6,20,8,5,12,6]);
  assert.equal(row.total_minutes, 67);
  assert.ok(row.net_per_hour > 98 && row.net_per_hour < 99);
});
test('scenario scoring derives its totals from the plan rather than cached row totals', () => {
  const stale = radar.rows.map(row => ({...row,total_minutes:-1,total_hours:0,total_gas_usd:999}));
  const rescored = model.rescoreScenario(stale, model.DEFAULT_SCENARIO);
  for (const [index, row] of rescored.entries()) {
    assert.equal(row.total_minutes, radar.rows[index].total_minutes, row.slug);
    assert.equal(row.total_gas_usd, radar.rows[index].total_gas_usd, row.slug);
    assert.equal(row.net_per_hour, radar.rows[index].net_per_hour, row.slug);
  }
});
