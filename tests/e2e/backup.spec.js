import { test, expect } from '@playwright/test';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const WALK = { id: '2030-01-02-test', date: '2030-01-02', spotId: 'test', hours: 2, method: 'walk', found: [], targets: [], modelVersion: 'none', weatherNote: 'made up' };

test.beforeEach(async ({ page }, info) => {
  info.errors_ = [];
  page.on('pageerror', (e) => info.errors_.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') info.errors_.push(m.text()); });
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/portal\.spatial\.nsw\.gov\.au|environment\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' }));
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
});
test.afterEach(async ({}, info) => { expect(info.errors_).toEqual([]); });

const config = (page, body) => page.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: `export const BACKUP = ${JSON.stringify(body)};` }));
async function openMe(page) {
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
}

test('no database set up: the app shows no backup', async ({ page }) => {
  await config(page, { projectId: '', apiKey: '' });
  await openMe(page);
  await page.locator('.me-editbtn').click();
  await expect(page.getByLabel('Settings', { exact: true })).toBeVisible();
  await expect(page.locator('[data-backup]')).toHaveCount(0);
});
