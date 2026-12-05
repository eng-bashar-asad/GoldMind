// The landing header offers both: sign in, and create an account (company registration).
const { test, expect } = require('@playwright/test');
const { install } = require('./fake-backend');

test('landing header links to sign in and to company registration', async ({ page }) => {
  await install(page, { generic: true });
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/landing-ar.html');
  await expect(page.locator('header a', { hasText: 'تسجيل الدخول' })).toHaveAttribute('href', /login-entry-ar\.html/);
  await expect(page.locator('header a', { hasText: 'إنشاء حساب' })).toHaveAttribute('href', 'company-register-ar.html');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
