// Buying scrap gold from an individual: goes to the "كسر <karat>" box, cash price
// required, today's value shown as a guide, optional seller ID with photos.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

test('scrap from an individual lands in the karat scrap box with seller ID', async ({ page }) => {
  const posts = {};
  await install(page, {
    db: {
      stores: [{ id: STORE, currency: 'AED', name: 'محل' }],
      staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'Owner' }],
      user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
      gold_prices: [{ store_id: STORE, karat: 21, price_per_gram: 300 }, { store_id: STORE, karat: 24, price_per_gram: 342.86 }],
      traders: [],
      customers: [{ id: 'cust-1', store_id: STORE, name: 'زبون كسر', phone: '0501234567' }],
    },
    rpc: { post_purchase_invoice: (args) => { posts.rpc = args; return { body: { id: 'inv-scrap', invoice_number: 'PINV-2026-000009' } }; } },
  });
  // record writes to the tables and storage this flow uses
  await page.route(/\.supabase\.co\/(rest\/v1\/(invoices|gold_stock_lots|company_kyc_documents|invoice_items)|storage\/v1\/object)/, async (r) => {
    const req = r.request();
    if (req.method() === 'GET' || req.method() === 'HEAD') return r.fallback(); // HEAD: menu badge counts
    const key = new URL(req.url()).pathname.split('/').slice(-1)[0];
    const isStorage = /storage\/v1\/object/.test(req.url());
    (posts[isStorage ? 'storage' : key] = posts[isStorage ? 'storage' : key] || []).push(isStorage ? req.url() : JSON.parse(req.postData() || '{}'));
    if (isStorage) return r.fulfill({ json: { Key: 'x' } });
    if (key === 'invoices') return r.fulfill({ status: 201, json: { id: 'inv-scrap', invoice_number: 'PINV-2026-000009' } });
    return r.fulfill({ status: 201, json: [] });
  });
  page.on('dialog', d => d.accept());
  await page.goto('/create-invoice-v2-ar.html');
  await page.click('#tabRetail');

  await expect(page.locator('#itemModeBulk')).toHaveText('ذهب كسر');
  await expect(page.locator('#itemModeBulk')).toHaveClass(/active/);
  await expect(page.locator('#manual-price-field')).toBeVisible();
  await expect(page.locator('label[for="manual-price"]')).toHaveText('المبلغ المدفوع للبائع');
  await expect(page.locator('#bulk-fab-per-gram-field')).toBeHidden();

  await page.fill('#retail-name', 'زبون');
  await page.click('#cust-results button:has-text("زبون كسر")');
  await expect(page.locator('#cust-selected-name')).toHaveText('زبون كسر');
  await page.selectOption('#manual-karat', '21');
  await page.fill('#manual-weight', '10');
  await page.fill('#manual-price', '2700');
  await expect(page.locator('#scrap-ref')).toContainText('3,000.00');
  await expect(page.locator('#scrap-ref')).toContainText('90%');
  await expect(page.locator('#itemModeHint')).toContainText('كسر 21');

  // price is required for scrap bought for cash
  await page.fill('#manual-price', '');
  await page.click('button[onclick="addManualToCart()"]');
  await expect(page.locator('#manual-price')).toHaveClass(/border-error/);
  await page.fill('#manual-price', '2700');
  await page.click('button[onclick="addManualToCart()"]');

  await page.selectOption('#seller-id-type', 'passport');
  await expect(page.locator('#seller-id-front-label')).toHaveText('صفحة البيانات');
  await page.fill('#seller-id-number', 'N1234567');
  await page.setInputFiles('#seller-id-front', { name: 'p1.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  await page.setInputFiles('#seller-id-back', { name: 'p2.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });

  // purchases may stay out of the daily box (ticked by default, shown only for cash)
  await expect(page.locator('#pur-daily')).toBeChecked();
  await page.uncheck('#pur-daily');
  await page.click('#save-invoice-btn');
  await expect.poll(() => (posts.company_kyc_documents || []).length, { timeout: 10000 }).toBe(2);

  // the whole purchase goes to the server as ONE call (it names the scrap box)
  const p = posts.rpc.p;
  expect(p).toMatchObject({ type: 'buyRetail', payment_method: 'cash', customer_id: 'cust-1', daily: false, counterparty_name: 'زبون كسر', seller_id_type: 'passport', seller_id_number: 'N1234567' });
  expect(p.client_ref).toMatch(/^[0-9a-f-]{36}$/);
  expect(p.items).toEqual([expect.objectContaining({ mode: 'bulk', karat: 21, weight: 10, price: 2700 })]);
  expect(posts.invoices).toBeUndefined(); // no direct table writes any more
  expect(posts.gold_stock_lots).toBeUndefined();
  expect(posts.storage.every(u => u.includes('company-kyc-documents') && u.includes('purchase-inv-scrap'))).toBe(true);
  const docs = posts.company_kyc_documents.map(d => (Array.isArray(d) ? d[0] : d));
  expect(docs.map(d => d.document_category).sort()).toEqual(['seller_id_back', 'seller_id_front']);
  expect(docs.every(d => d.owner_type === 'invoice' && d.owner_id === 'inv-scrap')).toBe(true);
});

