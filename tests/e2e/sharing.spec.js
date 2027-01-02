import { test, expect, devices } from '@playwright/test';
import { routeFakeForecast } from './fake-forecast.js';
import { fakeFirebase } from '../fake-firebase.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const walk = (date, how) => ({ id: `${date}-darri-track`, date, spotId: 'darri-track', hours: 2, method: 'walk', startedAt: `${date}T10:00:00.000Z`, endedAt: `${date}T12:00:00.000Z`, found: [{ speciesId: 'diamond-python', how }], targets: [], modelVersion: 'none', notes: 'only for me', weatherNote: 'made up', drawn: [{ mode: 'walk', path: [[-33.69, 151.13], [-33.688, 151.131], [-33.687, 151.133]] }] });
const DAYS = ['2026-01-02', '2026-01-09'];

async function phone(browser, fire, errors, { path = '/index.html', logs = [] } = {}) {
  const { defaultBrowserType, ...pixel } = devices['Pixel 7'];
  const ctx = await browser.newContext({ ...pixel, baseURL: 'http://127.0.0.1:4173', serviceWorkers: 'block', storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:4173', localStorage: [{ name: 'hf.phone.v1', value: 'before' }, ...(logs.length ? [{ name: 'hf.walkLogs.v1', value: JSON.stringify(logs) }] : [])] }] } });
  await ctx.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: PNG }));
  await ctx.route(/spatial\.nsw\.gov\.au|environment\.nsw\.gov\.au/, (r) => r.fulfill({ json: { type: 'FeatureCollection', features: [] } }));
  await ctx.route(/api\.inaturalist\.org/, (r) => r.fulfill({ json: {} }));
  await ctx.route(/archive-api\.open-meteo\.com/, (r) => r.fulfill({ json: {} }));
  await routeFakeForecast(ctx);
  await fire.route(ctx);
  // The phone's own share sheet cannot be driven, so the link shows instead.
  await ctx.addInitScript(() => { Object.defineProperty(navigator, 'share', { value: undefined }); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(path);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  return page;
}
async function signUp(page, email) {
  const card = page.locator('[data-backup]');
  await card.getByRole('button', { name: 'Log in or join' }).click();
  await card.getByLabel('Email').fill(email);
  await card.getByLabel('Password').fill('long-enough-one');
  await card.getByRole('button', { name: 'Create account' }).click();
  await expect(card).toContainText(email);
  await expect(card).toContainText('Backed up');
}
const again = async (page) => { await page.reload(); await expect(page.locator('body')).toHaveAttribute('data-ready', 'true'); await page.getByRole('tab', { name: 'Me' }).click(); };
// The review redraws as its weather and habitat arrive.
const show = (l) => expect(async () => { await l.scrollIntoViewIfNeeded({ timeout: 1000 }); }).toPass();
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);

