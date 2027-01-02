import { test, expect } from '@playwright/test';
import { fakeForecastBody } from './fake-forecast.js';
import { inDays, madeUpNights } from './made-up-nights.js';

const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test.beforeEach(async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au|arcgisonline\.com/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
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

async function openIntel(page, hash = '') {
  await page.goto(`/index.html${hash}`);
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  if (!hash) await page.getByRole('tab', { name: 'Intel' }).click();
  await expect(page.locator('#tab-intel')).toBeVisible();
}

const pane = (page, name) => page.locator('.in-tabs').getByRole('button', { name, exact: true }).click();

test('Identify gives total length, males and females, young, and names the lookalike both ways', async ({ page }) => {
  await openIntel(page, '#species=mountain-dragon');
  await expect(page.locator('.in-facts')).toContainText('total length');
  await expect(page.locator('.lk-row')).toContainText('Jacky Dragon');
  await pane(page, 'Identify');
  const tab = page.locator('[data-pane="identify"]');
  await expect(tab.locator('.in-lengths')).toContainText('Total length');
  await expect(tab.getByRole('heading', { name: 'Males and females' })).toBeVisible();
  await expect(tab.getByRole('heading', { name: 'Young and adults' })).toBeVisible();
  await expect(tab.locator('[data-lookalike="jacky-dragon"]')).toContainText('tail base');
});

test('lists every species with search and group filters', async ({ page }) => {
  await openIntel(page);
  const rows = page.locator('#tab-intel [data-species-id]');
  const total = await rows.count();
  expect(total).toBeGreaterThan(100);
  await page.getByRole('searchbox', { name: 'Search species' }).fill('toadlet');
  await expect(rows.first()).toContainText('Toadlet');
  expect(await rows.count()).toBeLessThan(total);
  await page.getByRole('searchbox', { name: 'Search species' }).fill('zzzz');
  await expect(page.locator('#tab-intel')).toContainText('No species match');
  await page.getByRole('searchbox', { name: 'Search species' }).fill('');
  await page.locator('#tab-intel .in-groups').getByRole('button', { name: 'Snakes' }).click();
  const snakes = await rows.count();
  expect(snakes).toBeGreaterThan(5);
  expect(snakes).toBeLessThan(total);
  // All snakes together, each with one label for when it is active and its kind said once.
  const tags = (id) => page.locator(`#tab-intel [data-species-id="${id}"] .in-row-tags`);
  await expect(tags('bandy-bandy').locator('span')).toHaveText(['Nocturnal', 'Snake']);
  await expect(tags('red-bellied-black-snake').locator('span')).toHaveText(['Diurnal', 'Snake']);
  await expect(tags('marsh-snake').locator('span')).toHaveText(['Day and night', 'Snake']);
  await page.locator('#tab-intel .in-groups').getByRole('button', { name: 'All' }).click();
  await expect(page.locator('#tab-intel')).not.toContainText(/not a (field )?target/i);
  // Neither lives near Sydney: a search looks through every species.
  const search = page.getByRole('searchbox', { name: 'Search species' });
  await search.fill('olive delma');
  await expect(tags('olive-delma').locator('span')).toHaveText(['Crepuscular', 'Lizard']);
  await search.fill('green sea turtle');
  await expect(tags('green-sea-turtle').locator('span')).toHaveText(['Turtle']); // no source says when
});

test('a snake says how venomous it is right under its name, and a frog does not', async ({ page }) => {
  await openIntel(page, '#species=eastern-brown-snake');
  const note = page.locator('#tab-intel .in-venom');
  await expect(note).toContainText('Dangerously venomous');
  await expect(note).toContainText('Can kill');
  await expect(note).toContainText('call 000');
  // Its heading is on the screen without scrolling.
  await expect(note.locator('b').first()).toBeInViewport();
  await openIntel(page, '#species=diamond-python');
  await page.reload();
  await expect(note).toContainText('Not venomous');
  // One line, opened by a tap, and the tabs are on the first screen (Lucas, 31 Dec 2026).
  await expect(note.locator('.in-venom-aid')).toBeHidden();
  await expect(page.locator('#tab-intel .in-tabs')).toBeInViewport();
  await note.locator('summary').click();
  await expect(note.locator('.in-venom-aid')).toContainText('call 000');
  await openIntel(page, '#species=red-crowned-toadlet');
  await page.reload();
  await expect(page.locator('#tab-intel h2')).toHaveText('Red-crowned Toadlet');
  await expect(note).toHaveCount(0);
});

test('Find out more in the venom note goes to Venom and fangs on the same page', async ({ page }) => {
  await openIntel(page, '#species=eastern-brown-snake');
  await page.getByRole('button', { name: 'Find out more' }).click();
  const head = page.getByRole('heading', { name: 'Venom and fangs' });
  await expect(head).toBeInViewport();
  await expect(head).toBeFocused();
  // Clear of the bar across the top, not under it.
  const bar = await page.locator('.topbar').boundingBox();
  await expect.poll(async () => Math.round((await head.boundingBox()).y - bar.y - bar.height)).toBeGreaterThan(0);
  await expect.poll(async () => (await head.boundingBox()).y).toBeLessThan(200);
  await expect(page.locator('#tab-intel h2')).toHaveText('Eastern Brown Snake');
  const part = page.locator('.in-sec', { has: head });
  await expect(part.locator('h4')).toHaveText(['Type of venom', 'Fangs', 'How a bite works']);
  await expect(part.locator('.in-fang')).toHaveCount(2);
  await expect(part.locator('.in-fang').last()).toContainText('Coastal Taipan');
  await openIntel(page, '#species=diamond-python');
  await page.reload();
  await page.locator('#tab-intel .in-venom summary').click(); // one line until opened
  await page.getByRole('button', { name: 'Find out more' }).click();
  await expect(part.locator('h4').last()).toHaveText('How it catches food');
  await expect(part.locator('.in-fang')).toHaveCount(0);
});

test('lookalikes: side by side, open the other one, and back again', async ({ page }) => {
  await openIntel(page);
  await page.getByRole('searchbox', { name: 'Search species' }).fill('Golden-crowned');
  await page.locator('#tab-intel [data-species-id="golden-crowned-snake"]').click();
  // The row under the name opens Identify at the comparison.
  await page.locator('.lk-row').click();
  await expect(page.locator('.in-tabs').getByRole('button', { name: 'Identify' })).toHaveAttribute('aria-pressed', 'true');
  const card = page.locator('[data-lookalike="dwarf-crowned-snake"]');
  await expect(card).toBeInViewport();
  await expect(card.locator('.lk-ring')).toHaveCount(2);
  await expect(card.locator('.lk-safe')).toContainText('Both are venomous.');
  await expect(card.locator('table')).toBeHidden();
  await card.getByText('More differences').click();
  await expect(card.locator('figure img')).toHaveCount(2);
  await expect(card.locator('thead th').first()).toHaveText('Golden-crowned Snake');
  await expect(card).toContainText('Pink');
  await card.getByRole('button', { name: 'Open Southern Dwarf Crowned Snake' }).click();
  await expect(page.locator('#tab-intel h2')).toHaveText('Southern Dwarf Crowned Snake');
  // The species whose page it is always comes first.
  await expect(page.locator('[data-lookalike="golden-crowned-snake"] thead th').first()).toHaveText('Southern Dwarf Crowned Snake');
  await page.getByRole('button', { name: 'Back to Golden-crowned Snake' }).click();
  await expect(page.locator('#tab-intel h2')).toHaveText('Golden-crowned Snake');
  await page.getByRole('button', { name: 'Back to all species' }).click();
  await expect(page.locator('#tab-intel [data-species-id="golden-crowned-snake"]')).toBeVisible();
});

test('tap opens the full overview, back returns to the list', async ({ page }) => {
  await openIntel(page);
  await page.getByRole('searchbox', { name: 'Search species' }).fill('Red-crowned');
  await page.locator('#tab-intel [data-species-id="red-crowned-toadlet"]').click();
  await expect(page.locator('#tab-intel h2')).toHaveText('Red-crowned Toadlet');
  await expect(page.locator('#tab-intel')).toContainText('How to find it');
  await expect(page.locator('#tab-intel [data-clean-boots]')).toContainText('chytrid');
  await expect(page.locator('#tab-intel')).toContainText('Best months');
  // Studied facts kept apart from our estimates, and fire response where a study gives one.
  const lives = page.locator('#tab-intel .in-sec', { has: page.getByRole('heading', { name: 'How it lives', includeHidden: true }) });
  await expect(lives.locator('h4')).toHaveText(['Food', 'Breeding', 'Shelter', 'Getting around', 'How often it is seen', 'After a fire', 'What this suggests our estimate']);
  // Headings that open one at a time.
  await page.locator('[data-intel-pane="about"]').click();
  await expect(lives.locator('details[open]')).toHaveCount(0);
  await lives.getByText('Food', { exact: true }).click();
  await lives.getByText('Shelter', { exact: true }).click();
  await expect(lives.locator('details[open]')).toHaveCount(1);
  await expect(page.locator('#tab-intel .in-src li').first()).toBeHidden();
  await expect(page.locator('#tab-intel')).not.toContainText('Activity class');
  await expect(page.locator('#tab-intel')).not.toContainText('abstract');
  await expect(page.locator('#tab-intel')).toContainText('Sources');
  expect(page.url()).toContain('#species=red-crowned-toadlet');
  await page.goBack();
  await expect(page.locator('#tab-intel [data-species-id]').first()).toBeVisible();
});

test('field tips: a checklist page per kind of animal, ticks kept, back returns to the list', async ({ page }) => {
  await openIntel(page);
  await page.getByRole('button', { name: /^Field tips/ }).click();
  await expect(page.locator('#tab-intel h2')).toHaveText('Field tips');
  await page.getByRole('button', { name: 'Snakes' }).click();
  await expect(page.getByRole('heading', { name: 'Before you go' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'While you look' })).toBeVisible();
  await expect(page.locator('.ft-checks li').first().locator('a').first()).toHaveAttribute('href', /^https?:/);
  const box = page.getByRole('checkbox', { name: /Give it room/ });
  const note = page.getByText('This checklist resets after 12 hours');
  await expect(note).toHaveCount(0);
  await box.check();
  await expect(note).toBeVisible();
  await box.uncheck();
  await expect(note).toHaveCount(0);
  await box.check();
  // A refresh in the field keeps the page and the ticks.
  await page.reload();
  await expect(page.locator('#tab-intel h2')).toHaveText('Field tips');
  await page.getByRole('button', { name: 'Snakes' }).click();
  await expect(box).toBeChecked();
  await page.getByRole('button', { name: '‹ Intel' }).click();
  await expect(page.locator('#tab-intel [data-species-id]').first()).toBeVisible();
  await page.getByRole('button', { name: /^Field tips/ }).click();
  await page.goBack();
  await expect(page.locator('#tab-intel h2')).toHaveText('Intel');
});

test('field tips: ticks reset 12 hours after the last one, with the page left open', async ({ page }) => {
  await page.clock.install();
  await openIntel(page);
  await page.getByRole('button', { name: /^Field tips/ }).click();
  const box = page.locator('.ft-checks input').first();
  const note = page.getByText('This checklist resets after 12 hours');
  await box.check();
  await page.clock.fastForward('11:50:00');
  await expect(box).toBeChecked();
  await expect(note).toBeVisible();
  await page.clock.fastForward('00:11:00');
  await expect(box).not.toBeChecked();
  await expect(note).toHaveCount(0);
});

test('species page: four tabs, About first, and a new species starts on it', async ({ page }) => {
  await openIntel(page);
  await page.getByRole('searchbox', { name: 'Search species' }).fill('Golden-crowned');
  await page.locator('#tab-intel [data-species-id="golden-crowned-snake"]').click();
  await expect(page.locator('.in-tabs button')).toHaveText(['About', 'Find it', 'Identify', 'Season']);
  await expect(page.locator('.in-tabs').getByRole('button', { name: 'About' })).toHaveAttribute('aria-pressed', 'true');
  const how = page.locator('.in-sec', { has: page.getByRole('heading', { name: 'Where to look tonight' }) });
  await expect(how).toBeHidden();
  await pane(page, 'Find it');
  await expect(how).toBeVisible();
  expect(await how.locator('.ft-tips li').count()).toBeGreaterThan(1);
  await pane(page, 'About');
  await expect(how).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Good to know' })).toBeVisible();
  // A small map of the whole country, as it lives in more than one state.
  await expect(page.getByRole('img', { name: 'Shaded: roughly where it lives.' })).toBeVisible();
  await expect(page.locator('.rm-land')).toHaveCount(7);
  await expect(page.locator('.in-sec', { has: page.getByRole('heading', { name: 'Interesting facts' }) }).locator('li').first()).toContainText('strikes with its mouth shut');
  await pane(page, 'Season');
  await expect(page.getByRole('heading', { name: 'Best months' })).toBeVisible();
  // Time of year lives here, not under where to look.
  await expect(page.getByRole('heading', { name: 'Planning a trip' })).toBeVisible();
  // Making it a target redraws the page but keeps the tab.
  await page.getByRole('button', { name: /target/i }).first().click();
  await expect(page.getByRole('heading', { name: 'Best months' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to all species' }).click();
  await page.locator('#tab-intel [data-species-id="golden-crowned-snake"]').click();
  await expect(page.getByRole('heading', { name: 'Good to know' })).toBeVisible();
  await expect(how).toBeHidden();
});

test('where to look follows the forecast, even when it lands after the page opens', async ({ page }) => {
  // A made-up forecast after days of rain.
  await page.route(/api\.open-meteo\.com\/v1\/forecast/, (r) => {
    const body = JSON.parse(fakeForecastBody(r.request().url()));
    for (const p of [body].flat()) p.hourly.precipitation = p.hourly.time.map(() => 1);
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await openIntel(page, '#species=golden-crowned-snake');
  await pane(page, 'Find it');
  const look = page.locator('.in-sec', { has: page.getByRole('heading', { name: 'Where to look tonight' }) });
  await expect(look).toContainText(/Near .+ tonight: about \d+ .C, \d+ mm of rain in the last 3 days/);
  await expect(look.locator('.ft-if').first()).toHaveText('After rain or when it is warm');
  await expect(look.locator('.ft-tips li').first()).toContainText('Look out in the open');
});

test('a species link opens straight to its overview', async ({ page }) => {
  await openIntel(page, '#species=broad-tailed-gecko');
  await expect(page.locator('#tab-intel h2')).toHaveText('Broad-tailed Gecko');
  await page.getByRole('button', { name: 'Back to all species' }).click();
  await expect(page.locator('#tab-intel [data-species-id]').first()).toBeVisible();
});

test('targets toggle from the overview, life list and filters', async ({ page }) => {
  await page.goto('/index.html');
  // One phone walk with a heard-only find (made up for the test).
  await page.evaluate(() => {
    localStorage.removeItem('hf-targets');
    localStorage.setItem('hf.walkLogs.v1', JSON.stringify([{ id: '2026-12-01-darri-track', date: '2026-12-01', spotId: 'darri-track', hours: 1, method: 'walk', found: [{ speciesId: 'giant-burrowing-frog', how: 'heard' }], targets: [] }]));
  });
  await page.reload();
  await openIntel(page);
  const rows = page.locator('#tab-intel [data-species-id]');
  // Default targets are Bandy-bandy and Golden-crowned Snake.
  await page.locator('#tab-intel .tool-fold > summary').click();
  await page.locator('#tab-intel [data-filter="targets"]').click();
  await expect(rows).toHaveCount(2);
  await page.locator('#tab-intel [data-filter="targets"]').click();
  // Walks in the data put Broad-tailed Gecko on the life list. The full list is on Me.
  await page.locator('#tab-intel [data-filter="life"]').click();
  await expect(page.locator('#tab-intel [data-species-id="broad-tailed-gecko"]').getByLabel('Seen', { exact: true })).toBeVisible();
  await page.locator('#tab-intel [data-filter="notseen"]').click();
  await expect(page.locator('#tab-intel [data-filter="life"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#tab-intel [data-species-id="broad-tailed-gecko"]')).toHaveCount(0);
  // Heard-only species still count as not seen.
  await expect(page.locator('#tab-intel [data-species-id="giant-burrowing-frog"]')).toHaveCount(1);
  await page.locator('#tab-intel [data-filter="notseen"]').click();
  // Star a species from its overview and it shows up as a target everywhere.
  await page.locator('#tab-intel [data-species-id="broad-tailed-gecko"]').click();
  await expect(page.locator('#tab-intel .in-lifeline')).toContainText('first found');
  await page.getByRole('button', { name: /Make it a target/ }).click();
  await expect(page.locator('#tab-intel .in-target')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hf-targets')))).toContain('broad-tailed-gecko');
  await page.getByRole('button', { name: 'Back to all species' }).click();
  await page.locator('#tab-intel [data-filter="targets"]').click();
  await expect(rows).toHaveCount(3);
});

test('filters that are on come first in the row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openIntel(page);
  await page.locator('[data-fold="intel"] > summary').click();
  const row = page.locator('#tab-intel [aria-label="Filters"]');
  const order = () => row.locator('.chip').evaluateAll((all) => all.map((b) => b.dataset.filter));
  expect(await order()).toEqual(['active', 'targets', 'life', 'notseen']);
  // One picked at the far end moves to the front, and the row goes back to its start.
  await row.locator('[data-filter="notseen"]').click();
  expect(await order()).toEqual(['notseen', 'active', 'targets', 'life']);
  expect(await row.evaluate((n) => n.scrollLeft)).toBe(0);
  await expect(row.locator('[data-filter="notseen"]')).toBeFocused();
  // Picking its opposite swaps the two; switching one off sends it back to its place.
  await row.locator('[data-filter="life"]').click();
  expect(await order()).toEqual(['life', 'active', 'targets', 'notseen']);
  await row.locator('[data-filter="life"]').click();
  expect(await order()).toEqual(['active', 'targets', 'life', 'notseen']);
});

test('where to list animals from: range, region, state or everywhere', async ({ page }) => {
  await openIntel(page);
  await page.locator('[data-fold="intel"] > summary').click();
  const count = page.locator('#tab-intel .in-top [role="status"]');
  const n = async () => Number((await count.textContent()).split(' ')[0]);
  const area = (id) => page.locator(`#tab-intel [data-area="${id}"]`);
  await expect(page.locator('#tab-intel [data-area]')).toHaveText(['My range', 'Sydney', 'NSW', 'Australia']);
  await expect(area('range')).toHaveAttribute('aria-pressed', 'true');
  await expect(count).toContainText('species, near Sydney');
  const range = await n();
  await area('region').click();
  await expect(count).toContainText('species, Sydney region');
  const region = await n();
  await area('state').click();
  await expect(count).toContainText('species, in NSW');
  await expect(area('region')).toHaveAttribute('aria-pressed', 'false');
  const state = await n();
  await area('all').click();
  await expect(count).toHaveText(/^\d+ of \d+ species$/);
  expect(range).toBeLessThanOrEqual(region);
  expect(region).toBeLessThan(state);
  expect(state).toBeLessThan(await n());
  // Targets are looked for everywhere, and turning them off goes back to where he was.
  await area('region').click();
  await page.locator('[data-filter="targets"]').click();
  await expect(area('all')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-filter="targets"]').click();
  await expect(area('region')).toHaveAttribute('aria-pressed', 'true');
});

test('a state picked with no signal says so and can be tried again', async ({ page }) => {
  let down = true;
  await page.route(/data\/range-maps\.json/, (r) => (down ? r.fulfill({ status: 200, body: 'not json' }) : r.continue()));
  await openIntel(page);
  await page.locator('[data-fold="intel"] > summary').click();
  await page.locator('[data-area="state"]').click();
  await expect(page.locator('#tab-intel .in-list .empty')).toHaveText('The NSW list needs a connection. Try again');
  down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#tab-intel .in-top [role="status"]')).toContainText('species, in NSW');
});

test('day or night and habitat narrow the list', async ({ page }) => {
  await openIntel(page);
  await page.locator('[data-fold="intel"] > summary').click();
  const rows = page.locator('#tab-intel .in-list [data-species-id]');
  const all = await rows.count();
  await page.locator('[data-pick="active"]').selectOption('nocturnal');
  await expect(page.locator('[data-fold="intel"] > summary')).toHaveText('Filter (1 on)');
  await expect(rows.filter({ hasText: 'Diurnal' })).toHaveCount(0);
  const night = await rows.count();
  expect(night).toBeGreaterThan(0);
  expect(night).toBeLessThan(all);
  await page.locator('[data-pick="habitat"]').selectOption('wetland-creek');
  expect(await rows.count()).toBeLessThan(night);
  await expect(page.locator('#tab-intel [data-species-id="common-eastern-froglet"]')).toHaveCount(1);
});

test('escaped pets are not listed', async ({ page }) => {
  await openIntel(page);
  await expect(page.locator('#tab-intel [data-species-id="bandy-bandy"]')).toHaveCount(1);
  for (const id of ['childrens-python', 'red-cornsnake', 'california-kingsnake']) {
    await expect(page.locator(`#tab-intel [data-species-id="${id}"]`)).toHaveCount(0);
  }
});

test('sort by family groups species under family headers; rarity explains its source', async ({ page }) => {
  await openIntel(page);
  await page.locator('#tab-intel .tool-fold > summary').click();
  const sort = page.getByRole('combobox', { name: 'Sort species by' });
  await sort.selectOption('family');
  await expect(page.locator('#tab-intel .in-fam').first()).toBeVisible();
  expect(await page.locator('#tab-intel .in-fam').count()).toBeGreaterThan(10);
  await expect(page.locator('#tab-intel .in-fam', { hasText: 'Elapidae' })).toHaveCount(1);
  await sort.selectOption('rare');
  await expect(page.locator('#tab-intel .in-sortnote')).toContainText('iNaturalist research-grade records within 50 km');
  await expect(page.locator('#tab-intel .in-fam')).toHaveCount(0);
});

test('a friend sets their own iNaturalist username in Me: their list, not Lucas\'s', async ({ page }) => {
  await page.goto('/index.html');
  await page.evaluate(() => { sessionStorage.setItem('hf.test.friend', '1'); localStorage.clear(); localStorage.setItem('hf.phone.v1', 'new'); }); // the welcome is answered
  // Made-up friend with one froglet observation.
  await page.route(/api\.inaturalist\.org\/v1\/users\//, (r) => (r.request().url().includes('nosuchperson')
    ? r.fulfill({ contentType: 'application/json', body: '{"results":[]}' }) // a real 404 would log a console error
    : r.fulfill({ contentType: 'application/json', body: '{"results":[{"id":1,"login":"Test_Friend","name":"Test Friend"}]}' })));
  await page.route(/api\.inaturalist\.org\/v1\/observations\?user_login=/, (r) => r.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ results: [{ observed_on: '2026-11-02', taxon: { id: 25231, rank: 'species', name: 'Crinia signifera', ancestor_ids: [25231] } }] }) }));
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  const me = page.locator('#tab-me');
  await me.getByRole('button', { name: 'Settings' }).click();
  await expect(me.getByLabel('Settings', { exact: true })).toBeVisible();
  await expect(me.locator('.me-head')).toContainText('0 species · 0 walks');
  const input = page.getByLabel('iNaturalist username');
  await input.fill('nosuchperson');
  await me.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(me).toContainText('No iNaturalist user called "nosuchperson"');
  await input.fill('@test_friend');
  await me.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(me.locator('.me-head')).toContainText('@Test_Friend · 1 species');
  await me.locator('[data-me-pane="life"]').click();
  await expect(me.locator('[data-pane="life"] [data-species-id="common-eastern-froglet"]')).toBeVisible();
  // Remembered on the phone after a reload; Intel agrees.
  await page.reload();
  await openIntel(page);
  await page.getByRole('searchbox', { name: 'Search species' }).fill('common eastern froglet');
  await expect(page.locator('#tab-intel [data-species-id="common-eastern-froglet"]').getByLabel('Seen', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Me' }).click();
  await expect(me.locator('.me-head')).toContainText('@Test_Friend');
  await me.getByRole('button', { name: 'Settings' }).click();
  await me.getByRole('button', { name: 'Remove username' }).click();
  await expect(me.locator('.me-head')).toContainText('0 species');
});

test('star a spot and it shows in Me > Saved; unstar removes it', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('[data-me-pane="saved"]').click();
  await expect(page.locator('#tab-me [data-pane="saved"]')).toContainText('No saved spots yet');
  await expect(page.locator('#tab-me')).not.toContainText('null');
  await page.goto('/index.html#spot=darri-track');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#tab-spot')).toBeVisible();
  await page.getByRole('button', { name: 'Save this spot' }).click();
  await expect(page.locator('#tab-spot .sd-save')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  const saved = page.locator('#tab-me [data-saved-spot="darri-track"]');
  await expect(saved).toBeVisible();
  await page.getByRole('button', { name: /Remove .* from saved spots/ }).click();
  await expect(saved).toHaveCount(0);
});

test('conditions chart: temperature x rain matrix and one strip per condition, with what each curve is based on', async ({ page }) => {
  await openIntel(page, '#species=red-crowned-toadlet');
  await pane(page, 'Season');
  const box = page.locator('section.in-sec', { hasText: 'Best conditions to find it' });
  await expect(box).toBeVisible();
  await expect(box.locator('svg.cc-grid rect')).toHaveCount(21 * 17);
  await expect(box.locator('.cc-grid circle.cc-best')).toHaveCount(1);
  await expect(box.locator('.cc-list > .cc-row')).toHaveCount(8);
  await expect(box).toContainText('Rain, last 3 days');
  await expect(box).toContainText('Rain, last 10 days');
  await expect(box).toContainText('Shares its curves with the other toadlets');
  await expect(box.locator('.cc-how')).toContainText('From records, shared by the toadlets.');
  await expect(box.locator('.cc-how')).toContainText('From records of frogs in general, not this species.');
  await expect(box).toContainText('40 km/h gusts');
  await page.screenshot({ path: 'test-results/intel-conditions.png', fullPage: false });
});

test('conditions chart: past walks show only while the button is on', async ({ page }) => {
  await page.route(/(archive-)?api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', body: fakeForecastBody(r.request().url()) }));
  // Made-up walks inside the fake forecast's 10 days.
  await page.addInitScript(() => {
    const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(Date.now() - n * 86400000));
    const log = (n, spotId, found) => ({ id: `${day(n)}-${spotId}`, date: day(n), spotId, hours: 2, method: 'walk', found, targets: [], modelVersion: 'pending', source: 'test' });
    localStorage.setItem('hf.inatUser.v1', '');
    localStorage.setItem('hf.walkLogs.v1', JSON.stringify([
      log(2, 'darri-track', [{ speciesId: 'red-crowned-toadlet', how: 'heard' }]), log(3, 'darri-track', []), log(5, 'darri-track', [])
    ]));
  });
  // Tonight's ring needs the forecast in first.
  await page.goto('/index.html');
  await page.getByRole('tab', { name: 'Today' }).click();
  await expect(page.locator('#tab-tonight')).toContainText('Forecast from Open-Meteo as of');
  await page.getByRole('tab', { name: 'Intel' }).click();
  await page.locator('#tab-intel [data-species-id="red-crowned-toadlet"]').click();
  await pane(page, 'Season');
  const box = page.locator('section.in-sec', { hasText: 'Best conditions to find it' });
  const button = box.getByRole('button', { name: 'Show my walks and finds' });
  await expect(box.locator('circle.cc-now')).toHaveCount(2); // chart and key
  const width = (sel) => box.locator(`.cc-grid ${sel}`).evaluate((n) => parseFloat(getComputedStyle(n).strokeWidth));
  expect(await width('.cc-best')).toBeGreaterThan(2 * await width('.cc-now'));
  await expect(box.locator('.cc-grid .cc-walk')).toHaveCount(0);
  await button.click();
  await expect(box.locator('.cc-grid .cc-walk')).toHaveCount(3);
  await expect(box.locator('.cc-grid .cc-walk.found')).toHaveCount(1);
  await expect(box.locator('.cc-past')).toContainText('3 walks where we expect it. Found on 1');
  const counts = await box.locator('.cc-count b').allTextContents();
  expect(counts.reduce((a, b) => a + Number(b), 0)).toBe(3);
  await box.getByText('See each walk').click();
  await expect(box.locator('[data-walk]')).toHaveCount(3);
  await expect(box.locator('[data-walk]').first()).toContainText('Heard');
  await expect(box.locator('.cc-past')).not.toContainText('Could not look up');
  await button.click();
  await expect(box.locator('.cc-walk')).toHaveCount(0);
  await expect(box.locator('.cc-tick-walk')).toHaveCount(0);
  await expect(box.locator('.cc-past')).toBeEmpty();
  // Temporary: leaving the species switches it off.
  await button.click();
  await expect(box.locator('.cc-grid .cc-walk')).toHaveCount(3);
  await page.locator('#tab-intel .in-back').click();
  await page.locator('#tab-intel [data-species-id="red-crowned-toadlet"]').click();
  await expect(page.locator('[data-past-walks]')).toHaveAttribute('aria-pressed', 'false');
});

test('conditions chart: any condition goes on either side, with the walks still on it, and what is not known is said', async ({ page }) => {
  let lookups = 0;
  await page.route(/(archive-)?api\.open-meteo\.com/, (r) => { lookups++; return r.fulfill({ contentType: 'application/json', body: fakeForecastBody(r.request().url()) }); });
  await page.addInitScript(() => {
    const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(Date.now() - n * 86400000));
    const log = (n, found) => ({ id: `w${n}`, date: day(n), spotId: 'darri-track', hours: 2, method: 'walk', found, targets: [], modelVersion: 'pending', source: 'test' });
    localStorage.setItem('hf.inatUser.v1', '');
    localStorage.setItem('hf.walkLogs.v1', JSON.stringify([log(2, [{ speciesId: 'golden-crowned-snake', how: 'seen' }]), log(3, []), log(5, [])]));
  });
  await openIntel(page, '#species=golden-crowned-snake');
  await pane(page, 'Season');
  const box = page.locator('section.in-sec', { hasText: 'Best conditions to find it' });
  const side = box.locator('.cc-ylab');
  const foot = box.locator('.cc-x span').nth(1);
  const row = (name) => box.locator('.cc-row', { hasText: name });
  const on = box.locator('.cc-row[aria-pressed="true"]');
  await expect(side).toHaveText('Humidity'); // its own curve, never rain
  await expect(foot).toContainText('Temperature');
  await box.locator('[data-past-walks]').click();
  await expect(box.locator('.cc-grid .cc-walk')).toHaveCount(3);
  const before = lookups;
  await row('Wind').click();
  await expect(box.locator('.cc-ylab')).toHaveText('Wind');
  await expect(box.locator('.cc-how')).toContainText('Best up to 12 km/h. Falls to about 40% of that at 25 km/h.');
  await expect(box.locator('.cc-grid .cc-walk')).toHaveCount(3);
  await box.getByText('See each walk').click();
  await expect(box.locator('[data-walk]').first()).toContainText('km/h wind');
  await expect(on).toHaveCount(2);
  // The second tap changes the bottom, so the two tapped are the two shown.
  await row('Moonlight').click();
  await expect(side).toHaveText('Wind');
  await expect(foot).toHaveText('Moonlight');
  await expect(box.locator('.cc-grid'), 'the chart stays on screen beside the row').toBeInViewport({ ratio: 0.9 });
  // One that is already on turns the chart round.
  await row('Wind').click();
  await expect(side).toHaveText('Moonlight');
  await expect(foot).toHaveText('Wind');
  await expect(on).toHaveCount(2);
  await expect(box.locator('.cc-grid .cc-walk')).toHaveCount(3);
  // Nothing known on either side: no colours, no perfect ring and nothing rated.
  await box.getByText('more, not enough evidence').click();
  await row('Cloud').click();
  await row('Rain, last 3 days').click();
  await expect(box.locator('.cc-how')).toContainText('Not enough evidence either way');
  await expect(box).toContainText('No colours, because neither of these');
  await expect(box.locator('.cc-best')).toHaveCount(0);
  await expect(box.locator('.cc-grid .cc-walk')).toHaveCount(3);
  await expect(box.locator('.cc-count')).toHaveCount(0);
  expect(lookups, 'the weather is looked up once').toBe(before);
  // Another animal opens on what matters to it.
  await page.goto('/index.html#species=lesueurs-velvet-gecko');
  await pane(page, 'Season');
  await expect(side).toHaveText('Wind');
});

test('conditions chart: a failed weather lookup says so and leaves the walk out', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hf.walkLogs.v1', JSON.stringify([
    { id: 'w', date: '2026-01-05', spotId: 'darri-track', hours: 2, method: 'walk', found: [], targets: [], modelVersion: 'pending', source: 'test' }])));
  await page.addInitScript(() => localStorage.setItem('hf.inatUser.v1', ''));
  await page.route(/archive-api\.open-meteo\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await openIntel(page, '#species=red-crowned-toadlet');
  await pane(page, 'Season');
  await page.locator('[data-past-walks]').click();
  await expect(page.locator('.cc-past')).toContainText('Could not look up the weather for 1 walk');
  await expect(page.locator('.cc-grid .cc-walk')).toHaveCount(0);
});

