// The live site on this computer, with this checkout's src/ in place of its own:
// a fix can be tried on an iPhone with the real maps before it is live.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const LIVE = 'https://lucascam999.github.io';
createServer(async (req, res) => {
  try {
    const at = new URL(req.url, LIVE);
    if (at.pathname.endsWith('/lab.html')) { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Lab</title><body>'); return; } // an empty page for safari.mjs
    const file = /^\/habitat-finder\/(src\/[\w/-]+\.(js|css))$/.exec(at.pathname);
    if (file) {
      // The live site puts its version on every script it asks for: ours must ask for the same ones.
      const text = readFileSync(file[1], 'utf8').replace(/(['"])(\.{1,2}\/(?!vendor|\.\.\/vendor)[\w/-]+\.js)\1/g, (all, q, path) => (/vendor/.test(path) ? all : `${q}${path}${at.search}${q}`));
      res.writeHead(200, { 'content-type': file[2] === 'js' ? 'text/javascript' : 'text/css' });
      res.end(text);
      return;
    }
    const got = await fetch(at, { headers: req.headers.range ? { range: req.headers.range } : {} });
    const headers = {};
    for (const k of ['content-type', 'content-range', 'accept-ranges', 'last-modified']) if (got.headers.get(k)) headers[k] = got.headers.get(k);
    res.writeHead(got.status, headers);
    res.end(Buffer.from(await got.arrayBuffer()));
  } catch (e) { res.writeHead(502); res.end(e.message); }
}).listen(8790);
