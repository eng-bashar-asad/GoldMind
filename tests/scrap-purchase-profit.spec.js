// Scrap bought from customers (بشار 2026-11-30): «عرض الربح» on the purchase voucher shows each line's
// weight, the shop's gold price saved on the day, its value, what was paid and the profit.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');
const T = new Date().toISOString();
const db = role => ({
  stores: [{ id: STORE, name: 'x', currency: 'USD' }],
  staff: [{ id: STAFF, user_id: USER, store_id: STORE, role, permissions: {}, full_name: 'ب' }],
  user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
  repair_tickets: [], trader_movements: [], stock_vouchers: [], customer_debts: [],
  invoices: [{ id: 'b1', store_id: STORE, invoice_number: 'PINV-9', type: 'buyRetail', status: 'paid', total_amount: 1700, currency: 'USD', created_at: T }],
  invoice_items: [
    { id: 'x1', invoice_id: 'b1', karat: 21, weight_grams: 20, gold_price_per_gram: 90, gold_stock_lot_id: 'l1', line_total: 1700, description: 'كسر 21' },
    { id: 'x2', invoice_id: 'b1', karat: 18, weight_grams: 5, gold_price_per_gram: null, gold_stock_lot_id: 'l2', line_total: 300, description: 'كسر 18' },
  ],
});

test('owner sees the scrap purchase profit per line (price of the day × weight − paid)', async ({ page }) => {
  await install(page, { generic: true, db: db('owner') });
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.goto('/invoice-print-ar.html?id=b1');
  await expect(page.locator('#show-profit-btn')).not.toHaveClass(/\bhidden\b/);
  await page.evaluate(() => toggleProfitPanel());
  const rows = page.locator('#profit-tbody tr');
  await expect(rows.first()).toContainText('20.000');
  await expect(rows.first()).toContainText('90.00');
  await expect(rows.first()).toContainText('1,800.00');
  await expect(rows.first()).toContainText('100.00');
  await expect(page.locator('#profit-tbody')).toContainText('بدون سعر محفوظ');
  await expect(page.locator('#profit-total')).toHaveText('100.00');
});

test('staff without the profit permission do not get the button', async ({ page }) => {
  await install(page, { generic: true, db: db('staff') });
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.goto('/invoice-print-ar.html?id=b1');
  await expect(page.locator('#invoice-sheet')).not.toHaveClass(/\bhidden\b/);
  await expect(page.locator('#show-profit-btn')).toHaveClass(/\bhidden\b/);
});