test('ID photos: swipe between views, full screen, back closes it', async ({ page }) => {
  await openIntel(page);
  await page.locator('#tab-intel [data-species-id="bandy-bandy"]').click();
  const strip = page.locator('#tab-intel .ph-dot');
  expect(await strip.count()).toBeGreaterThanOrEqual(3);
  await page.getByRole('button', { name: /^Head, photo 2 of/ }).click();
  await expect(page.locator('#tab-intel .in-hero figcaption')).toHaveText(/^Head\w/);
  await expect(page.locator('#tab-intel .in-hero figcaption')).not.toContainText(/CC|iNaturalist/);
  await page.locator('#tab-intel .ph-open:not([data-copy])').nth(1).click();
  const viewer = page.getByRole('dialog', { name: 'Bandy-bandy photos' });
  await expect(viewer).toContainText('2 of');
  // Only the name shows; its licence and iNaturalist's page are behind a tap on it.
  const by = viewer.locator('.pv-slide:not([data-copy])').nth(1).locator('.by');
  await expect(by.locator('a').first()).toBeHidden();
  await by.locator('summary').click();
  await expect(by.locator('a').first()).toHaveAttribute('href', /creativecommons\.org/);
  await expect(by.locator('a').nth(1)).toHaveAttribute('href', /inaturalist\.org/);
  await page.keyboard.press('ArrowRight');
  await expect(viewer).toContainText('3 of');
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(page.locator('#tab-intel h2')).toHaveText('Bandy-bandy');
  // The page follows to the photo he was on.
  await expect(page.locator('#tab-intel .ph-dot').nth(2)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#tab-intel .ph-dot').first().click();
  await expect(page.locator('#tab-intel .in-hero figcaption')).toContainText('Whole animal');
  await page.locator('#tab-intel .ph-open:not([data-copy])').first().click();
  await page.getByRole('button', { name: 'Close photos' }).click();
  await expect(viewer).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('#tab-intel [data-species-id]').first()).toBeVisible();});

