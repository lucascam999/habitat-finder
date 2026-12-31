import { test, expect } from '@playwright/test';
import { fakeFirebase } from '../fake-firebase.js';
import { routeFakeForecast } from './fake-forecast.js';

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) => route.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  testInfo.errors_ = errors;
});
test.afterEach(async ({}, testInfo) => { expect(testInfo.errors_, 'console and page errors').toEqual([]); });

async function openSpot(page) {
  await page.goto('/index.html?data=tests/fixtures/good#spot=test-gully-walk');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#tab-spot h2')).toHaveText('Test Gully Walk');
}
const store = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hf.recce.v1')));

test('recce: add parking by crosshair, keep it over a reload, edit and remove it', async ({ page }) => {
  await openSpot(page);
  await expect(page.locator('.recce-card')).toHaveCount(0);
  await page.locator('[data-recce-open]').click();
  await expect(page.locator('.recce-panel')).toBeVisible();
  await expect(page.locator('.dock')).toBeHidden();
  const cross = await page.locator('.recce-cross').boundingBox();
  await page.mouse.move(cross.x + 23, cross.y + 23);
  await page.mouse.down();
  await page.mouse.move(cross.x + 83, cross.y + 53, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await page.locator('[data-recce-name]').fill('Pull-off, 2 cars');
  await page.locator('[data-recce-signs]').selectOption('none-seen');
  const want = await page.evaluate(() => {
    const r = document.querySelector('.recce-cross').getBoundingClientRect();
    return window.__hfMap.map.containerPointToLatLng([r.x + r.width / 2, r.y + r.height / 2]);
  });
  await page.locator('[data-recce-save]').click();
  const rec = (await store(page)).records[0];
  // The saved place is what was under the crosshair, not the old parking pin.
  expect(Math.abs(rec.lat - want.lat)).toBeLessThan(0.0001);
  expect(Math.abs(rec.lng - want.lng)).toBeLessThan(0.0001);
  expect(rec.lng).toBeLessThan(151.1);
  expect(rec).toMatchObject({ kind: 'parking', signs: 'none-seen', via: 'map', spotId: 'test-gully-walk' });

  await page.reload();
  const card = page.locator('.recce-card');
  await expect(card).toContainText('Added details, not confirmed');
  await expect(card).toContainText('Pull-off, 2 cars. No signs seen.');
  await expect(card).toContainText('Only you can see it');
  await expect(page.locator('#map .hf-recce-pin')).toHaveText('P?');

  // Edit: untouched, the place stays put.
  await card.locator('[data-recce-edit]').click();
  await page.locator('[data-recce-name]').fill('Edited');
  await page.locator('[data-recce-save]').click();
  const after = (await store(page)).records;
  expect(after).toHaveLength(1);
  expect(after[0].name).toBe('Edited');
  expect(Math.abs(after[0].lat - rec.lat)).toBeLessThan(0.0001);

  await card.locator('[data-recce-remove]').click();
  await expect(page.locator('.recce-card')).toHaveCount(0);
  await expect(page.locator('#map .hf-recce-pin')).toHaveCount(0);
});

test('recce: draw a road by points; an unsaved road survives closing', async ({ page }) => {
  await openSpot(page);
  await page.locator('[data-recce-open]').click();
  await page.locator('.rc-types [data-kind="road"]').click();
  await expect(page.locator('[data-recce-save]')).toBeDisabled();
  await page.locator('[data-recce-point]').click();
  await page.evaluate(() => window.__hfMap.map.panBy([80, 40], { animate: false }));
  await page.locator('[data-recce-point]').click();
  await page.locator('[data-recce-close]').click();
  await page.locator('[data-recce-open]').click();
  await expect(page.locator('.rc-msg')).toContainText('Picked up your unsaved road');
  await page.locator('[data-recce-save]').click();
  expect((await store(page)).records[0].path).toHaveLength(2);
  await expect(page.locator('#map .hf-recce-road')).toHaveCount(1);
  await expect(page.locator('.recce-card')).toContainText('Road: No description');
});

test('recce: record a drive and pin by GPS', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.7, longitude: 151.1, accuracy: 5 });
  await openSpot(page);
  await page.locator('[data-recce-open]').click();
  await page.locator('[data-recce-gps]').click();
  await expect(page.locator('.rc-msg')).toContainText('good to about 5 m');
  await page.locator('.rc-types [data-kind="road"]').click();
  await page.locator('[data-recce-record]').click();
  for (let i = 1; i <= 4; i++) {
    await context.setGeolocation({ latitude: -33.7 + i * 0.002, longitude: 151.1 + (i % 2) * 0.001, accuracy: 5 });
    await page.waitForTimeout(250);
  }
  await expect(page.locator('.rc-msg')).toContainText(/Recording: 0\.\d km|Recording: 1/);
  await page.locator('[data-recce-record]').click();
  await page.locator('[data-recce-save]').click();
  const rec = (await store(page)).records[0];
  expect(rec.via).toBe('gps');
  expect(rec.path.length).toBeGreaterThan(2);
});

