// Great-night alerts on the phone (src/night-alert.js), on made-up nights.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { alertId, nightAlerts, tellPhone } from '../../src/night-alert.js';
import { onNoticeTapped, phoneNotices } from '../../src/native.js';

const DATES = ['2027-01-04', '2027-01-05', '2027-01-06'];
const MORNING = new Date(2027, 0, 4, 8).getTime();
const spots = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, name: `Track ${i}`, km: i }));
const night = (pct, vetoed = false) => ({ groups: {}, night: { overall: pct, overallVetoed: vetoed, groups: {}, species: {} } });
/** pcts: by date, one figure, null for no forecast, or a function of the spot. */
const run = (pcts, more = {}) => nightAlerts({ spots, dates: DATES, radiusKm: 30, asOf: '2027-01-03T21:10:00Z', now: MORNING,
  scoreOf: (s, d) => { const p = typeof pcts[d] === 'function' ? pcts[d](s) : pcts[d]; return p == null ? null : { score: Array.isArray(p) ? night(...p) : night(p), ten: Number(s.id.slice(1)) }; }, ...more });

test('a great night gets one notice at 3pm, with its best spots and how old the forecast is', () => {
  const [mon, tue, wed] = run({ [DATES[0]]: 95, [DATES[1]]: 92, [DATES[2]]: 85 });
  assert.equal(mon.notice.title, 'Great night tonight');
  assert.equal(tue.notice.title, 'Tonight looks like a great night');
  assert.equal(new Date(tue.notice.schedule.at).getTime(), new Date(2027, 0, 5, 15).getTime());
  assert.equal(tue.notice.body, 'Best spots: Track 9 and Track 8. Forecast from Mon 8:10am, so check it before you go.');
  assert.deepEqual([wed.great, wed.notice], [false, null]);
});

test('none once 3pm has passed, though the night still counts as great', () => {
  const [mon] = run({ [DATES[0]]: 95 }, { now: new Date(2027, 0, 4, 15, 5).getTime() });
  assert.deepEqual([mon.great, mon.notice], [true, null]);
});

test('none on a night that is not advised, and a spot over a limit is never named as best', () => {
  const [mon, tue] = run({ [DATES[0]]: [99, true], [DATES[1]]: (s) => [99, s.id === 's9'] });
  assert.equal(mon.great, false);
  assert.match(tue.notice.body, /^Best spots: Track 8 and Track 7\./);
});

test('a night with too few scores is not judged', () => {
  const [mon, tue] = run({ [DATES[0]]: null, [DATES[1]]: (s) => (s.km < 3 ? 99 : null) });
  assert.deepEqual([mon.great, tue.great], [null, null]);
  assert.deepEqual(run({}, { spots: [] }).map((n) => n.great), [null, null, null]);
});

/** A made-up phone with the plugin's calls. */
function madeUpPhone(display = 'granted') {
  const p = { display, held: new Map(), calls: [] };
  globalThis.Capacitor = {
    isNativePlatform: () => true, getPlatform: () => 'android', PluginHeaders: [{ name: 'LocalNotifications' }],
    addListener: (_, name, f) => { p[name] = f; },
    async nativePromise(_, method, o) {
      p.calls.push(method);
      if (method === 'checkPermissions') return { display: p.display };
      if (method === 'requestPermissions') { p.display = 'granted'; return { display: p.display }; }
      if (method === 'getPending') return { notifications: [...p.held.values()].map(({ id }) => ({ id })) };
      if (method === 'getDeliveredNotifications') return { notifications: [{ id: 7 }] }; // the walk recorder's
      if (method === 'cancel') for (const { id } of o.notifications) p.held.delete(id);
      if (method === 'schedule') for (const n of o.notifications) p.held.set(n.id, n);
      return undefined;
    }
  };
  return p;
}
afterEach(() => { delete globalThis.Capacitor; });

test('a changed forecast moves the notice, and one that cannot be read leaves it', async () => {
  const p = madeUpPhone();
  const held = () => [...p.held.keys()].sort();
  await tellPhone(phoneNotices(), run({ [DATES[0]]: 50, [DATES[1]]: 95, [DATES[2]]: 50 }));
  assert.deepEqual(held(), [20270105]);
  const n = p.held.get(20270105);
  assert.deepEqual([n.isExactNotification, n.channelId], [false, 'great-nights']);
  await tellPhone(phoneNotices(), run({ [DATES[0]]: 50, [DATES[1]]: null, [DATES[2]]: 95 }));
  assert.deepEqual(held(), [20270105, 20270106]);
  await tellPhone(phoneNotices(), run({ [DATES[0]]: 50, [DATES[1]]: [95, true], [DATES[2]]: 95 }));
  assert.deepEqual(held(), [20270106]);
});

test('yesterday\u2019s notice goes, and other notices are never touched', async () => {
  const p = madeUpPhone();
  p.held.set(7, { id: 7 });
  p.held.set(alertId('2027-01-03'), { id: alertId('2027-01-03') });
  await tellPhone(phoneNotices(), run({ [DATES[0]]: 50 }));
  assert.deepEqual([...p.held.keys()], [7]);
});

test('the phone asks once, a no is left alone, and a browser has none of it', async () => {
  let p = madeUpPhone('prompt');
  assert.equal(await phoneNotices().allowed(() => false), false); // a walk is being recorded
  assert.deepEqual(p.calls, ['checkPermissions']);
  p = madeUpPhone('prompt');
  assert.equal(await phoneNotices().allowed(), true);
  assert.deepEqual(p.calls, ['checkPermissions', 'requestPermissions']);
  for (const no of ['denied', 'prompt-with-rationale']) {
    p = madeUpPhone(no);
    assert.equal(await phoneNotices().allowed(), false);
    assert.deepEqual(p.calls, ['checkPermissions']);
  }
  let tapped = null;
  onNoticeTapped((id) => { tapped = id; });
  p.localNotificationActionPerformed({ notification: { id: 20270105 } });
  assert.equal(tapped, 20270105);
  delete globalThis.Capacitor;
  assert.equal(phoneNotices(), null);
});
