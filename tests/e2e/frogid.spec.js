// Loading a FrogID captures file in Me. Every capture here is made up.
import { test, expect } from '@playwright/test';
import { fakeForecastBody } from './fake-forecast.js';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
let errors;
const OPEN = { 'access-control-allow-origin': '*' }; // the service worker asks for these too
test.beforeEach(async ({ page, context }) => {
  errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  await context.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const BACKUP = { projectId: '', apiKey: '' };" }));
  await context.route(/inaturalist-open-data|tile\.openstreetmap\.org|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', headers: OPEN, body: BLANK_PNG }));
  await context.route(/api\.inaturalist\.org/, (r) => r.fulfill({ contentType: 'application/json', headers: OPEN, body: '{}' }));
  await context.route(/api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', headers: OPEN, body: fakeForecastBody(r.request().url()) }));
  await context.route(/portal\.spatial\.nsw\.gov\.au|mapprod3\.environment\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'application/json', headers: OPEN, body: '{"type":"FeatureCollection","features":[]}' }));
});
test.afterEach(() => { expect(errors, 'console and page errors').toEqual([]); });

const HEAD = 'id,user_id,date_last_modified,lat,lng,location_accuracy,capture_time_in_zone,call_audio,state,status,validated_type,not_a_frog_type,validated_frog_names,date_validated,note,validator_comment,null_record,is_bam';
const file = (...rows) => ({ name: 'user-captures.csv', mimeType: 'text/csv', buffer: Buffer.from(['"Made up, for a test."', HEAD, ...rows].join('\n')) });
const row = (id, at, status, type, names, changed) => `${id},7,${changed} 09:00:00 +1100,-33.7193,151.1501,10,${at} +1100,,NSW,${status},${type},,"${names}",,,,False,False`;

test('FrogID: confirmed frogs reach the life list and their walk, and a newer file never doubles them @site', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('hf.walkLogs.v1')) return;
    localStorage.setItem('hf.inatUser.v1', '');
    localStorage.setItem('hf.walkLogs.v1', JSON.stringify([{ id: '2026-12-01-darri-track', date: '2026-12-01', spotId: 'darri-track', hours: 2, method: 'walk', startedAt: '2026-12-01T10:00:00Z', endedAt: '2026-12-01T12:00:00Z', targets: [], found: [],
      track: [[-33.7193, 151.1501, '2026-12-01T10:05:00Z'], [-33.7203, 151.1511, '2026-12-01T10:40:00Z']] }]));
  });
  const found = () => page.evaluate(() => JSON.parse(localStorage.getItem('hf.walkLogs.v1'))[0].found.map((f) => f.speciesId));
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  const box = page.locator('.me-frogid');
  const pick = box.locator('input[type="file"]');

  await pick.setInputFiles({ name: 'photo.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2') });
  await expect(box).toContainText('not a FrogID captures file');

  const confirmed = row('1', '2026-12-01 21:30:00', 'published_frogs', 'frogs', "['Limnodynastes peronii']", '2026-12-10');
  await pick.setInputFiles(file(confirmed, row('2', '2026-12-01 21:40:00', 'pending_submitted', 'unidentified', '[]', '2026-12-01')));
  await expect(box).toContainText('confirmed 1 kind of frog in 1 of your 2 recordings');
  await expect.poll(found).toEqual(['striped-marsh-frog']);
  await expect(box).toContainText('On a walk: Darri Track');
  await expect(box).toContainText('1 frog added');
  await expect(page.locator('.me-head, #tab-me').first()).toContainText('1 species');

  const newer = file(confirmed, row('2', '2026-12-01 21:40:00', 'published_frogs', 'frogs', "['Limnodynastes peronii', 'Crinia signifera']", '2026-12-20'));
  for (let i = 0; i < 2; i++) {
    await pick.setInputFiles(newer);
    await expect(box).toContainText('confirmed 2 kinds of frog in 2 of your 2 recordings');
    await expect.poll(found).toEqual(['striped-marsh-frog', 'common-eastern-froglet']);
  }
  await page.locator('[data-me-pane="life"]').click();
  const frog = page.locator('[data-pane="life"] [data-species-id="striped-marsh-frog"]');
  await expect(frog).toContainText('Heard');
  await expect(frog).toContainText('1 walk, 2 FrogID recordings');

  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  expect(await found()).toEqual(['striped-marsh-frog', 'common-eastern-froglet']);
});

const WALK = { id: '2026-12-01-darri-track', date: '2026-12-01', spotId: 'darri-track', hours: 2, method: 'walk', startedAt: '2026-12-01T10:00:00Z', endedAt: '2026-12-01T12:00:00Z', targets: [], found: [],
  track: [[-33.7193, 151.1501, '2026-12-01T10:05:00Z'], [-33.7203, 151.1511, '2026-12-01T10:40:00Z']] };