test('ID photos: a feature photo says what to look for and zooms in on it', async ({ page }) => {
  // A wide photo, so there is something to zoom into.
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="600"><rect width="1024" height="600" fill="green"/></svg>';
  await page.route(/inaturalist-open-data/, (r) => r.fulfill({ contentType: 'image/svg+xml', body: svg }));
  await openIntel(page, '#species=giant-burrowing-frog');
  await page.locator('#tab-intel').getByRole('button', { name: /^Look for: .+, photo 4 of/ }).click();
  await expect(page.locator('#tab-intel .in-hero figcaption')).toContainText(/Look for: .+/);
  const shot = page.locator('#tab-intel .ph-open:not([data-copy])').nth(3);
  await expect(shot).toHaveClass(/zoomed/);
  const [frame, img, first] = await Promise.all([shot.boundingBox(), shot.locator('img').boundingBox(), page.locator('#tab-intel .ph-open:not([data-copy])').first().boundingBox()]);
  expect(img.width).toBeGreaterThan(frame.width * 1.05);
  expect(Math.abs(frame.height - first.height)).toBeLessThan(2);
  expect(img.y).toBeLessThanOrEqual(frame.y + 1);
  expect(img.y + img.height).toBeGreaterThanOrEqual(frame.y + frame.height - 1);
  // Full screen shows the whole photo.
  await shot.click();
  const viewer = page.getByRole('dialog', { name: 'Giant Burrowing Frog photos' });
  await expect(viewer).toContainText('Look for:');
  await expect(viewer.locator('.pv-slide:not([data-copy])').nth(3).locator('img')).toHaveCSS('object-fit', 'contain');
});

