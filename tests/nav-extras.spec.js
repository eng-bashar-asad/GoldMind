// Side menu extras (Bashar 2026-11-02): light/dark choice at the top, favourites, Ctrl+K search.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');
const db = { stores: [{ id: STORE, name: 'محل' }], staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }], user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
  customers: [{ id: 'c1', store_id: STORE, name: 'تامر الحسن', phone: '050' }], traders: [], pieces: [{ id: 'p1', store_id: STORE, barcode: '000412', status: 'available', weight_grams: 5 }] };

test('menu look: dark by default on a phone, light chosen from the top and kept', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await install(page, { db });
  await page.goto('/inventory-list-ar.html');
  await expect(page.locator('#gmNav')).not.toHaveClass(/gn-light/);
  await page.evaluate(() => openNavDrawer());
  await page.click('#gmNav .gn-style button[data-st="light"]');
  await expect(page.locator('#gmNav')).toHaveClass(/gn-light/);
  await page.reload();
  await expect(page.locator('#gmNav')).toHaveClass(/gn-light/);
});

test('menu look: light glass by default on a computer', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await install(page, { db });
  await page.goto('/inventory-list-ar.html');
  await expect(page.locator('#gmNav')).toHaveClass(/gn-light/);
  await expect(page.locator('#gmNav .gn-style button[data-st="light"]')).toHaveAttribute('aria-checked', 'true');
});

test('menu: «المخزن» pinned on top, no favourites or glass switch; Ctrl+K finds pages, customers and a barcode', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await install(page, { db });
  await page.goto('/inventory-list-ar.html');
  const pinned = page.locator('#gmNav .gn-favlist a.gn-a');
  await expect(pinned).toHaveCount(1);
  await expect(pinned).toHaveAttribute('href', 'inventory-list-ar.html');
  await expect(page.locator('#gmNav .gn-star, #gmNav .gn-favedit, #gmNav .gn-pages')).toHaveCount(0);

  await page.keyboard.press('Control+k');
  const pal = page.locator('.gm-pal-ov');
  await expect(pal).toHaveClass(/open/);
  await expect(page.locator('.gm-pal-in input')).toBeFocused();
  await page.keyboard.type('الجرد');
  await expect(pal.locator('.gm-pal-row').first()).toContainText('الجرد');
  await page.fill('.gm-pal-in input', 'تامر');
  await expect(pal).toContainText('تامر الحسن');
  await page.fill('.gm-pal-in input', '000412');
  await expect(pal.locator('a[href="piece-edit-ar.html?id=p1"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(pal).not.toHaveClass(/open/);
});

test('glass pages: on by default with the emblem background', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await install(page, { db });
  await page.goto('/inventory-list-ar.html');
  await expect(page.locator('html')).toHaveClass(/gm-glass/);
  await expect(page.locator('#gmGlassBg svg').first()).toBeAttached();
});

test('test browsers: glass colours stay, blur and motion are off', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await install(page, { db });
  await page.goto('/inventory-list-ar.html');
  await expect(page.locator('html')).toHaveClass(/gm-glass/);
  await expect(page.locator('html')).toHaveClass(/gm-noblur/);
  await expect(page.locator('html')).not.toHaveClass(/gm-anim/);
});

// Login screens are drawn for a dark background (white text): glass pages leave them as designed (Bashar 2026-11-02)
test('login page stays out of glass pages', async ({ page }) => {
  await page.goto('/login-entry-ar.html');
  await page.waitForFunction(() => !!document.querySelector('script[src*="gm-nav.js"]'));
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => document.documentElement.classList.contains('gm-glass'))).toBe(false);
});

// The entrance motion must not leave a transform behind: it would make the animated block the frame of
// fixed pop-ups inside it (the daily box edit sheet opened at the bottom of the page) — Bashar 2026-11-02
test('entrance motion leaves no transform on page blocks', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false })); // motion on
  await install(page, { generic: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/daily-cashbox-ar.html');
  await expect(page.locator('#page-content')).not.toHaveClass(/\bhidden\b/);
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('page-content')).transform)).toBe('none');
});
