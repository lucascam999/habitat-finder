import { test, expect } from '@playwright/test';
import { recordFailedRequests } from './request-errors.js';

const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  recordFailedRequests(page, errors);
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (route) =>
    route.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.route(/api\.open-meteo\.com|api\.met\.no|raw\.githubusercontent\.com|api\.inaturalist\.org|firestore\.googleapis\.com/, (route) =>
    route.fulfill({ contentType: 'application/json', body: '{}' }));
  testInfo.errors_ = errors;
});
test.afterEach(async ({}, testInfo) => { expect(testInfo.errors_, 'console and page errors').toEqual([]); });

async function open(page, at = '') {
  await page.goto(`/index.html${at}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}
const tab = (page) => page.locator('#tab-explore');
async function list(page) {
  await page.click('[data-tab="explore"]');
  await tab(page).getByRole('button', { name: 'Regions' }).click();
}

test('explore: regions, calendar and the state buttons show the same regions @site', async ({ page }) => {
  await open(page);
  await list(page);
  const cards = tab(page).locator('.ex-card');
  await expect(cards.first()).toBeVisible();
  const n = await cards.count();
  expect(n).toBeGreaterThan(3);
  // The photo is really there, and says whose it is.
  await expect.poll(() => cards.first().locator('img').evaluate((i) => i.naturalWidth)).toBeGreaterThan(300);
  await expect(cards.first().locator('.ex-credit')).toHaveText(/\w/);
  expect((await cards.locator('.ex-credit').allTextContents()).filter((t) => /CC[ 0]/.test(t))).toEqual([]);
  // Its licence and the original are behind a tap on the name, on the region's own page.
  await cards.first().click();
  const by = tab(page).locator('.ex-photos .by').first();
  await expect(by.locator('a').first()).toBeHidden();
  await by.locator('summary').click();
  await expect(by.locator('a').first()).toHaveAttribute('href', /creativecommons\.org/);
  await expect(by.locator('a').nth(1)).toBeVisible();
  await tab(page).locator('[data-explore-back]').click();
  await tab(page).getByRole('button', { name: 'Calendar' }).click();
  await expect(tab(page).locator('.ex-row')).toHaveCount(n);
  await expect(tab(page).locator('.ex-row').first().locator('.ex-strip i')).toHaveCount(12);
  await tab(page).locator('[data-place="NSW"]').click();
  await expect(tab(page).locator('[data-place="NSW"]')).toHaveAttribute('aria-pressed', 'true');
  // Each state shows only some of the regions, and together they make the whole list.
  const places = (await tab(page).locator('[data-place]').evaluateAll((all) => all.map((x) => x.dataset.place))).filter((p) => p !== 'All');
  expect(places).toEqual(expect.arrayContaining(['ACT', 'NSW']));
  const seen = [];
  for (const place of places) {
    await tab(page).locator(`[data-place="${place}"]`).click();
    await expect(tab(page).locator(`[data-place="${place}"]`)).toHaveAttribute('aria-pressed', 'true');
    const some = await tab(page).locator('.ex-row').count();
    expect(some).toBeGreaterThan(0);
    expect(some).toBeLessThan(n);
    seen.push(some);
  }
  expect(seen.reduce((a, b) => a + b, 0)).toBe(n);
  // Nothing pushes the page wider than the phone.
  expect(await page.evaluate(() => document.getElementById('sheet').scrollWidth <= innerWidth)).toBe(true);
});

test('explore: sorting by most species', async ({ page }) => {
  await open(page);
  await list(page);
  await tab(page).getByLabel('Sort regions').selectOption('species');
  // Big enough to tap, like every other control.
  expect((await tab(page).getByLabel('Sort regions').boundingBox()).height).toBeGreaterThanOrEqual(40);
  const counts = (await tab(page).locator('.ex-nums b').allTextContents()).map(parseFloat);
  expect(counts).toEqual([...counts].sort((a, b) => b - a));
});

test('explore: the search finds a region by town, state and animal, and keeps it on the way back', async ({ page }) => {
  await open(page);
  await list(page);
  const search = tab(page).getByLabel('Search regions');
  const cards = tab(page).locator('.ex-card');
  const all = await cards.count();
  await search.pressSequentially('kuranda');
  await expect(search).toBeFocused();
  await expect(cards.first()).toHaveAttribute('data-region', 'cairns-daintree');
  await search.fill('frogs in victoria');
  await expect.poll(() => cards.count()).toBeGreaterThan(5);
  // Mount Victoria, in NSW, comes after the state itself.
  for (const text of (await cards.locator('.ex-sub').allTextContents()).slice(0, 10)) expect(text).toMatch(/^VIC/);
  await search.fill('death adder');
  await expect(cards.first().locator('.ex-reason')).toContainText('Death Adder');
  // A match in another state is offered, never hidden.
  await tab(page).locator('[data-place="NSW"]').click();
  await tab(page).getByLabel('Search regions').fill('cairns');
  await expect(cards).toHaveCount(0);
  await tab(page).locator('.ex-elsewhere').click();
  await expect(cards.first()).toHaveAttribute('data-region', 'cairns-daintree');
  await cards.first().click();
  await expect(tab(page).locator('h2')).toHaveText('Cairns and the Daintree');
  await page.goBack();
  await expect(tab(page).getByLabel('Search regions')).toHaveValue('cairns');
  await tab(page).getByLabel('Search regions').fill('');
  await expect(cards).toHaveCount(all);
});

test('explore: a town in no list is looked up, and brings the regions around it', async ({ page }) => {
  await page.route(/geocoding-api\.open-meteo\.com/, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(
    route.request().url().includes('byron') ? { results: [{ name: 'Byron Bay', admin1: 'New South Wales', country_code: 'AU', latitude: -28.643, longitude: 153.615 }] } : {}) }));
  await open(page);
  await list(page);
  await tab(page).getByLabel('Search regions').fill('byron bay');
  await expect(tab(page).locator('[data-region="border-ranges"] .ex-reason')).toContainText('Byron Bay');
  await tab(page).getByLabel('Search regions').fill('zzzz');
  await expect(tab(page).locator('.empty')).toContainText('No place with that name');
});

test('explore: a region opens its walks and comes back to where you were', async ({ page }) => {
  await open(page);
  await list(page);
  const card = tab(page).locator('.ex-card').nth(4);
  await card.scrollIntoViewIfNeeded();
  const id = await card.getAttribute('data-region');
  const name = await card.locator('b').first().textContent();
  await card.click();
  await expect(tab(page).locator('h2')).toHaveText(name);
  await expect(tab(page).locator('.ex-map path').first()).toBeAttached();
  const spot = tab(page).locator('.ex-spot').first();
  const spotId = await spot.getAttribute('data-explore-spot');
  await spot.click();
  await expect(page.locator('#tab-spot')).toHaveAttribute('data-spot', spotId);
  // The phone's back button: spot, region, list.
  await page.goBack();
  await expect(tab(page).locator('h2')).toHaveText(name);
  await expect(page.locator('body')).toHaveAttribute('data-view', 'explore');
  await page.goBack();
  await expect(tab(page).locator('h2')).toHaveText('Explore');
  await expect(tab(page).locator(`[data-region="${id}"]`)).toBeInViewport();
});

test('explore: a species opens in Intel, and a refresh keeps the region open', async ({ page }, testInfo) => {
  await open(page, '#region=myall-port-stephens');
  await expect(tab(page).locator('h2')).toHaveText('Myall Lakes and Port Stephens');
  // Refreshing cancels whatever is still loading, which the browser reports as aborted requests.
  // Only those, and only while leaving, are dropped (the same as refresh.spec.js).
  const before = testInfo.errors_.length;
  await page.reload();
  testInfo.errors_.push(...testInfo.errors_.splice(before).filter((e) => !e.endsWith('(net::ERR_ABORTED)')));
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(tab(page).locator('h2')).toHaveText('Myall Lakes and Port Stephens');
  await tab(page).locator('[data-explore-back]').click();
  await expect(tab(page).locator('h2')).toHaveText('Explore');
  await tab(page).getByRole('button', { name: 'Regions' }).click();
  await tab(page).locator('[data-region="myall-port-stephens"]').click();
  await tab(page).locator('[data-species="southern-death-adder"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'intel');
  await expect(page.locator('#tab-intel')).toContainText('Death Adder');
  expect(new URL(page.url()).hash).not.toContain('region');
});

/** Made-up plans for real regions, dated from the phone's own today. */
async function withTrips(page, animals = (r) => r.speciesFound.slice(0, 12)) {
  await page.route(/\/trips\/trips\.json/, async (route) => {
    const { timesFrom, addDays } = await import('../../src/trips-core.js');
    const { localDate } = await import('../../src/scoring/live.js');
    const { readFileSync } = await import('node:fs');
    const { spotsByRegion } = await import('../../src/explore-core.js');
    const { regions } = JSON.parse(readFileSync('data/explore-regions.json'));
    const found = spotsByRegion(regions, JSON.parse(readFileSync('data/spots.json')).spots);
    const today = localDate();
    const times = timesFrom(today).map((t, k) => ({
      ...t, basis: k === 0 ? 'forecast' : k === 1 ? 'part' : 'usual',
      trips: regions.slice(0, 30).map((r, i) => {
        const ids = found.get(r.id).map((s) => s.id);
        const value = 40 - ((i * 7 + k * 5) % 30);
        return { region: r.id, nights: [0, 1, 2].map((n) => addDays(t.from, n + 1)), value, rank: value, pct: 80, suits: 0.8, walks: ids.slice(0, 3), days: ids.slice(3, 4), spare: ids.slice(4, 6), species: animals(r).map((id, n) => [id, 0.5 - n * 0.03]), weather: k ? { from: 'usual', evening: 21, wet: 0.4, moon: 0.1 } : { from: 'forecast', evening: 22, rain72: 12, gust: 48, moon: 0.7 } };
      })
    }));
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ schemaVersion: 1, date: today, times }) });
  });
}

test('trips: pick a time, a range of places, each named once, and a plan behind each @site', async ({ page }) => {
  await withTrips(page);
  await open(page);
  await page.click('[data-tab="explore"]');
  const times = tab(page).locator('[data-time]');
  const cards = tab(page).locator('.ex-trip');
  await expect(cards).toHaveCount(3);
  const n = await times.count();
  expect(n).toBeGreaterThan(6);
  await expect(times.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(tab(page)).toContainText('From the weather forecast');
  const names = [];
  for (let i = 0; i < n; i++) {
    await times.nth(i).click();
    await expect(times.nth(i)).toHaveAttribute('aria-pressed', 'true');
    await expect(times.nth(i)).toBeInViewport({ ratio: 0.9 });
    names.push(...await cards.locator('.ex-top b').allTextContents());
  }
  expect(names.length).toBeGreaterThan(20);
  expect(new Set(names).size).toBe(names.length);
  await expect(tab(page)).toContainText('An estimate');
  // A day is never a number out of 10.
  expect(await tab(page).innerText()).not.toMatch(/\/100?\b|out of 100?\b/);
  await tab(page).locator('.ex-more-trips').click();
  await expect(cards).toHaveCount(30);
  expect(await page.evaluate(() => document.getElementById('sheet').scrollWidth <= innerWidth)).toBe(true);

  await times.nth(3).click();
  const picked = await times.nth(3).textContent();
  const name = await cards.first().locator('.ex-top b').textContent();
  await cards.first().click();
  await expect(tab(page).locator('h2')).toHaveText(name);
  await expect(tab(page)).toContainText('Around');
  await expect(tab(page).locator('.ex-night')).toHaveCount(3);
  await expect(tab(page).locator('.ex-map path').first()).toBeAttached();
  await expect(tab(page).locator('.ex-chance').first()).toHaveText(/^\d+%$/);
  expect(await page.evaluate(() => document.getElementById('sheet').scrollWidth <= innerWidth)).toBe(true);
  // A walk, then back: the plan, the region's own page, the plan, the list.
  await tab(page).locator('.ex-night .ex-spot').first().click();
  await expect(page.locator('#tab-spot')).toBeVisible();
  await page.goBack();
  await expect(tab(page).locator('.ex-night')).toHaveCount(3);
  await tab(page).locator('[data-about-region]').click();
  await expect(tab(page)).toContainText('Worth looking for');
  await page.goBack();
  await expect(tab(page).locator('.ex-night')).toHaveCount(3);
  // The list is as it was left.
  await page.goBack();
  await expect(tab(page).locator('[data-time][aria-pressed="true"]')).toHaveText(picked);
});

test('trips: the animals go targets, then not near the start, then near it, and filter by kind @site', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hf-targets', JSON.stringify(['striped-marsh-frog'])));
  await withTrips(page, () => ['perons-tree-frog', 'common-tree-snake', 'boyds-forest-dragon', 'striped-marsh-frog', 'australian-scrub-python', 'cane-toad']);
  await open(page);
  await page.click('[data-tab="explore"]');
  await tab(page).locator('.ex-trip').first().click();
  const ids = (part) => tab(page).locator(`[data-finds="${part}"] [data-species]`).evaluateAll((all) => all.map((n) => n.dataset.species));
  const kind = (id) => tab(page).locator(`[data-trip-kind="${id}"]`);
  await expect(kind('all')).toHaveAttribute('aria-pressed', 'true');
  expect(await tab(page).locator('[data-finds]').evaluateAll((all) => all.map((n) => n.dataset.finds))).toEqual(['targets', 'different', 'same']);
  expect(await ids('targets')).toEqual(['striped-marsh-frog']);
  expect(await ids('different')).toEqual(['boyds-forest-dragon', 'australian-scrub-python']);
  expect(await ids('same')).toEqual(['perons-tree-frog', 'common-tree-snake', 'cane-toad']);
  await kind('snakes').click();
  await expect(kind('snakes')).toHaveAttribute('aria-pressed', 'true');
  await expect(tab(page).locator('[data-finds="targets"]')).toHaveCount(0);
  expect(await ids('different')).toEqual(['australian-scrub-python']);
  expect(await ids('same')).toEqual(['common-tree-snake']);
  // Still picked after an animal's page and back.
  await tab(page).locator('[data-species="australian-scrub-python"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'intel');
  await page.goBack();
  await expect(kind('snakes')).toHaveAttribute('aria-pressed', 'true');
  await expect(tab(page).locator('[data-finds="different"] [data-species]')).toHaveCount(1);
  expect(await page.evaluate(() => document.getElementById('sheet').scrollWidth <= innerWidth)).toBe(true);
});

test('trips: how far and which state narrow the trips, and can be cleared @site', async ({ page }) => {
  await withTrips(page);
  await open(page);
  await page.click('[data-tab="explore"]');
  const cards = tab(page).locator('.ex-trip');
  const far = tab(page).getByLabel('How far');
  const kms = async () => {
    if (await tab(page).locator('.ex-more-trips').count()) await tab(page).locator('.ex-more-trips').click();
    return (await cards.locator('.ex-sub').allTextContents()).map((t) => parseInt(t, 10));
  };
  await expect(cards).toHaveCount(3);
  await far.selectOption('near');
  await expect(far).toBeFocused();
  const near = await kms();
  expect(near.length).toBeGreaterThan(3);
  expect(Math.max(...near)).toBeLessThanOrEqual(250);
  await far.selectOption('drive');
  const drive = await kms();
  expect(drive.length).toBeGreaterThan(0);
  expect(Math.min(...drive)).toBeGreaterThanOrEqual(250);
  expect(Math.max(...drive)).toBeLessThanOrEqual(600);
  await tab(page).getByLabel('State or country').selectOption('ACT');
  await far.selectOption('fly');
  await expect(cards).toHaveCount(0);
  await tab(page).locator('.ex-elsewhere').click();
  await expect(far).toHaveValue('any');
  await expect(cards).toHaveCount(3);
  expect(await page.evaluate(() => document.getElementById('sheet').scrollWidth <= innerWidth)).toBe(true);
});

test('trips: with no plans to be had it says so, and the regions are still there', async ({ page }) => {
  await open(page);
  await page.click('[data-tab="explore"]');
  await expect(tab(page)).toContainText('could not be loaded');
  await tab(page).getByRole('button', { name: 'Regions' }).click();
  await expect(tab(page).locator('.ex-card').first()).toBeVisible();
});

test('explore: a photo that fails to load is asked for again', async ({ page }) => {
  await open(page);
  let asked = 0;
  await page.route(/data\/explore\/.+\.jpg/, (r) => (asked++ ? r.fallback() : r.fulfill({ status: 200, contentType: 'image/jpeg', body: 'cut off' })));
  await list(page);
  // Until it comes there is a plain box, not a broken picture with words over it.
  await expect(tab(page).locator('.ex-pic img.waiting')).toHaveCSS('opacity', '0');
  await expect(tab(page).locator('.ex-pic img.waiting')).toHaveCount(0);
  await expect.poll(() => tab(page).locator('.ex-pic img').first().evaluate((i) => i.naturalWidth)).toBeGreaterThan(300);
});

/** Holds back the areas of a region and leaves its last listed spot out of them, as an old copy on a phone would. */
async function slowRegion(page, region, which = (all) => all.at(-1).id) {
  const { readFileSync } = await import('node:fs');
  const { spotsByRegion } = await import('../../src/explore-core.js');
  const { regions } = JSON.parse(readFileSync('data/explore-regions.json'));
  const all = JSON.parse(readFileSync('data/spots.json')).spots;
  const gone = which(spotsByRegion(regions, all).get(region));
  let release;
  const held = new Promise((done) => { release = done; });
  await page.route(/data\/areas\/[a-z0-9-]+\.json/, async (route) => {
    const area = JSON.parse(readFileSync(`data/areas/${route.request().url().match(/areas\/([a-z0-9-]+)\.json/)[1]}.json`));
    if (!area.spots.some((s) => s.id === gone)) { await route.fallback(); return; }
    await held;
    for (const [k, v] of Object.entries(area)) if (Array.isArray(v)) area[k] = v.filter((x) => x.id !== gone);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(area) });
  });
  return { gone, release };
}

test('explore: a tap still opens its spot when the region fills in under the finger', async ({ page }) => {
  const { gone, release } = await slowRegion(page, 'cairns-daintree');
  await open(page);
  await list(page);
  await tab(page).locator('[data-region="cairns-daintree"]').click();
  await expect(tab(page).locator(`[data-explore-spot="${gone}"]`)).toBeAttached();
  await tab(page).locator('details.ex-more', { hasText: 'more walks' }).locator('summary').click();
  const row = tab(page).locator('.ex-spot:visible').nth(9);
  const id = await row.getAttribute('data-explore-spot');
  await row.scrollIntoViewIfNeeded();
  const box = await row.boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  release();
  await page.waitForTimeout(1500); // the area has joined by now
  await expect(tab(page).locator(`[data-explore-spot="${gone}"]`)).toBeAttached(); // not drawn over yet
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('#tab-spot')).toHaveAttribute('data-spot', id);
  await expect(page.locator('#tab-spot h2').first()).toBeInViewport(); // opened at its top
  // Back on the region: the fold is still open, and the spot this phone does not have is not offered.
  await page.goBack();
  await expect(tab(page).locator(`[data-explore-spot="${id}"]`)).toBeInViewport();
  await expect(tab(page).locator(`[data-explore-spot="${gone}"]`)).toHaveCount(0);
});

test('explore: with no finger down the region fills in, and the row looked at stays put', async ({ page }) => {
  const { gone, release } = await slowRegion(page, 'cairns-daintree');
  await open(page);
  await list(page);
  await tab(page).locator('[data-region="cairns-daintree"]').click();
  const row = tab(page).locator('.ex-spot').nth(3);
  await row.scrollIntoViewIfNeeded();
  const before = await row.boundingBox();
  release();
  await expect(tab(page).locator(`[data-explore-spot="${gone}"]`)).toHaveCount(0);
  expect(Math.abs((await row.boundingBox()).y - before.y)).toBeLessThan(3);
});

test('explore: dots on top of each other ask which spot, and each choice opens', async ({ page }) => {
  await open(page);
  await list(page);
  await tab(page).locator('[data-region="cairns-daintree"]').click();
  await page.waitForLoadState('networkidle');
  const picks = tab(page).locator('.ex-pick .ex-spot');
  // The map is drawn again when the region's spots arrive, which moves the dots: find two that touch as it is now, then tap.
  await expect(async () => {
    await tab(page).locator('.ex-map').scrollIntoViewIfNeeded({ timeout: 2000 });
    const at = await tab(page).locator('.ex-map path').evaluateAll((all) => {
      const c = all.map((p) => { const r = p.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
      return c.find((a, i) => c.some((b, j) => i !== j && Math.hypot(a[0] - b[0], a[1] - b[1]) < 9));
    });
    expect(at).toBeTruthy();
    await page.touchscreen.tap(...at);
    await expect(picks.nth(1)).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 45000 });
  const id = await picks.nth(1).getAttribute('data-explore-spot');
  await picks.nth(1).tap();
  await expect(page.locator('#tab-spot')).toHaveAttribute('data-spot', id);
});

test('a spot this copy of the app does not have says so', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { history.pushState(null, '', '#spot=not-a-real-spot'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.locator('#map-note')).toContainText('not in the copy of the app');
});

test('explore: the list does not jump when the row at the top of the screen turns out to be gone', async ({ page }, testInfo) => {
  // The first row listed, read from the page itself.
  await open(page);
  await list(page);
  await tab(page).locator('[data-region="cairns-daintree"]').click();
  await page.waitForLoadState('networkidle');
  const first = await tab(page).locator('.ex-spot').first().getAttribute('data-explore-spot');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.fulfill({ contentType: 'application/json', body: '{}' }));
  const { release } = await slowRegion(page, 'cairns-daintree', () => first);
  const earlier = testInfo.errors_.length;
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  // Photos still on their way when the page is left are dropped by the browser, which can say so a little late. Any other fault counts.
  testInfo.errors_.push(...testInfo.errors_.splice(earlier).filter((e) => !e.endsWith('(net::ERR_ABORTED)')));
  await list(page);
  await tab(page).locator('[data-region="cairns-daintree"]').click();
  await tab(page).locator(`[data-explore-spot="${first}"]`).evaluate((n) => { const s = document.getElementById('sheet'); s.scrollTop += n.getBoundingClientRect().top - s.getBoundingClientRect().top - 20; });
  const next = tab(page).locator('.ex-spot').nth(3);
  const id = await next.getAttribute('data-explore-spot');
  const before = (await next.boundingBox()).y;
  release();
  await expect(tab(page).locator(`[data-explore-spot="${first}"]`)).toHaveCount(0);
  expect(Math.abs((await tab(page).locator(`[data-explore-spot="${id}"]`).boundingBox()).y - before)).toBeLessThan(3);
});

test('explore: a region that fills in while its top is on screen stays at the top', async ({ page }) => {
  const { gone, release } = await slowRegion(page, 'cairns-daintree');
  await open(page);
  await list(page);
  await tab(page).locator('[data-region="cairns-daintree"]').click();
  release();
  await expect(tab(page).locator(`[data-explore-spot="${gone}"]`)).toHaveCount(0);
  expect(await page.locator('#sheet').evaluate((n) => n.scrollTop)).toBe(0);
});
