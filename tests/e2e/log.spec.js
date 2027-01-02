import { test, expect } from '@playwright/test';
import { pickWhere } from './pick-where.js';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, testInfo) => {
  // No account database here, so walks can be recorded without logging in (accounts.spec.js covers that).
  await page.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const BACKUP = { projectId: '', apiKey: '' };" }));
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au|arcgisonline\.com|server\.arcgisonline/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/portal\.spatial\.nsw\.gov\.au|environment\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' }));
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  // These tests are Lucas's phone: his iNat username, so his walks from the data show.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('hf.test.friend') && localStorage.getItem('hf.inatUser.v1') === null) localStorage.setItem('hf.inatUser.v1', 'lucascameron');
  });
  testInfo.errors_ = errors;
});

test.afterEach(async ({}, testInfo) => {
  expect(testInfo.errors_, 'console and page errors').toEqual([]);
});

async function openLog(page) {
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.evaluate(() => { localStorage.removeItem('hf.walkLogs.v1'); localStorage.removeItem('hf.activeWalk.v1'); });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click(); await page.locator('[data-me-pane="walks"]').click();
  await expect(page.locator('#tab-log')).toBeVisible();
}

/** Start, then go from the live map back to the Log page. */
async function startWalk(page) {
  await page.getByRole('button', { name: 'Start walk' }).click();
  await expect(page.locator('.wk-panel')).toBeVisible();
  await page.getByRole('button', { name: 'Back to the log' }).click();
  await expect(page.locator('.wk-panel')).toHaveCount(0);
}
const toLog = (page) => page.getByRole('button', { name: 'Back to the log' }).click();

test('log shows the walks already in the data', async ({ page }) => {
  await openLog(page);
  await expect(page.locator('#tab-log [data-log-id]')).toHaveCount(4);
  await expect(page.locator('#tab-log [data-log-id="2026-11-27-darri-track"]')).toContainText('Broad-tailed Gecko');
  // A walk away from any spot shows its own place name.
  await expect(page.locator('#tab-log [data-log-id="2026-11-14-acron-oval-garigal"]')).toContainText('Acron Oval');
});

test('your year in herping: every number opens its list, and back leads out again', async ({ page }) => {
  await openLog(page);
  // Its box sits above the tabs on Me, whichever tab is open.
  await page.locator('[data-me-pane="saved"]').click();
  const open = page.locator('[data-year]');
  await expect(open).toBeVisible();
  expect((await open.boundingBox()).y).toBeLessThan((await page.locator('.me-seg').boundingBox()).y);
  await open.click();
  const box = page.locator('#year');
  for (const name of ['species', 'nights']) {
    const tile = box.locator(`[data-yr="${name}"]`);
    const n = Number(await tile.locator('b').textContent());
    expect(n).toBeGreaterThan(1);
    await tile.click();
    await expect(box.locator('h2')).toContainText(`${n} `);
    await expect(box.locator('.yr-list li')).toHaveCount(name === 'nights' ? 4 : n);
    await box.getByRole('button', { name: 'Back to your year' }).click();
  }
  // A month shows just that month.
  await box.getByRole('button', { name: 'Nights out', exact: true }).click();
  await box.getByRole('button', { name: /^November: \d/ }).click();
  await expect(box.locator('h2')).toHaveText('November 2026');
  for (const d of await box.locator('.yr-date .meta').allTextContents()) expect(d).toBe('Nov');
  // Escape goes back a step, then closes.
  await page.keyboard.press('Escape');
  await expect(box.locator('.yr-tiles')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Nights out', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
});

test('your year in herping: an animal or a walk opened from it comes back to it', async ({ page }) => {
  // Stands in for the phone's back button.
  await page.addInitScript(() => {
    window.CloseWatcher = class { constructor() { window.watcher_ = this; } destroy() { window.watcher_ = null; } };
    window.phoneBack_ = () => { const w = window.watcher_; window.watcher_ = null; w.onclose(); };
  });
  const back = async () => { await page.waitForFunction(() => window.watcher_); await page.evaluate(() => window.phoneBack_()); };
  await openLog(page);
  await page.locator('[data-year]').click();
  const box = page.locator('#year');
  await box.locator('[data-yr="species"]').click();
  await box.locator('[data-open-species="broad-tailed-gecko"]').click();
  await expect(box).toHaveCount(0);
  await expect(page.locator('#tab-intel')).toContainText('Broad-tailed Gecko');
  await page.goBack(); // a species page has an address, so this is the browser's own back
  await expect(box.locator('h2')).toHaveText(/^\d+ species$/);
  await back();
  await expect(box.locator('.yr-tiles')).toBeVisible();
  await box.locator('[data-yr="nights"]').click();
  await box.locator('[data-yr-walk="2026-11-27-darri-track"]').click();
  await expect(box).toHaveCount(0);
  await expect(page.locator('#tab-log')).toContainText('Broad-tailed Gecko');
  await back();
  await expect(box.locator('h2')).toContainText('nights out');
  await back();
  await back();
  await expect(box).toHaveCount(0);
  await expect(page.locator('[data-year]')).toBeVisible();
});

test('live walk: tap species, survives a reload, finish saves it', async ({ page }) => {
  await openLog(page);
  await pickWhere(page, 'darri-track');
  await startWalk(page);
  const tile = page.locator('#tab-log [data-species="red-crowned-toadlet"]');
  await tile.click();
  await expect(tile).toContainText('heard');
  await tile.click();
  await expect(tile).toContainText('seen');
  await page.getByRole('button', { name: /One more Red-crowned Toadlet/ }).click();
  await expect(page.locator('#tab-log [data-species="red-crowned-toadlet"]')).toContainText('x2');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  // A walk in progress reopens on its live map.
  await toLog(page);
  await expect(page.locator('#tab-log [data-species="red-crowned-toadlet"]')).toContainText('seen x2');
  await page.getByRole('button', { name: 'Finish walk' }).click();
  await expect(page.locator('#tab-log .lg-flash')).toContainText('1 find');
  await expect(page.locator('[data-rv="score"]')).toBeVisible();
  await toLog(page);
  await expect(page.locator('#tab-log [data-log-id]')).toHaveCount(5);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('hf.walkLogs.v1')));
  expect(stored[0].found).toEqual([expect.objectContaining({ speciesId: 'red-crowned-toadlet', how: 'seen', count: 2 })]);
});

