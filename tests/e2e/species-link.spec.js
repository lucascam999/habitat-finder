import { test, expect } from '@playwright/test';
import { recordFailedRequests } from './request-errors.js';
import { routeFakeForecast } from './fake-forecast.js';

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  recordFailedRequests(page, errors);
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  // Live scoring sources: empty answers, so tests never need the network.
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com|api\.met\.no/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '{}' }));
  await routeFakeForecast(page);
  testInfo.errors_ = errors;
});

test.afterEach(async ({}, testInfo) => {
  expect(testInfo.errors_, 'console and page errors').toEqual([]);
});

async function openMap(page, query = '') {
  await page.goto(`/index.html${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Map' }).click();
  await expect(page.locator('#map')).toHaveAttribute('data-map-ready', 'true');
}

/** Tap a species name, check its profile opens, and come back with the button or the phone's back. */
async function thereAndBack(page, link, tab, label, phone = false) {
  const name = await link.textContent();
  await link.scrollIntoViewIfNeeded();
  const top = await page.locator('#sheet').evaluate((n) => n.scrollTop);
  await link.click();
  await expect(page.locator('#tab-intel h2').first()).toHaveText(name);
  await expect(page.locator('body')).toHaveAttribute('data-view', 'intel');
  const back = page.getByRole('button', { name: `Back to ${label}`, exact: true });
  await expect(back).toBeVisible();
  if (phone) await page.goBack(); else await back.click();
  await expect(page.locator('body')).toHaveAttribute('data-view', tab);
  await expect(link).toBeVisible();
  await expect.poll(async () => Math.abs((await page.locator('#sheet').evaluate((n) => n.scrollTop)) - top)).toBeLessThan(120);
  expect(await link.textContent()).toBe(name);
}

test('a species name on Today, Plan or a spot opens its profile, and back returns to the same place @site', async ({ page }) => {
  test.setTimeout(90000);
  await openMap(page);
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 15000 });
  await page.getByRole('tab', { name: 'Today' }).click();
  const today = page.locator('#tab-tonight');
  const row = today.locator('.q-item').first();
  await row.locator(':scope > summary').click();
  await thereAndBack(page, row.locator('.sc-name .sp-link').first(), 'tonight', 'Today');
  await expect(row.locator('.q-body')).toBeVisible();
  // The chart's own heading: closed, a tap on the name opens the chart; open, the name is a link.
  const chart = today.locator('[data-forecast-fit]');
  await expect(chart.locator('[data-wm]')).toBeHidden();
  await chart.locator(':scope > summary').click();
  await expect(chart.locator('[data-wm]')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'tonight');
  await thereAndBack(page, chart.locator(':scope > summary .sp-link'), 'tonight', 'Today', true);
  await expect(chart.locator('[data-wm]')).toBeVisible();

  await page.getByRole('tab', { name: 'Plan' }).click();
  const fit = page.locator('#tab-plan [data-forecast-fit]');
  await expect(fit).toBeVisible({ timeout: 20000 });
  await expect(fit.locator('[data-wm]')).toBeHidden();
  await fit.locator(':scope > summary b').click();
  // On the chart a tap still switches the axes; the name it then shows opens the profile.
  await fit.locator('[data-wm-species]').first().click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'plan');
  await thereAndBack(page, fit.locator('.wm-say .sp-link'), 'plan', 'Plan');
  await thereAndBack(page, page.locator('#tab-plan .plan-out .sp-link').first(), 'plan', 'Plan', true);
  // A finger on the open chart's heading closes it, never opens the animal named under it.
  await fit.locator(':scope > summary b').tap();
  await expect(fit.locator('[data-wm]')).toBeHidden();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'plan');

  await page.locator('#tab-plan .plan-spots [data-spot-id]').first().click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'spot');
  const spot = page.locator('#tab-spot');
  const id = await spot.getAttribute('data-spot');
  const title = await spot.locator('h2').first().textContent();
  await spot.getByRole('button', { name: 'Open all sections' }).click();
  // The species without a photo are behind the drop-down, which is still open on coming back.
  await expect(spot.locator('.ss-photos .why-sp .sp-sci').first()).toHaveText(/^[A-Z][a-z]+ [a-z]+/);
  await spot.locator('.ss-photos .sc-more > summary').click();
  await thereAndBack(page, spot.locator('.ss-photos .sc-more .sp-link').first(), 'spot', title);
  await expect(spot).toHaveAttribute('data-spot', id);
  await spot.locator('[data-found="zones"] > summary').click();
  const zone = spot.locator('[data-found="zones"] .sd-zone').first();
  await zone.locator(':scope > summary').click();
  await thereAndBack(page, zone.locator('.sp-link').first(), 'spot', title, true);
  // Closing the spot still goes to Plan, where it was opened, not to Intel.
  await spot.locator('.sd-back').first().click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'plan');
  await page.getByRole('tab', { name: 'Intel' }).click();
  await expect(page.locator('#tab-intel .in-row:visible').first()).toBeVisible();
});
