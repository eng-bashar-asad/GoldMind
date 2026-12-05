// Accounting plan phase 2: month close page — the lock button waits for the checklist,
// then locks the oldest unlocked finished month.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

test('staff with close_period locks last month after ticking the checklist', async ({ page }) => {
  const now = new Date();
  const created = new Date(now.getFullYear(), now.getMonth() - 1, 3);       // store opened last month
  const lastEnd = new Date(now.getFullYear(), now.getMonth(), 0);
  let sent = null;
  await install(page, {
    db: {
      stores: [{ id: STORE, name: 'محل', currency: 'USD', created_at: created.toISOString() }],
      staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'staff', permissions: { close_period: true }, full_name: 'موظف' }],
      user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
      period_locks: []
    },
    rpc: { gm_lock_period: args => { sent = args; return { body: args.p_until }; } }
  });
  await page.goto('/fiscal-year-close-ar.html');
  await expect(page.locator('#month-select')).toHaveValue(iso(lastEnd));
  const btn = page.locator('#lock-btn');
  await expect(btn).toBeDisabled();
  const boxes = page.locator('[data-chk]');
  for (let i = 0; i < await boxes.count(); i++) await boxes.nth(i).check();
  await expect(btn).toBeEnabled();
  page.on('dialog', d => d.accept());
  await btn.click();
  await expect.poll(() => sent && sent.p_until).toBe(iso(lastEnd));
  await expect(page.locator('#years-list')).toContainText('للمالك فقط');
});

test('staff without the permission cannot open the page', async ({ page }) => {
  await install(page, { db: {
    stores: [{ id: STORE, name: 'محل', currency: 'USD', created_at: '2026-01-01T00:00:00Z' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'staff', permissions: {}, full_name: 'موظف' }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }]
  } });
  await page.goto('/fiscal-year-close-ar.html');
  await expect(page.locator('#no-access')).toBeVisible();
});