test('two phones: link once, then tap the name, then leave and be removed', async ({ browser }) => {
  test.setTimeout(120000);
  const fire = fakeFirebase();
  const errors = [];
  const alex = await phone(browser, fire, errors, { logs: [walk(DAYS[0], 'seen'), walk(DAYS[1], 'heard')] });
  await alex.getByRole('tab', { name: 'Me' }).click();
  await signUp(alex, 'alex@test.example');
  const review = async (day) => {
    // An open review has the screen to itself: back first.
    if (await alex.getByRole('button', { name: 'Back to the log' }).isVisible()) await alex.getByRole('button', { name: 'Back to the log' }).click();
    await alex.locator('[data-me-pane="walks"]').click();
    await alex.locator(`[data-review="${day}-darri-track"]`).click();
  };
  const people = alex.locator('[data-rv="people"]');
  await review(DAYS[0]);
  await people.locator('[data-share-new]').click();
  await people.getByLabel('Your first name').fill('Alex');
  await people.getByRole('button', { name: 'Next' }).click();
  const link = await people.getByLabel('Join link').inputValue();
  expect(link).toMatch(/\/index\.html#join=[0-9a-f]{32}$/);
  await show(people);
  await shot(alex, '1-link');

  // Someone new opens it with no account: nothing about the walk until they log in.
  const sam = await phone(browser, fire, errors, { path: link.replace('http://127.0.0.1:4173', '') });
  const asks = sam.locator('[data-share-card]');
  await expect(asks).toContainText('Someone added you to a walk');
  await expect(asks).not.toContainText('Darri');
  expect(sam.url()).not.toContain('join');
  await signUp(sam, 'sam@test.example');
  await expect(asks).toContainText('Alex added you to a walk');
  await shot(sam, '2-join');
  await asks.getByRole('button', { name: 'Join this walk' }).click();
  await asks.getByLabel('Your first name').fill('Sam');
  await asks.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(asks).toContainText('Joined');
  await expect(sam.locator('.me-head')).toContainText('1 species');
  await expect(sam.locator('.me-head')).toContainText('1 walk');
  await sam.locator('[data-me-pane="walks"]').click();
  const card = sam.locator('.lg-walk');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Alex\u2019s walk');
  await expect(card).toContainText('km drawn');
  await expect(card.getByRole('button', { name: /Edit|Delete/ })).toHaveCount(0);
  await expect(sam.locator('#tab-log')).not.toContainText('only for me');
  await card.locator('[data-review]').click();
  await expect(sam.locator('[data-rv="people"]')).toContainText('Alex\u2019s walk, with you');
  await expect(sam.locator('[data-rv-draw], [data-rv-edit], .rv-taps, [data-rv="next"] textarea')).toHaveCount(0);
  await expect(sam.locator('[data-rv="map"] .leaflet-overlay-pane path').first()).toBeAttached();
  await show(sam.locator('[data-rv="people"]'));
  await shot(sam, '3-joined');

  // Next walk: just the name.
  await again(alex);
  await review(DAYS[1]);
  await expect(people.locator('[data-person="Sam"]')).toContainText('1 walk together');
  await people.locator('[data-person="Sam"]').click();
  await expect(people.locator('[data-person="Sam"]')).toContainText('Asked, not joined yet');
  await show(people);
  await shot(alex, '4-tap-name');
  await again(sam);
  await expect(sam.locator('[data-tab="me"]')).toHaveAttribute('data-asks', '1');
  await expect(asks).toContainText('Alex says you were there');
  await shot(sam, '5-ask');
  await asks.getByRole('button', { name: 'Yes, add it' }).click();
  await expect(asks).toContainText('Added to your Log');
  await sam.locator('[data-me-pane="walks"]').click();
  await expect(card).toHaveCount(2);
  await shot(sam, '6-log');

  // Alex takes Sam off the first walk, Sam leaves the second.
  await review(DAYS[0]);
  await people.locator('[data-person="Sam"]').click();
  await expect(people).toContainText('Tap again to take them off');
  await people.locator('[data-person="Sam"]').click();
  await expect(people).toContainText('Sam is off this walk');
  await again(sam);
  await expect(card).toHaveCount(1);
  await card.locator('[data-review]').click();
  await sam.locator('[data-leave-walk]').click();
  await sam.locator('[data-leave-walk]').click();
  await expect(card).toHaveCount(0);
  await expect(sam.locator('.me-head')).toContainText('0 species');
  // Alex's own walks never changed.
  expect(await alex.evaluate(() => JSON.parse(localStorage.getItem('hf.walkLogs.v1')).length)).toBe(2);
  expect(errors).toEqual([]);
});

test('log out takes joined walks off the phone, and logging in brings them back', async ({ browser }) => {
  test.setTimeout(90000);
  const fire = fakeFirebase();
  const errors = [];
  const alex = await phone(browser, fire, errors, { logs: [walk(DAYS[0], 'seen')] });
  await alex.getByRole('tab', { name: 'Me' }).click();
  await signUp(alex, 'alex@test.example');
  await alex.locator('[data-me-pane="walks"]').click();
  await alex.locator('[data-review]').first().click();
  const people = alex.locator('[data-rv="people"]');
  await people.locator('[data-share-new]').click();
  await people.getByLabel('Your first name').fill('Alex');
  await people.getByRole('button', { name: 'Next' }).click();
  const link = await people.getByLabel('Join link').inputValue();
  const sam = await phone(browser, fire, errors);
  await sam.getByRole('tab', { name: 'Me' }).click();
  await signUp(sam, 'sam@test.example');
  // The link opened while the app is already open.
  await sam.evaluate((h) => { location.hash = h; }, new URL(link).hash);
  const asks = sam.locator('[data-share-card]');
  await asks.getByRole('button', { name: 'Join this walk' }).click();
  await asks.getByLabel('Your first name').fill('Sam');
  await asks.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(sam.locator('.me-head')).toContainText('1 walk');
  const card = sam.locator('[data-backup]');
  await sam.waitForTimeout(5000); // the name is saved with the account
  await card.getByRole('button', { name: 'Log out' }).click();
  await expect(card).toContainText('Not logged in');
  await expect(sam.locator('.me-head')).toContainText('0 walks');
  expect(await sam.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/Alex|darri-track\\?"|2026-01-02/);
  await card.getByRole('button', { name: 'Log in or join' }).click();
  await card.getByLabel('Email').fill('sam@test.example');
  await card.getByLabel('Password').fill('long-enough-one');
  await card.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(sam.locator('.me-head')).toContainText('1 walk');
  expect(errors).toEqual([]);
});
