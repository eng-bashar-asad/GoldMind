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

// بشار 2026-12-10: after the fingerprint the card faded, then its buttons flashed back for a moment (they fade their
// own visibility over 200 ms). The card must stay fully transparent while it is hidden.
test('accepted fingerprint: the card turns to atoms with no flash of its buttons', async ({ page }) => {
  // real Tailwind: the flash came from its transition-all on the buttons
  await install(page, { generic: true, realCdn: true });
  await page.goto('/login-entry-ar.html');
  await expect.poll(() => cardHidden(page), { timeout: 4000 }).toBe(false);
  const flashed = await page.evaluate(() => new Promise((res) => {
    const c = document.querySelector('[data-gm-fx-card]'), b = c.querySelector('button');
    let bad = false; const t0 = performance.now();
    dispatchEvent(new Event('gm-bio-verified'));
    (function tick() {
      const cs = getComputedStyle(c);
      if (cs.visibility === 'hidden' && getComputedStyle(b).visibility === 'visible' && +cs.opacity > 0.05) bad = true;
      performance.now() - t0 < 1200 ? requestAnimationFrame(tick) : res(bad);
    })();
  }));
  expect(flashed).toBe(false);
  expect(await cardHidden(page)).toBe(true);
});

// بشار 2026-12-11: while the account opens, the card pours into gold candlesticks like the logo's;
// an error stops them and brings the card back with its message.
test('loading: gold candles after the fingerprint, gone again on an error', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await install(page, { generic: true });
  await page.goto('/login-entry-ar.html');
  await expect.poll(() => cardHidden(page), { timeout: 4000 }).toBe(false);
  await page.evaluate(() => dispatchEvent(new Event('gm-bio-verified')));
  await expect.poll(() => page.evaluate(() => GMLoginFx.loading()), { timeout: 2000 }).toBe(true);
  await expect.poll(() => cardHidden(page), { timeout: 2000 }).toBe(true);
  await page.evaluate(() => { const e = document.querySelector('[data-bio-error]') || document.querySelector('[id$="FormError"]'); e.textContent = 'تعذّر الدخول'; e.classList.remove('hidden'); });
  await expect.poll(() => page.evaluate(() => GMLoginFx.loading()), { timeout: 2000 }).toBe(false);
  await expect.poll(() => cardHidden(page), { timeout: 4000 }).toBe(false);
  expect(errors).toEqual([]);
});

// بشار 2026-12-11: on light marble the logo sits in a gold-framed medallion on a phone, and the welcome line that
// overlapped the logo's wordmark is gone
test('light marble on a phone: logo medallion, no welcome line over the logo', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => { try { localStorage.setItem('goldmind_theme', 'beige-marble'); sessionStorage.setItem('gm_splash_seen', '1'); } catch (e) {} });
  await install(page, { generic: true });
  await page.goto('/login-entry-ar.html');
  await expect(page.locator('body')).toHaveClass(/gm-hero-medal/);
  await expect(page.locator('text=مرحباً بك في جولد مايند')).toBeHidden();
  const radius = await page.$eval('.gm-hero', (h) => getComputedStyle(h).borderTopLeftRadius);
  expect(radius).toBe('30px');
});

// بشار 2026-12-11: the candles must never make signing in slower — with them running, going into the app takes
// no longer than the gold light alone (650 ms)
test('candles never delay going into the app', async ({ page }) => {
  await install(page, { generic: true });
  await page.route('**/index-ar.html*', (r) => r.fulfill({ contentType: 'text/html', body: '<body></body>' }));
  await page.goto('/login-entry-ar.html');
  await expect.poll(() => cardHidden(page), { timeout: 4000 }).toBe(false);
  await page.evaluate(() => dispatchEvent(new Event('gm-bio-verified')));
  await expect.poll(() => page.evaluate(() => GMLoginFx.loading()), { timeout: 2000 }).toBe(true);
  await page.waitForTimeout(500);
  // timed inside the page (from the call to the page leaving), so a busy test machine doesn't count
  await Promise.all([page.waitForURL(/index-ar\.html/), page.evaluate(() => {
    const t0 = performance.now();
    addEventListener('pagehide', () => sessionStorage.setItem('gm_test_nav_ms', String(performance.now() - t0)));
    gmDissolveNavigate('index-ar.html');
  })]);
  const ms = Number(await page.evaluate(() => sessionStorage.getItem('gm_test_nav_ms')));
  expect(ms).toBeGreaterThan(0);
  expect(ms).toBeLessThan(1200); // 650 ms of light; waiting for the candles first took 1.6 s+
});
