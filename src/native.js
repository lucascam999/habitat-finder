// What the Android and iPhone app (app/README.md) does that a web page cannot.
// The app shows this same live site, so everything here must do nothing in a
// browser. The app puts window.Capacitor in the page before anything else runs.

const cap = () => globalThis.Capacitor;
export const inApp = () => cap()?.isNativePlatform?.() === true;
const has = (plugin) => Boolean(cap()?.PluginHeaders?.some((p) => p.name === plugin));
const call = (plugin, method, options = {}) => cap().nativePromise(plugin, method, options);

// ---- Recording a walk ------------------------------------------------------

/**
 * The phone's own walk recorder (app/walk-recorder), or null in a browser. It
 * writes every fix to a file on the phone, so nothing is lost while the app is
 * locked, in the background or (Android) closed. This side reads that file.
 */
export function walkRecorder() {
  if (!inApp() || !has('WalkRecorder')) return null;
  const android = cap().getPlatform() === 'android';
  let on = null; // { since, onFixes, onError }
  let reading = Promise.resolve();
  let stopped = false;
  const live = () => document.visibilityState === 'visible';

  function read() {
    const run = on;
    if (!run) return;
    reading = reading.then(async () => {
      let more = true;
      while (more && on === run) {
        const r = await call('WalkRecorder', 'read', { since: run.since });
        if (on !== run) return;
        const fixes = r.fixes.map(([time, lat, lng, accuracy, speed, heading]) => ({ time, lat, lng, accuracy, speed, heading: heading < 0 ? NaN : heading }));
        if (fixes.length) { run.since = fixes.at(-1).time; run.onFixes(fixes); }
        more = r.more;
      }
    }).catch((err) => console.warn('[habitat-finder] recorder', err?.message));
  }
  cap().addListener('WalkRecorder', 'fix', () => { if (live()) read(); });
  document.addEventListener('visibilitychange', () => { if (live()) read(); });

  return {
    note: android ? 'Keeps recording with the phone locked, with no signal, or if you close the app. Tap Finish to stop it.'
      : 'Keeps recording with the phone locked, with no signal, or in another app. Swiping Herp Finder away stops it.',
    start({ since, title, onFixes, onError }) {
      const run = { since, onFixes, onError };
      on = run;
      stopped = false;
      call('WalkRecorder', 'start', { title: title ? `Recording ${title}` : 'Recording your walk', text: 'Tap to open. Finish the walk to stop.' })
        .then((r) => { if (on === run && r?.off) onError('off'); read(); }, (err) => { if (on === run) onError(err?.code === 'DENIED' ? 'denied' : 'failed'); });
    },
    stop() {
      on = null;
      if (stopped) return;
      stopped = true;
      call('WalkRecorder', 'stop').catch((err) => console.warn('[habitat-finder] recorder', err?.message));
    }
  };
}

// ---- Where you are, on an iPhone ---------------------------------------------

/**
 * Stands in for navigator.geolocation. An iPhone app that shows a web page is
 * asked "website would like your location" on every opening, on top of the app's
 * own question. The phone's side answers instead, so it is asked once.
 */
export function phoneLocation() {
  const get = (ok, fail = () => {}, { timeout = Infinity } = {}) => {
    let over = false;
    const once = (f) => (x) => { if (over) return; over = true; clearTimeout(timer); f(x); };
    const no = once((code) => fail({ code, message: 'No location', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }));
    const timer = timeout < 2 ** 31 ? setTimeout(() => no(3), timeout) : undefined;
    call('WalkRecorder', 'position').then(once(({ fix: [timestamp, latitude, longitude, accuracy, speed, heading] }) => ok({
      timestamp,
      coords: { latitude, longitude, accuracy, altitude: null, altitudeAccuracy: null, speed: speed < 0 ? null : speed, heading: heading < 0 ? null : heading }
    })), (err) => no(err?.code === 'DENIED' ? 1 : 2));
  };
  const watches = new Map();
  let last = 0;
  return {
    getCurrentPosition: get,
    watchPosition(ok, fail, options) {
      const id = ++last;
      const again = () => { if (watches.has(id)) watches.set(id, setTimeout(look, 2000)); };
      const look = () => get((pos) => { if (watches.has(id)) ok(pos); again(); }, (err) => { if (watches.has(id)) fail?.(err); if (err.code !== 1) again(); }, options);
      watches.set(id, 0);
      look();
      return id;
    },
    clearWatch(id) { clearTimeout(watches.get(id)); watches.delete(id); }
  };
}