// Bashar 2026-11-12: «سند مشتريات من زبائن أفراد» in SYP — typed in SYP, stored in the shop's currency
// with pay_currency/pay_fx_rate (the cash box then records SYP).
test('scrap bought in SYP: amounts typed in SYP, sent in the shop currency with the rate', async ({ page }) => {
  const posts = {};
  await install(page, {
    db: {
      stores: [{ id: STORE, currency: 'USD', name: 'محل', secondary_currency: 'SYP', secondary_currency_rate: 14000 }],
      staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'Owner' }],
      user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
      gold_prices: [{ store_id: STORE, karat: 21, price_per_gram: 100 }],
      traders: [],
    },
    rpc: { post_purchase_invoice: (args) => { posts.rpc = args; return { body: { id: 'inv-syp', invoice_number: 'PINV-2026-000010' } }; } },
  });
  page.on('dialog', d => d.accept());
  await page.goto('/create-invoice-v2-ar.html');
  await page.click('#tabRetail');
  await expect(page.locator('#pcur option')).toHaveCount(6);
  await page.selectOption('#pcur', 'SYP');
  await expect(page.locator('#pcur-rate')).toHaveValue('14000'); // the store's SYP rate by default
  await page.selectOption('#manual-karat', '21');
  await page.fill('#manual-weight', '10');
  await page.fill('#manual-price', '12600000');
  await expect(page.locator('#scrap-ref')).toContainText('14,000,000 SYP'); // 10 g × 100 USD × 14000
  await page.click('button[onclick="addManualToCart()"]');
  await expect(page.locator('#grand-total')).toHaveText('12600000.00 SYP');
  await page.click('#save-invoice-btn');
  await expect.poll(() => posts.rpc && posts.rpc.p).toBeTruthy();
  expect(posts.rpc.p).toMatchObject({ pay_currency: 'SYP', pay_fx_rate: 14000 });
  expect(posts.rpc.p.items[0]).toMatchObject({ price: 900, weight: 10, karat: 21 });
});

// بشار 2026-11-29: the seller is a real customer, and the amount is paid in cash or kept as a deposit on their account
test('scrap from a customer kept as a deposit on their account', async ({ page }) => {
  const posts = {};
  await install(page, {
    db: {
      stores: [{ id: STORE, currency: 'AED', name: 'محل' }],
      staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'Owner' }],
      user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
      gold_prices: [{ store_id: STORE, karat: 21, price_per_gram: 300 }],
      traders: [],
      customers: [{ id: 'cust-9', store_id: STORE, name: 'أحمد الخياط', phone: '0509999999', id_type: 'emirates_id', id_number: '784-1990-1234567-1' }],
    },
    rpc: { post_purchase_invoice: (args) => { posts.rpc = args; return { body: { id: 'inv-dep', invoice_number: 'PINV-2026-000020', deposit_number: 'DEP-000007' } }; } },
  });
  const dialogs = [];
  page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  await page.goto('/create-invoice-v2-ar.html');
  // a trader purchase has no deposit option, a customer one has no trader debt
  await expect(page.locator('#pay-deposit')).toHaveClass(/\bhidden\b/);
  await page.click('#tabRetail');
  await expect(page.locator('#pay-deposit')).not.toHaveClass(/\bhidden\b/);
  await expect(page.locator('#pay-credit')).toHaveClass(/\bhidden\b/);

  await page.selectOption('#manual-karat', '21');
  await page.fill('#manual-weight', '10');
  await page.fill('#manual-price', '2800');
  await page.click('button[onclick="addManualToCart()"]');

  // deposit needs a customer; a typed name that was not picked is not a customer
  await page.click('#pay-deposit');
  await expect(page.locator('#grand-total-label')).toHaveText('يُسجَّل عربوناً لحساب الزبون');
  await expect(page.locator('#daily-opt')).toHaveClass(/\bhidden\b/);
  await page.click('#save-invoice-btn');
  await expect(page.locator('#save-message')).toContainText('اختر الزبون');
  await page.fill('#retail-name', 'أحمد');
  await expect(page.locator('#cust-add-btn')).toContainText('إضافة «أحمد» كزبون جديد');
  await page.click('#save-invoice-btn');
  await expect(page.locator('#save-message')).toContainText('من القائمة');
  expect(posts.rpc).toBeUndefined();

  await page.click('#cust-results button:has-text("أحمد الخياط")');
  await expect(page.locator('#seller-id-number')).toHaveValue('784-1990-1234567-1'); // ID on file fills the seller ID
  await page.click('#save-invoice-btn');
  await expect.poll(() => posts.rpc && posts.rpc.p).toBeTruthy();
  expect(posts.rpc.p).toMatchObject({ type: 'buyRetail', payment_method: 'deposit', customer_id: 'cust-9', counterparty_name: 'أحمد الخياط' });
  expect(posts.rpc.p.pay_breakdown).toBeNull();
  await expect(page.locator('#save-message')).toContainText('عربوناً DEP-000007 لحساب أحمد الخياط');
});
