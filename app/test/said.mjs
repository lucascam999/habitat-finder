// Has the page in the simulator told of a walk with at least 3 points since a given time?
// Usage: node app/test/said.mjs <told.jsonl> <ISO time>
import { existsSync, readFileSync } from 'node:fs';

const [file, since] = process.argv.slice(2);
const told = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
process.exit(told.some((t) => t.track?.length >= 3 && Date.parse(t.at) > Date.parse(since) + 3000) ? 0 : 1);
