import { test, expect } from '@playwright/test';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const WALK = { id: '2030-01-02-test', date: '2030-01-02', spotId: 'test', hours: 2, method: 'walk', found: [], targets: [], modelVersion: 'none', weatherNote: 'made up' };

test.beforeEach(async ({ page }, info) => {
  info.errors_ = [];
  page.on('pageerror', (e) => info.errors_.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') info.errors_.push(m.text()); });
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/portal\.spatial\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'application/json', body: '{"type":"FeatureCollection","features":[]}' }));
  await page.route(/api\.open-meteo\.com|api\.inaturalist\.org/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
});
test.afterEach(async ({}, info) => { expect(info.errors_).toEqual([]); });

const config = (page, body) => page.route(/src\/backup-config\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: `export const BACKUP = ${JSON.stringify(body)};` }));
async function openMe(page) {
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
}

test('no database set up: the app shows no backup', async ({ page }) => {
  await config(page, { projectId: '', apiKey: '' });
  await openMe(page);
  await expect(page.getByLabel('Personalise')).toBeVisible();
  await expect(page.locator('[data-backup]')).toHaveCount(0);
});

test('create an account: walks go up and the wording changes', async ({ page }) => {
  await config(page, { projectId: 'demo', apiKey: 'fake' });
  const sent = [];
  await page.route(/identitytoolkit\.googleapis\.com/, (r) => r.fulfill({ json: { localId: 'u1', idToken: 't', refreshToken: 'r', expiresIn: '3600' } }));
  await page.route(/firestore\.googleapis\.com/, (r) => {
    if (r.request().method() === 'POST') sent.push(...r.request().postDataJSON().writes);
    return r.fulfill({ json: r.request().method() === 'POST' ? { writeResults: [] } : {} });
  });
  await page.addInitScript((w) => { if (!localStorage.getItem('hf.walkLogs.v1')) localStorage.setItem('hf.walkLogs.v1', JSON.stringify([w])); }, WALK);
  await openMe(page);
  const card = page.locator('[data-backup]');
  await card.getByLabel('Email').fill('someone@test.example');
  await card.getByLabel('Password').fill('short');
  await card.getByRole('button', { name: 'Create account' }).click();
  await expect(card).toContainText('at least 10 characters');
  await card.getByLabel('Email').fill('someone@test.example');
  await card.getByLabel('Password').fill('long-enough-one');
  await card.getByRole('button', { name: 'Create account' }).click();
  await expect(card).toContainText('Backed up');
  const put = sent.find((w) => w.update.name.endsWith(`walks/${WALK.id}`));
  expect(JSON.parse(put.update.fields.json.stringValue)).toEqual(WALK);
  expect(put.currentDocument).toEqual({ exists: false });
  await page.locator('[data-me-pane="walks"]').click();
  await expect(page.locator('.lg-export')).toContainText('private online backup');
  await card.getByRole('button', { name: 'Turn off on this phone' }).click();
  await expect(card.getByRole('button', { name: 'Create account' })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hf.walkLogs.v1')).length)).toBe(1);
});