test('past walk form validates, saves a blank night, and delete needs two taps', async ({ page }) => {
  await openLog(page);
  await page.getByRole('button', { name: 'or add a past walk' }).click();
  await page.getByLabel('Hours').fill('20');
  await page.getByRole('button', { name: 'Save walk' }).click();
  await expect(page.locator('#tab-log .lg-error')).toContainText('between 0.25 and 12');
  await page.getByLabel('Hours').fill('1.5');
  await page.getByRole('button', { name: 'Save walk' }).click();
  await expect(page.locator('#tab-log .lg-error')).toContainText('Pick where the walk was');
  await pickWhere(page, 'darri-track');
  await page.getByRole('button', { name: 'Save walk' }).click();
  await toLog(page);
  const card = page.locator('#tab-log .lg-walk').filter({ hasText: 'Saved on this phone' });
  await expect(card).toContainText(/nothing found/i);
  await card.locator('[data-review]').click();
  const del = page.locator('[data-rv-remove]');
  await del.click();
  await expect(del).toHaveText('Tap again to delete');
  await del.click();
  await expect(card).toHaveCount(0);
});

test('CSV export downloads every walk', async ({ page }) => {
  await openLog(page);
  await page.locator('.lg-export > summary').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  const text = await (await dl.createReadStream()).toArray().then((c) => Buffer.concat(c).toString());
  expect(text.split('\n')[0]).toContain('date,spot,method');
  expect(text.trim().split('\n')).toHaveLength(5);
});

test('live walk records a GPS track and a photo, both kept on the saved walk', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.700, longitude: 151.100, accuracy: 5 });
  await openLog(page);
  await pickWhere(page, 'darri-track');
  await startWalk(page);
  await expect(page.locator('#lg-gps-state')).toContainText('1 point');
  await context.setGeolocation({ latitude: -33.709, longitude: 151.100, accuracy: 5 });
  await expect(page.locator('#lg-gps-state')).toContainText('2 points');
  await page.locator('#tab-log input[type=file]').setInputFiles({ name: 'frog.png', mimeType: 'image/png', buffer: BLANK_PNG });
  await expect(page.locator('#tab-log [data-photos-for="active"] img')).toHaveCount(1);
  // Tapping a species redraws the view; the track must survive it.
  await page.locator('#tab-log [data-species="red-crowned-toadlet"]').click();
  await expect(page.locator('#lg-gps-state')).toContainText('2 points');
  await page.getByRole('button', { name: 'Finish walk' }).click();
  await toLog(page);
  const card = page.locator('#tab-log .lg-walk').filter({ hasText: 'Saved on this phone' }).first();
  const download = page.waitForEvent('download');
  await card.locator('[data-review]').click();
  await expect(page.locator('#tab-log .lg-photos img')).toHaveCount(1);
  await page.getByRole('button', { name: 'Download GPS track' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.gpx$/);
});

