// Long lists stay short until asked for, the walk screen's main button is easy to
// hit, and back closes what is on top. Escape stands in for the phone's back button.
import { test, expect } from '@playwright/test';
import { routeFakeForecast } from './fake-forecast.js';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, info) => {
  info.errors_ = [];
  page.on('pageerror', (e) => info.errors_.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') info.errors_.push(m.text()); });
  await page.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const BACKUP = { projectId: '', apiKey: '' };" }));
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/portal\.spatial\.nsw\.gov\.au|environment\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' }));
  await page.route(/api\.inaturalist\.org|raw\.githubusercontent\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await routeFakeForecast(page);
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
});
test.afterEach(async ({}, info) => { expect(info.errors_).toEqual([]); });

test('a common species and a big region list a few spots, with the rest one tap away', async ({ page }) => {
  await page.getByRole('tab', { name: 'Intel' }).click();
  await page.locator('#tab-intel .in-search').fill('Diamond Python');
  await page.locator('#tab-intel .in-row[data-species-id="diamond-python"]').first().click();
  await page.locator('[data-intel-pane="find"]').click();
  const near = page.locator('#tab-intel .in-spots:visible li');
  await expect(near).toHaveCount(8);
  await page.locator('.in-rest summary', { hasText: 'further away' }).click();
  expect(await near.count()).toBeGreaterThan(20);

  await page.goto('/index.html#region=blue-mountains');
  await page.reload();
  const region = page.locator('#tab-explore');
  await expect(region.locator('.ex-spots').first()).toBeVisible();
  const walks = region.locator('.ex-spot:visible');
  const before = await walks.count();
  await region.locator('summary', { hasText: 'more walks' }).click();
  expect(await walks.count()).toBeGreaterThan(before + 20);
});

test('Log a find is as wide as the row under it', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.7193, longitude: 151.1501, accuracy: 6 });
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('[data-me-pane="walks"]').click();
  await expect(page.locator('#tab-log')).toContainText('Nearest trail');
  await page.getByRole('button', { name: 'Start walk' }).click();
  const width = async (s) => (await page.locator(s).boundingBox()).width;
  await expect(page.locator('[data-wk-find]')).toBeVisible();
  expect(Math.abs(await width('[data-wk-find]') - await width('.wk-row'))).toBeLessThan(2);
});

test('back closes a panel, then the live walk screen, and warns before leaving a walk', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.7193, longitude: 151.1501, accuracy: 6 });
  await page.locator('#layers-btn').click();
  await expect(page.locator('#layers-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#layers-panel')).toBeHidden();
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('[data-me-pane="walks"]').click();
  await expect(page.locator('#tab-log')).toContainText('Nearest trail');
  await page.getByRole('button', { name: 'Start walk' }).click();
  await page.locator('[data-wk-find]').click();
  await expect(page.locator('[data-wk-done]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-wk-find]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.wk-panel')).toHaveCount(0);
  await expect(page.locator('[data-open-live]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#map-note')).toContainText('still recording');
});

test('touching a slider or anything else shows no coloured box, and the keyboard ring stays', async ({ page }) => {
  // The browser's own tap highlight: a blue box on Android, a grey one on iPhone.
  const boxed = () => page.evaluate(() => [...document.querySelectorAll('body *')]
    .filter((e) => getComputedStyle(e).webkitTapHighlightColor !== 'rgba(0, 0, 0, 0)')
    .map((e) => `${e.tagName}.${e.getAttribute('class')}`));
  for (const name of ['Today', 'Plan', 'Explore', 'Me', 'Intel', 'Map']) {
    await page.getByRole('tab', { name, exact: true }).click();
    expect(await boxed(), name).toEqual([]);
  }
  await page.locator('#place-btn').click();
  const slider = page.locator('#radius-slide');
  await expect(slider).toBeVisible();
  expect(await boxed(), 'start panel').toEqual([]);
  await slider.tap();
  await expect(slider).toHaveCSS('outline-style', 'none');
  await page.locator('#radius-type').focus();
  await page.keyboard.press('Tab');
  await expect(slider).toBeFocused();
  await expect(slider).toHaveCSS('outline-style', 'solid');
});
