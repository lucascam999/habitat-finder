# Frog sound ID

How the "Listen for frogs" switch on the live walk was tested, 27 Dec 2026.

- **Model:** BirdNET+ V3.0.1, BNL build (https://doi.org/10.5281/zenodo.24362980), Apache License 2.0, cut to 63 Australian frogs by `scripts/frog-sound/build.py`. The frogs kept score the same as in the full model.
- **Test set:** research-grade iNaturalist sound records from NSW (https://www.inaturalist.org), uploaded after 12 January 2026, the last day the model learnt from iNaturalist. 319 recordings of frogs the model knows, at most 30 a species and 2 a person, first 30 seconds of each. Plus 99 recordings of owls, frogmouths, nightjars, possums and other marsupials, cicadas, crickets and katydids, first 60 seconds. The recordings are not in the repo.
- **First guess right:** 79%. Right frog in the first three: 97%. Google's Perch 2 on the same recordings: 70% and 91%.
- **By species, first guess (recordings):** Striped Marsh 97% (30), Peron's 97% (30), Common Eastern Froglet 97% (30), Green Tree 88% (16), Tusked 87% (15), Spotted Marsh 80% (30), Red-crowned Toadlet 79% (14), Screaming 76% (25), Beeping Froglet 69% (16), Eastern Dwarf 64% (28), Leaf Green 33% (9). Under 9 recordings is too few to say.
- A wrong first guess is often the Common Eastern Froglet, which may really be calling behind the labelled frog.

## What the app shows

Windows of 3 seconds, one every 1.5 seconds. These limits are judgement calls, picked from the table.

| Rule | Labelled frog shown | Shown frogs that match the label | Other animals with a frog shown |
|---|---|---|---|
| Possible: two windows at 0.25 or one at 0.7 | 72% | 73% | 4 of 99 |
| Likely: two windows at 0.5 or one at 0.8 | 53% | 82% | 3 of 99 |

- The middle column is a floor: a second frog calling in the background counts as wrong here.
- A frog not recorded within 25 km (`data/species-ranges.json`) shows only when it is Likely. Hiding those altogether lost 5 in 100 right answers.
- Every window is brought to the same loudness. At 3% of the volume the first guess stayed at 80%.
- A guess is saved as `guess: true`: likely heard, off the life list, neither found nor missed in the scores, until iNaturalist agrees.
- Not yet tested: a real phone microphone at night, wind, rain, or footsteps.

## Keeping a call and sending it (checked 27 Dec 2026)

- Add keeps the clearest 10 seconds of that call on the phone (`src/call-store.js`), never online.
- "Send to iNaturalist" opens the phone's share sheet. The Android iNaturalist app takes shared sounds (`audio/*` in its [manifest](https://github.com/inaturalist/iNaturalistAndroid/blob/main/iNaturalist/src/main/AndroidManifest.xml)) but not their time or place ([ObservationEditor](https://github.com/inaturalist/iNaturalistAndroid/blob/main/iNaturalist/src/main/java/org/inaturalist/android/ObservationEditor.java), `importSounds`). The iPhone app takes no shared sounds ([iNaturalist forum](https://forum.inaturalist.org/t/add-import-via-sharing-options-for-sounds/57704)); the website takes wav, mp3 and m4a ([help page](https://help.inaturalist.org/en/support/solutions/articles/151000169939)).
- iNaturalist's newer app ([source](https://github.com/inaturalist/iNaturalistReactNative)) lists only images for sharing, so this may stop working if it replaces the Android one.
- Posting for the person, with time and place filled in, needs a registered iNaturalist application. Its owner needs an account two months old and 10 improving identifications in the last month ([source](https://github.com/inaturalist/inaturalist/blob/main/app/controllers/oauth_applications_controller.rb)). Not done.
- An iNaturalist record with a sound and no photo counts as heard, and only at research grade. It clears `guess` on the walk it matches (`confirmHeard` in `src/log.js`).
