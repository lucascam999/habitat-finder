import { gunzipSync } from 'node:zlib';
import { test, expect } from '@playwright/test';
import { recordFailedRequests } from './request-errors.js';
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
    // Playwright's own notice that it blocked the offline service worker (playwright.config.js).
    if (msg.type() === 'warning' && !/Service Worker registration blocked by Playwright/.test(msg.text())) warnings.push(msg.text());
  });
  recordFailedRequests(page, errors);
  // Map tiles come from outside hosts. Serve a blank tile so tests never need the network.
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  // Live scoring sources: empty answers, so tests never need the network.
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (route) =>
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
  await expect(page.locator('#tab-tonight h2')).toHaveText('Today');
  expect(testInfo.warnings_).toEqual([]);
});

test('tabs switch and only one shows at a time @site', async ({ page }) => {
  await open(page);
  for (const tab of ['map', 'me', 'intel', 'tonight']) {
    await page.getByRole('tab', { name: tab === 'tonight' ? 'today' : tab, exact: false }).click();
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
  await page.getByRole('tab', { name: 'Today' }).click();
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

test('an older cached page without the roadmap button still draws the app', async ({ page }) => {
  await page.route('**/index.html', async (route) => {
    const res = await route.fetch();
    const html = (await res.text())
      .replace(/<button id="open-roadmap"[^]*?<\/button>/, '')
      .replace('<section id="tab-roadmap" hidden></section>', '');
    await route.fulfill({ response: res, body: html });
  });
  await open(page);
  await expect(page.locator('#tab-tonight h2')).toHaveText('Today');
});

test('installable: manifest, icons and logo load, roadmap is gone @site', async ({ page, request }) => {
  await open(page);
  await expect(page.locator('.topbar .logo')).toBeVisible();
  await expect(page.locator('#open-roadmap')).toHaveCount(0);
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = await (await request.get(new URL(href, page.url()).href)).json();
  expect(manifest.display).toBe('standalone');
  for (const icon of manifest.icons) {
    const res = await request.get(new URL(icon.src, new URL(href, page.url())).href);
    expect(res.ok(), icon.src).toBe(true);
  }
  const touch = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
  expect((await request.get(new URL(touch, page.url()).href)).ok()).toBe(true);
});

test('theme follows the phone, live, and a choice in Me sticks', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hf.inatUser.v1', 'lucascameron'));
  await page.emulateMedia({ colorScheme: 'light' });
  await open(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'light');
  const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
  // The map repaints its canvas shapes too.
  await expect(page.locator('#map')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(lightBg);
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('.me-editbtn').click();
  await page.locator('[data-theme-choice="light"]').click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('.me-editbtn').click();
  await page.locator('[data-theme-choice="auto"]').click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
});

test('the copy of the page a phone keeps asks for files by the names this site has @site', async ({ request }) => {
  const list = await request.get('/packs/index.json');
  test.skip(!list.ok(), 'only a built site has downloads');
  const bytes = await (await request.get(`/packs/${(await list.json()).app.find((p) => p.id === 'app').hash}.bin`)).body();
  let at = 4 + bytes.readUInt32LE(0);
  let kept = null;
  for (const [path, , size] of JSON.parse(bytes.subarray(4, at).toString())) {
    if (path === 'index.html') kept = gunzipSync(bytes.subarray(at, at + size)).toString();
    at += size;
  }
  // It once missed the note that small files are zipped: no walk newer than the phone's download had its line.
  const tag = (html) => /<html[^>]*>/.exec(html)[0];
  expect(tag(kept)).toBe(tag(await (await request.get('/index.html')).text()));
  expect(tag(kept)).toContain('data-packed="gz"');
});
