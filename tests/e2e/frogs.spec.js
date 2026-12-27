// Frog listening on the live walk, with the real model and a real frog call
// played into a pretend microphone. The walk itself is made up.
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { pickWhere } from './pick-where.js';
import { fakeForecastBody } from './fake-forecast.js';

const CALL = fileURLToPath(new URL('../audio/striped-marsh-frog.wav', import.meta.url));
const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
test.use({
  permissions: ['geolocation', 'microphone'],
  geolocation: { latitude: -33.7193, longitude: 151.1501, accuracy: 6 },
  launchOptions: { executablePath: process.env.CHROME_PATH || undefined, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${CALL}`] }
});
// Loading the model and hearing two windows takes a while on a busy machine.
test.describe.configure({ timeout: 120000 });

let errors;
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  await page.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: "export const BACKUP = { projectId: '', apiKey: '' };" }));
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/api\.inaturalist\.org/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.route(/api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', body: fakeForecastBody(r.request().url()) }));
  await page.route(/portal\.spatial\.nsw\.gov\.au|mapprod3\.environment\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' }));
});
test.afterEach(() => { expect(errors, 'console and page errors').toEqual([]); });

async function startWalk(page) {
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('[data-me-pane="walks"]').click();
  await pickWhere(page, 'darri-track');
  await page.getByRole('button', { name: 'Start walk' }).click();
  await expect(page.locator('.wk-panel')).toBeVisible();
}
const hide = (page, hidden) => page.evaluate((h) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);
const walk = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hf.activeWalk.v1')));

test('frog switch: hears a Striped Marsh Frog, adds it, lets go of the microphone and carries on @site', async ({ page }) => {
  await page.addInitScript(() => {
    window.__mics = [];
    window.__sent = [];
    navigator.canShare = () => true;
    navigator.share = async ({ files }) => { window.__sent.push([files[0].name, files[0].type, files[0].size]); };
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => { const s = await real(c); window.__mics.push({ c, track: s.getAudioTracks()[0] }); return s; };
  });
  await startWalk(page);
  const toggle = page.locator('[data-wk-listen]');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => window.__mics.length), 'off until he turns it on').toBe(0);
  await toggle.click();
  const frog = page.locator('[data-frog="striped-marsh-frog"]');
  await expect(frog).toContainText('Likely', { timeout: 60000 });
  await expect(frog).toContainText('calling now');
  await expect(frog).toContainText('Floating at the edge');
  await expect(page.locator('.fl')).toContainText('Only calls you add are kept');
  expect(await page.evaluate(() => window.__mics[0].c.audio.echoCancellation)).toBe(false);

  await frog.locator('[data-fl-add]').click();
  await expect(frog.locator('[data-fl-add]')).toHaveText('Added');
  expect((await walk(page)).finds['striped-marsh-frog']).toMatchObject({ how: 'heard', guess: true });
  await expect(page.locator('#map .hf-find')).toHaveCount(1);
  await page.locator('[data-wk-find]').click();
  await expect(page.locator('.wk-panel [data-species="striped-marsh-frog"]')).toContainText('likely heard');
  await page.locator('[data-wk-done]').click();

  await frog.getByRole('button', { name: 'Send to iNaturalist' }).click();
  await expect.poll(() => page.evaluate(() => window.__sent.length)).toBe(1);
  const [name, type, size] = (await page.evaluate(() => window.__sent))[0];
  expect([name, type]).toEqual(['striped-marsh-frog.wav', 'audio/wav']);
  expect(size).toBeGreaterThan(3 * 32000 * 2);

  // Off to FrogID and back.
  await hide(page, true);
  await expect(page.locator('.fl')).toHaveAttribute('data-phase', 'away');
  expect(await page.evaluate(() => window.__mics.at(-1).track.readyState)).toBe('ended');
  await hide(page, false);
  await expect(page.locator('.fl')).toHaveAttribute('data-phase', 'listen', { timeout: 30000 });
  expect(await page.evaluate(() => window.__mics.length)).toBe(2);
  await expect(frog).toBeVisible();

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(frog).toHaveCount(0);
  expect(await page.evaluate(() => window.__mics.every((m) => m.track.readyState === 'ended'))).toBe(true);

  // The call is on the night review, to play or send later.
  await page.locator('[data-wk-finish]').click();
  await expect(page.locator('.wk-panel')).toBeVisible();
  await page.locator('[data-wk-finish]').click();
  const find = page.locator('.rv-find[data-find="striped-marsh-frog"]');
  await expect(find).toContainText('likely heard');
  await find.locator('summary').click();
  await expect(find.locator('audio')).toBeVisible();
  await page.waitForTimeout(300);
  await find.getByRole('button', { name: 'Send to iNaturalist' }).click();
  await expect.poll(() => page.evaluate(() => window.__sent.length)).toBe(2);
});

test('frog switch: still on after Android closes the page, and needs no second download', async ({ page }) => {
  const asked = [];
  page.on('request', (r) => { if (/vendor\/(frog-sound|ort)\//.test(r.url())) asked.push(r.url()); });
  await startWalk(page);
  await page.locator('[data-wk-listen]').click();
  await expect(page.locator('.fl')).toHaveAttribute('data-phase', 'listen', { timeout: 60000 });
  expect(asked.length).toBe(4);
  await page.route(/vendor\/(frog-sound|ort)\//, (r) => r.abort());
  await page.reload();
  await expect(page.locator('.wk-panel')).toBeVisible();
  await expect(page.locator('.fl')).toHaveAttribute('data-phase', 'listen', { timeout: 60000 });
  expect(asked.length).toBe(4);
});

test('frog switch: a blocked microphone and a lost download say so plainly', async ({ page }) => {
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError')); });
  await startWalk(page);
  await page.route(/vendor\/frog-sound\/frogs\.onnx/, (r) => r.fulfill({ body: 'cut off' }));
  const toggle = page.locator('[data-wk-listen]');
  await toggle.click();
  await expect(page.locator('.fl')).toContainText('It needs signal once');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await page.unroute(/vendor\/frog-sound\/frogs\.onnx/);
  await toggle.click();
  await expect(page.locator('.fl')).toContainText('The microphone is blocked', { timeout: 60000 });
});

test('a likely heard frog becomes heard once iNaturalist agrees', async ({ page }) => {
  await page.route(/api\.inaturalist\.org\/v1\/observations\?.*d1=/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [
    { id: 1, observed_on: '2026-12-01', time_observed_at: '2026-12-01T21:30:00+11:00', location: '-33.7193,151.1501', positional_accuracy: 10, quality_grade: 'research', sounds: [{ id: 1 }], photos: [], taxon: { id: 22039, rank: 'species', name: 'Limnodynastes peronii', ancestor_ids: [20978, 22039] } }
  ] }) }));
  await page.addInitScript(() => {
    if (localStorage.getItem('hf.walkLogs.v1')) return;
    localStorage.setItem('hf.inatUser.v1', 'made-up-tester');
    localStorage.setItem('hf.walkLogs.v1', JSON.stringify([{ id: '2026-12-01-darri-track', date: '2026-12-01', spotId: 'darri-track', hours: 2, method: 'walk', startedAt: '2026-12-01T10:00:00Z', endedAt: '2026-12-01T12:00:00Z', targets: [], track: [[-33.7193, 151.1501, '2026-12-01T10:05:00Z'], [-33.7203, 151.1511, '2026-12-01T10:40:00Z']],
      found: [{ speciesId: 'striped-marsh-frog', how: 'heard', guess: true }, { speciesId: 'common-eastern-froglet', how: 'heard', guess: true }] }]));
  });
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('[data-me-pane="walks"]').click();
  const found = () => page.evaluate(() => JSON.parse(localStorage.getItem('hf.walkLogs.v1'))[0].found.map((f) => [f.speciesId, Boolean(f.guess)]));
  await expect.poll(found).toEqual([['striped-marsh-frog', false], ['common-eastern-froglet', true]]);
});
