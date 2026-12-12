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