test('life list: an animal from overseas shows the photo they put on iNaturalist, and never counts for their range', async ({ page }) => {
  const id = 999999901; // made up
  const find = { id: 1, observed_on: '2030-01-02', time_observed_at: '2030-01-02T21:30:00+07:00', location: '1.23456,2.34567', positional_accuracy: 5, obscured: false, quality_grade: 'needs_id', photos: [{ url: 'https://static.inaturalist.org/photos/777/square.jpg' }], taxon: { id, rank: 'species', name: 'Madeupus overseas', preferred_common_name: 'Made-up Pit Viper', ancestor_ids: [1, id] } };
  await page.route(/api\.inaturalist\.org\/v1\/observations\?/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [find] }) }));
  await page.route(/static\.inaturalist\.org\/photos/, (r) => r.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64') }));
  await page.addInitScript(() => localStorage.setItem('hf.inatUser.v1', 'a_friend'));
  await openIntel(page);
  await expect(page.locator('#tab-intel')).not.toContainText('Made-up Pit Viper');
  await page.getByRole('tab', { name: 'Me' }).click();
  await page.locator('[data-me-pane="life"]').click();
  const row = page.locator(`[data-pane="life"] [data-inat-taxon="${id}"]`);
  await expect(row).toContainText('Made-up Pit Viper');
  await expect(row).toContainText('No page in the app');
  await expect(row.locator('.in-thumb img')).toHaveAttribute('src', 'https://static.inaturalist.org/photos/777/square.jpg');
});

