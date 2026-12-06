// Home page: customers' birthdays (today and the next 7 days) when the company turned it on.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');
const dob = (inDays) => { const d = new Date(); d.setDate(d.getDate() + inDays); return '1990-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const db = (on) => ({
  stores: [{ id: STORE, name: 'x', currency: 'AED', birthday_alerts_enabled: on }],
  staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
  user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
  customers: [
    { id: 'c1', store_id: STORE, name: 'ريم', phone: '0501234567', date_of_birth: dob(0) },
    { id: 'c2', store_id: STORE, name: 'سامر', phone: null, date_of_birth: dob(3) },
    { id: 'c3', store_id: STORE, name: 'بعيد', phone: null, date_of_birth: dob(20) },
    { id: 'c4', store_id: STORE, name: 'بلا تاريخ', phone: null, date_of_birth: null },
  ],
});

test('birthdays today and this week are listed, with a WhatsApp greeting', async ({ page }) => {
  await install(page, { generic: true, db: db(true) });
  await page.goto('/index-ar.html');
  const box = page.locator('#bdayBox');
  await expect(box).not.toHaveClass(/\bhidden\b/);
  await expect(box.locator('summary')).toContainText('1 اليوم · 1 هذا الأسبوع');
  await expect(box.locator('details')).toHaveAttribute('open', '');
  const text = await box.textContent();
  expect(text).toContain('ريم'); expect(text).toContain('سامر'); expect(text).toContain('بعد 3 أيام');
  expect(text).not.toContain('بعيد'); expect(text).not.toContain('بلا تاريخ');
  await expect(box.locator('a', { hasText: 'ريم' })).toHaveAttribute('href', 'customer-edit-ar.html?id=c1');
  await expect(box.locator('a[aria-label="تهنئة عبر واتساب"]')).toHaveCount(1);
});

test('no birthday card when the company has it off', async ({ page }) => {
  await install(page, { generic: true, db: db(false) });
  await page.goto('/index-ar.html');
  await page.waitForTimeout(800);
  await expect(page.locator('#bdayBox')).toHaveClass(/\bhidden\b/);
});

test('company settings turn the birthday alert on and save it', async ({ page }) => {
  const calls = await install(page, { db: {
    stores: [{ id: STORE, name: 'محل', currency: 'AED', birthday_alerts_enabled: false }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {} }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
  }, rpc: { is_org_owner: () => ({ body: true }), get_branch_count: () => ({ body: 1 }) } });
  await page.goto('/company-settings-ar.html');
  const box = page.locator('#birthday-alerts');
  await expect(box).not.toBeChecked();
  await box.evaluate(el => { el.closest('details').open = true; });
  await box.check();
  await page.locator('#save-btn').click();
  await expect.poll(() => calls.find(c => c.method === 'PATCH' && c.name === 'stores')).toBeTruthy();
  expect(JSON.parse(calls.find(c => c.method === 'PATCH' && c.name === 'stores').body).birthday_alerts_enabled).toBe(true);
});
