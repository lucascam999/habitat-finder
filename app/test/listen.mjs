// Writes what the test page in the iPhone simulator says to a file, a line each.
import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';

createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    if (req.method === 'POST') appendFileSync(process.argv[2], `${body}\n`);
    res.writeHead(200, { 'access-control-allow-origin': '*' }).end();
  });
}).listen(4174);
