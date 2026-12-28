# FrogID relay

FrogID does not let other websites read a profile, so the site asks this small
Cloudflare Worker and it asks FrogID (`worker.js`).

- In: a FrogID user number. Out: that person's recordings (time, place, frogs),
  which are already public on their FrogID profile, and the frogs' names.
- It answers only our site, asks only for that one page and FrogID's public list
  of frog names, and stops at 6 times a minute for one person and 60 for everyone
  (counted in memory on each Cloudflare machine).
- It stores nothing. Logs are off in `wrangler.jsonc`. The number is sent in the
  body, never in the address.
- Cloudflare's free plan stops at 100,000 requests a day. It never charges.

Set up: open
https://deploy.workers.cloudflare.com/?url=https://github.com/lucascam999/habitat-finder/tree/main/relay
and follow the screens. Then put its address in `src/frogid-relay.js`. With no
address there, the FrogID link does not show in the app at all. A change here
does not reach the running copy: that lives in the repo Cloudflare made.
