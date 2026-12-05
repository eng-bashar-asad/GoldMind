// Accounting plan phase 4: trial balance totals, income statement and balance sheet from gm_gl_trial_balance.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

const acc = (code, name, type, key, closing, debit = 0, credit = 0, gold = 0) => ({
  account_id: 'a' + code, code, name, type, parent_id: 'g', system_key: key,
  opening: 0, debit, credit, closing, gold_opening: 0, gold_change: gold, gold_closing: gold });
const tb = [
  { account_id: 'g', code: '1', name: 'الأصول', type: 'asset', parent_id: null, system_key: 'grp_assets', opening: 0, debit: 0, credit: 0, closing: 0, gold_opening: 0, gold_change: 0, gold_closing: 0 },
  acc('1100', 'الصندوق النقدي', 'asset', 'cash_main', 1000, 1000, 0),
  acc('1340', 'مركز الذهب', 'asset', 'gold_position', -800, 0, 800, -10),
  acc('1300', 'مخزون الذهب', 'asset', 'inventory_pieces', 0, 0, 0, 10),
  acc('4100', 'مبيعات الذهب والمجوهرات', 'revenue', 'sales', -1000, 0, 1000),
  acc('5100', 'تكلفة البضاعة المباعة', 'expense', 'cogs', 800, 800, 0)
];

test('ledger reports: balanced trial balance, profit 200, balance sheet balances', async ({ page }) => {
  await install(page, {
    db: {
      stores: [{ id: STORE, name: 'محل', gl_start_date: '2026-01-01' }],
      staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
      user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
      gold_prices: [{ store_id: STORE, karat: 24, price_per_gram: 100 }],
      gl_post_errors: []
    },
    rpc: { gm_gl_trial_balance: () => ({ body: tb }) }
  });
  await page.goto('/gl-reports-ar.html');
  const out = page.locator('#out');
  await expect(out).toContainText('الصندوق النقدي');
  await expect(out.locator('tr.tot')).toContainText('1,800.00');
  await page.getByRole('tab', { name: 'قائمة الدخل' }).click();
  await expect(out.locator('tr.tot').last()).toContainText('200.00');
  await page.getByRole('tab', { name: 'الميزانية' }).click();
  await expect(out).toContainText('أرباح الفترة حتى تاريخه');
  await expect(out).toContainText('فرق تقييم غير محقق');
});
