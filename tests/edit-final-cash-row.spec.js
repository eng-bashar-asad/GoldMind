// An edited invoice shows once in the daily cashbox with its final value; editing
// a purchase without changing its amount posts no new money; buying from an
// individual hides the "photo of trader invoice" button.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

const base = extra => ({
  stores: [{ id: STORE, name: 'محل', currency: 'USD' }],
  staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
  user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
  ...extra
});

test('daily cashbox: first posting, reversal and new posting of one invoice show as one row', async ({ page }) => {
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const T = h => new Date(day.getTime() + Number(h) * 3600e3).toISOString();
  const row = (id, h, direction, amount, notes, inv) => ({ id, store_id: STORE, operation_type: inv ? 'فاتورة شراء' : 'مصروف', direction, amount, currency: 'USD', notes, created_at: T(h), cash_movement_id: inv ? 'c' + id : null, cm: inv ? { invoice_id: inv } : null });
  await install(page, { db: base({ daily_cash_log: [
    row('r0', '06', 'in', 5000, 'رصيد', null),
    row('r1', '07', 'out', 1500, 'دفع فاتورة شراء PINV-5', 'p5'),
    row('r2', '08', 'in', 1500, 'حذف قيمة فاتورة PINV-5 (قبل التعديل)', 'p5'),
    row('r3', '08', 'out', 1700, 'إضافة قيمة فاتورة PINV-5 (بعد التعديل)', 'p5'),
    row('r4', '09', 'out', 300, 'دفع فاتورة شراء PINV-6', 'p6'),
    row('r5', '09', 'in', 300, 'حذف قيمة فاتورة PINV-6 (قبل التعديل)', 'p6') ] }) });
  await page.goto('/daily-cashbox-ar.html');
  const body = page.locator('#cashbox-table-body');
  await expect(body).toContainText('دفع فاتورة شراء');
  await expect(body).not.toContainText('PINV-5');           // document numbers are not written in the box
  await expect(body).toContainText('1,700.00');
  await expect(body).not.toContainText('قبل التعديل');
  await expect(body).not.toContainText('PINV-6');          // cancelled the same day: gone
  await expect(body.locator('td', { hasText: 'فاتورة شراء' })).toHaveCount(1);
  await expect(page.locator('#dcKpis')).toContainText('3,300.00');
  expect(errs).toEqual([]);
});

test('editing a purchase without changing its amount posts nothing to the cash', async ({ page }) => {
  const calls = await install(page, { db: base({
    invoices: [{ id: 'p5', store_id: STORE, invoice_number: 'PINV-5', type: 'buyRetail', status: 'paid', payment_method: 'cash', total_amount: 1500, amount_paid: 1500, created_at: '2026-10-01T07:00:00Z' }],
    invoice_items: [{ id: 'it1', invoice_id: 'p5', karat: 21, weight_grams: 20, line_total: 1500, description: 'كسر' }],
    customers: [], pieces: [] }) });
  await page.goto('/invoice-edit-ar.html?id=p5');
  await expect(page.locator('#lockedNumber')).toHaveText('PINV-5');
  await expect(page.locator('#newTotal')).toContainText('1,500');
  page.on('dialog', d => d.accept());
  await page.click('#save-btn');
  await expect.poll(() => calls.some(c => c.method === 'PATCH' && c.name === 'invoices')).toBe(true);
  await page.waitForTimeout(500);
  expect(calls.filter(c => c.method === 'POST' && c.name === 'cash_movements').map(c => c.body)).toEqual([]);
});

test('buying from an individual hides the trader-invoice photo button', async ({ page }) => {
  await install(page, { generic: true, db: base({ traders: [], gold_prices: [] }) });
  await page.goto('/create-invoice-v2-ar.html');
  await expect(page.locator('#ocr-photo-btn')).not.toHaveClass(/hidden/);
  await page.click('#tabRetail');
  await expect(page.locator('#ocr-photo-btn')).toHaveClass(/hidden/);
  await page.click('#tabTrader');
  await expect(page.locator('#ocr-photo-btn')).not.toHaveClass(/hidden/);
});

