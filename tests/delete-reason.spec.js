// Accounting plan phase 1: deleting a money/stock record asks for a reason and sends it to the server.
const { test, expect } = require('@playwright/test');
const { install } = require('./fake-backend');

test('a delete carries the typed reason as x-gm-reason (base64 UTF-8)', async ({ page }) => {
  const calls = await install(page, { generic: true, reason: 'إدخال مكرر' });
  await page.goto('/audit-log-ar.html');
  await page.evaluate(() => goldmindClient.from('trader_movements').delete().eq('id', 'x'));
  const del = calls.find(c => c.method === 'DELETE' && c.name === 'trader_movements');
  expect(Buffer.from(del.reason, 'base64').toString('utf8')).toBe('إدخال مكرر');
});

test('cancelling the reason dialog sends nothing', async ({ page }) => {
  const calls = await install(page, { generic: true, reason: null });
  await page.goto('/audit-log-ar.html');
  const done = page.evaluate(() => goldmindClient.from('pieces').delete().eq('id', 'x').then(r => r.error && r.error.message));
  await page.locator('[data-gm-reason] [data-no]').click();
  expect(await done).toContain('سبب');
  expect(calls.some(c => c.method === 'DELETE')).toBe(false);
});

test('deleting an unrelated table does not ask', async ({ page }) => {
  const calls = await install(page, { generic: true, reason: null });
  await page.goto('/audit-log-ar.html');
  await page.evaluate(() => goldmindClient.from('inventory_count_scans').delete().eq('id', 'x'));
  expect(calls.some(c => c.method === 'DELETE' && c.name === 'inventory_count_scans' && !c.reason)).toBe(true);
});
