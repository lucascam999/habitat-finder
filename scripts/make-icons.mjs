// Render icons/logo.svg to the PNG home screen icons.
// Usage: node scripts/make-icons.mjs  (set CHROME_PATH in the cloud container)
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const svg = readFileSync(new URL('../icons/logo.svg', import.meta.url), 'utf8');
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const page = await browser.newPage();
// Maskable icons need the art inside the middle 80%, on a full-bleed background.
const sizes = [['icon-192.png', 192, false], ['icon-512.png', 512, false], ['apple-touch-icon.png', 180, true], ['maskable-512.png', 512, true]];
for (const [name, size, bleed] of sizes) {
  const inner = bleed ? Math.round(size * 0.8) : size;
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:${bleed ? '#17201b' : 'transparent'};display:grid;place-items:center;width:${size}px;height:${size}px">
    <div style="width:${inner}px;height:${inner}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</div></body>`);
  await page.screenshot({ path: new URL(`../icons/${name}`, import.meta.url).pathname, omitBackground: !bleed });
}
await browser.close();
