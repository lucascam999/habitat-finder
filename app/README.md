# The Android and iPhone app

The app is a thin shell (Capacitor) around the live site. It opens
https://lucascam999.github.io/habitat-finder/ inside itself, so every change to
the site is in the app the next time it opens. There is nothing to build twice.
A new app has to be installed only when something in this folder changes.

What the app adds, all of it doing nothing in a browser (`src/native.js`):

- **Recording a walk** (`walk-recorder/`): the phone writes every GPS fix to a
  file by itself, and the page reads that file when it is on screen. On Android it
  carries on locked, with no signal, swiped away, or after Android stops the app
  to save memory. On iPhone it carries on locked, with no signal or in another
  app; swiping the app away stops it, which is Apple's rule for every app. It
  stops itself after 14 hours.
- The share sheet, saved files, the back button and the colour of the status bar.
- Opening the captures file FrogID emails: "Open with" and Share on Android, the
  share sheet on iPhone (`src/open-file.js`).
- A second copy of the walks and settings (`KeptPlugin.java`, `src/phone-copy.js`),
  as Android can close the app before the web view has them on disk. It also brings
  the app back where it was after Android dropped it to free memory.
- Checking the FrogID profile a person has linked (`src/frogid-profile.js`): FrogID
  answers phone apps but not other websites, so the link field shows only here.
- Links to the site open in the app, once the person allows it in the phone's own
  settings for the app (Open by default). Android only.
- The great-night alert (`src/night-alert.js`): each time the app opens it leaves the
  phone a notice for 3pm on every night Plan rates Definitely go near home, and takes
  back those the forecast has dropped (Capacitor's LocalNotifications). The phone can't
  check the forecast by itself, so the notice says how old its forecast is. Always
  send `isExactNotification: false`, or Android opens a settings page first.
- `web/index.html`: what shows with no signal and no saved copy of the site.

The app shares the site's address, so logins, the offline copy (`sw.js`) and
links to shared walks work the same way in both.

## Building

`.github/workflows/app.yml` builds both on GitHub, then records a walk in an
Android emulator (`test/android.mjs`) and an iPhone simulator (`test/iphone.sh`).
The Android app to install is the `android-app` file on the workflow run.
The Capacitor command line needs Node 24. `npx cap sync` after changing a plugin
or `capacitor.config.json`.

Never commit a signing key, a password or an Apple certificate: the repo is
public. The workflow makes the signing key from one Actions secret,
`APP_SIGNING_TEXT`, a long random text: the same text always gives the same key
(`signing-key.mjs`), so a new version installs over the old one. Every build
tests that (`test/update.sh`). Without the secret a build gets a one-off key, and
the old app has to be removed first.

`appId` (`io.github.lucascam999.herpfinder`) can never change once it is in a store.
