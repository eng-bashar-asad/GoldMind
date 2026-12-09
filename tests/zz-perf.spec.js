const { test } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('/home/claude/goldmind/tests/fake-backend');
for (const [k, on] of [[1,false],[2,true],[3,false],[4,true]]) test('ledger perf ' + k + ' countup=' + on, async ({ page }) => {
  if (on) await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  await page.setViewportSize({ width: 390, height: 800 });
  const traders = Array.from({ length: 40 }, (_, i) => ({ id: 't' + i, store_id: STORE, name: 'تاجر ' + i }));
  const tm = []; for (let i = 0; i < 2000; i++) tm.push({ id: 'm' + i, store_id: STORE, trader_id: 't' + (i % 40), movement_type: i % 2 ? 'debt_increase' : 'debt_decrease', source: 'manual', weight_grams: 10 + i % 7, karat: 21, gold_24k_equivalent: 8.75, fab_fee_amount: 100 + i, cash_amount: 0, created_at: new Date(Date.now() - i * 3600e3).toISOString() });
  await install(page, { generic: true, db: { stores: [{ id: STORE, name: 'x', currency: 'USD' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }], traders, gold_prices: [], pieces: [], trader_movements: tm } });
  const t0 = Date.now();
  await page.goto('/ledger-ar.html?trader=t1');
  await page.waitForFunction(() => document.getElementById('trader-detail-view') && !document.getElementById('trader-detail-view').classList.contains('hidden'));
  const t1 = Date.now();
  const re = await page.evaluate(async () => { const s = performance.now(); const id = currentTraderId; await load(); showTraderDetail(id); await new Promise(r => setTimeout(r, 50)); return Math.round(performance.now() - s); });
  console.log('countup=' + on, 'open', t1 - t0, 'ms; reload+show', re, 'ms');
});
