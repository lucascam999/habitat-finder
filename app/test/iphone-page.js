// Runs inside the iPhone app in the simulator, only in the test copy of the
// site: starts a walk, then tells app/test/iphone.sh what the track holds.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tell = (what) => fetch('http://localhost:4174/', { method: 'POST', body: JSON.stringify(what) }).catch(() => {});
const say = (what) => tell({ ...what, at: new Date().toISOString() });
addEventListener('error', (e) => say({ error: e.message }));
addEventListener('unhandledrejection', (e) => say({ error: String(e.reason?.message || e.reason) }));
// Nobody is here to answer the phone's question about notifications, which would sit over the walk.
const phone = window.Capacitor?.nativePromise;
if (phone) window.Capacitor.nativePromise = (plugin, method, o) => (plugin === 'LocalNotifications' && method === 'requestPermissions' ? Promise.resolve({ display: 'denied' }) : phone.call(window.Capacitor, plugin, method, o));
(async () => {
  while (document.body?.dataset.ready !== 'true') await wait(500);
  await say({ ready: true, app: document.documentElement.dataset.app, plugins: window.Capacitor?.PluginHeaders?.map((p) => p.name), share: typeof navigator.share, worker: 'serviceWorker' in navigator, workerOn: Boolean(await Promise.race([navigator.serviceWorker?.ready, wait(8000)])) });
  const here = await new Promise((r) => navigator.geolocation.getCurrentPosition((p) => r(p.coords.latitude), (e) => r(`no: ${e.code}`), { timeout: 30000 }));
  await say({ here });
  document.querySelector('[data-welcome-skip]')?.click();
  if (!localStorage.getItem('hf.activeWalk.v1')) {
    document.querySelector('[data-tab="me"]').click();
    document.querySelector('[data-me-pane="walks"]').click();
    await wait(1000);
    document.querySelector('#tab-log .lg-where-arrow').click();
    document.querySelector('#tab-log [data-where]').click();
    [...document.querySelectorAll('#tab-log button')].find((b) => b.textContent === 'Start walk').click();
  }
  for (;;) {
    const w = JSON.parse(localStorage.getItem('hf.activeWalk.v1') || 'null');
    await say({ seen: document.visibilityState, status: document.getElementById('wk-gps')?.textContent, track: w?.track || [], frogs: Object.keys(JSON.parse(localStorage.getItem('hf.frogid.v1') || '{}')).length });
    await wait(5000);
  }
})();