test('conditions chart: iNaturalist finds are plotted with the weather at their own time', async ({ page }) => {
  const asked = [];
  await page.route(/(archive-)?api\.open-meteo\.com/, (r) => { asked.push(r.request().url()); return r.fulfill({ contentType: 'application/json', body: fakeForecastBody(r.request().url()) }); });
  const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(Date.now() - n * 86400000));
  // Made-up sightings: one at night, one by day, one hidden, one with no time.
  const ob = (id, at, extra = {}) => ({ id, observed_on: at.slice(0, 10), time_observed_at: at.length > 10 ? at : null, location: '-33.51234,151.51234', positional_accuracy: 5, obscured: false, quality_grade: 'research', taxon: { id: 1, rank: 'species', name: 'x', ancestor_ids: [1] }, ...extra });
  const taxon = await (await page.request.get('/data/species.json')).json();
  const own = taxon.species.find((s) => s.id === 'broad-tailed-gecko').inatTaxonId;
  const list = [ob(1, `${day(3)}T21:30:00+11:00`), ob(2, `${day(4)}T12:10:00+11:00`), ob(3, `${day(5)}T20:30:00+11:00`, { obscured: true }), ob(4, day(6))].map((o) => ({ ...o, taxon: { ...o.taxon, id: own } }));
  await page.route(/api\.inaturalist\.org\/v1\/observations\?/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: list }) }));
  await page.addInitScript(() => localStorage.setItem('hf.inatUser.v1', 'a_friend'));
  await openIntel(page, '#species=broad-tailed-gecko');
  await pane(page, 'Season');
  await page.getByRole('button', { name: 'Show my walks and finds' }).click();
  const past = page.locator('.cc-past');
  await expect(past.locator('[data-finds]')).toContainText('2 more iNaturalist finds with no walk logged');
  await expect(past.locator('[data-day-finds]')).toContainText('1 iNaturalist find by day');
  await expect(past).toContainText('1 iNaturalist find left out: no time');
  await expect(page.locator('.cc-grid .cc-walk.find')).toHaveCount(3);
  await past.getByText('See each iNaturalist find').click();
  await expect(past.locator('[data-find-id="1"]')).toContainText('9:30pm');
  await expect(past.locator('[data-find-id="3"]')).toContainText('Position hidden');
  // Never the sighting's own position.
  // The spots' own forecast goes out in batches, and the last batch can hold a single spot.
  const spots = (await (await page.request.get('/data/spots.json')).json()).spots.map((s) => `${s.location.lat.toFixed(3)},${s.location.lng.toFixed(3)}`);
  const lat = (u) => new URL(u).searchParams.get('latitude');
  const single = asked.filter((u) => !lat(u).includes(',') && !spots.includes(`${Number(lat(u)).toFixed(3)},${Number(new URL(u).searchParams.get('longitude')).toFixed(3)}`));
  expect(single.length).toBeGreaterThan(0);
  for (const u of single) expect(['-33.510', '-33.500']).toContain(lat(u));
  await page.getByRole('button', { name: 'Show my walks and finds' }).click();
  await expect(page.locator('.cc-walk')).toHaveCount(0);
});

test('what to find this month, peaking: shut at first, targets first with their stage, opens a species', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-24T09:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('hf-targets', JSON.stringify(['golden-crowned-snake', 'leaf-green-tree-frog'])));
  await openIntel(page);
  const card = page.locator('#tab-intel .pk-card');
  await expect(card.locator('summary')).toContainText('What to find in December');
  await expect(card.locator('summary')).toContainText('are at their best.');
  await expect(card.locator('[data-peak-id]').first()).toBeHidden();
  const listHead = page.getByRole('heading', { name: 'Species list' });
  await expect(listHead).toBeHidden();
  // One season answer everywhere: list bars, the filter and the species page agree with the card.
  const bars = (sel) => page.locator(`${sel} .in-months`).first().getAttribute('aria-label');
  const adder = await bars('#tab-intel [data-species-id="southern-death-adder"]');
  expect(adder).toBe('Best months: January, February');
  await page.locator('#tab-intel .tool-fold > summary').click();
  await page.locator('[data-filter="active"]').click();
  await expect(page.locator('#tab-intel [data-species-id="leaf-green-tree-frog"]')).toBeVisible();
  await expect(page.locator('#tab-intel [data-species-id="southern-death-adder"]')).toHaveCount(0);
  await page.locator('[data-filter="active"]').click();
  await card.locator('summary').click();
  await card.getByRole('button', { name: 'Peaking now' }).click();
  // Open, a clear break shows where the full list starts.
  await expect(listHead).toBeVisible();
  const rows = card.locator('[data-peak-id]');
  await expect(rows.nth(0)).toContainText('At its best now');
  await expect(rows.nth(1)).toHaveAttribute('data-peak-id', 'golden-crowned-snake');
  await expect(rows.nth(1)).toContainText('of its February best, building');
  // Day animals sit only in the day part, and no species is listed twice.
  await expect(card.locator('h3:has-text("by day") + ul [data-peak-id="lace-monitor"]')).toBeVisible();
  await expect(card.locator('h3:has-text("by night") + ul [data-peak-id="lace-monitor"]')).toHaveCount(0);
  const ids = await rows.evaluateAll((n) => n.map((x) => x.dataset.peakId));
  expect(new Set(ids).size).toBe(ids.length);
  await rows.nth(1).click();
  await expect(page.locator('#tab-intel h2')).toHaveText('Golden-crowned Snake');
  await page.goBack();
  await expect(rows.first()).toBeVisible();
});

