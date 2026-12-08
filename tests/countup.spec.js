// Headline numbers count up to their value; tables and small text never move; the final text is exact.
const { test, expect } = require('@playwright/test');
const { install, STORE, USER, STAFF } = require('./fake-backend');

test('a big number runs up to its exact value; a table cell does not move', async ({ page }) => {
  // the effect is off in automated browsers (tests read exact values), so this test turns that off
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  await install(page, { db: { stores: [{ id: STORE, name: 'محل', currency: 'AED' }],
    staff: [{ id: STAFF, user_id: USER, store_id: STORE, role: 'owner', permissions: {}, full_name: 'بشار' }],
    user_profiles: [{ id: USER, privacy_accepted_at: '2026-01-01' }] } });
  await page.goto('/daily-cashbox-range-ar.html');
  await page.waitForFunction(() => window.__gmCountUp === true);
  // watch #big every frame while the page adds the numbers
  await page.evaluate(() => {
    window.__seen = [];
    const d = document.createElement('div');
    d.innerHTML = '<b id="big" style="font-size:24px;display:block">1,630.00</b><b id="day" style="font-size:24px">30</b>'
      + '<table><tr><td id="cell" style="font-size:24px">5,000.00</td></tr></table><span id="small" style="font-size:12px">700.00</span>';
    document.body.prepend(d);
    const t0 = performance.now();
    requestAnimationFrame(function tick() { const b = document.getElementById('big'); if (b) window.__seen.push(b.textContent);
      if (performance.now() - t0 < 8000 && !(window.__seen.some((x) => x !== '1,630.00') && b && b.textContent === '1,630.00')) requestAnimationFrame(tick); });
  });
  await page.waitForFunction(() => window.__seen.some((x) => x !== '1,630.00') && window.__seen[window.__seen.length - 1] === '1,630.00', null, { timeout: 8000 });
  const seen = await page.evaluate(() => window.__seen);
  expect(seen.some((t) => t !== '1,630.00')).toBe(true);       // it ran
  expect(seen[0]).not.toBe('1,630.00');                        // the first painted frame is not the final number (no flash)
  expect(seen[seen.length - 1]).toBe('1,630.00');               // and ended exact
  expect(await page.locator('#cell').textContent()).toBe('5,000.00');
  expect(await page.locator('#small').textContent()).toBe('700.00');
  expect(await page.locator('#day').textContent()).toBe('30');
  // a new value runs from the old one and still ends exact
  await page.evaluate(() => { document.getElementById('big').textContent = '− 1,195.50'; });
  await expect(page.locator('#big')).toHaveText('− 1,195.50', { timeout: 3000 });
});