// ---- Reading a page the website cannot -----------------------------------------

/**
 * Fetch JSON through the phone instead of the page, for a service that answers
 * phone apps but not other websites. Null in a browser.
 */
export function phoneGet() {
  if (!inApp() || !has('CapacitorHttp')) return null;
  return async (url) => {
    const { status, data } = await call('CapacitorHttp', 'request', { url, method: 'GET', headers: {}, responseType: 'json', connectTimeout: 20000, readTimeout: 20000 });
    if (status !== 200) throw Object.assign(new Error(`answered ${status}`), { status });
    return typeof data === 'string' ? JSON.parse(data) : data;
  };
}

// ---- Sharing and saving files ----------------------------------------------

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result.split(',')[1]);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

/** The phone's share sheet, which also offers Save to Files or Drive. */
async function share({ files = [], title, text, url }) {
  const paths = [];
  for (const f of files) paths.push((await call('Filesystem', 'writeFile', { path: f.name, data: await toBase64(f), directory: 'CACHE' })).uri);
  try {
    await call('Share', 'share', { title, text, url, ...(paths.length ? { files: paths } : {}) });
  } catch (err) {
    if (/cancel/i.test(err?.message)) throw new DOMException('Closed', 'AbortError');
    throw err;
  }
}

/** A photo made on this phone, over the whole screen. The app has no second tab to open it in. */
function showPhoto(href) {
  const box = document.createElement('dialog');
  box.className = 'app-photo';
  const img = document.createElement('img');
  img.src = href;
  img.alt = 'Walk photo. Tap to close.';
  box.append(img);
  box.addEventListener('click', () => box.close());
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
}

// ---- A file opened with the app ----------------------------------------------

// One listener for all: the phone hands over what opened the app only to the first.
let openers = null;
let openedUrl = null;
function onOpened(callback) {
  if (openers) { openers.push(callback); if (openedUrl) callback(openedUrl); return; }
  openers = [callback];
  cap().addListener('App', 'appUrlOpen', ({ url }) => { openedUrl = url; for (const f of openers) f(url); });
}

/**
 * Calls back with a file the person opened with, or shared to, the app. The
 * phone gives its address: content:// on Android, a copy in the app's own inbox
 * on an iPhone. One that started the app waits until this listens, and each is
 * given once.
 */
export function appOpenedFile(callback) {
  if (!inApp() || !has('App') || !has('Filesystem')) return;
  onOpened(async (url) => {
    if (!/^(content|file):/.test(url || '')) return;
    let bytes = new Uint8Array(); // nothing in it: the page says it is not a FrogID file
    try {
      const { data } = await call('Filesystem', 'readFile', { path: url });
      bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      if (url.startsWith('file:')) await call('Filesystem', 'deleteFile', { path: url });
    } catch (err) { console.warn('[habitat-finder] could not read the opened file', err?.message); }
    callback(new Blob([bytes]));
  });
}