test('new for you: animals not seen, best walk and weather; nothing threatened is tied to a walk', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-24T09:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('hf-targets', JSON.stringify(['giant-burrowing-frog', 'thick-tailed-gecko'])));
  await openIntel(page);
  const card = page.locator('#tab-intel .pk-card');
  await expect(card.locator('summary')).toContainText('is your best chance of a new one');
  await card.locator('summary').click();
  const rows = card.locator('[data-new-id]');
  await expect(rows.first()).toBeVisible();
  const ids = () => rows.evaluateAll((n) => n.map((x) => x.dataset.newId));
  const life = ['striped-marsh-frog', 'red-crowned-toadlet', 'leaf-green-tree-frog', 'broad-tailed-gecko', 'water-dragon']; // seen on his walks
  await card.getByRole('button', { name: /^Show \d+ more$/ }).click();
  const all = await ids();
  expect(all.length).toBeGreaterThan(8);
  expect(all.filter((id) => life.includes(id))).toEqual([]);
  expect(new Set(all).size).toBe(all.length);
  // Sorted by chance, and the summary names the first.
  const pcts = (await card.locator('ul').first().locator('.nx-pct').allTextContents()).map(parseFloat);
  expect(pcts).toEqual([...pcts].sort((a, b) => b - a));
  const secret = card.locator('li', { has: page.locator('[data-new-id="giant-burrowing-frog"]') });
  await expect(secret.locator('.nx-park')).toBeVisible();
  await expect(secret.locator('[data-new-walk]')).toHaveCount(0);
  // The row opens the animal, the walk opens the walk, and both come back to the open box.
  await rows.nth(1).click();
  await expect(page.locator('#tab-intel h2')).toHaveText(await page.evaluate(async (id) => (await (await fetch('data/species.json')).json()).species.find((s) => s.id === id).commonName, all[1]));
  await page.goBack();
  await expect(rows.first()).toBeVisible();
  const walk = card.locator('[data-new-walk]').first();
  const spot = await walk.getAttribute('data-new-walk');
  await walk.click();
  await expect(page).toHaveURL(new RegExp(`#spot=${spot}$`));
  await page.goBack();
  await expect(rows.first()).toBeVisible();
});

test('new for you: says the next night in the forecast that suits each animal, never one with dangerous wind', async ({ page }) => {
  const now = Date.parse('2027-01-05T02:00:00Z');
  await page.clock.setFixedTime(now);
  await page.addInitScript(madeUpNights);
  await page.addInitScript((n) => localStorage.setItem('made-up-nights', JSON.stringify(n)), { [inDays(2, now)]: 'gusty', [inDays(4, now)]: 'great' });
  await openIntel(page);
  const card = page.locator('#tab-intel .pk-card');
  await card.locator('summary').click();
  await expect(card.locator('.nx-when').first()).toBeVisible();
  const night = (await card.locator('.nx-when').allTextContents()).filter((t) => t.startsWith('Next good night'));
  expect(night.length).toBeGreaterThan(0);
  expect(new Set(night)).toEqual(new Set(['Next good night: Sat 9 Jan']));
});

test('conservation status: solid tags, a filter by level, and which list says so', async ({ page }) => {
  await openIntel(page);
  await page.locator('[data-fold="intel"] > summary').click();
  await page.locator('[data-area="all"]').click(); // everywhere, not only near the start point
  const rows = page.locator('#tab-intel .in-list [data-species-id]');
  const tags = () => rows.locator('.st-tag').allTextContents();
  await page.locator('[data-filter="threatened"]').click();
  const all = await tags();
  expect(all.length).toBe(await rows.count());
  expect([...new Set(all)].sort()).toEqual(['CE', 'E', 'V']);
  // Picking one level narrows it, and a second level adds to it.
  await page.locator('[data-filter="status-E"]').click();
  await expect(page.locator('[data-filter="threatened"]')).toHaveAttribute('aria-pressed', 'false');
  expect(new Set(await tags())).toEqual(new Set(['E']));
  await page.locator('[data-filter="status-NT"]').click();
  expect(new Set(await tags())).toEqual(new Set(['E', 'NT']));
  const tag = page.locator('[data-species-id="broad-headed-snake"] .st-tag');
  await expect(tag).toHaveText('E');
  expect(await tag.evaluate((n) => getComputedStyle(n).backgroundColor)).toBe('rgb(204, 42, 38)');
  await page.locator('[data-species-id="green-and-golden-bell-frog"]').click();
  await expect(page.locator('.in-name .st-tag')).toHaveText('E');
  await pane(page, 'About');
  const lists = page.locator('.st-lists');
  await expect(lists).toContainText('NSWEndangered as Litoria aurea');
  await expect(lists).toContainText('AustraliaVulnerable');
  await expect(lists.locator('a').first()).toHaveAttribute('href', /threatenedspecies\.bionet/);
});

test('First aid steps on a snake opens the snakebite part of the ? page, as plain text', async ({ page }) => {
  await page.goto('/index.html#species=southern-death-adder');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('button', { name: 'First aid steps' }).click();
  const part = page.locator('#help [data-help="bite"]');
  await expect(part.getByText('Get away from the snake.')).toBeInViewport();
  await expect(part.locator('ol li')).toHaveCount(8);
  await expect(page.locator('#help [data-help="start"]')).not.toHaveAttribute('open');
  // Lucas, 30 Dec 2026: no snakebite button and nothing that calls.
  await expect(page.locator('a[href^="tel:"], [data-snakebite]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#help')).toHaveCount(0);
});

/** A real finger: down, along in steps, up. */
async function finger(page) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, ...at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at });
  return async (x, y, dx, dy = 0, { steps = 8, hold = 0, up = true } = {}) => {
    await touch('touchStart', { x, y });
    for (let i = 1; i <= steps; i++) await touch('touchMove', { x: x + (dx * i) / steps, y: y + (dy * i) / steps });
    if (hold) await page.waitForTimeout(hold);
    if (up) await touch('touchEnd');
  };
}
const openName = (page) => page.locator('#tab-intel > .in-title h2');
const listNames = (page) => page.locator('#tab-intel .in-list:not(.pk-card *) .in-row .name').allTextContents();