test('edit a walk from the data: heard becomes seen, shows in Intel, undo restores it', async ({ page }) => {
  await openLog(page);
  const id = '2026-11-27-darri-track';
  await page.locator(`#tab-log [data-review="${id}"]`).click();
  await page.locator('[data-rv-edit]').click();
  await expect(page.locator('#tab-log h2')).toHaveText('Edit walk');
  const tile = page.locator('#tab-log [data-species="red-crowned-toadlet"]');
  await expect(tile).toContainText('heard');
  await tile.click();
  // Edits add the find to the walk without stamping a time.
  await expect(tile.locator('.lg-sp-state')).toHaveText('seen');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await toLog(page);
  const card = page.locator(`#tab-log [data-log-id="${id}"]`);
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Red-crowned Toadlet seen');
  await expect(card).toContainText('Edited on this phone');
  await page.getByRole('tab', { name: 'Intel' }).click();
  await page.getByRole('searchbox', { name: 'Search species' }).fill('red-crowned toadlet');
  await expect(page.locator('#tab-intel [data-species-id="red-crowned-toadlet"]').getByLabel('Seen', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Me' }).click(); await page.locator('[data-me-pane="walks"]').click();
  await card.locator('[data-review]').click();
  await page.getByRole('button', { name: 'Undo edits' }).click();
  await expect(card).toContainText('Red-crowned Toadlet heard');
});

test('past walk at another place: name, pin, saved and offered again', async ({ page }) => {
  await openLog(page);
  await page.getByRole('button', { name: 'or add a past walk' }).click();
  await pickWhere(page, '__other');
  await page.getByRole('button', { name: 'Save walk' }).click();
  await expect(page.locator('#tab-log .lg-error')).toContainText('name');
  await page.getByRole('textbox', { name: 'Place name' }).fill('Test Creek crossing');
  await page.getByRole('button', { name: 'Save walk' }).click();
  await expect(page.locator('#tab-log .lg-error')).toContainText('pin');
  const map = page.locator('#tab-log .lg-pinmap');
  await expect(map.locator('.leaflet-pane').first()).toBeAttached();
  await map.click({ position: { x: 120, y: 100 } });
  await expect(page.locator('#tab-log [data-pin]')).toContainText('Pin at');
  await page.getByRole('combobox', { name: 'Add another species' }).fill('Bandy-bandy');
  await page.getByRole('combobox', { name: 'Add another species' }).dispatchEvent('change');
  await page.getByRole('button', { name: 'Save walk' }).click();
  await toLog(page);
  const card = page.locator('#tab-log .lg-walk').filter({ hasText: 'Test Creek crossing' });
  await expect(card).toContainText('Bandy-bandy');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('hf.walkLogs.v1')));
  expect(stored[0].place).toEqual(expect.objectContaining({ name: 'Test Creek crossing', lat: expect.any(Number) }));
  expect(stored[0].spotId).toBe('place-test-creek-crossing');
  // The place is offered in the list next time.
  await page.getByRole('button', { name: 'or add a past walk' }).click();
  await page.locator('#tab-log .lg-where-arrow').click();
  await expect(page.locator('#tab-log [data-where="place:Test Creek crossing"]')).toHaveCount(1);
});

