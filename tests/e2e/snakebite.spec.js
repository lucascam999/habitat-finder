// Snakebite help. The call links are only ever looked at: nothing here may tap one.
import { test, expect } from '@playwright/test';
import { pickWhere } from './pick-where.js';
import { fakeForecastBody } from './fake-forecast.js';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const HERE = { latitude: -33.7193, longitude: 151.1501, accuracy: 6 };
const ready = (page) => expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
const button = (page) => page.locator('#snakebite-btn');
const help = (page) => page.locator('#snakebite');

async function mock(context) {
  await context.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const BACKUP = { projectId: '', apiKey: '' };" }));
  await context.route(/inaturalist-open-data|tile\.openstreetmap\.org|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await context.route(/api\.inaturalist\.org/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await context.route(/api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', body: fakeForecastBody(r.request().url()) }));
}

test.describe('with signal', () => {
  let errors;
  test.beforeEach(async ({ page, context }) => {
    errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
    await mock(context);
  });
  test.afterEach(() => { expect(errors).toEqual([]); });

  test('one tap on the map: call, position, nearest walk and every step', async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(HERE);
    await page.goto('/index.html');
    await ready(page);
    await page.getByRole('tab', { name: 'Map' }).click();
    await button(page).click();
    await expect(help(page).locator('[data-call="000"]')).toHaveAttribute('href', 'tel:000');
    await expect(help(page).locator('[data-call="000"]')).toBeInViewport();
    await expect(help(page).locator('[data-call="112"]')).toHaveAttribute('href', 'tel:112');
    await expect(help(page).locator('[data-lat]')).toHaveText('-33.71930');
    await expect(help(page).locator('[data-lng]')).toHaveText('151.15010');
    await expect(help(page).locator('[data-lat]')).toBeInViewport();
    await expect(help(page).locator('[data-good]')).toContainText('Good to about 6 m');
    await expect(help(page).locator('[data-near]')).toContainText('Darri Track');
    await expect(help(page).locator('[data-near]')).toContainText('NSW');
    await expect(help(page).locator('.sb-steps li')).toHaveCount(8);
    await help(page).locator('[data-stuck]').click();
    await expect(help(page).locator('[data-no-signal] h3')).toBeInViewport();
    // It follows the phone while it is open.
    await context.setGeolocation({ ...HERE, latitude: -33.72, accuracy: 5 });
    await expect(help(page).locator('[data-lat]')).toHaveText('-33.72000');
    expect(await help(page).evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(help(page)).toHaveCount(0);
  });

  test('the phone asks for location only after a tap, and a no still leaves the call and the steps', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.permissions.query = async () => ({ state: 'prompt' });
      navigator.geolocation.watchPosition = (ok, no) => { window.asked = true; setTimeout(() => no({ code: 1 })); return 1; };
    });
    await page.goto('/index.html');
    await ready(page);
    await page.getByRole('tab', { name: 'Map' }).click();
    await button(page).click();
    await expect(help(page).locator('[data-locate]')).toBeVisible();
    expect(await page.evaluate(() => window.asked)).toBeUndefined();
    await help(page).locator('[data-locate]').click();
    await expect(help(page).locator('[data-good]')).toContainText('Location is blocked');
    await expect(help(page).locator('[data-call="000"]')).toBeVisible();
  });

  test('it is on a spot page, a walk, the ? page and a snake, and not on other tabs', async ({ page, context }) => {
    test.setTimeout(60000);
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(HERE);
    await page.goto('/index.html#spot=darri-track');
    await ready(page);
    await expect(page.locator('body')).toHaveAttribute('data-view', 'spot');
    await button(page).click();
    await help(page).getByRole('button', { name: 'Close snakebite help' }).click();
    await page.goto('/index.html#species=southern-death-adder');
    await page.reload();
    await ready(page);
    await expect(button(page)).toBeHidden();
    await page.locator('.in-venom-aid [data-snakebite]').click();
    await expect(help(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Today' }).click();
    await expect(button(page)).toBeHidden();
    await page.locator('#help-btn').click();
    await page.locator('#help [data-help="safe"] summary').click();
    await page.locator('#help [data-snakebite]').click();
    await expect(page.locator('#help')).toHaveCount(0);
    await expect(help(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Me' }).click();
    await page.locator('[data-me-pane="walks"]').click();
    await pickWhere(page, 'darri-track');
    await page.getByRole('button', { name: 'Start walk' }).click();
    await expect(page.locator('#wk-gps')).toContainText('good to 6 m');
    await button(page).click();
    await expect(help(page).locator('[data-lat]')).toHaveText('-33.71930');
    await help(page).getByRole('button', { name: 'Close snakebite help' }).click();
    // The walk is still going underneath.
    await expect(page.locator('.wk-panel')).toBeVisible();
    await expect(page.locator('#wk-gps')).toContainText('good to 6 m');
  });

  test('it opens while the spots are still loading', async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(HERE);
    await context.route(/data\/spot-index\.json/, () => {}); // never answers
    await page.goto('/index.html');
    await button(page).click();
    await expect(help(page).locator('[data-lat]')).toHaveText('-33.71930');
    await expect(page.locator('body')).not.toHaveAttribute('data-ready', 'true');
  });
});

test.describe('no signal', () => {
  test.use({ serviceWorkers: 'allow' });
  test('it opens with everything on it after the app was opened once', async ({ page, context }) => {
    test.setTimeout(90000);
    await mock(context);
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(HERE);
    await page.goto('/index.html?data=tests/fixtures/good');
    await ready(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.evaluate(() => window.__hfOffline.saveNow());
    await context.setOffline(true);
    await page.reload();
    await ready(page);
    await page.getByRole('tab', { name: 'Map' }).click();
    await button(page).click();
    await expect(help(page).locator('[data-call="000"]')).toBeVisible();
    await expect(help(page).locator('[data-lat]')).toHaveText('-33.71930');
    await expect(help(page).locator('.sb-steps li')).toHaveCount(8);
  });
});
