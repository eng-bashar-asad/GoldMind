// بشار 2026-12-01: no lot for the karat → the weight is sold now as a plain line (no piece, no lot);
// the barcoded pieces are put on the invoice later from «تعديل الفاتورة».
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

test('weight sold without a lot goes out as a pending line, nothing taken from stock', async ({ page }) => {
  let sent = null;
  await install(page, { db: {
    stores: [{ id: STORE, currency: 'USD', name: 'محل' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'ب' }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    customers: [{ id: 'c1', store_id: STORE, name: 'أحمد خالد', phone: '0501111111' }],
    gold_prices: [{ store_id: STORE, karat: 18, price_per_gram: 90 }], gold_stock_lots: [], pieces: [], diamond_pieces: [],
  }, rpc: { post_sale_invoice: ({ p }) => { sent = p; return { body: { id: 'inv-1', invoice_number: 'INV-1' } }; } } });
  page.on('dialog', d => d.accept());
  await page.goto('/new-sale-ar.html');
  await page.evaluate(() => { document.getElementById('stock-karat').value = '18'; loadStockLots(); });
  await expect(page.locator('#stock-lot-select')).toContainText('تُضاف الباركودات لاحقاً');
  await page.evaluate(() => {
    document.getElementById('stock-desc').value = 'طقم';
    document.getElementById('stock-gross-weight').value = '130.07';
    document.getElementById('stock-accounting-weight').value = '130.07';
    document.getElementById('stock-price').value = '16000';
  });
  await page.evaluate(() => addStockSaleToCart());
  await expect.poll(() => page.evaluate(() => cart.length)).toBe(1);
  const item = await page.evaluate(() => cart[0]);
  expect(item).toMatchObject({ mode: 'manual', karat: 18, weight: 130.07, accountingWeight: 130.07, pendingBarcodes: true });
  expect(item.description).toContain('بانتظار الباركود');
  expect(item.lotId).toBeUndefined();
});
