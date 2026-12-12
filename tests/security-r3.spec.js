// Security scan of 2026-12-12 (round 3): the fixes that live in the pages.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

const DB = { stores: [{ id: STORE, name: 'محل' }], staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {} }],
  user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }] };

// F1: ?return= only ever leads to a page of this site
test('privacy page: a javascript: or outside return address is not followed', async ({ page }) => {
  await install(page, { db: DB });
  page.on('dialog', (d) => d.dismiss());
  await page.goto('/privacy-accept-ar.html?return=' + encodeURIComponent('javascript:window.__pwned=1'));
  await page.waitForURL(/index-ar\.html/);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();

  await page.goto('/privacy-accept-ar.html?return=' + encodeURIComponent('https://evil.example/login'));
  await page.waitForURL(/index-ar\.html/);

  await page.goto('/privacy-accept-ar.html?return=' + encodeURIComponent('customers-ar.html?q=1'));
  await page.waitForURL(/customers-ar\.html\?q=1/);
});

// F6: the photo viewer opens photo addresses only
test('photo viewer refuses a javascript: address', async ({ page }) => {
  await install(page, { db: DB });
  await page.goto('/customers-ar.html');
  const r = await page.evaluate(() => {
    gmPhotoViewer('javascript:alert(1)');
    const refused = !document.getElementById('gm-photo-viewer');
    gmPhotoViewer('data:image/png;base64,iVBORw0KGgo=');
    const box = document.getElementById('gm-photo-viewer');
    return { refused, opened: !!box && box.style.display === 'flex', href: box && box.querySelector('[data-open]').getAttribute('href') };
  });
  expect(r.refused).toBe(true);
  expect(r.opened).toBe(true);
  expect(r.href).toMatch(/^data:image\//);
});

// F9: the copy of the company's data kept for offline use goes with an idle sign-out, not only the menu's
test('idle sign-out drops the offline data copy (the unsent sales queue stays)', async ({ page }) => {
  await install(page, { db: DB });
  await page.goto('/customers-ar.html');
  const r = await page.evaluate(async () => {
    const c = await caches.open(GM_DATA_CACHE);
    await c.put('https://x.test/rest/v1/customers', new Response('[{"name":"زبون"}]'));
    localStorage.setItem('gm_snapshot_at', String(Date.now()));
    localStorage.setItem(GOLDMIND_IDLE_KEY, String(Date.now() - 24 * 3600 * 1000));
    await goldmindEnforceIdleTimeout();
    const keys = await (await caches.open(GM_DATA_CACHE)).keys(); return { cache: keys.some(k => k.url.includes("x.test")), snap: localStorage.getItem("gm_snapshot_at") };
  });
  expect(r.cache).toBe(false);
  expect(r.snap).toBeNull();
});

// Sales pages scan (2026-12-12): a field holding &quot; can't break out of the inline click handler,
// and names on the phone invoice list are shown as text.
test('sale screen: a customer field with &quot; does not run code when the customer is picked', async ({ page }) => {
  const evil = '&quot;+(window.__pwned=1)+&quot;';
  await install(page, { db: {
    stores: [{ id: STORE, currency: 'USD', diamonds_enabled: false, name: 'محل' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {} }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    customers: [{ id: 'c1', store_id: STORE, name: 'أحمد خالد', phone: '0501111111', address: evil }],
    pieces: [], gold_prices: [], diamond_pieces: [], gold_stock_lots: [] } });
  await page.goto('/new-sale-ar.html');
  await page.fill('#customer-search', 'أحمد');
  await page.click('#customer-results >> text=أحمد خالد');
  await expect(page.locator('#customer-selected-name')).toHaveText('أحمد خالد');
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(await page.evaluate(() => selectedCustomer.address)).toBe(evil); // the value itself arrives untouched
});

test('invoice list on a phone shows a customer name with markup as plain text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const evil = '<img src=x onerror="window.__pwned=1">';
  await install(page, { db: {
    stores: [{ id: STORE, currency: 'USD', name: 'محل' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {} }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    invoices: [{ id: 'i1', store_id: STORE, type: 'sale', status: 'completed', invoice_number: 'INV-1', total_amount: 100, currency: 'USD',
      counterparty_name: evil, created_at: new Date().toISOString() }],
    invoice_items: [], repair_tickets: [], stock_vouchers: [], customers: [], traders: [] } });
  await page.goto('/invoices-list-ar.html');
  await expect(page.getByText('INV-1').first()).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

// Cash pages scan (2026-12-12): a gift's barcode can't break out of the return-to-stock click handler,
// and a currency with markup is not drawn as HTML in the daily cash box.
test('gift return button: a barcode with a quote does not run code', async ({ page }) => {
  const evil = "');window.__pwned=1;//";
  const now = new Date().toISOString();
  await install(page, { db: {
    stores: [{ id: STORE, currency: 'USD', name: 'محل' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {} }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    expense_categories: [{ id: 'cat1', store_id: STORE, name: 'هدايا' }],
    expense_entries: [{ id: 'e1', store_id: STORE, amount: 50, category_id: 'cat1', category: { name: 'هدايا' }, created_at: now }],
    inventory_gifts: [{ id: 'g1', store_id: STORE, barcode: evil, recipient: 'x', total_cost: 50, status: 'active', expense_entry_id: 'e1', created_at: now }] },
    rpc: { revert_gift: () => ({ body: null }) } });
  let asked = '';
  page.on('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await page.goto('/expense-entry-ar.html');
  await page.click('text=إرجاع إلى المخزن');
  await expect.poll(() => asked).toContain(evil); // the barcode arrives as plain text in the confirm
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('daily cash box: a currency with markup is not drawn as HTML', async ({ page }) => {
  await install(page, { db: {
    stores: [{ id: STORE, currency: 'AED', name: 'محل' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {} }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    daily_cash_log: [{ id: 'd1', store_id: STORE, direction: 'in', amount: 5, currency: '<img src=x onerror="window.__pwned=1">', operation_type: 'بيع', created_at: new Date().toISOString() }] } });
  await page.goto('/daily-cashbox-ar.html');
  await expect(page.getByText('بيع').first()).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(await page.locator('img[src="x"]').count()).toBe(0);
});

// Customer / stock pages scan (2026-12-12): an unknown event type or status is shown as text on a phone.
test('piece history on a phone shows an unknown event type as text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await install(page, { db: {
    stores: [{ id: STORE, currency: 'USD', name: 'محل' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {} }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    pieces: [{ id: 'p1', store_id: STORE, barcode: 'GM-1', karat: 18, weight_grams: 5, status: 'available', category: 'ring' }],
    piece_movements: [{ id: 'm1', store_id: STORE, piece_id: 'p1', event_type: '<img src=x onerror="window.__pwned=1">', created_at: new Date().toISOString() }] } });
  await page.goto('/piece-edit-ar.html?id=p1');
  await expect(page.getByText('<img src=x', { exact: false }).first()).toBeVisible();
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('stock list on a phone shows an unknown piece status as text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await install(page, { db: {
    stores: [{ id: STORE, currency: 'USD', name: 'محل' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {} }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    pieces: [{ id: 'p1', store_id: STORE, barcode: 'ZZ1', karat: 18, weight_grams: 5, status: '<img src=x onerror="window.__pwned=1">', category: 'ring' }] } });
  await page.goto('/inventory-list-ar.html?q=ZZ1');
  await expect(page.getByText('ZZ1').first()).toBeVisible();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

// Admin / report pages scan (2026-12-12): an invoice number or an expense category with markup is shown as text.
test('reports page shows an invoice number and an expense category with markup as text', async ({ page }) => {
  const now = new Date().toISOString();
  await install(page, { db: {
    stores: [{ id: STORE, currency: 'USD', name: 'محل' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {} }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    invoices: [{ id: 'i1', store_id: STORE, type: 'sale', status: 'completed', payment_method: 'cash', total_amount: 115, vat_amount: 15, created_at: now,
      invoice_number: '<img src=x onerror="window.__pwned=1">' }],
    invoice_items: [], customer_debts: [],
    expense_entries: [{ id: 'e1', store_id: STORE, amount: 10, created_at: now, category: { name: '<img src=y onerror="window.__pwned2=1">' } }] } });
  await page.goto('/reports-ar.html');
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => [window.__pwned, window.__pwned2])).toEqual([undefined, undefined]);
  expect(await page.locator('img[src="x"], img[src="y"]').count()).toBe(0);
});
