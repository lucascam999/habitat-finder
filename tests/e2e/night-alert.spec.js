import { test, expect } from '@playwright/test';
import { recordFailedRequests } from './request-errors.js';
import { inDays, madeUpNights, setNights } from './made-up-nights.js';

// The great-night alert (src/night-alert.js) with the real spots and scores, a
// made-up forecast and a made-up phone. The real plugin is run in app/test.
const errors = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  recordFailedRequests(page, errors);
  await page.route(/inaturalist-open-data|tile\.openstreetmap\.org|basemaps\.cartocdn\.com|maps\.six\.nsw\.gov\.au/, (r) => r.fulfill({ contentType: 'image/png', body: '' }));
  await page.route(/api\.inaturalist\.org|firestore\.googleapis\.com|api\.met\.no|raw\.githubusercontent\.com/, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));
  await page.addInitScript(() => {
    const read = () => JSON.parse(localStorage.getItem('made-up-notices') || '[]');
    const save = (x) => localStorage.setItem('made-up-notices', JSON.stringify(x));
    globalThis.Capacitor = {
      isNativePlatform: () => true, getPlatform: () => 'android', PluginHeaders: [{ name: 'LocalNotifications' }],
      addListener: (_, name, f) => { if (name === 'localNotificationActionPerformed') globalThis.tapNotice = (id) => f({ notification: { id } }); },
      async nativePromise(_, method, o) {
        if (method === 'checkPermissions') return { display: localStorage.getItem('made-up-answer') || 'granted' };
        if (method === 'requestPermissions') { globalThis.asked = (globalThis.asked || 0) + 1; localStorage.setItem('made-up-answer', 'granted'); return { display: 'granted' }; }
        if (method === 'getPending') return { notifications: read() };
        if (method === 'getDeliveredNotifications') { globalThis.noticesRead = (globalThis.noticesRead || 0) + 1; return { notifications: [] }; }
        if (method === 'cancel') save(read().filter((n) => !o.notifications.some((x) => x.id === n.id)));
        if (method === 'schedule') save([...read().filter((n) => !o.notifications.some((x) => x.id === n.id)), ...o.notifications]);
        return undefined;
      }
    };
  });
  await page.addInitScript(madeUpNights);
});
test.afterEach(() => { expect(errors, 'console and page errors').toEqual([]); });

// A reload cancels what is still loading, which the browser reports as aborted requests. Only those are dropped.
async function forecastNow(page, nights) {
  const before = errors.length;
  await setNights(page, nights);
  await page.reload();
  const during = errors.splice(before);
  errors.push(...during.filter((e) => !e.endsWith('(net::ERR_ABORTED)')));
}
const held = async (page) => {
  await expect.poll(() => page.evaluate(() => globalThis.noticesRead || 0), { timeout: 60000 }).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  return page.evaluate(() => JSON.parse(localStorage.getItem('made-up-notices') || '[]').sort((a, b) => a.id - b.id));
};
const ids = (list) => list.map((n) => n.id);
const id = (date) => Number(date.replaceAll('-', ''));

test('the alert follows the forecast, none is set for a gusty night, and it matches Plan', async ({ page }) => {
  test.setTimeout(240000);
  const [a, b] = [inDays(2), inDays(5)];
  await page.addInitScript((nights) => { localStorage.setItem('hf.phone.v1', 'new'); if (!localStorage.getItem('made-up-nights')) localStorage.setItem('made-up-nights', nights); }, JSON.stringify({ [a]: 'great' }));
  await page.goto('/index.html');
  let list = await held(page);
  expect(ids(list)).toEqual([id(a)]);
  expect(list[0].title).toBe('Tonight looks like a great night');
  expect(list[0].body).toMatch(/^Best spots: .+ and .+\. Forecast from \w{3} [\d:]+[ap]m, so check it before you go\.$/);
  await page.locator('[role="tab"][data-tab="plan"]').click();
  await expect(page.locator(`.plan-day[data-date="${a}"] .sc`)).toHaveText('Definitely go');
  await expect(page.locator('.plan-day .sc', { hasText: 'Definitely go' })).toHaveCount(1);

  // The forecast moves the good weather to another day.
  await forecastNow(page, { [b]: 'great' });
  list = await held(page);
  expect(ids(list)).toEqual([id(b)]);

  // The same warm night with gusts over the limit: not advised, so no alert.
  await forecastNow(page, { [b]: 'gusty' });
  expect(ids(await held(page))).toEqual([]);

  // Tapping a notice opens Today.
  await page.evaluate((n) => globalThis.tapNotice(n), id(b));
  await expect(page.locator('body')).toHaveAttribute('data-view', 'tonight');
});

test.describe('a new phone', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('is asked about notifications, but never over the welcome or a walk', async ({ page }) => {
    test.setTimeout(150000);
    const asked = () => page.evaluate(() => globalThis.asked || 0);
    const scored = async () => { await expect(page.locator('#map-cards [data-card] .pct small').first()).toBeAttached({ timeout: 40000 }); await page.waitForTimeout(5000); };
    await page.addInitScript(() => { if (!localStorage.getItem('made-up-answer')) localStorage.setItem('made-up-answer', 'prompt'); });
    await page.goto('/index.html');
    await expect(page.locator('[data-welcome-skip]')).toBeVisible();
    await scored();
    expect(await asked()).toBe(0);
    await page.locator('[data-welcome-skip]').click();
    // Opened again with a walk being recorded.
    await page.evaluate((at) => localStorage.setItem('hf.activeWalk.v1', JSON.stringify({ gps: false, startedAt: at, track: [], found: [], spotId: 'step-track-bradley-reserve' })), new Date().toISOString());
    await forecastNow(page, {});
    await scored();
    expect(await asked()).toBe(0);
    await page.evaluate(() => localStorage.removeItem('hf.activeWalk.v1'));
    await forecastNow(page, {});
    await expect.poll(asked, { timeout: 60000 }).toBe(1);
  });
});
