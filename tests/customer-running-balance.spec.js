// Phone customer statement (بشار 2026-11-29): each movement shows the account balance after it (لنا / علينا).
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

test('phone: balance after each movement, newest first', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await install(page, { generic: true, db: {
    stores: [{ id: STORE, name: 'x', currency: 'AED' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    customers: [{ id: 'c1', store_id: STORE, name: 'عليا عجاج' }],
    invoices: [{ id: 'i1', store_id: STORE, customer_id: 'c1', invoice_number: 'INV-1', type: 'sale', status: 'unpaid', payment_method: 'mixed', total_amount: 10330, amount_paid: 5000, created_at: '2026-11-20T10:00:00Z' }],
    customer_debts: [
      { id: 'd1', store_id: STORE, customer_id: 'c1', invoice_id: 'i1', movement_type: 'debt_increase', cash_amount: 5330, created_at: '2026-11-20T10:00:00Z' },
      { id: 'd2', store_id: STORE, customer_id: 'c1', movement_type: 'debt_decrease', source: 'deposit', cash_amount: 4730, notes: 'عربون DEP-1', created_at: '2026-11-21T10:00:00Z' },
      { id: 'd3', store_id: STORE, customer_id: 'c1', movement_type: 'debt_decrease', source: 'payment', cash_amount: 1000, notes: 'دفعة', created_at: '2026-11-22T10:00:00Z' },
    ],
  } });
  await page.goto('/customer-debts-ar.html?open=c1');
  const bals = page.locator('#movements-list .cd-bal');
  await expect(bals).toHaveCount(3);
  await expect(bals.nth(0)).toContainText('400.00 علينا'); // after the payment (newest)
  await expect(bals.nth(1)).toContainText('600.00 لنا');   // after the deposit
  await expect(bals.nth(2)).toContainText('5,330.00 لنا'); // after the sale
});
