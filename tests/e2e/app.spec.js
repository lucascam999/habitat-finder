import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

// Every test fails on any console error or uncaught page error.
// Warnings are collected so tests can assert on them.
test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  const warnings = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    if (msg.type() === 'warning') warnings.push(msg.text());
  });
  page.on('requestfailed', (req) => errors.push(`request failed: ${req.url()}`));
  // Map tiles come from outside hosts. Serve a blank tile so tests never need the network.
  await page.route(/tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  // Live scoring sources: empty answers, so tests never need the network.
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '{}' }));
  testInfo.errors_ = errors;
  testInfo.warnings_ = warnings;
});

test.afterEach(async ({}, testInfo) => {
  expect(testInfo.errors_, 'console and page errors').toEqual([]);
});

async function open(page, query = '') {
  await page.goto(`/index.html${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}

test('real data: loads clean with no data issues or warnings @site', async ({ page }, testInfo) => {
  await open(page);
  await expect(page.locator('#data-issues')).toBeHidden();
  await expect(page.locator('#tab-tonight h2')).toHaveText('Tonight');
  expect(testInfo.warnings_).toEqual([]);
});

test('tabs switch and only one shows at a time @site', async ({ page }) => {
  await open(page);
  for (const tab of ['map', 'log', 'intel', 'tonight']) {
    await page.getByRole('tab', { name: tab, exact: false }).click();
    if (tab === 'map') {
      // Map view (layout A): the sheet steps aside and spot cards float over the map.
      await expect(page.locator('#map-cards')).toBeVisible();
      await expect(page.locator('#sheet')).toBeHidden();
    } else {
      await expect(page.locator(`#tab-${tab}`)).toBeVisible();
      await expect(page.locator('main > section:visible')).toHaveCount(1);
    }
    await expect(page.locator(`[data-tab="${tab}"]`)).toHaveAttribute('aria-selected', 'true');
  }
});

test('good fixture: every spot is listed', async ({ page }) => {
  await open(page, '?data=tests/fixtures/good');
  await expect(page.locator('#data-issues')).toBeHidden();
  await expect(page.locator('[data-spot-id]')).toHaveCount(2);
});

test('broken fixture: bad records are skipped, the good one still shows', async ({ page }, testInfo) => {
  await open(page, '?data=tests/fixtures/broken');
  await expect(page.locator('[data-spot-id]')).toHaveCount(1);
  await expect(page.locator('[data-spot-id="test-gully-walk"]')).toBeVisible();
  const issues = page.locator('#data-issues');
  await expect(issues).toBeVisible();
  await issues.locator('summary').click();
  await expect(issues).toContainText('test-diurnal-night-target');
  await expect(issues).toContainText('test-bad-schema');
  await expect(issues).toContainText('test-illegal-walkin');
  expect(testInfo.warnings_.some((w) => w.includes('data issues'))).toBe(true);
});

test('corrupt fixture: an unreadable file does not blank the other tabs', async ({ page }) => {
  await open(page, '?data=tests/fixtures/corrupt');
  await expect(page.locator('#data-issues')).toContainText('data issue');
  await page.getByRole('tab', { name: 'Intel' }).click();
  await expect(page.locator('#tab-intel')).toContainText('2 of 2 species');
  for (const tab of ['map', 'tonight', 'log', 'intel']) {
    await expect(page.locator(`#tab-${tab} h2`)).toHaveCount(1);
  }
});

test('data folder parameter rejects anything but a plain relative path', async ({ page }) => {
  await open(page, '?data=https://evil.example/x');
  await expect(page.locator('#data-issues')).toBeHidden();
});

test('roadmap: opens from the header and shows every step from the data @site', async ({ page }) => {
  await open(page);
  await page.locator('#open-roadmap').click();
  await expect(page.locator('#tab-roadmap')).toBeVisible();
  await expect(page.locator('main > section:visible')).toHaveCount(1);
  const steps = page.locator('#tab-roadmap .step');
  await expect(steps).toHaveCount(7);
  await expect(steps.first().locator('.tasks li[data-status="done"]').first()).toBeVisible();
  expect(await page.locator('#tab-roadmap .tasks li').count()).toBeGreaterThan(30);
  // Count comes from the shipped data, so adding spots never breaks this test.
  const shipped = JSON.parse(readFileSync(new URL('../../data/spots.json', import.meta.url), 'utf8')).spots.length;
  const roadmap = JSON.parse(readFileSync(new URL('../../data/roadmap.json', import.meta.url), 'utf8'));
  const target = roadmap.roadmap.find((s) => s.id === 'verified-spots').progress.target;
  await expect(page.locator('[data-step="3"]')).toContainText(`${Math.min(shipped, target)} of ${target} verified`);
  await page.getByRole('tab', { name: 'Tonight' }).click();
  await expect(page.locator('#tab-roadmap')).toBeHidden();
});

test('roadmap: spot progress counts verified spots and #roadmap opens it directly', async ({ page }) => {
  await open(page, '?data=tests/fixtures/good#roadmap');
  await expect(page.locator('#tab-roadmap')).toBeVisible();
  await expect(page.locator('[data-step="2"]')).toContainText('2 of 10 verified');
});

test('an older cached page without the roadmap button still draws the app', async ({ page }) => {
  await page.route('**/index.html', async (route) => {
    const res = await route.fetch();
    const html = (await res.text())
      .replace(/<button id="open-roadmap"[^]*?<\/button>/, '')
      .replace('<section id="tab-roadmap" hidden></section>', '');
    await route.fulfill({ response: res, body: html });
  });
  await open(page);
  await expect(page.locator('#tab-tonight h2')).toHaveText('Tonight');
});