const rec = (id, at, ids) => ({ id, user_id: 7, captured_at: at, lat: -33.7193, lng: 151.1501, validated_frog_ids: ids, geoprivacy: 'open', validated_status: ids.length ? 'published' : 'pending', validated_type: ids.length ? 'frogs' : 'unidentified' });
/** The page inside a pretend phone app, with a made-up FrogID behind it. */
async function inPhoneApp(page, first) {
  const fake = { list: first, asked: [] };
  await page.exposeFunction('fakeFrogid', (url) => {
    fake.asked.push(url.split('/').pop());
    return { status: 200, data: url.includes('/captures/') ? fake.list : [{ id: 41, latin_name: 'Crinia signifera' }, { id: 67, latin_name: 'Limnodynastes peronii' }] };
  });
  await page.addInitScript((w) => {
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', PluginHeaders: [{ name: 'CapacitorHttp' }], addListener() {}, nativePromise: (plugin, method, { url }) => window.fakeFrogid(url) };
    if (!localStorage.getItem('hf.walkLogs.v1')) { localStorage.setItem('hf.inatUser.v1', ''); localStorage.setItem('hf.walkLogs.v1', JSON.stringify([w])); }
  }, WALK);
  return fake;
}
const openSettings = async (page) => {
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
};
const link = async (page) => {
  await page.getByLabel('FrogID profile link').fill('https://www.frogid.net.au/p/made-up-7/');
  await page.locator('.me-frogid button[type="submit"]').click();
};

test('FrogID link: asks first, then frogs come in by themselves, with a refresh and Undo', async ({ page }) => {
  const fake = await inPhoneApp(page, [rec(1, '2026-12-01T10:30:00.5Z', [67]), rec(2, '2026-12-01T10:40:00Z', [])]);
  const found = () => page.evaluate(() => JSON.parse(localStorage.getItem('hf.walkLogs.v1'))[0].found.map((f) => f.speciesId));
  await openSettings(page);
  await page.getByLabel('FrogID profile link').fill('nobody');
  await page.locator('.me-frogid button[type="submit"]').click();
  await expect(page.locator('.me-frogid')).toContainText('does not look like');
  await link(page);
  await expect(page.locator('[data-frogid-consent]')).toContainText('may be used to help other people');
  expect(fake.asked, 'nothing before a yes').toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('hf.frogidUser.v1'))).toBe(null);
  await page.locator('[data-frogid-accept]').click();
  await expect.poll(found).toEqual(['striped-marsh-frog']);
  await expect(page.locator('[data-frogid-line]')).toHaveText('FrogID: 1 confirmed, 1 still waiting for an answer.');

  // Opened again soon after: not asked again. The button asks straight away.
  expect(fake.asked).toEqual(['7', 'frogs.json.gz']);
  fake.list = [rec(1, '2026-12-01T10:30:00.5Z', [67]), rec(2, '2026-12-01T10:40:00Z', [41])];
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  expect(fake.asked).toEqual(['7', 'frogs.json.gz']);
  const card = page.locator('.me-inat');
  await card.getByRole('button', { name: 'Refresh my data' }).click();
  await expect(card).toContainText('FrogID: 1 frog added or updated.');
  await expect(card.locator('li')).toHaveText([/^Darri Track.*Common Eastern Froglet$/]);
  expect(await found()).toEqual(['striped-marsh-frog', 'common-eastern-froglet']);
  await card.getByRole('button', { name: 'Undo' }).click();
  expect(await found()).toEqual(['striped-marsh-frog']);
  await card.getByRole('button', { name: 'Refresh my data' }).click();
  await expect(card).toContainText('No new frogs for your walks.');
  expect(await found(), 'taken off by hand stays off').toEqual(['striped-marsh-frog']);
});

test('FrogID link in a browser: no box, nothing asked, and one linked in the app says where it is checked', async ({ page }) => {
  const asked = [];
  page.on('request', (r) => { if (/frogid|cloudfront/.test(new URL(r.url()).hostname)) asked.push(r.url()); });
  await page.addInitScript(() => { if (localStorage.getItem('hf.inatUser.v1') === null) localStorage.setItem('hf.inatUser.v1', ''); });
  await openSettings(page);
  await expect(page.getByText('Load FrogID file')).toBeVisible();
  await expect(page.getByLabel('FrogID profile link')).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('hf.frogidUser.v1', JSON.stringify({ id: '7' }))); // arrived with the account
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  await expect(page.locator('[data-frogid-line]')).toContainText('app on your phone checks for new ones');
  await expect(page.getByRole('button', { name: 'Refresh my data' })).toHaveCount(0);
  expect(asked).toEqual([]);
});

test.describe('shared from another app', () => {
  test.use({ serviceWorkers: 'allow' });
  test('FrogID: a file shared to the website opens in Me by itself', async ({ page }) => {
    await page.goto('/index.html');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise((r) => { navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }); }); });
    // What Android does with share_target in manifest.webmanifest.
    const text = file(row('1', '2026-12-01 21:30:00', 'published_frogs', 'frogs', "['Limnodynastes peronii']", '2026-12-10')).buffer.toString();
    await page.evaluate(async (csv) => {
      const t = (await (await fetch('manifest.webmanifest')).json()).share_target;
      const form = document.createElement('form');
      Object.assign(form, { action: t.action, method: t.method, enctype: t.enctype });
      const input = Object.assign(document.createElement('input'), { type: 'file', name: t.params.files[0].name });
      const files = new DataTransfer();
      files.items.add(new File([csv], 'user-captures.csv', { type: 'text/csv' }));
      input.files = files.files;
      form.append(input);
      document.body.append(form);
      form.submit();
    }, text);
    await expect(page.locator('.me-frogid')).toContainText('confirmed 1 kind of frog in 1 of your 1 recording');
    await expect(page.locator('.me-frogid')).toBeInViewport();
    expect(new URL(page.url()).hash).toBe('');
    expect(await page.evaluate(async () => Boolean(await (await caches.open('hf-opened-v1')).match('https://saved.invalid/opened')))).toBe(false);
  });
});
