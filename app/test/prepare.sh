#!/bin/sh
# For the app's own tests: build this branch's site into _site with no account
# database (so a walk can be recorded without logging in), and point the app at it.
# Usage, from the repo's top folder, after `npm ci` here and in app/: app/test/prepare.sh
set -eu
scripts/build.sh _site apptest
echo "export const BACKUP = { projectId: '', apiKey: '' };" > _site/src/backup-config.js
# The app keeps itself on the phone from this list, so it opens with no signal (scripts/packs/).
node scripts/packs/build.mjs _site apptest
cp app/test/iphone-page.js _site/iphone-page.js
node -e '
const fs = require("fs");
const c = JSON.parse(fs.readFileSync("app/capacitor.config.json"));
c.server = { ...c.server, url: "http://localhost:4173/", cleartext: true };
fs.writeFileSync("app/capacitor.config.json", JSON.stringify(c, null, 2) + "\n");
const page = "app/web/index.html";
fs.writeFileSync(page, fs.readFileSync(page, "utf8").replace("https://lucascam999.github.io/habitat-finder/", c.server.url));
'