/** The part after # of a link to the site, or null for any other address. */
export const linkHash = (url) => String(url || '').match(/^https:\/\/lucascam999\.github\.io\/habitat-finder\/?(?:\?[^#]*)?(#.+)$/)?.[1] || null;

/** Calls back with each link to the site that the phone opened in the app. */
export function appOpenedLink(callback) {
  if (!inApp() || !has('App')) return;
  onOpened((url) => { const hash = linkHash(url); if (hash) callback(hash); });
}

/** Calls back when another app, or the home screen, comes to the front: the phone says so itself. */
export function onAppLeft(callback) {
  if (inApp() && has('App')) cap().addListener('App', 'pause', callback);
}

// ---- Notices the phone shows by itself -------------------------------------------

/**
 * The phone's own notices, for src/night-alert.js, or null in a browser. They
 * have a channel of their own, so Android's settings for the app can turn them
 * off, and they never use the alarm sound as the plugin's own channel does.
 */
export function phoneNotices() {
  if (!inApp() || !has('LocalNotifications')) return null;
  const channelId = 'great-nights';
  return {
    /** Asks the person once, the first time mayAsk() says it is a good moment. A no is never asked about again. */
    async allowed(mayAsk = () => true) {
      let { display } = await call('LocalNotifications', 'checkPermissions');
      if (display === 'prompt' && mayAsk()) ({ display } = await call('LocalNotifications', 'requestPermissions'));
      return display === 'granted';
    },
    /** Every notice the phone holds, still to come or already shown. */
    waiting: async () => {
      const [a, b] = await Promise.all(['getPending', 'getDeliveredNotifications'].map((m) => call('LocalNotifications', m)));
      return [...new Set([...a.notifications, ...b.notifications].map((n) => Number(n.id)))];
    },
    async remove(ids) {
      await call('LocalNotifications', 'cancel', { notifications: ids.map((id) => ({ id })) });
      await call('LocalNotifications', 'removeDeliveredNotificationsById', { ids });
    },
    async set(notices) {
      if (cap().getPlatform() === 'android') await call('LocalNotifications', 'createChannel', { id: channelId, name: 'Great nights', description: 'One in the afternoon of a great night near home', vibration: true });
      await call('LocalNotifications', 'schedule', { notifications: notices.map((n) => ({ ...n, channelId, isExactNotification: false })) }); // exact would open a settings page
    }
  };
}

/** Calls back with the number of a notice the person tapped. One that started the app waits until this listens. */
export function onNoticeTapped(callback) {
  if (inApp() && has('LocalNotifications')) cap().addListener('LocalNotifications', 'localNotificationActionPerformed', ({ notification }) => callback(Number(notification?.id)));
}

// ---- A second copy on the phone ------------------------------------------------

/** Android's own files for src/phone-copy.js (KeptPlugin.java), or null. */
export function phoneFiles() {
  if (!inApp() || !has('Kept')) return null;
  return {
    keep: (count, values) => call('Kept', 'keep', { count, values }),
    read: (count) => call('Kept', 'read', { count })
  };
}

// ---- Once, when the page starts --------------------------------------------

let closeTop = () => false;
/** What the back button closes first (src/back.js). */
export const onAppBack = (close) => { closeTop = close; };

export function setUpApp() {
  if (!inApp()) return;
  document.documentElement.dataset.app = cap().getPlatform();

  if (cap().getPlatform() === 'ios' && has('WalkRecorder')) {
    Object.defineProperty(navigator, 'geolocation', { value: phoneLocation(), configurable: true });
  }
  if (!navigator.share && has('Share') && has('Filesystem')) {
    navigator.canShare = () => true;
    navigator.share = share;
  }
  // The app cannot download a file or open a second tab, so files the site makes go to the share sheet.
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="blob:"]');
    if (!a || e.defaultPrevented) return;
    e.preventDefault();
    if (!a.hasAttribute('download')) { showPhoto(a.href); return; }
    const name = a.getAttribute('download') || 'herp-finder';
    fetch(a.href).then((r) => r.blob()).then((b) => share({ files: [new File([b], name, { type: b.type })], title: name }))
      .catch((err) => { if (err?.name !== 'AbortError') console.warn('[habitat-finder] could not share the file', err?.message); });
  });

  // Android's back button: close what is on top, then back through the app, then out
  // to the home screen without closing it. Only spot, species and region pages have
  // a step to go back to; before those there may be the app's own No signal page.
  if (cap().getPlatform() === 'android' && has('App')) {
    cap().addListener('App', 'backButton', ({ canGoBack }) => {
      const photo = document.querySelector('.app-photo');
      if (photo) photo.close();
      else if (closeTop()) return;
      else if (canGoBack && location.hash) history.back();
      else call('App', 'minimizeApp').catch(() => {});
    });
  }

  // The strip behind the clock and battery is dark in both themes (--status-bg in
  // src/themes.css), so they are always light. Android's buttons at the bottom sit on the page's own colour.
  if (has('SystemBars')) {
    const style = (bar, light) => call('SystemBars', 'setStyle', { bar, style: light ? 'LIGHT' : 'DARK' }).catch(() => {});
    const bars = () => style('NavigationBar', cap().getPlatform() !== 'ios' && document.documentElement.dataset.theme === 'light');
    new MutationObserver(bars).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    style('StatusBar', false);
    bars();
  }
}
