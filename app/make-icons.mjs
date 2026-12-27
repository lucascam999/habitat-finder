// Draw icons/logo.svg as the Android and iPhone icons and the iPhone opening screen.
// Usage, from the repo's top folder: node app/make-icons.mjs  (set CHROME_PATH in the cloud container)
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const svg = readFileSync(at('../icons/logo.svg'), 'utf8');
const BG = '#17201b';
const res = 'android/app/src/main/res/';
const jobs = [];
for (const [name, scale] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
  jobs.push([`${res}mipmap-${name}/ic_launcher.png`, 48 * scale, 0.8, true]);
  // Android cuts the outer third off this one, in whatever shape the phone uses.
  jobs.push([`${res}mipmap-${name}/ic_launcher_foreground.png`, 108 * scale, 0.52, false]);
}
jobs.push(['ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', 1024, 0.8, true]);
jobs.push(['ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732.png', 2732, 0.12, true]);

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const page = await browser.newPage();
for (const [path, size, share, full] of jobs) {
  const inner = Math.round(size * share);
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:${full ? BG : 'transparent'};display:grid;place-items:center;height:${size}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</body>`);
  mkdirSync(dirname(at(path)), { recursive: true });
  await page.screenshot({ path: at(path), omitBackground: !full });
}
await browser.close();
