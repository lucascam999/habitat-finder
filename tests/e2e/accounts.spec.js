import { test, expect, chromium, devices } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { routeFakeForecast } from './fake-forecast.js';
import { fakeFirebase } from '../fake-firebase.js';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const PASS = 'long-enough-one';
const WALK = { id: '2030-01-02-darri-track', date: '2030-01-02', spotId: 'darri-track', hours: 2, method: 'walk', found: [{ speciesId: 'diamond-python', how: 'seen' }], targets: [], modelVersion: 'none', weatherNote: 'made up' };

// A real browser profile on disk, so closing and reopening is the real thing.
async function openPhone(dir, fire, errors) {
  const { defaultBrowserType, ...pixel } = devices['Pixel 7'];
  const ctx = await chromium.launchPersistentContext(dir, { ...pixel, executablePath: process.env.CHROME_PATH || undefined, baseURL: 'http://127.0.0.1:4173', serviceWorkers: 'block' });
  await ctx.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await ctx.route(/portal\.spatial\.nsw\.gov\.au|environment\.nsw\.gov\.au/, (r) => r.fulfill({ json: { type: 'FeatureCollection', features: [] } }));
  await ctx.route(/api\.inaturalist\.org/, (r) => r.fulfill({ json: {} }));
  await routeFakeForecast(ctx);
  await fire.route(ctx);
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  return { ctx, page };
}
const card = (page) => page.locator('[data-backup]');
const me = (page) => page.getByRole('tab', { name: 'Me' }).click();
async function enter(page, email, button) {
  await card(page).getByRole('button', { name: 'Log in or join' }).click();
  await card(page).getByLabel('Email').fill(email);
  await card(page).getByLabel('Password').fill(PASS);
  await card(page).getByRole('button', { name: button, exact: true }).click();
}

test('look around, log in to an account, close and reopen, log out, start a new one empty', async () => {
  test.setTimeout(90000);
  const fire = fakeFirebase();
  const errors = [];
  const dir = mkdtempSync(join(tmpdir(), 'hf-phone-'));
  try {
    // An account that already holds a walk and a target.
    await fire.fetcher('https://identitytoolkit.googleapis.com/v1/accounts:signUp', { body: JSON.stringify({ email: 'one@test.example', password: PASS }) });
    const { prints, changedAt } = await import('../../src/backup-core.js');
    const put = (path, fields) => fire.docs.set(`users/u1/${path}`, { updateTime: 't0', fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'boolean' ? { booleanValue: v } : { stringValue: v }])) });
    put(`walks/${WALK.id}`, { json: JSON.stringify(WALK), ...prints(WALK), date: WALK.date, changedAt: changedAt(WALK), deleted: false });
    put('versions/profile', { json: JSON.stringify({ 'hf-targets': '["bandy-bandy"]' }), savedAt: '2030-01-02T00:00:00Z' });

    // Fresh, with no account: everything to look at, nothing to record.
    let { ctx, page } = await openPhone(dir, fire, errors);
    await page.locator('[data-welcome-skip]').click();
    await me(page);
    await expect(page.locator('.me-head')).toContainText('0 walks');
    await page.locator('[data-me-pane="walks"]').click();
    await expect(page.locator('[data-needs-login]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start walk' })).toHaveCount(0);

    // Into the first account.
    await enter(page, 'one@test.example', 'Log in');
    await expect(card(page)).toContainText('one@test.example');
    await expect(card(page)).toContainText('You are logged in');
    await expect(page.locator('.me-head')).toContainText('1 species');
    await expect(page.locator('.me-head')).toContainText('1 walk');
    await page.locator('[data-me-pane="targets"]').click();
    await expect(page.locator('[data-pane="targets"]')).toContainText('Bandy-bandy');
    await expect(card(page)).not.toContainText('Claude');

    // Close the app fully and open it again: still logged in.
    await ctx.close();
    ({ ctx, page } = await openPhone(dir, fire, errors));
    await expect(page.locator('#welcome')).toHaveCount(0);
    await me(page);
    await expect(card(page)).toContainText('one@test.example');
    await expect(page.locator('.me-head')).toContainText('1 walk');

    // Log out: nothing of theirs is left on the phone.
    await card(page).getByRole('button', { name: 'Log out' }).click();
    await expect(card(page)).toContainText('Not logged in');
    await expect(card(page)).toContainText('Logged out');
    await expect(page.locator('.me-head')).toContainText('0 species');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/one@test|bandy|darri-track-?\\?"|2030-01-02/);

    // Still logged out after closing.
    await ctx.close();
    ({ ctx, page } = await openPhone(dir, fire, errors));
    await me(page);
    await expect(card(page)).toContainText('Not logged in');

    // A new account starts empty and can record.
    await enter(page, 'two@test.example', 'Create account');
    await expect(card(page)).toContainText('two@test.example');
    await expect(page.getByLabel('iNaturalist username'), 'a new account is offered this straight away').toBeVisible();
    await expect(page.locator('.me-head')).toContainText('0 species');
    await expect(page.locator('.me-head')).toContainText('0 walks');
    await page.locator('[data-me-pane="walks"]').click();
    await expect(page.getByRole('button', { name: 'Start walk' })).toBeVisible();
    await expect(card(page)).toContainText('Backed up');
    expect([...fire.docs.keys()].filter((k) => k.startsWith('users/u2/'))).toEqual(['users/u2/versions/profile']);
    await ctx.close();
    expect(errors).toEqual([]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('log out with no signal warns first, and nothing is lost', async () => {
  test.setTimeout(60000);
  const fire = fakeFirebase();
  const dir = mkdtempSync(join(tmpdir(), 'hf-phone-'));
  try {
    const { ctx, page } = await openPhone(dir, fire, []);
    await page.locator('[data-welcome-skip]').click();
    await me(page);
    await card(page).getByRole('button', { name: 'Log in or join' }).click();
    await card(page).getByLabel('Email').fill('one@test.example');
    await card(page).getByLabel('Password').fill('short');
    await card(page).getByRole('button', { name: 'Create account' }).click();
    await expect(card(page)).toContainText('at least 10 characters');
    await card(page).getByLabel('Password').fill(PASS);
    await card(page).getByRole('button', { name: 'Create account' }).click();
    await expect(card(page)).toContainText('Backed up');
    fire.down = true;
    await page.evaluate((w) => localStorage.setItem('hf.walkLogs.v1', JSON.stringify([w])), WALK);
    await card(page).getByRole('button', { name: 'Log out' }).click();
    await expect(page.locator('[data-logout-warning]')).toBeVisible();
    await card(page).getByRole('button', { name: 'Log out anyway' }).click();
    await expect(card(page)).toContainText('Not logged in');
    await expect(page.locator('.me-head')).toContainText('0 walks');
    fire.down = false;
    await enter(page, 'one@test.example', 'Log in');
    await expect(page.locator('.me-head')).toContainText('1 walk');
    await expect(card(page)).toContainText('Backed up');
    expect(fire.docs.has(`users/u1/walks/${WALK.id}`)).toBe(true);
    await ctx.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
