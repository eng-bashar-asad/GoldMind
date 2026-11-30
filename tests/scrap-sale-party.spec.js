// «وسيط بيع كسر» (بشار 2026-11-30): scrap out to the party, then «تسكير البيع» with the amount received;
// the difference from the program value (24k × today's 24k price) is profit.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

const db = () => ({
  stores: [{ id: STORE, name: 'محل', currency: 'USD' }],
  staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
  user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
  gold_prices: [{ store_id: STORE, karat: 24, price_per_gram: 100 }, { store_id: STORE, karat: 21, price_per_gram: 87.5 }],
  stock_parties: [{ id: 'sp1', store_id: STORE, name: 'وسيط بيع كسر', kind: 'scrap_sale' }],
  // 24 g of 21k out from the scrap box = 21 g 24k → program value 2,100
  stock_voucher_lines: [{ id: 'l1', voucher_id: 'v1', party_id: 'sp1', direction: 'out', piece_id: null, barcode: 'كسر 21', karat: 21, weight_grams: 24, accounting_weight_grams: 24, fab_per_gram: 0, cost_value: 2100 }],
  stock_vouchers: [{ id: 'v1', store_id: STORE, party_id: 'sp1', voucher_number: 'OUT-00001', direction: 'out', created_at: '2026-11-30T10:00:00Z' }],
  traders: [], gold_stock_lots: [],
});

test('scrap-sale party: program value, profit preview, and the sale call with the buyer in the notes', async ({ page }) => {
  const calls = await install(page, { db: db(), rpc: { sell_scrap_party: () => ({ body: { id: 'g1', voucher: 'IN-00002', program: 2100, received: 2150, profit: 50 } }) } });
  page.on('dialog', d => d.accept());
  await page.goto('/stock-transfer-ar.html');
  await page.selectOption('#party-select', 'p:sp1');
  await expect(page.locator('#sale-box')).not.toHaveClass(/\bhidden\b/);
  await expect(page.locator('#sale-program')).toContainText('2,100.00');
  await expect(page.locator('#out-barcode').locator('..')).toHaveClass(/\bhidden\b/);
  await page.fill('#sale-received', '2150');
  await expect(page.locator('#sale-profit')).toContainText('ربح بيع الكسر: 50.00');
  await page.click('#sale-btn');
  await expect(page.locator('#sale-msg')).toContainText('اكتب لمن');
  await page.fill('#sale-notes', 'المصفّي أبو محمد');
  await page.click('#sale-btn');
  await expect.poll(() => calls.find(c => c.name === 'sell_scrap_party')).toBeTruthy();
  expect(JSON.parse(calls.find(c => c.name === 'sell_scrap_party').body)).toEqual({ p_party: 'sp1', p_received: 2150, p_method: 'cash', p_notes: 'المصفّي أبو محمد', p_price24: 100 });
});

test('changing the gram price (or the bourse ounce) re-values the scrap for this sale', async ({ page }) => {
  const calls = await install(page, { db: db(), rpc: { sell_scrap_party: () => ({ body: { id: 'g1', voucher: 'IN-00002', profit: 0 } }) } });
  page.on('dialog', d => d.accept());
  await page.goto('/stock-transfer-ar.html');
  await page.selectOption('#party-select', 'p:sp1');
  await page.click('text=تغيير سعر الغرام / سعر البورصة');
  await page.fill('#sale-oz', '3421.39'); // ÷ 31.1035 = 110.00
  await expect(page.locator('#sale-p24')).toHaveValue('110.00');
  await expect(page.locator('#sale-program')).toContainText('2,310.00');
  await page.fill('#sale-p24', '105');
  await expect(page.locator('#sale-oz')).toHaveValue('3265.87');
  await page.fill('#sale-received', '2205');
  await expect(page.locator('#sale-profit')).toContainText('0.00');
  await page.fill('#sale-notes', 'تاجر');
  await page.click('#sale-btn');
  await expect.poll(() => calls.find(c => c.name === 'sell_scrap_party')).toBeTruthy();
  expect(JSON.parse(calls.find(c => c.name === 'sell_scrap_party').body).p_price24).toBe(105);
});

test('a normal modification intermediary has no sale box', async ({ page }) => {
  const d = db(); d.stock_parties[0].kind = 'intermediary';
  await install(page, { db: d });
  await page.goto('/stock-transfer-ar.html');
  await page.selectOption('#party-select', 'p:sp1');
  await expect(page.locator('#party-balance')).toContainText('رصيد');
  await expect(page.locator('#sale-box')).toHaveClass(/\bhidden\b/);
});
