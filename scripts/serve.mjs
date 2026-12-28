// Minimal static server for local use and the browser tests. No dependencies.
// Usage: node scripts/serve.mjs [port]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncAreas } from './records/areas.mjs';
import { sync } from './records/sync.mjs';

// SITE_DIR serves a built site (for example _site) instead of the repo.
const REPO = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ROOT = process.env.SITE_DIR ? resolve(REPO, process.env.SITE_DIR) : REPO;
if (!process.env.SITE_DIR) { sync(); syncAreas(); }
const PORT = Number(process.argv[2] || process.env.PORT || 4173);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json'
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = normalize(join(ROOT, decodeURIComponent(url.pathname)));
    if (!path.startsWith(ROOT) || path.includes('node_modules')) {
      res.writeHead(403).end();
      return;
    }
    if ((await stat(path).catch(() => null))?.isDirectory()) path = join(path, 'index.html');
    const body = await readFile(path);
    // A .gz is sent as what is inside it, the way FrogID's list of frogs is (app/test).
    const gz = extname(path) === '.gz';
    res.writeHead(200, { 'content-type': TYPES[extname(gz ? path.slice(0, -3) : path)] || 'application/octet-stream', ...(gz ? { 'content-encoding': 'gzip' } : {}) }).end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Serving ${ROOT} at http://127.0.0.1:${PORT}`));
