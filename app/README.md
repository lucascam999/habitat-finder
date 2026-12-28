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
<<<<<<< ours
- A second copy of the walks and settings (`KeptPlugin.java`, `src/phone-copy.js`),
  as Android can close the app before the web view has them on disk. It also brings
  the app back where it was after Android dropped it to free memory.
=======
- Checking the FrogID profile a person has linked (`src/frogid-profile.js`): FrogID
  answers phone apps but not other websites, so the link field shows only here.
- Coming back where you were after Android dropped the app to free memory
  (`MainActivity.java`, `src/reopen.js`).
>>>>>>> theirs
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
public. The workflow signs with the repository's Actions secrets `APP_KEYSTORE`
(the key file in base64, alias `herpfinder`) and `APP_KEYSTORE_PASSWORD`. Until
those are set, each build gets a one-off key. Android will not install an update
signed with a different key over the old app: it has to be removed first.

`appId` (`io.github.lucascam999.herpfinder`) can never change once it is in a store.
