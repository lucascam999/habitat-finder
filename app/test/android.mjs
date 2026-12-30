// Runs the real Android app in an emulator and records a walk with it, the hard
// way: screen locked for over 5 minutes, app swiped away, app killed, no site.
// Usage: node app/test/android.mjs <app-debug.apk> <picture folder>
import { spawn, execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { _android as android } from 'playwright';
import { inDays, madeUpNights, setNights } from '../../tests/e2e/made-up-nights.js';

const [apk, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const PKG = 'io.github.lucascam999.herpfinder';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1e8 });
const sh = (cmd) => adb('shell', cmd);
const step = (s) => console.log(`\n== ${s}`);
const picture = (name) => writeFileSync(`${out}/${name}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1e8 }));

// A made-up line south, about 17 m a step. Every 20 s, so a walking pace.
let lat = -33.7;
const LNG = 151.1;
const here = () => adb('emu', 'geo', 'fix', String(LNG), lat.toFixed(6), '100', '10');
let gps = null;
const holdGps = () => { gps ??= setInterval(() => { try { here(); } catch { /* emulator busy */ } }, 1000); };
async function walkOn(steps) {
  const from = lat;
  for (let i = 0; i < steps; i++) { lat -= 0.00015; await wait(20000); }
  return { from, to: lat };
}

let server = null;
const serve = async () => {
  server = spawn('node', ['scripts/serve.mjs', '4173'], { env: { ...process.env, SITE_DIR: '_site' }, stdio: 'inherit' });
  await wait(2000);
};
const stopServing = async () => { server.kill(); server = null; await wait(500); };

let device = null;
const launch = () => sh(`am start -W -n ${PKG}/.MainActivity`);
async function openPage() {
  // A fresh connection each time: the old one holds on to the web view it saw first, gone once the app is swiped away.
  await device?.close();
  [device] = await android.devices();
  device.setDefaultTimeout(90000);
  const view = await device.webView({ pkg: PKG });
  const page = await view.page();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text()); });
  return page;
}
const ready = (page) => page.locator('body[data-ready="true"]').waitFor({ state: 'attached', timeout: 180000 });
const active = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hf.activeWalk.v1')));
const recording = () => /ServiceRecord/.test(sh(`dumpsys activity services ${PKG}/io.github.lucascam999.walkrecorder.WalkRecorderService`));
/** Points on the stretch just walked, and no dropout marked anywhere in the track. */
function check(walk, { from, to }, what) {
  const on = walk.track.filter((p) => p[0] < from - 0.0001 && p[0] >= to - 1e-5);
  const want = Math.round((from - to) / 0.00015);
  console.log(what, `${on.length} of ${want} steps kept, ${walk.track.filter((p) => p[3]).length} gaps in the whole track of ${walk.track.length}`);
  assert.ok(on.length >= want - 2, `${what}: lost points`);
  assert.equal(walk.track.filter((p) => p[3]).length, 0, `${what}: gap marked`);
}

let failed = null;
try {
  adb('reverse', 'tcp:4173', 'tcp:4173');
  sh('settings put system screen_off_timeout 1800000');
  adb('install', '-r', apk);
  sh(`pm grant ${PKG} android.permission.ACCESS_FINE_LOCATION`);
  sh(`pm grant ${PKG} android.permission.ACCESS_COARSE_LOCATION`);
  sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
  holdGps();

  step('First ever open with no site: the app says so instead of a blank page');
  launch();
  await wait(12000);
  picture('1-no-signal');
  let page = await openPage();
  assert.match(await page.locator('body').innerText(), /No signal/);

  step('The site opens in the app');
  await serve();
  await page.locator('button').click();
  await wait(5000);
  page = await openPage();
  await ready(page);
  console.log('web view', await page.evaluate(() => navigator.userAgent));
  console.log('insets', await page.evaluate(() => { const d = document.createElement('div'); d.style.paddingTop = 'env(safe-area-inset-top)'; document.body.append(d); const t = getComputedStyle(d).paddingTop; d.remove(); return t; }));
  assert.equal(await page.evaluate(() => document.documentElement.dataset.app), 'android');
  assert.equal(await page.evaluate(() => typeof navigator.share), 'function');
  await page.evaluate(() => { document.querySelector('[data-welcome-skip]')?.click(); });
  await wait(3000);
  picture('2-open');

  step('Start a walk');
  await page.evaluate(() => { document.querySelector('[data-tab="me"]').click(); document.querySelector('[data-me-pane="walks"]').click(); });
  await page.evaluate(() => document.querySelector('#tab-log .lg-where-arrow').click());
  const spot = await page.evaluate(() => { const b = document.querySelector('#tab-log [data-where]'); b.click(); return b.dataset.where; });
  console.log('spot', spot);
  await page.evaluate(() => [...document.querySelectorAll('#tab-log button')].find((b) => b.textContent === 'Start walk').click());
  await page.locator('.wk-panel').waitFor();
  await wait(8000);
  assert.ok(recording(), 'recorder running');
  await walkOn(2);
  assert.ok((await active(page)).track.length >= 2, 'track while the app is open');
  assert.match(await page.locator('.wk-panel').innerText(), /Keeps recording with the phone locked/);
  picture('3-walk');

  step('Phone locked for over 6 minutes');
  sh('input keyevent 223');
  const locked = await walkOn(19);
  sh('input keyevent 224');
  sh('wm dismiss-keyguard');
  await wait(1000);
  launch();
  await wait(6000);
  check(await active(page), locked, 'Locked:');
  sh('cmd statusbar expand-notifications');
  await wait(2000);
  picture('4-notice');
  sh('cmd statusbar collapse');

  step('App swiped away');
  // What a swipe in the recent apps list does: Android removes the app's task. A made-up swipe misses too often here.
  sh('input keyevent 3');
  await wait(4000);
  const task = () => sh('am stack list').match(new RegExp(`taskId=(\\d+): ${PKG.replaceAll('.', '\\.')}/`))?.[1];
  console.log(sh('am stack list'));
  sh(`am stack remove ${task()}`);
  await wait(4000);
  assert.equal(task(), undefined, 'the app is off the recent list');
  assert.ok(recording(), 'still recording after a swipe away');
  const swiped = await walkOn(5);
  launch();
  await wait(4000);
  page = await openPage();
  await ready(page);
  await page.locator('.wk-panel').waitFor();
  await wait(4000);
  check(await active(page), swiped, 'Swiped away:');
  picture('5-back-after-swipe');

  step('App killed while in the background');
  sh('input keyevent 3');
  await wait(8000); // let the page finish saving
  sh(`run-as ${PKG} sh -c 'kill -9 $(pidof ${PKG})'`);
  await wait(15000);
  assert.ok(recording(), 'Android started the recorder again');
  const killed = await walkOn(5);

  step('And opened with no site');
  await stopServing();
  launch();
  await wait(12000);
  page = await openPage();
  await ready(page);
  await page.locator('.wk-panel').waitFor();
  await wait(4000);
  picture('6-no-signal-mid-walk');
  await serve();
  check(await active(page), killed, 'Killed:');

  step('Finish');
  await page.locator('[data-wk-finish]').click();
  await page.locator('[data-wk-finish]').click();
  await wait(5000);
  const logs = await page.evaluate(() => JSON.parse(localStorage.getItem('hf.walkLogs.v1')));
  assert.equal(logs.length, 1);
  console.log('saved walk:', logs[0].track.length, 'points,', logs[0].km, 'km');
  assert.equal(await active(page), null);
  assert.ok(!recording(), 'recorder stopped');
  assert.match(sh(`run-as ${PKG} ls no_backup`), /^(?![\s\S]*walk-fixes)/);
  picture('7-review');

  step('Android closes the app seconds after a walk is finished: the walk is still there');
  sh('input keyevent 3');
  await wait(3000);
  sh(`am kill ${PKG}`);
  await wait(3000);
  assert.ok(!sh(`pidof ${PKG} || true`).trim(), 'the app is gone');
  launch();
  await wait(4000);
  page = await openPage();
  await ready(page);
  const after = await page.evaluate(() => [JSON.parse(localStorage.getItem('hf.walkLogs.v1') || '[]').map((l) => l.track.length), localStorage.getItem('hf.activeWalk.v1')]);
  console.log('walks after that', JSON.stringify(after));
  assert.deepEqual(after[0], [logs[0].track.length]);
  assert.ok(!after[1] || after[1] === 'null', 'and not running again');

  step('A FrogID file shared to the app goes on the walk, and one opened with it while closed is read too');
  for (const [action, type] of [['SEND', 'application/zip'], ['VIEW', 'text/csv']]) {
    const listed = sh(`cmd package query-activities --brief -a android.intent.action.${action} -c android.intent.category.DEFAULT ${action === 'VIEW' ? '-d content://made.up/1 ' : ''}-t ${type}`);
    assert.ok(listed.includes(PKG), `offered for ${action} ${type}`);
  }
  const mid = logs[0].track[Math.floor(logs[0].track.length / 2)];
  // Made-up captures from the middle of the walk.
  const frogs = (names) => ['id,user_id,date_last_modified,lat,lng,location_accuracy,capture_time_in_zone,status,validated_type,validated_frog_names',
    ...names.map((n, i) => `${i + 1},7,2027-01-0${names.length} 09:00:00 +0000,${mid[0]},${mid[1]},10,${mid[2].slice(0, 19).replace('T', ' ')} +0000,published_frogs,frogs,"['${n}']"`)].join('\n');
  const put = (name, text) => {
    writeFileSync(`${out}/${name}.csv`, text);
    if (name === 'one') execFileSync('zip', ['-qj', `${out}/one.zip`, `${out}/one.csv`]);
    const from = name === 'one' ? 'one.zip' : `${name}.csv`;
    adb('push', `${out}/${from}`, `/data/local/tmp/${from}`);
    sh(`chmod 644 /data/local/tmp/${from}`);
    sh(`run-as ${PKG} sh -c 'cp /data/local/tmp/${from} cache/${from}'`);
    return `content://${PKG}.fileprovider/my_cache_images/${from}`;
  };
  const kinds = () => page.evaluate(() => JSON.parse(localStorage.getItem('hf.walkLogs.v1'))[0].found.map((f) => f.speciesId));
  sh(`am start -W -a android.intent.action.SEND -t application/zip --eu android.intent.extra.STREAM ${put('one', frogs(['Crinia signifera']))} -n ${PKG}/.MainActivity`);
  await page.locator('.me-frogid').getByText('1 frog added').waitFor();
  assert.deepEqual(await kinds(), ['common-eastern-froglet']);
  picture('8-frogid-shared');
  await wait(1500); // the phone's own copy is saved a quarter of a second after a change
  const two = put('two', frogs(['Crinia signifera', 'Limnodynastes peronii']));
  sh(`am force-stop ${PKG}`);
  sh(`am start -W -a android.intent.action.VIEW -t text/csv -d ${two} -n ${PKG}/.MainActivity`);
  await wait(4000);
  page = await openPage();
  await page.locator('.me-frogid').getByText('confirmed 2 kinds').waitFor();
  await page.locator('.me-frogid').getByText('1 frog added').waitFor();
  assert.deepEqual(await kinds(), ['common-eastern-froglet', 'striped-marsh-frog']);
  picture('9-frogid-opened');

  step('A linked FrogID profile is read through the phone, and its frogs go on the walk');
  await page.evaluate(() => { const all = JSON.parse(localStorage.getItem('hf.walkLogs.v1')); all[0].found = []; localStorage.setItem('hf.walkLogs.v1', JSON.stringify(all)); localStorage.removeItem('hf.frogid.v1'); });
  writeFileSync('_site/made-up-frogid/7.json', JSON.stringify([
    { id: 11, user_id: 7, captured_at: new Date(mid[2]).toISOString(), lat: mid[0], lng: mid[1], validated_frog_ids: [41], geoprivacy: 'open', validated_status: 'published', validated_type: 'frogs' },
    { id: 12, user_id: 7, captured_at: new Date(mid[2]).toISOString(), lat: mid[0], lng: mid[1], validated_frog_ids: [], geoprivacy: 'open', validated_status: 'pending', validated_type: 'unidentified' }]));
  await page.reload();
  await page.locator('body[data-ready="true"]').waitFor();
  // Never the real FrogID: the page on the phone must be the changed copy before anything is asked.
  const asks = await page.evaluate(async () => (await fetch(performance.getEntriesByType('resource').find((r) => r.name.includes('/src/frogid-profile.js')).name)).text());
  assert.ok(asks.includes('localhost:4173/made-up-frogid/') && !asks.includes('www.frogid.net.au/api') && !asks.includes('cloudfront.net'), 'the made-up FrogID is in place');
  await page.locator('[data-tab="me"]').click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('FrogID profile link').fill('https://www.frogid.net.au/p/made-up-7/');
  await page.locator('.me-frogid button[type="submit"]').click();
  await page.locator('[data-frogid-accept]').click();
  await page.locator('[data-frogid-line]').getByText('1 confirmed, 1 still waiting').waitFor();
  await page.locator('.me-frogid').getByText('1 frog added').waitFor();
  assert.deepEqual(await kinds(), ['common-eastern-froglet']);
  picture('9b-frogid-linked');

  step('A link to the site opens in the app, and the phone can show a notification later');
  assert.ok(sh('cmd package query-activities --brief -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d https://lucascam999.github.io/habitat-finder/').includes(PKG), 'offered for links');
  sh(`am start -W -a android.intent.action.VIEW -d 'https://lucascam999.github.io/habitat-finder/#species=common-eastern-froglet' -n ${PKG}/.MainActivity`);
  await page.waitForFunction(() => location.hash === '#species=common-eastern-froglet' && document.body.dataset.view === 'intel');
  await page.locator('#tab-intel').getByText('Crinia signifera').first().waitFor();
  await wait(1500);
  picture('9c-link');
  sh('input keyevent 4');
  await page.waitForFunction(() => !location.hash && document.body.dataset.view === 'me'); // back to where the person was
  await page.evaluate(() => window.Capacitor.nativePromise('LocalNotifications', 'schedule', { notifications: [{ id: 5, title: 'Made-up notice', body: 'Test', isExactNotification: false, schedule: { at: new Date(Date.now() + 3000).toISOString(), allowWhileIdle: true } }] }));
  for (let i = 0; i < 40 && !sh('dumpsys notification --noredact').includes('Made-up notice'); i++) await wait(3000);
  assert.ok(sh('dumpsys notification --noredact').includes('Made-up notice'), 'notification shown');
  // Gone again: Android folds two notices of one app into one, and a tap on that only opens the app.
  await page.evaluate(() => window.Capacitor.nativePromise('LocalNotifications', 'removeDeliveredNotificationsById', { ids: [5] }));

  step('A file goes to the share sheet, and back leaves the app open');
  await page.evaluate(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['test'], { type: 'text/plain' })); a.download = 'walk.txt'; document.body.append(a); a.click(); a.remove(); });
  await wait(4000);
  assert.match(sh('dumpsys activity activities | grep -i resumed'), /Chooser|Resolver|intentresolver/i);
  picture('10-share');
  sh('input keyevent 4');
  await wait(1500);

  step('Back closes what is open, then leaves without closing the app');
  const front = () => sh('dumpsys activity activities | grep -i resumed').includes(PKG);
  assert.ok(front(), 'the app is in front again');
  await page.evaluate(() => document.querySelector('[data-tab="map"]').click());
  await page.evaluate(() => document.querySelector('#filter-btn').click());
  await wait(1000);
  assert.equal(await page.evaluate(() => document.querySelector('#filter-panel').hidden), false);
  sh('input keyevent 4');
  await wait(1500);
  assert.equal(await page.evaluate(() => document.querySelector('#filter-panel').hidden), true, 'back closed the panel');
  assert.ok(front(), 'and the app stayed in front');
  sh('input keyevent 4');
  await wait(2000);
  assert.ok(!front(), 'back again goes to the home screen');
  assert.ok(sh(`pidof ${PKG}`).trim(), 'with the app still running');

  step('Android drops the app to free memory: it opens where it was');
  launch();
  await wait(3000);
  page = await openPage();
  await page.evaluate(() => document.querySelector('[data-tab="plan"]').click());
  await wait(1000);
  sh('input keyevent 3');
  await wait(3000);
  sh(`am kill ${PKG}`); // what Android does itself, only to an app in the background
  await wait(3000);
  assert.ok(!sh(`pidof ${PKG} || true`).trim(), 'the app is gone');
  launch();
  await wait(4000);
  page = await openPage();
  await ready(page);
  assert.equal(await page.evaluate(() => document.body.dataset.view), 'plan', 'back on Plan');
  picture('11-back-after-dropped');

  step('Closed by the person: it starts fresh, on the map');
  sh('input keyevent 3');
  await wait(4000);
  sh(`am stack remove ${task()}`);
  await wait(4000);
  launch();
  await wait(4000);
  page = await openPage();
  await ready(page);
  assert.equal(await page.evaluate(() => document.body.dataset.view), 'map', 'on the map');

  step('A great-night alert: set from the forecast, moved when it changes, shown at 3pm, and a tap opens Today');
  // Root sets the phone's clock. Just after asking, the phone can drop the first call.
  for (let i = 0; i < 6; i++) { try { adb('root'); } catch { /* again */ } await wait(3000); try { if (sh('id -u').trim() === '0') break; } catch { /* again */ } }
  adb('reverse', 'tcp:4173', 'tcp:4173');
  sh('settings put global auto_time 0');
  sh('cmd alarm set-timezone Australia/Sydney');
  const phoneTime = (iso) => { sh(`cmd alarm set-time ${Date.parse(iso)}`); console.log('phone clock', sh('date').trim()); };
  const morning = `${inDays(0)}T08:00:00+11:00`; // so a night is never half over; Sydney summer or winter, 3pm is hours away
  phoneTime(morning);
  const [first, second] = [inDays(2), inDays(1)];
  const alarms = () => sh(`dumpsys alarm | grep -c 'TimedNotificationPublisher' || true`).trim();
  const held = async () => (await page.evaluate(() => window.Capacitor.nativePromise('LocalNotifications', 'getPending'))).notifications.filter((n) => n.id > 20200000);
  const until = async (want) => { let got = []; for (let i = 0; i < 40; i++) { got = await held(); if (JSON.stringify(got.map((n) => n.id)) === JSON.stringify(want)) return got; await wait(3000); } assert.deepEqual(got.map((n) => n.id), want); return got; };
  const id = (date) => Number(date.replaceAll('-', ''));
  sh(`am force-stop ${PKG}`);
  launch();
  await wait(4000);
  page = await openPage();
  await ready(page);
  await page.addInitScript(madeUpNights);
  const forecast = async (nights) => { await setNights(page, nights); await page.reload(); await ready(page); };
  await forecast({ [first]: 'great' });
  let [notice] = await until([id(first)]);
  console.log('set:', JSON.stringify(notice), 'alarms', alarms());
  await forecast({ [first]: 'gusty', [second]: 'great' });
  [notice] = await until([id(second)]);
  console.log('moved:', JSON.stringify(notice), 'alarms', alarms());
  assert.match(notice.body, /^Best spots: .+ and .+\. Forecast from /);
  await wait(1500);
  sh('input keyevent 3');
  await wait(2000);
  sh(`am kill ${PKG}`); // closed, as it is most afternoons
  phoneTime(`${second}T14:59:40+11:00`);
  const shown = () => sh('dumpsys notification --noredact').includes('Tonight looks like a great night');
  assert.ok(!shown(), 'nothing before 3pm');
  // The phone may hold an alarm like this back a while to save power, so the clock moves on until it comes.
  for (let i = 0; i < 40 && !shown(); i++) { await wait(3000); if (i === 10) phoneTime(`${second}T16:15:00+11:00`); }
  assert.ok(shown(), 'the alert is shown');
  assert.match(sh('dumpsys notification --noredact'), /great-nights/);
  sh('cmd statusbar expand-notifications');
  await wait(2500);
  picture('12-great-night');
  sh('uiautomator dump /sdcard/ui.xml');
  const [, x1, y1, x2, y2] = sh('cat /sdcard/ui.xml').match(/text="Tonight looks like a great night"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).map(Number);
  sh(`input tap ${Math.round((x1 + x2) / 2)} ${Math.round((y1 + y2) / 2)}`);
  await wait(5000);
  page = await openPage();
  await ready(page);
  await page.waitForFunction(() => document.body.dataset.view === 'tonight');
  picture('13-alert-opens-today');
  console.log('\nAll good.');
} catch (err) {
  failed = err;
  console.error(err);
  try { picture('failed'); writeFileSync(`${out}/logcat.txt`, adb('logcat', '-d')); } catch { /* emulator gone */ }
} finally {
  clearInterval(gps);
  server?.kill();
  await device?.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
