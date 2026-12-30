// The top of Today: Filter at the end of the Day and Night row, and a rating that says when it is not advised (Lucas, 30 Dec 2026).
import { test, expect } from '@playwright/test';
import { atHour, fakeForecastBody } from './fake-forecast.js';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

/** The usual made-up forecast, with gusts of 57 km/h in these hours of every day. */
const gusty = (url, hours) => {
  const body = JSON.parse(fakeForecastBody(url));
  const utc = new URL(url).searchParams.get('timezone') === 'GMT';
  for (const f of [body].flat()) f.hourly.wind_gusts_10m = f.hourly.time.map((t) => (hours.includes((Number(t.slice(11, 13)) + (utc ? 11 : 0)) % 24) ? 57 : 20));
  return JSON.stringify(body);
};

async function openToday(page, hours) {
  await page.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const BACKUP = { projectId: '', apiKey: '' };" }));
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/portal\.spatial\.nsw\.gov\.au|environment\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' }));
  await page.route(/api\.inaturalist\.org|raw\.githubusercontent\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.route(/api\.open-meteo\.com\/v1\/forecast/, (r) => r.fulfill({ contentType: 'application/json', body: gusty(r.request().url(), hours) }));
  await atHour(page, 16);
  await page.goto('/index.html');
  await expect(page.locator('#map')).toHaveAttribute('data-ranking', 'tonight', { timeout: 30000 });
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(page.locator('#tab-tonight [data-best-times]')).toBeVisible();
}

let errors;
test.beforeEach(({ page }) => {
  test.setTimeout(60000);
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
});
test.afterEach(() => { expect(errors).toEqual([]); });

for (const [name, size] of [['a phone', null], ['a laptop', { width: 1440, height: 680 }]]) test(`Filter sits beside Day and Night, opens under the animals and works the list, on ${name}`, async ({ page }) => {
  if (size) await page.setViewportSize(size);
  await openToday(page, []);
  const tab = page.locator('#tab-tonight');
  const fold = tab.locator('.tool-fold');
  for (const when of ['day', 'night']) {
    await tab.locator(`[data-when="${when}"]`).click();
    await expect(tab.locator('.nv-top')).toHaveAttribute('data-part', when);
    const [day, button, frogs] = await Promise.all(['.day-night', '.tool-fold > summary', '[data-pick="frogs"]'].map((s) => tab.locator(s).boundingBox()));
    expect(Math.abs(button.y + button.height / 2 - day.y - day.height / 2), when).toBeLessThan(4);
    expect(button.x, when).toBeGreaterThan(day.x + day.width);
    expect(button.y + button.height, when).toBeLessThanOrEqual(frogs.y);
  }
  await fold.locator('summary').click();
  const [frogs, tools, card] = await Promise.all(['[data-pick="frogs"]', '.q-tools', '[data-night-verdict]'].map((s) => tab.locator(s).boundingBox()));
  expect(tools.y).toBeGreaterThanOrEqual(frogs.y + frogs.height);
  expect(tools.y + tools.height).toBeLessThanOrEqual(card.y);
  const sort = fold.getByLabel('Sort spots by');
  await expect(sort).toBeVisible();
  await sort.selectOption('distance');
  await expect(fold.locator('summary')).toHaveText('Filter (1 on)');
  await expect(sort).toBeVisible(); // still open after the list is drawn again
  const kms = (await tab.locator('details.q-item .q-km').allTextContents()).map(parseFloat);
  expect(kms.length).toBeGreaterThan(1);
  expect(kms).toEqual([...kms].sort((a, b) => a - b));
});

test('a phone gets the best three, then a button for the rest, with the charts under the list', async ({ page }) => {
  await openToday(page, []);
  const tab = page.locator('#tab-tonight');
  const cards = tab.locator('.q-body-list > .spot-list > li');
  const all = await cards.count();
  expect(all).toBeGreaterThan(4);
  await expect(cards.filter({ visible: true })).toHaveCount(3);
  const y = async (s) => (await tab.locator(s).boundingBox()).y;
  expect(await y('[data-best-times]')).toBeGreaterThan(await y('[data-more-picks]'));
  await expect(tab.locator('.show-all')).toBeHidden();
  await tab.getByRole('button', { name: `Show ${all - 3} more` }).click();
  await expect(cards.filter({ visible: true })).toHaveCount(all);
  await expect(tab.locator('.show-all')).toBeVisible();
  // Still all there once the list is drawn again.
  await tab.locator('[data-when="day"]').click();
  await tab.locator('[data-when="night"]').click();
  await expect(tab.locator('[data-more-picks]')).toHaveCount(0);
  // Turned into a big screen, everything shows and the charts go beside the list.
  await page.setViewportSize({ width: 1440, height: 680 });
  await expect(page.locator('#tab-tonight > [data-best-times]')).toBeVisible();
});

test('a night that is gusty for some hours says when it is not advised, in Today and Plan', async ({ page }) => {
  await openToday(page, [18, 19, 20, 21]);
  const why = page.locator('#tab-tonight [data-night-verdict] .meta');
  await expect(why).toHaveText(/^Not advised [\d: apm]+to 9pm: (all|\d+% of) spots near you are too gusty\.$/);
  const hours = (await why.innerText()).split(/: (?=all|\d+%)/)[0];
  await expect(page.locator('#tab-tonight [data-best-times]')).toContainText(hours);
  await page.locator('#tab-tonight [data-pick="frogs"]').click();
  await expect(why).toHaveText(/^Not advised .*to 9pm: /);
  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(page.locator('#tab-plan [data-rate="night"]')).toHaveText(/, not advised: (all|\d+% of) spots near you are too gusty$/);
});

test('a night that is gusty throughout says tonight', async ({ page }) => {
  await openToday(page, Array.from({ length: 24 }, (_, i) => i));
  await expect(page.locator('#tab-tonight [data-night-verdict] .meta')).toHaveText('Not advised tonight: all spots near you are too gusty.');
});
