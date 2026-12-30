import { test, expect } from '@playwright/test';
import { routeFakeForecast } from './fake-forecast.js';

// What someone sees the first time they open the app.
test.use({ storageState: { cookies: [], origins: [] } });
const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, info) => {
  info.errors_ = [];
  page.on('pageerror', (e) => info.errors_.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') info.errors_.push(m.text()); });
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/portal\.spatial\.nsw\.gov\.au|environment\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' }));
  await page.route(/api\.inaturalist\.org|firestore\.googleapis\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await routeFakeForecast(page);
  await page.route(/geocoding-api\.open-meteo\.com/, (r) => r.fulfill({ json: { results: [{ name: 'Testville', admin1: 'New South Wales', country_code: 'AU', latitude: -33.75, longitude: 151.2 }] } }));
});
test.afterEach(async ({}, info) => { expect(info.errors_).toEqual([]); });

const ready = (page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true');

test('a new phone picks its own start point, which stays home the next day', async ({ page }) => {
  await page.goto('/index.html');
  await ready(page);
  const welcome = page.locator('#welcome');
  await expect(welcome).toBeVisible();
  await welcome.getByLabel('Your suburb').fill('Testville');
  await welcome.getByRole('button', { name: /Testville/ }).click();
  await expect(welcome).toHaveCount(0);
  await expect(page.locator('#place-btn .place-name')).toHaveText('Testville, 30 km');
  await page.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem('hf.mapFilter.v1'));
    localStorage.setItem('hf.mapFilter.v1', JSON.stringify({ ...kept, date: '2026-01-01' }));
  });
  await page.reload();
  await ready(page);
  await expect(page.locator('#welcome')).toHaveCount(0);
  await expect(page.locator('#place-btn .place-name')).toHaveText('Testville, 30 km');
  await page.locator('#place-btn').click();
  await expect(page.locator('[data-start="home"]')).toHaveText('Home');
});

test('set home on Me: the place picker shows only Home, GPS and recent searches', async ({ page }) => {
  await page.goto('/index.html');
  await ready(page);
  await page.locator('[data-welcome-skip]').click();
  const place = page.locator('#place-btn');
  const starts = page.locator('[data-start]:visible');
  await expect(place.locator('.place-name')).toHaveText('Sydney, 30 km');
  await place.click();
  await expect(starts).toHaveText(['My GPS']);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/picker-new.png` });
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  const card = page.locator('.me-home');
  await expect(card).toContainText('Not set');
  await card.getByRole('button', { name: 'Set home' }).click();
  await card.getByLabel('Your home suburb').fill('Testville');
  await expect(card.getByRole('button', { name: /Testville/ })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/me-search.png` });
  await card.getByRole('button', { name: /Testville/ }).click();
  await expect(card).toContainText('Testville');
  await expect(place.locator('.place-name')).toHaveText('Testville, 30 km');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/me-home.png` });
  await page.route(/geocoding-api\.open-meteo\.com/, (r) => r.fulfill({ json: { results: [{ name: 'Otherton', latitude: -33.9, longitude: 151.1 }] } }));
  await place.click();
  await page.locator('#start-panel input[type="search"]').fill('Otherton');
  await page.locator('.place-results button', { hasText: 'Otherton' }).click();
  await expect(place.locator('.place-name')).toHaveText('Otherton, 30 km');
  await place.click();
  await expect(starts).toHaveText(['Home', 'My GPS', 'Otherton']);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/picker.png` });
  await page.locator('[data-start="home"]').click();
  await expect(place.locator('.place-name')).toHaveText('Testville, 30 km');
  await card.getByRole('button', { name: 'Change' }).click();
  await card.getByRole('button', { name: 'Remove home' }).click();
  await expect(card).toContainText('Not set');
  await expect(place.locator('.place-name')).toHaveText('Sydney, 30 km');
});

test('a new phone holds nothing of anyone else', async ({ page }) => {
  await page.goto('/index.html');
  await ready(page);
  await page.locator('[data-welcome-skip]').click();
  await page.getByRole('tab', { name: 'Me' }).click();
  await expect(page.locator('.me-head')).toContainText('0 species');
  await expect(page.locator('.me-head')).toContainText('0 walks');
  await page.locator('[data-me-pane="targets"]').click();
  await expect(page.locator('#tab-me')).toContainText('No targets yet');
  await page.locator('[data-me-pane="life"]').click();
  await expect(page.locator('[data-pane="life"]')).not.toContainText('null');
  // Targets only with no targets says what to do instead of emptying the lists.
  await page.getByRole('tab', { name: 'Today' }).click();
  await page.locator('#tab-tonight .tool-fold > summary').click();
  await page.getByRole('button', { name: 'Targets only' }).click();
  await expect(page.locator('#map-note')).toContainText('No targets yet');
  await expect(page.locator('details.q-item').first()).toBeVisible();
  // A spot's own suburb line ("Newtown, 3 km") is the spot's place, not a preset home.
  const text = await page.evaluate(() => { const b = document.body.cloneNode(true); b.querySelectorAll('.q-place').forEach((n) => n.remove()); return b.innerText; });
  expect(text).not.toMatch(/Lucas|\bHome, [A-Z]/);
});

test('the question mark opens the guide and closes again', async ({ page }) => {
  await page.goto('/index.html');
  await ready(page);
  await page.locator('[data-welcome-skip]').click();
  await page.locator('#help-btn').click();
  const help = page.locator('#help');
  await expect(help).toContainText('Quick start');
  // How scoring works comes straight after the first steps, in plain words.
  await expect(help.locator('.help-part').nth(1)).toHaveAttribute('data-help', 'scoring');
  await expect(help.getByText('score out of 100 for how good')).toBeHidden();
  await help.locator('summary', { hasText: 'How does scoring work?' }).click();
  await expect(help.getByText('score out of 100 for how good')).toBeVisible();
  // The disclaimer sits with the safety advice, which starts closed.
  const risk = help.locator('[data-help="safe"]');
  await expect(risk.getByText('at your own risk')).toBeHidden();
  await risk.locator('summary').click();
  await expect(risk.getByText('at your own risk')).toBeVisible();
  await expect(risk).toContainText('Clean and dry your boots');
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);
});

test('no spot or access text names the person who made the app', async ({ request }) => {
  for (const f of ['spots', 'access']) {
    const { [f]: rows } = await (await request.get(`/data/${f}.json`)).json();
    for (const r of rows) {
      const { notes, ...shown } = r; // access notes are working notes, never drawn
      expect(JSON.stringify(shown), r.id).not.toMatch(/Lucas/);
    }
  }
});
