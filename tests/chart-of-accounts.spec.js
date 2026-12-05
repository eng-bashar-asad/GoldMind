// Accounting plan phase 3: the chart of accounts — system accounts rename only, new sub-accounts inherit the group type.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

const accounts = [
  { id: 'g5', store_id: STORE, code: '5', name: 'المصاريف', type: 'expense', parent_id: null, system_key: 'grp_expenses', is_active: true },
  { id: 'a59', store_id: STORE, code: '5900', name: 'مصاريف عامة', type: 'expense', parent_id: 'g5', system_key: 'expenses', is_active: true }
];

test('owner adds a sub-account under expenses', async ({ page }) => {
  const calls = await install(page, { db: {
    stores: [{ id: STORE, name: 'محل', gl_start_date: '2027-01-01' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    gl_accounts: accounts
  } });
  await page.goto('/chart-of-accounts-ar.html');
  await expect(page.locator('#groups')).toContainText('مصاريف عامة');
  await expect(page.locator('#gl-start')).toHaveText('2027-01-01');
  await page.getByRole('button', { name: '+ حساب جديد' }).click();
  await page.locator('[data-form] [data-code]').fill('5910');
  await page.locator('[data-form] [data-name]').fill('كهرباء');
  await page.getByRole('button', { name: 'حفظ' }).click();
  await expect.poll(() => calls.find(c => c.method === 'POST' && c.name === 'gl_accounts')).toBeTruthy();
  const body = JSON.parse(calls.find(c => c.method === 'POST' && c.name === 'gl_accounts').body);
  expect(body).toMatchObject({ code: '5910', name: 'كهرباء', type: 'expense', parent_id: 'g5' });
});

test('a duplicate account number is refused before saving', async ({ page }) => {
  const calls = await install(page, { db: {
    stores: [{ id: STORE, name: 'محل' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    gl_accounts: accounts
  } });
  await page.goto('/chart-of-accounts-ar.html');
  await page.getByRole('button', { name: '+ حساب جديد' }).click();
  await page.locator('[data-form] [data-code]').fill('5900');
  await page.locator('[data-form] [data-name]').fill('مكرر');
  await page.getByRole('button', { name: 'حفظ' }).click();
  await expect(page.locator('#page-error')).toContainText('مستخدم');
  expect(calls.some(c => c.method === 'POST' && c.name === 'gl_accounts')).toBe(false);
});
