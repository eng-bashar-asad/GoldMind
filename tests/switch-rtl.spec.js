// The on/off switch (عميل شركة, …): the knob stays inside the track in both states, and "on" is gold.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

test('company switch: knob inside the track, gold when on', async ({ page }) => {
  await install(page, { db: { stores: [{ id: STORE, name: 'محل', currency: 'AED' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }],
    customers: [{ id: 'c1', store_id: STORE, name: 'روميصاء', phone: '0962656771', is_company: false }] } });
  await page.goto('/customer-edit-ar.html?id=c1');
  const track = page.locator('#isCompanyToggle + .gm-switch-track');
  await expect(track).toBeVisible();
  const knob = () => track.evaluate((el) => {
    const t = el.getBoundingClientRect(), cs = getComputedStyle(el, '::before');
    const m = new DOMMatrix(cs.transform === 'none' ? undefined : cs.transform);
    const right = t.right - parseFloat(cs.right) + m.m41, left = right - parseFloat(cs.width);
    return { inside: left >= t.left - 0.5 && right <= t.right + 0.5, bg: getComputedStyle(el).backgroundColor };
  });
  expect((await knob()).inside).toBe(true);
  await track.click();
  await page.waitForTimeout(300);
  const on = await knob();
  expect(on.inside).toBe(true);
  expect(on.bg).toBe('rgb(180, 149, 90)');
  await page.locator('.gm-switch').screenshot({ path: '/tmp/switch-on.png' });
});
