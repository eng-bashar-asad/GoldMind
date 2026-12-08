// A big trader account (e.g. 1,400 one-piece vouchers) opens fast: the statement shows the newest
// 150 lines with a button for the older ones; balances and totals still cover every line.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

test('big trader account: newest 150 lines first, the rest on request', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const tm = [];
  for (let i = 0; i < 400; i++) tm.push({ id: 'm' + i, store_id: STORE, trader_id: 't1', movement_type: 'debt_increase', source: 'stock_received',
    weight_grams: 1, karat: 24, gold_24k_equivalent: 1, fab_fee_amount: 0, created_at: new Date(Date.UTC(2026, 10, 1) + i * 60000).toISOString() });
  await install(page, { generic: true, db: { stores: [{ id: STORE, name: 'x', currency: 'USD' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    traders: [{ id: 't1', store_id: STORE, name: 'جليل' }], gold_prices: [], pieces: [], trader_movements: tm } });
  await page.goto('/ledger-ar.html?trader=t1');
  const body = page.locator('#ldStatement tbody');
  await expect(body.locator('tr:not(.ld-more)')).toHaveCount(150);
  await expect(page.locator('#ldStatement tfoot')).toContainText('400.00'); // totals over all 400 lines
  await page.getByRole('button', { name: /عرض الحركات الأقدم \(250\)/ }).click();
  await expect(body.locator('tr')).toHaveCount(400);
  await expect(page.locator('#movements-list > div')).toHaveCount(80);
});