test('a walk and a star at a spot since taken out still open', async ({ page }) => {
  await openLog(page);
  await page.evaluate(() => {
    localStorage.setItem('hf.walkLogs.v1', JSON.stringify([{ id: '2026-12-02-a-spot-taken-out', date: '2026-12-02', spotId: 'a-spot-taken-out', hours: 1, method: 'walk', found: [{ speciesId: 'striped-marsh-frog', how: 'heard' }], targets: [] }]));
    localStorage.setItem('hf.savedSpots.v1', JSON.stringify(['a-spot-taken-out', 'darri-track']));
  });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('[data-me-pane="walks"]').click();
  const row = page.locator('#tab-log [data-log-id="2026-12-02-a-spot-taken-out"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText('Striped Marsh Frog');
  await expect(row).toContainText('A Spot Taken Out (no longer listed)');
  await expect(row).not.toContainText('Adding the weather');
  await page.locator('[data-me-pane]').first().click();
  await expect(page.locator('#tab-me')).toContainText('1 saved spot');
});

const bar = (page) => page.getByRole('combobox', { name: 'Search trails' });
const hint = (page) => page.locator('#tab-log .lg-where-hint');

test('starting a walk: the nearest trail is filled in, and a pick is never overwritten', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.7193, longitude: 151.1501, accuracy: 8 });
  await openLog(page);
  await expect(bar(page)).toHaveValue(/^Darri Track/);
  await expect(hint(page)).toContainText('Nearest trail');
  // A past walk is often added from home: nothing is guessed.
  await page.getByRole('button', { name: 'or add a past walk' }).click();
  await expect(bar(page)).toHaveValue('');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(bar(page)).toHaveValue(/^Darri Track/);
  // Search, pick, then leave and come back.
  await bar(page).click();
  await bar(page).fill('step track');
  await page.locator('#tab-log [data-where="step-track-bradley-reserve"]').click();
  const picked = await bar(page).inputValue();
  expect(picked).not.toMatch(/^Darri/);
  await page.locator('[data-me-pane="saved"]').click();
  await page.locator('[data-me-pane="walks"]').click();
  await expect(bar(page)).toHaveValue(picked);
  await startWalk(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hf.activeWalk.v1')).spotId)).toBe('step-track-bradley-reserve');
});

test('starting a walk far from any trail, or with location off: nothing filled in, the list still works', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -25.0, longitude: 131.0, accuracy: 8 });
  await openLog(page);
  await expect(hint(page)).toContainText('No trail within 2 km');
  await expect(bar(page)).toHaveValue('');
  await page.getByRole('button', { name: 'Start walk' }).click();
  await expect(hint(page)).toContainText('Pick a trail first');
  await expect(page.locator('.wk-panel')).toHaveCount(0);
  // The list is A to Z, and half-typed words are not a pick.
  const names = await page.locator('#tab-log [data-where] > span').allTextContents();
  expect(names.length).toBeGreaterThan(500);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  await bar(page).fill('zzzz');
  await expect(page.locator('#tab-log .lg-where-list')).toContainText('No trails match');
  await bar(page).press('Escape');
  await expect(bar(page)).toHaveValue('');
  await bar(page).fill('darri');
  await bar(page).press('Enter');
  await expect(bar(page)).toHaveValue(/^Darri Track/);
  await context.clearPermissions();
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(hint(page)).toContainText(/Location is off|Could not get your location/);
});

test('your year in herping: animals from overseas are under their country', async ({ page }) => {
  await page.addInitScript(() => {
    const ob = (id, name, up, country) => ({ observed_on: '2026-10-22', country, taxon: { id, rank: 'species', name, preferred_common_name: `Test ${name}`, ancestor_ids: up } });
    localStorage.setItem('hf.inatUser.v1', 'lucascameron');
    localStorage.setItem('hf.inatLife.v1', JSON.stringify({ v: 2, user: 'lucascameron', fetchedAt: Date.now(), observations: [ob(900001, 'Froggus overseas', [20978, 20979], 'Thailand'), ob(900002, 'Serpens overseas', [26172, 85553], 'Thailand'), ob(900003, 'Lacerta overseas', [26172], 'Cambodia')] }));
    localStorage.setItem('hf.inatFinds.v1', JSON.stringify({ user: 'lucascameron', obs: [] }));
  });
  await openLog(page);
  await page.locator('[data-year]').click();
  const box = page.locator('#year');
  await expect(box.locator('[data-yr="abroad"]')).toContainText('Thailand and Cambodia, 3');
  await box.locator('[data-yr="species"]').click();
  await expect(box.locator('h3')).toHaveText([/^Australia, \d+ species$/, 'Thailand, 2 species', 'Cambodia, 1 species']);
  await box.getByRole('button', { name: /^Snakes/ }).click();
  await expect(box.locator('.yr-list li', { hasText: 'Serpens overseas' })).toBeVisible();
});