test('swiping a species page goes through the list as it is filtered and sorted', async ({ page }) => {
  await openIntel(page);
  await page.locator('#tab-intel .in-groups').getByRole('button', { name: 'Snakes' }).click();
  await page.locator('#tab-intel summary').filter({ hasText: /^Filter/ }).click();
  await page.getByLabel('Sort species by').selectOption('family');
  const names = await listNames(page);
  expect(names.length).toBeGreaterThan(12);
  await page.locator('#tab-intel .in-list:not(.pk-card *) .in-row').first().click();
  await expect(openName(page)).toHaveText(names[0]);
  await pane(page, 'Season');
  const swipe = await finger(page);
  const y = 560;
  // Down the page a little: the next one opens at its top, on the same tab.
  await page.locator('#sheet').evaluate((s) => { s.scrollTop = 300; });
  await swipe(330, y, -260);
  await expect(openName(page)).toHaveText(names[1]);
  expect(await page.locator('#sheet').evaluate((s) => s.scrollTop)).toBe(0);
  await expect(page.locator('[data-intel-pane="season"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.swipe-page')).toHaveCount(0);
  await swipe(80, y, 260);
  await expect(openName(page)).toHaveText(names[0]);
  // A busy phone hands over a whole quick swipe as one move.
  await swipe(330, y, -260, 0, { steps: 1 });
  await expect(openName(page)).toHaveText(names[1]);
  await swipe(80, y, 260, 0, { steps: 1 });
  await expect(openName(page)).toHaveText(names[0]);
  // Nothing before the first: it springs back. Nor does a small nudge or a scroll turn the page.
  await swipe(80, y, 260);
  await swipe(330, y, -60, 0, { hold: 200 });
  await swipe(330, y, -120, -300);
  await page.waitForTimeout(400);
  await page.locator('#sheet').evaluate(async (s) => {
    for (let at = -1, still = 0; still < 12; still = s.scrollTop === at ? still + 1 : 0, at = s.scrollTop) await new Promise(requestAnimationFrame);
  });
  await expect(openName(page)).toHaveText(names[0]);
  await expect(page.locator('.swipe-page')).toHaveCount(0);
  // Quickly, several in a row, without waiting for each to land.
  for (let i = 0; i < 12; i++) await swipe(330, y, -260, 0, { steps: 4 });
  await expect(openName(page)).toHaveText(names[12]);
  await expect(page).toHaveURL(/#species=/);
  // One back leads to the list, at the animal he stopped on.
  await page.goBack();
  await expect(page.getByRole('searchbox', { name: 'Search species' })).toBeVisible();
  await expect(page.locator('#tab-intel .in-list:not(.pk-card *) .in-row').nth(12)).toBeInViewport({ ratio: 1 });
});

test('a swipe while the page still glides from a scroll turns the page, and a second scroll does not', async ({ page }) => {
  await openIntel(page);
  const names = await listNames(page);
  await page.locator('#tab-intel .in-list:not(.pk-card *) .in-row').nth(2).click();
  await expect(openName(page)).toHaveText(names[2]);
  const swipe = await finger(page);
  await swipe(200, 700, 0, -250, { steps: 5 });
  await swipe(200, 700, 10, -250, { steps: 5 });
  await swipe(340, 560, -270);
  await expect(openName(page)).toHaveText(names[3]);
  await expect(page.locator('.swipe-page')).toHaveCount(0);
  await expect.poll(() => page.locator('#sheet').evaluate((s) => s.scrollTop)).toBe(0);
});

test('photos keep their own swipe, and arrow keys turn the page', async ({ page }) => {
  await openIntel(page);
  const names = await listNames(page);
  await page.locator('#tab-intel .in-list:not(.pk-card *) .in-row').nth(1).click();
  const swipe = await finger(page);
  const photo = await page.locator('#tab-intel .ph-track').boundingBox();
  await swipe(330, photo.y + 100, -260);
  await expect(page.locator('#tab-intel .ph-dot').nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(openName(page)).toHaveText(names[1]);
  await page.keyboard.press('ArrowRight');
  await expect(openName(page)).toHaveText(names[2]);
  await page.keyboard.press('ArrowLeft');
  await expect(openName(page)).toHaveText(names[1]);
  await expect(page.locator('#tab-intel .ph-dot').nth(1)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(openName(page)).toHaveText(names[0]);
});

test('swiping from a target goes through the targets, also after taking one off', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('hf-targets', JSON.stringify(['bandy-bandy', 'southern-death-adder', 'golden-crowned-snake'])));
  await openIntel(page);
  await page.locator('#tab-intel summary').filter({ hasText: /^Filter/ }).click();
  await page.locator('[data-filter="targets"]').click();
  const names = await listNames(page);
  expect(names.length).toBeGreaterThan(2);
  await page.locator('#tab-intel .in-list:not(.pk-card *) .in-row').first().click();
  await page.locator('.in-target').click();
  await expect(page.locator('.in-target')).toHaveAttribute('aria-pressed', 'false');
  const swipe = await finger(page);
  await swipe(330, 600, -260);
  await expect(openName(page)).toHaveText(names[1]);
  await swipe(330, 600, -260);
  await expect(openName(page)).toHaveText(names[2]);
});

test('the species number by the place name follows the distance and is the one in Intel @site', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  const top = page.locator('.place-species');
  await expect(top).toHaveText(/^\d+ species$/);
  const number = async () => parseInt(await top.textContent(), 10);
  const before = await number();
  await page.locator('#place-btn').click();
  // While the slider is still moving, before it is let go.
  await page.locator('#radius-slide').evaluate((s) => { s.value = '100'; s.dispatchEvent(new Event('input')); });
  await expect(page.locator('.km-species')).toHaveText(/^\d+ species possible within 100 km$/);
  const wide = await number();
  expect(wide).toBeGreaterThan(before);
  await page.locator('#radius-slide').evaluate((s) => s.dispatchEvent(new Event('change')));
  await page.locator('#place-btn').click();
  await page.getByRole('tab', { name: 'Intel' }).click();
  await expect(page.locator('#tab-intel')).toContainText(`${wide} of `);
  await expect(top).toHaveText(`${wide} species`);
});

test('Name that herp: ten photos, a miss shows both animals, back keeps the place', async ({ page }) => {
  await openIntel(page);
  await page.getByRole('button', { name: /^Name that herp/ }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.locator('#tab-intel h2')).toHaveText('Name that herp');
  const names = page.locator('.qz-name');
  let missed = 0;
  for (let i = 1; i <= 10; i++) {
    await expect(page.locator('.qz-count')).toHaveText(`${i} of 10`);
    await expect(names).toHaveCount(4);
    // Nothing gives the answer away, and every name is on the screen.
    await expect(page.locator('.qz-photo img')).toHaveAttribute('alt', 'The animal to name');
    await expect(names.last()).toBeInViewport({ ratio: 1 });
    const picked = await names.first().getAttribute('data-name');
    await names.first().click();
    await expect(page.locator('.qz-name.right')).toHaveCount(1);
    const wrong = await page.locator('.qz-name.wrong').count();
    missed += wrong;
    await expect(page.locator('.qz-why figure')).toHaveCount(wrong ? 2 : 0);
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('hf.herpQuiz.v1')));
    const id = await page.locator('.qz-name.right').getAttribute('data-name');
    expect(kept[id][0] > 0).toBe(!wrong);
    if (wrong) expect(kept[id][2]).toBe(picked);
    await page.locator('.qz-next').click();
  }
  const score = `${10 - missed} of 10`;
  await expect(page.locator('.qz-score')).toHaveText(score);
  if (missed) {
    await page.locator('[data-quiz-id]').first().click();
    await expect(page.locator('.in-tabs')).toBeVisible();
    await page.goBack();
    await expect(page.locator('.qz-score')).toHaveText(score);
  }
  await page.getByRole('button', { name: 'Another 10' }).click();
  await expect(page.locator('.qz-count')).toHaveText('1 of 10');
  await page.getByRole('button', { name: '\u2039 Intel' }).click();
  await expect(page.locator('#tab-intel h2')).toHaveText('Intel');
  // A refresh, or a link, opens on it.
  await page.goto('/index.html#quiz');
  await page.reload();
  await page.getByRole('tab', { name: 'Intel' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(names).toHaveCount(4);
});

test('Name that herp says so when no photo will load', async ({ page }) => {
  await openIntel(page);
  await page.route(/inaturalist-open-data/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: 'not a picture' }));
  await page.getByRole('button', { name: /^Name that herp/ }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.locator('.qz')).toContainText('The photos need signal');
  await page.unroute(/inaturalist-open-data/);
  await page.route(/inaturalist-open-data/, (r) => r.fulfill({ contentType: 'image/png', body: BLANK_PNG }));
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.qz-name')).toHaveCount(4);
});

test('Name that herp: photos come from iNaturalist, a different one each time', async ({ page }) => {
  await openIntel(page);
  // Five made-up photos for every animal.
  await page.route(/api\.inaturalist\.org\/v2\/observations/, (r) => {
    const taxon = Number(new URL(r.request().url()).searchParams.get('taxon_id'));
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [1, 2, 3, 4, 5].map((n) => ({
      id: n, num_identification_agreements: 3, num_identification_disagreements: 0, user: { login: 'made-up' },
      photos: [{ url: `https://inaturalist-open-data.s3.amazonaws.com/photos/9${taxon}${n}/square.jpg`, license_code: 'cc-by', original_dimensions: { width: 1000, height: 1000 } }]
    })) }) });
  });
  await page.getByRole('button', { name: /^Name that herp/ }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const img = page.locator('.qz-photo img');
  const seen = new Set();
  for (let i = 0; i < 6; i++) {
    await expect(img).toHaveCount(1);
    const src = await img.getAttribute('src');
    expect(seen.has(src), 'a new photo each time').toBe(false);
    seen.add(src);
    if (i < 5) await page.getByRole('button', { name: 'Another photo' }).click();
  }
  expect([...seen].filter((s) => /\/photos\/9\d+[1-5]\/large\.jpg$/.test(s)).length).toBeGreaterThan(1);
});

test('Name that herp: the place, the animals and how many questions are picked first, with a live count', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await openIntel(page);
  const top = Number((await page.locator('.place-species').textContent()).match(/\d+/)[0]);
  const openQuiz = () => page.getByRole('button', { name: /^Name that herp/ }).click();
  await openQuiz();
  const total = page.locator('.qz-total b');
  const number = async () => Number(await total.textContent());
  const chip = (k) => page.locator(`[data-kind="${k}"]`);
  const many = async (k) => Number((await chip(k).textContent()).match(/\d+/)[0]);
  const start = page.getByRole('button', { name: 'Start', exact: true });
  // The same number as under the place name.
  await expect(total).toHaveText(String(top));
  await expect(start).toBeInViewport({ ratio: 1 });
  // Further out, more animals.
  await page.locator('.qz-where .km-slide').evaluate((s) => { s.value = '100'; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); });
  await expect(page.locator('.qz-total')).toContainText('within 100 km');
  expect(await number()).toBeGreaterThan(top);
  // Several kinds at once, and All puts them back.
  await chip('snake').click();
  await chip('frog').click();
  await expect(total).toHaveText(String((await many('snake')) + (await many('frog'))));
  await expect(chip('all')).toHaveAttribute('aria-pressed', 'false');
  await chip('all').click();
  await expect(total).toHaveText(String(await many('all')));
  await expect(chip('snake')).toHaveAttribute('aria-pressed', 'false');
  // A region, a state, the country.
  const where = page.getByRole('group', { name: 'Where' });
  await where.getByRole('button', { name: 'Region' }).click();
  await expect(page.locator('.qz-total')).toContainText('region');
  await where.getByRole('button', { name: 'State' }).click();
  await page.getByRole('group', { name: 'State', exact: true }).getByRole('button', { name: 'Tas' }).click();
  await expect(page.locator('.qz-total')).toContainText('in Tasmania');
  const tas = await number();
  await where.getByRole('button', { name: 'Australia' }).click();
  await expect(page.locator('.qz-total')).toContainText('in Australia');
  expect(await number()).toBeGreaterThan(tas);
  await where.getByRole('button', { name: 'State' }).click();
  await chip('snake').click();
  await page.getByRole('group', { name: 'Questions' }).getByRole('button', { name: '5', exact: true }).click();
  const snakes = await number();
  // Kept for next time.
  await page.getByRole('button', { name: '\u2039 Intel' }).click();
  await openQuiz();
  await expect(page.locator('.qz-total')).toHaveText(`${snakes} species in Tasmania`);
  await start.click();
  const rounds = Math.min(5, snakes);
  await expect(page.locator('.qz-count')).toHaveText(`1 of ${rounds}`);
  for (let i = 0; i < rounds; i++) {
    await expect(page.locator('.qz-name')).toHaveCount(4);
    await page.locator('.qz-name').first().click();
    await page.locator('.qz-next').click();
  }
  await expect(page.locator('.qz-score')).toContainText(`of ${rounds}`);
  await page.getByRole('button', { name: 'Change the quiz' }).click();
  await expect(start).toBeVisible();
});

