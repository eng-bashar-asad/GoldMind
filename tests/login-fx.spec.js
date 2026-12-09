// Sign-in motion (gm-login-fx.js, بشار 2026-12-09): the card builds itself, swaps steps, glitches on a wrong
// password and dresses the fingerprint buttons — and none of it may get in the way of signing in.
const { test, expect } = require('@playwright/test');
const { install } = require('./fake-backend');

const cardHidden = (page) => page.$eval('[data-gm-fx-card]', (c) => getComputedStyle(c).visibility === 'hidden');

test('card builds, swaps steps and glitches on a wrong password', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await install(page, { generic: true });
  await page.goto('/login-entry-ar.html');
  await expect.poll(() => cardHidden(page), { timeout: 4000 }).toBe(false);
  await expect(page.locator('canvas[aria-hidden="true"]')).toHaveCount(1);

  await page.click('text=دخول باسم المستخدم وكلمة السر');
  await expect(page.locator('#step-quick')).not.toHaveClass(/\bhidden\b/);
  await expect.poll(() => cardHidden(page), { timeout: 4000 }).toBe(false);

  await page.route(/\/auth\/v1\/token/, (r) => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid login credentials' }) }));
  await page.fill('#quickIdentifier', 'nobody@example.com');
  await page.fill('#quickPassword', 'wrong-password');
  await page.click('#quickSubmitBtn');
  await expect(page.locator('#quickFormError')).not.toHaveClass(/\bhidden\b/);
  await page.waitForSelector('.gmfx-sweep', { state: 'attached', timeout: 3000 });
  expect(errors).toEqual([]);
});

test('fingerprint buttons get the gold fingerprint', async ({ page }) => {
  await install(page, { generic: true });
  await page.goto('/login-entry-ar.html');
  await page.evaluate(() => {
    const b = document.createElement('button');
    b.innerHTML = '<span class="material-symbols-outlined">fingerprint</span><span>دخول بالبصمة</span>';
    document.querySelector('[data-bio-accounts]').appendChild(b);
  });
  const btn = page.locator('[data-bio-accounts] button');
  await expect(btn).toHaveClass(/gmfx-bio/);
  await expect(btn.locator('.gmfx-fp svg')).toHaveCount(1);
  await btn.click();
  await expect(btn).toHaveClass(/gmfx-busy/);
});

test('reduce motion: the card shows at once, no effects layer', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await install(page, { generic: true });
  await page.goto('/login-entry-ar.html');
  expect(await cardHidden(page)).toBe(false);
  await expect(page.locator('canvas[aria-hidden="true"]')).toHaveCount(0);
  await page.click('text=دخول باسم المستخدم وكلمة السر');
  await expect(page.locator('#step-quick')).not.toHaveClass(/\bhidden\b/);
});
