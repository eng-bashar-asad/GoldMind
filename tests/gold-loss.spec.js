// خياس الذهب (بشار 2026-11-30): a piece sold below its accounting weight asks «خياس؟»; yes → one log row
// after the sale is saved, never on the customer's invoice. Between accounting and gross weight: nothing.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

const db = () => ({
  stores: [{ id: STORE, currency: 'USD', diamonds_enabled: false, last_gold_ounce_price: 4000, last_gold_ounce_rate: 1, name: 'محل' }],
  staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'Owner' }],
  user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
  pieces: [{ id: 'p1', store_id: STORE, barcode: 'GM-0001', karat: 21, weight_grams: 16, accounting_weight_grams: 15, status: 'available', description_ar: 'اسوارة' }],
  customers: [{ id: 'c1', store_id: STORE, name: 'أحمد خالد', phone: '0501111111' }],
  gold_prices: [{ store_id: STORE, karat: 21, price_per_gram: 100, mode: 'manual_ounce' }, { store_id: STORE, karat: 24, price_per_gram: 120, mode: 'manual_ounce' }],
  invoice_items: [{ id: 'ii1', invoice_id: 'inv-1', piece_id: 'p1' }],
  diamond_pieces: [], gold_stock_lots: [],
});

async function sellAt(page, grams, answer) {
  const dialogs = [];
  page.on('dialog', d => { dialogs.push(d.message()); (/خياس|زيادة ذهب/.test(d.message()) ? (answer ? d.accept() : d.dismiss()) : d.accept()); });
  await page.goto('/new-sale-ar.html');
  await page.fill('#barcode-search-input', 'GM-0001');
  await page.click('button[onclick="searchByBarcode()"]');
  await page.fill('#barcode-price-input', '1500');
  await page.press('#barcode-price-input', 'Enter');
  await page.click('button[onclick^="editCartWeights"]');
  await page.fill('input[aria-label="الوزن القائم (غ)"]', String(grams));
  await page.click('text=حفظ الوزن');
  await page.fill('#customer-search', 'أحمد');
  await page.click('#customer-results >> text=أحمد خالد');
  await page.click('#save-invoice-btn');
  await page.waitForURL(/invoice-print-ar\.html\?id=inv-1/);
  return dialogs;
}
const rpc = posted => ({
  post_sale_invoice: ({ p }) => { posted.push(p); return { body: { id: 'inv-1', invoice_number: 'INV-1' } }; },
  set_piece_weights: () => ({ body: null }),
  record_sale_gold_loss: () => ({ body: 'gl1' }),
});

test('sold below the accounting weight + «yes» → one gold-loss row, line keeps the gold actually sold', async ({ page }) => {
  const posted = [];
  const calls = await install(page, { db: db(), rpc: rpc(posted) });
  const dialogs = await sellAt(page, 14.9, true);
  expect(dialogs.some(m => m.includes('0.1 غ'))).toBeTruthy();
  const rec = calls.filter(c => c.name === 'record_sale_gold_loss');
  expect(rec).toHaveLength(1);
  expect(JSON.parse(rec[0].body)).toEqual({ p_item: 'ii1', p_grams: 0.1, p_notes: null });
  const w = JSON.parse(calls.find(c => c.name === 'set_piece_weights').body);
  expect(JSON.stringify(w)).toContain('14.9');
  expect(JSON.stringify(posted[0])).not.toContain('خياس');
});

test('«no» records nothing; a gross-only drop (still above accounting) does not even ask', async ({ page }) => {
  const calls = await install(page, { db: db(), rpc: rpc([]) });
  const dialogs = await sellAt(page, 15.85, true);
  expect(dialogs.some(m => /خياس|زيادة ذهب/.test(m))).toBeFalsy();
  expect(calls.filter(c => c.name === 'record_sale_gold_loss')).toHaveLength(0);
});

test('declining the question keeps the sale weight without a gold-loss row', async ({ page }) => {
  const calls = await install(page, { db: db(), rpc: rpc([]) });
  await sellAt(page, 14.9, false);
  expect(calls.filter(c => c.name === 'record_sale_gold_loss')).toHaveLength(0);
});

test('log page: rows, totals, and approving an intermediary month', async ({ page }) => {
  const now = new Date().toISOString();
  const base = db();
  base.gold_loss_log = [
    { id: 'g1', store_id: STORE, kind: 'sale', invoice_id: 'inv-1', piece_id: 'p1', karat: 21, grams: 0.1, grams_24k: 0.0875, making_amount: 0, value: 10, happened_at: now, cancelled_at: null, invoice: { invoice_number: 'INV-1' }, piece: { barcode: 'GM-0001' } },
    { id: 'g2', store_id: STORE, kind: 'sale', invoice_id: 'inv-2', piece_id: 'p2', karat: 21, grams: -0.2, grams_24k: -0.175, making_amount: 0, value: -20, happened_at: now, cancelled_at: null, invoice: { invoice_number: 'INV-2' }, piece: { barcode: 'GM-0002' } },
  ];
  const calls = await install(page, { db: base, rpc: {
    gold_loss_review_due: () => ({ body: [{ party_id: 'pt1', name: 'وسيط تعديل', gold_24k: 1.5, making: 40, month: '2026-10-01' }] }),
    settle_intermediary_gold: () => ({ body: { id: 'g3', voucher: 'IN-00009', gold_24k: 1.5, making: 40, value: 220 } }),
  } });
  page.on('dialog', d => d.accept());
  await page.goto('/gold-loss-ar.html');
  await expect(page.locator('#gl-list .gl-row')).toHaveCount(2);
  await expect(page.locator('#gl-tiles')).toContainText('10.00');
  await expect(page.locator('#gl-tiles')).toContainText('20.00');
  await expect(page.locator('#gl-due')).toContainText('وسيط تعديل');
  await page.click('#gl-due button:has-text("اعتماد")');
  await expect.poll(() => calls.find(c => c.name === 'settle_intermediary_gold')).toBeTruthy();
  expect(JSON.parse(calls.find(c => c.name === 'settle_intermediary_gold').body)).toEqual({ p_party: 'pt1', p_month: '2026-10-01', p_notes: null });
});

test('log page needs the «gold_loss» permission', async ({ page }) => {
  const base = db();
  base.staff[0] = { ...base.staff[0], role: 'staff', permissions: { create_invoice: true } };
  await install(page, { db: base });
  page.on('dialog', d => d.accept());
  await page.goto('/gold-loss-ar.html');
  await page.waitForURL(/index-ar\.html/);
});