test('daily cashbox lists the day\'s sales with the debt part, even fully on credit', async ({ page }) => {
  const now = new Date().toISOString();
  await install(page, { db: base({ daily_cash_log: [],
    invoices: [
      { id: 's1', store_id: STORE, invoice_number: 'INV-1', type: 'sale', status: 'unpaid', payment_method: 'credit', total_amount: 2000, amount_paid: 0, created_at: now, customer: { name: 'سامر' } },
      { id: 's2', store_id: STORE, invoice_number: 'INV-2', type: 'sale', status: 'unpaid', payment_method: 'mixed', total_amount: 11900, amount_paid: 11700, created_at: now, customer: { name: 'حسن' } }] }) });
  await page.goto('/daily-cashbox-ar.html');
  const box = page.locator('#day-sales');
  await expect(box).toContainText('13,900.00');
  await expect(box).toContainText('منها دين على العملاء');
  await expect(box).toContainText('2,200.00');
  await expect(box).toContainText('INV-1');
});

// بشار 2026-11-22: a purchase's goods photos are fixed on the edit page (no need to cancel it)
test('editing a purchase: remove a goods photo and add a new one', async ({ page }) => {
  const calls = await install(page, { db: base({
    invoices: [{ id: 'p7', store_id: STORE, invoice_number: 'PINV-7', type: 'buyRetail', status: 'paid', payment_method: 'cash', total_amount: 100, amount_paid: 100, created_at: '2026-10-01T07:00:00Z',
      bulk_photos: ['https://x.supabase.co/storage/v1/object/public/invoice-attachments/s/a.jpg', 'https://x.supabase.co/storage/v1/object/public/invoice-attachments/s/b.jpg'] }],
    invoice_items: [{ id: 'it7', invoice_id: 'p7', karat: 21, weight_grams: 1, line_total: 100, description: 'كسر' }],
    customers: [], pieces: [] }) });
  await page.route(/storage\/v1\/object\//, r => r.request().method() === 'POST' ? r.fulfill({ json: { Key: 'k' } }) : r.fallback());
  await page.goto('/invoice-edit-ar.html?id=p7');
  await expect(page.locator('#photosBlock')).not.toHaveClass(/\bhidden\b/);
  await expect(page.locator('#photosGrid img')).toHaveCount(2);
  await page.locator('#photosGrid button[aria-label="حذف الصورة"]').first().click();
  await page.setInputFiles('#photosInput', { name: 'n.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  await expect(page.locator('#photosGrid img')).toHaveCount(2);
  page.on('dialog', d => d.accept());
  await page.click('#save-btn');
  await expect.poll(() => calls.filter(c => c.method === 'PATCH' && c.name === 'invoices').map(c => (typeof c.body === 'string' ? JSON.parse(c.body || '{}') : c.body || {}).bulk_photos).filter(Boolean)[0], { timeout: 8000 })
    .toEqual([expect.stringContaining('/b.jpg'), expect.stringContaining('purchase-p7-photo-')]);
});

// بشار 2026-11-24: a line added while editing a purchase from a person goes to the «كسر NN» scrap stock
// (barcode 001297 had become a nameless piece with no history)
test('editing a retail purchase: a new line becomes a scrap lot, not a piece', async ({ page }) => {
  const calls = await install(page, { db: base({
    invoices: [{ id: 'p8', store_id: STORE, invoice_number: 'PINV-8', type: 'buyRetail', status: 'paid', payment_method: 'cash', total_amount: 100, amount_paid: 100, created_at: '2026-10-01T07:00:00Z' }],
    invoice_items: [{ id: 'it8', invoice_id: 'p8', karat: 18, weight_grams: 1, line_total: 100, description: 'كسر' }],
    customers: [], pieces: [], gold_stock_lots: [] }) });
  await page.goto('/invoice-edit-ar.html?id=p8');
  await expect(page.locator('#save-btn')).toBeVisible();
  await page.waitForFunction(() => items.length === 1);
  await page.evaluate(() => { items.push({ _new: true, karat: 18, weight_grams: 72, line_total: 5000, description: 'كسر 18' }); });
  page.on('dialog', d => d.accept());
  await page.click('#save-btn');
  const body = c => (typeof c.body === 'string' ? JSON.parse(c.body || '{}') : c.body || {});
  await expect.poll(() => calls.some(c => c.method === 'POST' && c.name === 'gold_stock_lots' && body(c).box_name === 'كسر 18'), { timeout: 8000 }).toBe(true);
  expect(calls.some(c => c.method === 'POST' && c.name === 'pieces')).toBe(false);
});

test('changing a scrap line karat on edit scales its purchase-day price, not today', async ({ page }) => {
  const calls = await install(page, { db: base({
    invoices: [{ id: 'p8', store_id: STORE, invoice_number: 'PINV-8', type: 'buyRetail', status: 'paid', payment_method: 'cash', total_amount: 100, amount_paid: 100, created_at: '2026-10-01T07:00:00Z' }],
    invoice_items: [{ id: 'it8', invoice_id: 'p8', karat: 18, weight_grams: 1, line_total: 100, description: 'كسر', gold_price_per_gram: 90 }],
    customers: [], pieces: [], gold_stock_lots: [] }) });
  await page.goto('/invoice-edit-ar.html?id=p8');
  await page.waitForFunction(() => items.length === 1);
  await page.evaluate(() => { items[0].karat = 21; });
  page.on('dialog', d => d.accept());
  await page.click('#save-btn');
  const body = c => (typeof c.body === 'string' ? JSON.parse(c.body || '{}') : c.body || {});
  await expect.poll(() => calls.some(c => c.method === 'PATCH' && c.name === 'invoice_items' && body(c).karat === 21), { timeout: 8000 }).toBe(true);
  expect(body(calls.find(c => c.method === 'PATCH' && c.name === 'invoice_items')).gold_price_per_gram).toBe(105);
});

// بشار 2026-11-30: PINV-2026-000048's line was added on edit with no gold price → its purchase profit was lost
test('a scrap line added on edit keeps the shop gold price (same karat line, else today)', async ({ page }) => {
  const calls = await install(page, { db: base({
    invoices: [{ id: 'p8', store_id: STORE, invoice_number: 'PINV-8', type: 'buyRetail', status: 'paid', payment_method: 'cash', total_amount: 100, amount_paid: 100, created_at: '2026-10-01T07:00:00Z' }],
    invoice_items: [{ id: 'it8', invoice_id: 'p8', karat: 18, weight_grams: 1, line_total: 100, description: 'كسر', gold_price_per_gram: 86.08 }],
    gold_prices: [{ store_id: STORE, karat: 18, price_per_gram: 90 }, { store_id: STORE, karat: 21, price_per_gram: 105 }],
    customers: [], pieces: [], gold_stock_lots: [] }) });
  await page.goto('/invoice-edit-ar.html?id=p8');
  await page.waitForFunction(() => items.length === 1);
  await page.evaluate(() => { items.push({ _new: true, karat: 18, weight_grams: 75, line_total: 5100, description: 'كسر 18' }, { _new: true, karat: 21, weight_grams: 2, line_total: 150, description: 'كسر 21' }); });
  page.on('dialog', d => d.accept());
  await page.click('#save-btn');
  const body = c => (typeof c.body === 'string' ? JSON.parse(c.body || '{}') : c.body || {});
  const lines = () => calls.filter(c => c.method === 'POST' && c.name === 'invoice_items').map(body);
  await expect.poll(() => lines().length, { timeout: 8000 }).toBe(2);
  expect(lines().find(l => l.karat === 18).gold_price_per_gram).toBe(86.08);
  expect(lines().find(l => l.karat === 21).gold_price_per_gram).toBe(105);
});

// بشار 2026-11-30: PINV-2026-000048 edited 72 → 75 g, but the «كسر 18» box stayed at 72.
// The scrap batch follows the line's weight (measured against the batch, so a re-save heals it)
// and its karat; it can't drop below what already left the box.
test('editing a purchase line weight moves its scrap batch (and box) with it', async ({ page }) => {
  const mk = (rem) => base({
    invoices: [{ id: 'p9', store_id: STORE, invoice_number: 'PINV-9', type: 'buyRetail', status: 'paid', payment_method: 'cash', total_amount: 5100, amount_paid: 5100, created_at: '2026-11-21T18:36:00Z' }],
    invoice_items: [{ id: 'it9', invoice_id: 'p9', karat: 18, weight_grams: 75, accounting_weight_grams: 72, line_total: 5100, description: 'كسر', gold_stock_lot_id: 'lot9' }],
    gold_stock_lots: [{ id: 'lot9', store_id: STORE, karat: 18, weight_grams_total: 72, weight_grams_remaining: rem, box_name: 'كسر 18', source_invoice_id: 'p9' }],
    customers: [], pieces: [] });
  const body = c => (typeof c.body === 'string' ? JSON.parse(c.body || '{}') : c.body || {});
  // re-saving the already-edited invoice: the batch goes 72 → 75, the accounting weight follows
  let calls = await install(page, { db: mk(72) });
  await page.goto('/invoice-edit-ar.html?id=p9');
  await page.waitForFunction(() => items.length === 1);
  page.on('dialog', d => d.accept());
  await page.click('#save-btn');
  await expect.poll(() => calls.filter(c => c.method === 'PATCH' && c.name === 'gold_stock_lots').map(body)[0], { timeout: 8000 })
    .toEqual({ weight_grams_total: 75, weight_grams_remaining: 75 });
  await expect.poll(() => calls.filter(c => c.method === 'PATCH' && c.name === 'invoice_items').map(body)[0]).toMatchObject({ weight_grams: 75, accounting_weight_grams: 75 });

  // karat 18 → 21 moves the batch to «كسر 21»
  calls = await install(page, { db: mk(72) });
  await page.goto('/invoice-edit-ar.html?id=p9');
  await page.waitForFunction(() => items.length === 1);
  await page.evaluate(() => { items[0].karat = 21; items[0].weight_grams = 72; });
  await page.click('#save-btn');
  await expect.poll(() => calls.filter(c => c.method === 'PATCH' && c.name === 'gold_stock_lots').map(body)[0], { timeout: 8000 })
    .toEqual({ karat: 21, box_name: 'كسر 21' });

  // 60 g of the 72 already left the box: the line can't go down to 10 g
  calls = await install(page, { db: mk(12) });
  await page.goto('/invoice-edit-ar.html?id=p9');
  await page.waitForFunction(() => items.length === 1);
  await page.evaluate(() => { items[0].weight_grams = 10; });
  await page.click('#save-btn');
  await expect(page.locator('body')).toContainText('فلا يمكن أن يصبح وزنه 10');
  expect(calls.some(c => c.method === 'PATCH' && (c.name === 'invoices' || c.name === 'gold_stock_lots'))).toBe(false);
});

// بشار 2026-11-30: the edit page has one weight field — typing in it changes the gross AND the accounting weight
test('the single weight field on the edit page sets both weights', async ({ page }) => {
  const calls = await install(page, { db: base({
    invoices: [{ id: 'p10', store_id: STORE, invoice_number: 'PINV-10', type: 'buyTrader', status: 'paid', payment_method: 'cash', total_amount: 900, amount_paid: 900, created_at: '2026-11-21T18:36:00Z' }],
    invoice_items: [{ id: 'it10', invoice_id: 'p10', karat: 21, weight_grams: 4, accounting_weight_grams: 3.8, line_total: 900, description: 'خاتم', piece_id: 'pc10' }],
    pieces: [{ id: 'pc10', store_id: STORE, barcode: '0010', weight_grams: 4, accounting_weight_grams: 3.8, karat: 21, status: 'available' }],
    customers: [] }) });
  const body = c => (typeof c.body === 'string' ? JSON.parse(c.body || '{}') : c.body || {});
  await page.goto('/invoice-edit-ar.html?id=p10');
  await page.waitForFunction(() => items.length === 1);
  await page.fill('#items-editor input[type=number] >> nth=0', '4.5');
  page.on('dialog', d => d.accept());
  await page.click('#save-btn');
  await expect.poll(() => calls.filter(c => c.method === 'PATCH' && c.name === 'invoice_items').map(body)[0], { timeout: 8000 })
    .toMatchObject({ weight_grams: 4.5, accounting_weight_grams: 4.5 });
  await expect.poll(() => calls.filter(c => c.method === 'PATCH' && c.name === 'pieces').map(body)[0]).toEqual({ weight_grams: 4.5, accounting_weight_grams: 4.5 });
});