test('recce: a note naming a threatened species stays on the phone', async ({ page }) => {
  const file = await (await page.request.get('/tests/fixtures/good/species.json')).json();
  const sp = file.species[0];
  sp.threatened = true;
  await page.route('**/tests/fixtures/good/species.json*', (route) => route.fulfill({ json: file }));
  await openSpot(page);
  await page.locator('[data-recce-open]').click();
  await page.locator('.rc-types [data-kind="note"]').click();
  await page.locator('[data-recce-name]').fill(`${sp.commonName} here`);
  await page.locator('[data-recce-save]').click();
  await expect(page.locator('.recce-card li')).toHaveAttribute('data-state', 'blocked');
  await expect(page.locator('.recce-card')).toContainText('names a threatened species, so only you can see it');
});

test('edits: one phone adds, Lucas approves on Me, someone with no login sees it, and he takes it down', async ({ browser }, testInfo) => {
  test.setTimeout(240000); // three phones and about ten openings of the whole app: up to 1.9 minutes on a busy GitHub machine
  const fire = fakeFirebase();
  const SPOT = 'darri-track';
  const phone = async (email, owner = false) => {
    const { baseURL, viewport, userAgent, isMobile, hasTouch, storageState } = testInfo.project.use;
    const ctx = await browser.newContext({ baseURL, viewport, userAgent, isMobile, hasTouch, storageState, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => testInfo.errors_.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !(fire.down && /Failed to load resource/.test(m.text()))) testInfo.errors_.push(m.text()); });
    await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
    await page.route(/portal\.spatial\.nsw\.gov\.au|environment\.nsw\.gov\.au|api\.inaturalist\.org/, (r) => r.fulfill({ json: {} }));
    await routeFakeForecast(page);
    await fire.route(page);
    if (owner) await page.addInitScript(() => localStorage.setItem('hf.inatUser.v1', 'lucascameron'));
    let opens = 0;
    const open = async (hash = '') => {
      await page.goto(`/index.html?again=${opens += 1}${hash}`); // a new address, so it loads afresh
      await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    };
    await open();
    if (email) {
      await page.getByRole('tab', { name: 'Me' }).click();
      const card = page.locator('[data-backup]');
      await card.getByRole('button', { name: 'Log in or join' }).click();
      await card.getByLabel('Email').fill(email);
      await card.getByLabel('Password').fill('long-enough-one');
      await card.getByRole('button', { name: 'Create account' }).click();
      await expect(card).toContainText('You are logged in');
    }
    return { page, open, ctx };
  };
  fire.approver = 'u1';
  const boss = await phone('boss@test.example', true);
  const ann = await phone('ann@test.example');
  await expect(ann.page.locator('[data-edits-card]')).toHaveCount(0);

  await ann.open(`#spot=${SPOT}`);
  await expect(ann.page.locator('.recce-actions button')).toHaveText(['Edit spot details', 'Something\u2019s wrong here']);
  await ann.page.getByRole('button', { name: 'Open all sections' }).click();
  const shot = async (name) => { if (process.env.SHOTS) { await ann.page.locator('.recce-confirm').evaluate((n) => n.scrollIntoView({ block: 'end' })); await ann.page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
  await shot('confirm');
  const ticks = ann.page.locator('.recce-confirm');
  await ticks.getByRole('button', { name: 'Confirm spot' }).click();
  await ticks.getByLabel('Parking').check();
  await ticks.getByLabel('Track matches the map').check();
  await shot('checklist');
  await ticks.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(ticks.locator('[data-recce-said]')).toContainText(/Confirmed by you on .*: parking, track matches the map\./);
  await ann.page.locator('[data-recce-open]').click();
  await ann.page.locator('[data-recce-name]').fill('Pull-off, 2 cars');
  await ann.page.locator('[data-recce-save]').click();
  await expect(ann.page.locator('.recce-card')).toContainText('Only you can see it until it has been looked over');

  await boss.open();
  await expect(boss.page.locator('[data-tab="me"]')).toHaveAttribute('data-edits', '2');
  await boss.page.getByRole('tab', { name: 'Me' }).click();
  const list = boss.page.locator('[data-edits-card]');
  await expect(list).toContainText('Edits to check (2)');
  await expect(list).toContainText('Pull-off, 2 cars');
  if (process.env.SHOTS) {
    await list.scrollIntoViewIfNeeded(); await boss.page.screenshot({ path: `${process.env.SHOTS}/list.png` });
    await ann.page.locator('.recce-card').scrollIntoViewIfNeeded(); await ann.page.screenshot({ path: `${process.env.SHOTS}/own.png` });
  }

  const guest = await phone(null);
  await guest.open(`#spot=${SPOT}`);
  await expect(guest.page.locator('.recce-card')).toHaveCount(0);
  await guest.page.locator('[data-recce-login]').click();
  await expect(guest.page.locator('[data-backup]')).toBeVisible();

  await list.locator('li', { hasText: 'Pull-off' }).getByRole('button', { name: 'Approve' }).click();
  await expect(list).toContainText('Edits to check (1)');
  await expect(list).toContainText('(parking, track matches the map)');
  await list.getByRole('button', { name: 'Approve' }).click();
  await expect(list).toHaveCount(0);

  // "Something's wrong here", sent with no signal, goes once it is back.
  const annShot = async (name) => { if (process.env.SHOTS) await ann.page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
  await ann.page.locator('[data-report-open]').evaluate((n) => n.scrollIntoView({ block: 'center' }));
  await annShot('report-button');
  await ann.page.locator('[data-report-open]').click();
  const form = ann.page.locator('#report');
  await annShot('report-form');
  await form.locator('[data-report-send]').click();
  await expect(form.getByRole('alert')).toContainText('Pick what');
  await form.getByLabel('Something else').check();
  await form.locator('[data-report-send]').click();
  await expect(form.getByRole('alert')).toContainText('Add a few words');
  await form.getByLabel('Gate is locked').check();
  await form.locator('[data-report-note]').fill('Chained at the second bend');
  await expect(form).toContainText('Your name and location aren');
  fire.down = true;
  await form.locator('[data-report-send]').click();
  await expect(form).toHaveCount(0);
  const mine = ann.page.locator('[data-reports]');
  await expect(mine).toContainText('Gate is locked. \u201cChained at the second bend\u201d');
  await expect(mine).toContainText('It goes by itself when you have signal');
  await expect(mine).toBeInViewport();
  await ann.page.waitForTimeout(2500);
  fire.down = false;
  await ann.open(`#spot=${SPOT}`);
  await expect(mine).toContainText('Only you can see it until it has been checked');
  await annShot('report-sent');
  await guest.open(`#spot=${SPOT}`);
  await expect(guest.page.locator('[data-reports]')).toHaveCount(0);
  await boss.open();
  await boss.page.getByRole('tab', { name: 'Me' }).click();
  await expect(list).toContainText('Reported: Gate is locked.');
  if (process.env.SHOTS) { await list.scrollIntoViewIfNeeded(); await boss.page.screenshot({ path: `${process.env.SHOTS}/report-list.png` }); }
  await list.getByRole('button', { name: 'Approve' }).click();
  await expect(list).toHaveCount(0);
  await guest.open(`#spot=${SPOT}`);
  await expect(guest.page.locator('.recce-card')).toContainText('Added by someone using the app');
  await expect(guest.page.locator('.recce-card')).toContainText('not confirmed');
  await expect(guest.page.locator('[data-recce-said]')).toContainText('Confirmed by one person');
  await expect(guest.page.locator('#map .hf-recce-pin')).toHaveCount(1);
  await expect(guest.page.locator('[data-reports]')).toContainText('By someone using the app');
  await expect(guest.page.locator('[data-reports]')).toContainText('has not confirmed this');
  if (process.env.SHOTS) await guest.page.screenshot({ path: `${process.env.SHOTS}/report-guest.png` });
  await guest.page.locator('[data-report-open]').click();
  await expect(guest.page.locator('#report input')).toHaveCount(0);
  await guest.page.locator('[data-report-login]').click();
  await expect(guest.page.locator('[data-backup]')).toBeVisible();
  if (process.env.SHOTS) { await guest.open(`#spot=${SPOT}`); await guest.page.waitForTimeout(3000); await guest.page.locator('.recce-card').scrollIntoViewIfNeeded(); await guest.page.screenshot({ path: `${process.env.SHOTS}/guest.png` }); }

  // The rules he pastes carry his account, and nothing is left to fill in.
  // They have no button anywhere, and nobody else can reach them.
  const setup = (who) => who.page.evaluate(() => { location.hash = ''; location.hash = '#setup'; });
  await expect(boss.page.locator('[data-setup]')).toHaveCount(0);
  await setup(ann);
  await expect(ann.page.locator('[data-backup]')).toBeVisible();
  await expect(ann.page.locator('[data-setup]')).toHaveCount(0);
  await setup(boss);
  await boss.page.getByRole('button', { name: 'Copy database rules' }).click();
  await expect(boss.page.locator('[data-backup]')).toContainText('then tap Publish');
  const rules = await boss.page.evaluate(() => navigator.clipboard.readText());
  expect(rules).toContain("me() == 'u1'");
  expect(rules).not.toContain('APPROVER_UID');

  await boss.open(`#spot=${SPOT}`);
  await boss.page.locator('[data-report-down]').click();
  await expect(boss.page.locator('[data-reports]')).toHaveCount(0);
  await boss.page.locator('[data-recce-down]').click();
  await expect(boss.page.locator('.recce-card')).toHaveCount(0);
  await guest.open(`#spot=${SPOT}`);
  await expect(guest.page.locator('.recce-card')).toHaveCount(0);
  for (const x of [boss, ann, guest]) await x.ctx.close();
});

test('own stop: a pile to flip is kept, lettered on the map, and never joins the shared edits', async ({ page }) => {
  await openSpot(page);
  await page.locator('[data-recce-open]').click();
  await page.locator('.rc-types [data-kind="stop"]').click();
  await expect(page.locator('.rc-foot')).toContainText('Only you can see your stops');
  await page.locator('[data-recce-type]').selectOption({ label: 'Logs or rocks to flip' });
  await page.locator('[data-recce-name]').fill('Old tin by the gate');
  await page.locator('[data-recce-save]').click();
  const card = page.locator('[data-my-stops]');
  // It opens to show what was just saved.
  await expect(card.locator('.name')).toBeVisible();
  await page.reload();
  await expect(card).toContainText('Logs or rocks to flip');
  await expect(card).toContainText('Old tin by the gate');
  await expect(card).not.toContainText('Look for');
  await expect(page.locator('#map .hf-my-stop')).toHaveText('A');
  await expect(page.locator('.recce-card')).toHaveCount(0);
  expect(await store(page)).toBeNull();

  // Editing keeps it a stop: it can't be turned into parking, which is shared.
  await card.locator('summary').click();
  await card.locator('[data-my-stop-edit]').click();
  await expect(page.locator('.rc-types button')).toHaveCount(1);
  await page.locator('[data-recce-type]').selectOption('rock');
  await page.locator('[data-recce-save]').click();
  await expect(card.locator('.name')).toHaveText(['Rock wall or ledge']);
  await card.locator('[data-my-stop-remove]').click();
  await expect(card).toHaveCount(0);
  await expect(page.locator('#map .hf-my-stop')).toHaveCount(0);
});
