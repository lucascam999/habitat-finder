// Paints our own background map away from the page (src/own-map.js starts it).
import { openStore } from './own-map-store.js';
import { painter } from './own-map-paint.js';

const font = new FontFace('Space Grotesk', `url(${new URL('../vendor/fonts/space-grotesk-latin.woff2', import.meta.url)})`, { weight: '400 700' });
self.fonts?.add(font);
const lettering = font.load().catch(() => {}); // without it names use the phone's own font

let brush = null;
self.onmessage = async ({ data: { list, habitat, id, job } }) => {
  if (list) {
    brush = Promise.all([openStore(list), lettering]).then(([store]) => painter(store));
    postMessage({ ready: true });
    return;
  }
  if (habitat !== undefined) { (await brush).setHabitat(habitat); return; }
  try {
    const done = await (await brush).paint(job);
    postMessage({ id, done }, done ? Object.values(done.pictures) : []);
  } catch (err) {
    postMessage({ id, failed: err.message });
  }
};
