import { test, expect } from '@playwright/test';
import { recordFailedRequests } from './request-errors.js';

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  recordFailedRequests(page, errors);
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/api\.open-meteo\.com|api\.met\.no|raw\.githubusercontent\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '{}' }));
  testInfo.errors_ = errors;
});
test.afterEach(async ({}, testInfo) => { expect(testInfo.errors_, 'console and page errors').toEqual([]); });

async function open(page, at = '') {
  await page.goto(`/index.html${at}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}
const tab = (page) => page.locator('#tab-explore');

test('explore: photos, calendar and the state buttons show the same regions @site', async ({ page }) => {
  await open(page);
  await page.click('[data-tab="explore"]');
  const cards = tab(page).locator('.ex-card');
  await expect(cards.first()).toBeVisible();
  const n = await cards.count();
  expect(n).toBeGreaterThan(3);
  // The photo is really there, and says whose it is.
  await expect.poll(() => cards.first().locator('img').evaluate((i) => i.naturalWidth)).toBeGreaterThan(300);
  await expect(cards.first().locator('.ex-credit')).toContainText('CC');
  await tab(page).getByRole('button', { name: 'Calendar' }).click();
  await expect(tab(page).locator('.ex-row')).toHaveCount(n);
  await expect(tab(page).locator('.ex-row').first().locator('.ex-strip i')).toHaveCount(12);
  await tab(page).locator('[data-place="NSW"]').click();
  await expect(tab(page).locator('[data-place="NSW"]')).toHaveAttribute('aria-pressed', 'true');
  // Each state shows only some of the regions, and together they make the whole list.
  const places = (await tab(page).locator('[data-place]').evaluateAll((all) => all.map((x) => x.dataset.place))).filter((p) => p !== 'All');
  expect(places).toEqual(expect.arrayContaining(['ACT', 'NSW']));
  const seen = [];
  for (const place of places) {
    await tab(page).locator(`[data-place="${place}"]`).click();
    await expect(tab(page).locator(`[data-place="${place}"]`)).toHaveAttribute('aria-pressed', 'true');
    const some = await tab(page).locator('.ex-row').count();
    expect(some).toBeGreaterThan(0);
    expect(some).toBeLessThan(n);
    seen.push(some);
  }
  expect(seen.reduce((a, b) => a + b, 0)).toBe(n);
  // Nothing pushes the page wider than the phone.
  expect(await page.evaluate(() => document.getElementById('sheet').scrollWidth <= innerWidth)).toBe(true);
});

test('explore: sorting by most species', async ({ page }) => {
  await open(page);
  await page.click('[data-tab="explore"]');
  await tab(page).getByLabel('Sort regions').selectOption('species');
  const counts = (await tab(page).locator('.ex-nums b').allTextContents()).map(parseFloat);
  expect(counts).toEqual([...counts].sort((a, b) => b - a));
});

test('explore: a region opens its walks and comes back to where you were', async ({ page }) => {
  await open(page);
  await page.click('[data-tab="explore"]');
  const card = tab(page).locator('.ex-card').nth(4);
  await card.scrollIntoViewIfNeeded();
  const id = await card.getAttribute('data-region');
  const name = await card.locator('b').first().textContent();
  await card.click();
  await expect(tab(page).locator('h2')).toHaveText(name);
  await expect(tab(page).locator('.ex-map path').first()).toBeAttached();
  const spot = tab(page).locator('.ex-spot').first();
  const spotId = await spot.getAttribute('data-explore-spot');
  await spot.click();
  await expect(page.locator('#tab-spot')).toHaveAttribute('data-spot', spotId);
  // The phone's back button: spot, region, list.
  await page.goBack();
  await expect(tab(page).locator('h2')).toHaveText(name);
  await expect(page.locator('body')).toHaveAttribute('data-view', 'explore');
  await page.goBack();
  await expect(tab(page).locator('h2')).toHaveText('Explore');
  await expect(tab(page).locator(`[data-region="${id}"]`)).toBeInViewport();
});

test('explore: a species opens in Intel, and a refresh keeps the region open', async ({ page }, testInfo) => {
  await open(page, '#region=myall-port-stephens');
  await expect(tab(page).locator('h2')).toHaveText('Myall Lakes and Port Stephens');
  // Refreshing cancels whatever is still loading, which the browser reports as aborted requests.
  // Only those, and only while leaving, are dropped (the same as refresh.spec.js).
  const before = testInfo.errors_.length;
  await page.reload();
  testInfo.errors_.push(...testInfo.errors_.splice(before).filter((e) => !e.endsWith('(net::ERR_ABORTED)')));
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(tab(page).locator('h2')).toHaveText('Myall Lakes and Port Stephens');
  await tab(page).locator('[data-explore-back]').click();
  await expect(tab(page).locator('h2')).toHaveText('Explore');
  await tab(page).locator('[data-region="myall-port-stephens"]').click();
  await tab(page).locator('[data-species="southern-death-adder"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'intel');
  await expect(page.locator('#tab-intel')).toContainText('Death Adder');
  expect(new URL(page.url()).hash).not.toContain('region');
});
