// A customer with money left with the shop gets a printable receipt of that credit.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

const base = debts => ({ db: {
  stores: [{ id: STORE, name: 'مجوهرات الاختبار', currency: 'USD', country: 'SY' }],
  staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
  user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
  customers: [{ id: 'c1', store_id: STORE, name: 'سامر', phone: '0999' }],
  customer_debts: debts
} });

test('credit of 6,000 shows on the receipt', async ({ page }) => {
  await install(page, base([
    { id: 'd1', customer_id: 'c1', store_id: STORE, movement_type: 'debt_decrease', cash_amount: 9000, gold_grams_24k: 0 },
    { id: 'd2', customer_id: 'c1', store_id: STORE, movement_type: 'debt_increase', cash_amount: 3000, gold_grams_24k: 0 }
  ]));
  await page.goto('/customer-balance-receipt-ar.html?id=c1');
  await expect(page.locator('#amount')).toHaveText('6,000.00 USD');
  await expect(page.locator('#customer-name')).toHaveText('سامر');
});

test('a customer who owes the shop gets no receipt', async ({ page }) => {
  await install(page, base([{ id: 'd1', customer_id: 'c1', store_id: STORE, movement_type: 'debt_increase', cash_amount: 500, gold_grams_24k: 0 }]));
  await page.goto('/customer-balance-receipt-ar.html?id=c1');
  await expect(page.locator('#error-state')).toContainText('مستحق عليه 500.00');
  await expect(page.locator('#receipt')).toHaveClass(/\bhidden\b/);
});
