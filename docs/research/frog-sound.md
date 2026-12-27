# Frog sound ID (tried and removed)

**Not in the app.** The switch was live for one evening, 27 Dec 2026 (PRs 429 and 430; the code is in git). Lucas took it out: it missed too many frogs. Frogs now come from FrogID's own answers instead (`src/frogid.js`). Finds added with it keep `guess: true`, show as likely heard and count nowhere until FrogID confirms them. The app deletes the downloaded model.

The rest is how it was tested, kept in case it is tried again.

- **Model:** BirdNET+ V3.0.1, BNL build (https://doi.org/10.5281/zenodo.24362980), Apache License 2.0, cut to 63 Australian frogs by a script since removed. The frogs kept score the same as in the full model.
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

## iNaturalist and sounds (checked 27 Dec 2026)

- It suggests names for photos only, not sounds ([help page](https://help.inaturalist.org/en/support/solutions/articles/151000220393-why-won-t-inaturalist-identify-my-sound-)).
- Its Android app takes a shared sound but not the time or place ([ObservationEditor](https://github.com/inaturalist/iNaturalistAndroid/blob/main/iNaturalist/src/main/java/org/inaturalist/android/ObservationEditor.java), `importSounds`).
- An iNaturalist record with a sound and no photo counts on the life list as heard, and only at research grade.
