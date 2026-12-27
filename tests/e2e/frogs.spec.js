// Frog listening on the live walk, with the real model and a real frog call
// played into a pretend microphone. The walk itself is made up.
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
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
  await page.locator('#tab-log select').selectOption('darri-track');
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
  await expect(page.locator('.fl')).toContainText('Nothing is recorded');
  expect(await page.evaluate(() => window.__mics[0].c.audio.echoCancellation)).toBe(false);

  await frog.getByRole('button').click();
  await expect(frog.getByRole('button')).toHaveText('Added');
  expect((await walk(page)).finds['striped-marsh-frog']).toMatchObject({ how: 'heard', guess: true });
  await expect(page.locator('#map .hf-find')).toHaveCount(1);
  await page.locator('[data-wk-find]').click();
  await expect(page.locator('.wk-panel [data-species="striped-marsh-frog"]')).toContainText('likely heard');
  await page.locator('[data-wk-done]').click();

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
