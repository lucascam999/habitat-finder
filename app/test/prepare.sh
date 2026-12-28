#!/bin/sh
# For the app's own tests: build this branch's site into _site with no account
# database (so a walk can be recorded without logging in), and point the app at it.
# Usage, from the repo's top folder, after `npm ci` here and in app/: app/test/prepare.sh
set -eu
scripts/build.sh _site apptest
echo "export const BACKUP = { projectId: '', apiKey: '' };" > _site/src/backup-config.js
cp app/test/iphone-page.js _site/iphone-page.js
# A made-up FrogID, so the real one is never asked. Names are sent gzipped, as FrogID does.
mkdir -p _site/made-up-frogid
echo '[]' > _site/made-up-frogid/7.json
echo '[{"id":41,"latin_name":"Crinia signifera"},{"id":67,"latin_name":"Limnodynastes peronii"}]' | gzip > _site/made-up-frogid/frogs.json.gz
sed -i.bak "s|https://www.frogid.net.au/api/user/captures/embed/user/' *|http://localhost:4173/made-up-frogid/'|; s|get(CAPTURES_URL + user)|get(CAPTURES_URL + user + '.json')|; s|https://d2pifd398unoeq.cloudfront.net/|http://localhost:4173/made-up-frogid/|" _site/src/frogid-profile.js
rm _site/src/frogid-profile.js.bak
[ "$(grep -c 'localhost:4173/made-up-frogid/' _site/src/frogid-profile.js)" = 2 ]
# The app keeps itself on the phone from this list, so it opens with no signal (scripts/packs/).
# After every change to the files above: the phone is given the copies in here.
node scripts/packs/build.mjs _site apptest --sample
node -e '
const fs = require("fs");
const c = JSON.parse(fs.readFileSync("app/capacitor.config.json"));
c.server = { ...c.server, url: "http://localhost:4173/", cleartext: true };
fs.writeFileSync("app/capacitor.config.json", JSON.stringify(c, null, 2) + "\n");
const page = "app/web/index.html";
fs.writeFileSync(page, fs.readFileSync(page, "utf8").replace("https://lucascam999.github.io/habitat-finder/", c.server.url));
'