test('the life list on Me sorts by family and genus and can be searched, with animals from overseas in their own families', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.addInitScript(() => {
    localStorage.setItem('hf.inatUser.v1', 'made-up');
    const obs = (id, name, common, up) => ({ observed_on: '2026-10-01', taxon: { id, rank: 'species', name, preferred_common_name: common, ancestor_ids: [...up, id] } });
    localStorage.setItem('hf.inatFinds.v1', JSON.stringify({ user: 'made-up', obs: [] }));
    localStorage.setItem('hf.inatLife.v1', JSON.stringify({ v: 2, fetchedAt: Date.now(), user: 'made-up', observations: [
      obs(9000001, 'Gekko gecko', 'Tokay Gecko', [26036, 33177]), obs(9000002, 'Phrynoidis asper', 'River Toad', [20978, 21359]), obs(9000003, 'Cyrtodactylus peguensis', 'Pegu Bent-toed Gecko', [26036, 33177]), obs(9000004, 'Fejervarya cancrivora', 'Mangrove Frog', [20978, 64723])
    ] }));
    localStorage.setItem('hf.walkLogs.v1', JSON.stringify([{ id: 'made-up', date: '2026-12-01', spotId: null, place: { name: 'Made up' }, hours: 1, method: 'walk', found: [{ speciesId: 'broad-tailed-gecko', how: 'seen' }] }]));
  });
  await page.goto('/index.html');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.getByRole('tab', { name: 'Me' }).click();
  const me = page.locator('#tab-me');
  await me.getByRole('button', { name: /^Life list/ }).click();
  const sort = me.getByRole('group', { name: 'Sort life list' });
  await sort.getByRole('button', { name: 'Family and genus' }).click();
  await expect(sort.getByRole('button', { name: 'Family and genus' })).toHaveAttribute('aria-pressed', 'true');
  await expect(me.locator('.in-lifelist .in-fam')).toHaveText(['Toads Bufonidae', 'Leaf-tailed geckos Carphodactylidae', 'Fork-tongued frogs Dicroglossidae', 'Typical geckos Gekkonidae']);
  await expect(me.locator('.in-lifelist .in-sci')).toHaveText(['Phrynoidis asper', 'Phyllurus platurus', 'Fejervarya cancrivora', 'Cyrtodactylus peguensis', 'Gekko gecko']);
  expect(await sort.evaluate((x) => x.getBoundingClientRect().right <= innerWidth && [...x.children].every((b) => b.getBoundingClientRect().height < 45))).toBe(true);
  if (process.env.SHOT) { await sort.scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.SHOT }); }
  await sort.getByRole('button', { name: 'Newest first' }).click();
  await expect(me.locator('.in-lifelist .in-fam')).toHaveCount(0);
  // Search: common name, scientific name, genus, family in Latin or plain words.
  const search = me.getByRole('searchbox', { name: 'Search your life list' });
  const names = me.locator('.in-lifelist .in-row .name');
  for (const [typed, found] of [['tokay', ['Tokay Gecko']], ['phrynoidis', ['River Toad']], ['Dicroglossidae', ['Mangrove Frog']], ['bent toed', ['Pegu Bent-toed Gecko']], ['gekkonidae', ['Pegu Bent-toed Gecko', 'Tokay Gecko']]]) {
    await search.fill('');
    await search.pressSequentially(typed);
    await expect(names).toHaveText(found);
    await expect(search).toBeFocused();
  }
  await expect(me.locator('.in-top .meta')).toHaveText('2 of 5 species');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '2.png') });
  await search.fill('zzz');
  await expect(me.locator('.in-lifelist')).toContainText('Nothing on your life list matches "zzz".');
  await search.fill('');
  await expect(names).toHaveCount(5);
  await expect(me.locator('.in-top .meta')).toHaveText('5 species: 5 seen, 0 heard only');
});

test('the Life list button at the top of Intel opens it; the phone\'s back goes from an animal to the life list to Intel', async ({ page }) => {
  await openIntel(page);
  const intel = page.locator('#tab-intel');
  const btn = intel.getByRole('button', { name: /^Life list/ });
  await expect(btn).toBeInViewport();
  const n = Number(await btn.locator('b').textContent());
  expect(n).toBeGreaterThan(0);
  if (process.env.INTEL_SHOT) await page.screenshot({ path: process.env.INTEL_SHOT });
  await btn.click();
  await expect(intel.locator('.in-lifelist .in-row')).toHaveCount(n);
  await expect(intel.getByRole('group', { name: 'Sort life list' })).toBeVisible();
  await intel.locator('.in-lifelist [data-species-id]').first().click();
  await expect(intel.locator('.in-tabs')).toBeVisible();
  await page.goBack();
  await expect(intel.locator('.in-lifelist .in-row')).toHaveCount(n);
  await page.goBack();
  await expect(btn).toBeVisible();
  await btn.click();
  await intel.getByRole('button', { name: 'Back to all species' }).click();
  await expect(btn).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
});

test('photos go round past the last and back from the first, and never change the animal', async ({ page }) => {
  await openIntel(page, '#species=bandy-bandy');
  const dots = page.locator('#tab-intel .ph-dot');
  const n = await dots.count();
  const on = (i) => expect(dots.nth(((i % n) + n) % n)).toHaveAttribute('aria-pressed', 'true');
  const rests = (i) => expect.poll(() => page.locator('#tab-intel .ph-open:not([data-copy])').nth(i).evaluate((b) => Math.abs(Math.round(b.getBoundingClientRect().left - b.parentElement.getBoundingClientRect().left)))).toBeLessThan(2);
  const swipe = await finger(page);
  const { y } = await page.locator('#tab-intel .ph-track').boundingBox();
  await rests(0);
  await swipe(80, y + 100, 260);
  await on(-1);
  await rests(n - 1);
  await swipe(330, y + 100, -260);
  await on(0);
  await rests(0);
  // Quickly, twice round without waiting.
  for (let i = 0; i < n * 2 + 1; i++) await swipe(330, y + 100, -260, 0, { steps: 4 });
  await expect(dots.and(page.locator('[aria-pressed="true"]'))).toHaveCount(1);
  await expect(openName(page)).toHaveText('Bandy-bandy');
  // Full screen goes round too, with its counter.
  await dots.first().click();
  await rests(0);
  await page.locator('#tab-intel .ph-open:not([data-copy])').first().click();
  const viewer = page.getByRole('dialog', { name: 'Bandy-bandy photos' });
  await expect(viewer.locator('.pv-count')).toHaveText(`1 of ${n}`);
  await swipe(80, 400, 260);
  await expect(viewer.locator('.pv-count')).toHaveText(`${n} of ${n}`);
  await page.keyboard.press('ArrowRight');
  await expect(viewer.locator('.pv-count')).toHaveText(`1 of ${n}`);
  await page.goBack();
  await on(0);
});

test('an animal with one photo stays put when the photo is swiped', async ({ page }) => {
  await openIntel(page, '#species=condamine-earless-dragon');
  await expect(page.locator('#tab-intel .ph-open')).toHaveCount(1);
  const name = await openName(page).textContent();
  const swipe = await finger(page);
  const { y } = await page.locator('#tab-intel .ph-track').boundingBox();
  await swipe(330, y + 100, -260);
  await page.waitForTimeout(400);
  await expect(openName(page)).toHaveText(name);
  await swipe(330, 640, -260); // below the photo, the animal changes
  await expect(openName(page)).not.toHaveText(name);
});
