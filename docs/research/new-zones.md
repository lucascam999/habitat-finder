# New habitat zones: grassy woodland and rainforest

Research for the map thread, 26 Dec 2026. The machine-readable version is in `new-zones.json` in this folder, in the same format as `data/habitat-zones.json`. All evidence ids are in `data/evidence.json`.

## Grassy woodland and grassland (`grassy-woodland`)

- **frogs: possible.** Grassland and open-woodland frogs such as Spotted Marsh, Verreaux's, Peron's and the toadlets breed in grassy dams, ditches and flooded grass, but the zone itself is dry ground and frogs need water nearby. The NSW grassland page lists no frogs. Evidence: frogid-grassland-frogs, nsw-sos-grassland-dragons. Judgement call.
- **snakes: possible.** The Little Whip Snake is primarily nocturnal in grassland and grassy woodland, sheltering under rocks and logs; Red-naped Snakes and Death Adders also use grassland. Night snakes depend on rocks and fallen timber, which clearing and grazing remove. Evidence: bionet-little-whip-snake, nsw-sos-grassland-dragons, nesp-reptiles-rural-landscapes. Judgement call.
- **geckos: possible.** Tree dtellas and stone geckos use old woodland trees, logs and rock, and large rock outcrops hold the most reptile species in woodland, but open grassland has little gecko refuge. Evidence: nesp-reptiles-rural-landscapes. Judgement call.
- **dusk: likely.** An open canopy puts sun on the ground. Box Gum Grassy Woodland held 69 reptile species in one monitoring program, and grassland specialists (earless dragons, Striped and Pink-tailed Legless Lizards) live here alongside blue-tongues, bearded dragons and Eastern Brown Snakes. Evidence: kay-2013-box-gum-herps, nesp-reptiles-rural-landscapes, bionet-striped-legless-lizard, bionet-pink-tailed-legless-lizard, nsw-sos-grassland-dragons. Judgement call.

Takes the SVTM formations Grassy Woodlands (from woodland-ridge) and Grasslands (from heath-rock). Most of its value is west of the Divide (Goulburn, Orange, Cowra, Upper Hunter). Large rock outcrops, fallen timber and ungrazed tussocks raise reptile potential inside the zone (nesp-reptiles-rural-landscapes); the zone layer cannot see them.

## Rainforest

**Verdict: leave it merged with wet forest and gully.** Not distinct enough for its own scoring zone. Every frog and night snake source that names rainforest also names wet sclerophyll forest, and the four group likelihoods come out the same as wet-forest-gully. Only a few day lizards lean to rainforest (Land Mullet, Southern Angle-headed Dragon, Blue-speckled Forest Skink), and a few sun-lovers avoid it (Eastern Brown, Yellow-faced Whipsnake, Red-naped Snake), which the species lists already carry.

If it is split anyway, `new-zones.json` gives potentials for it. They match wet-forest-gully, so no score would change.

## Species that should gain `grassy-woodland`

Basis: direct means the source names grassland, grassy woodland or open woodland; genus means a genus-level account; judgement means the source names a habitat that sits inside grassy woodland (such as box woodland or tussocks).

- `striped-legless-lizard` (direct): NSW BioNet: native grassland, secondary grassland, open box-gum woodland
- `pink-tailed-worm-lizard` (direct): NSW BioNet: open grassy woodland with Kangaroo Grass and partly buried rocks
- `canberra-grassland-earless-dragon` (direct): Melville et al. 2019, Osborne et al. 1993 via Wikipedia; NSW Saving our Species: natural temperate grassland
- `bathurst-grassland-earless-dragon` (direct): NSW BioNet; NSW Saving our Species: treeless or sparsely treed grassland around Bathurst
- `hunter-valley-delma` (direct): NSW Scientific Committee: native and weedy grassland near sparse box or ironbark woodland
- `little-whip-snake` (direct): NSW BioNet: natural temperate grassland and grassy woodland
- `olive-delma` (direct): Michael et al. 2015; Cogger 2018 via Wikipedia: dry grassland and grassy woodland
- `tussock-skink` (direct): Ecolinc: tussock grassland with very few trees
- `eastern-ranges-rock-skink` (direct): Milton and Hughes 1986: open areas with little canopy and plenty of grass
- `eastern-shovel-nosed-snake` (direct): Eipper and Eipper 2019 via Wikipedia: open woodland and grassland
- `dwyers-snake` (direct): Canberra Nature Map, Australian Faunal Directory: open woodland and grassland
- `timid-slider` (direct): Wikipedia: open woodland and grassland
- `excitable-delma` (direct): Wilson and Swan 2008 via Wikipedia: woodland and grassland
- `ragged-snake-eyed-skink` (direct): IUCN 2018 via Wikipedia: grassland; NESP synthesis: twice as common on travelling stock reserves
- `boulengers-skink` (direct): NESP synthesis (Michael et al. 2014): twice as abundant on travelling stock reserves in grassy woodland
- `southern-rainbow-skink` (direct): NESP synthesis (Michael et al. 2011b): more frequent in ungrazed plantings in grassy woodland country; Museums Victoria: woodland
- `three-toed-earless-skink` (direct): NESP synthesis (Michael et al. 2010b): benefited from dense plantings in grassy woodland country
- `eastern-three-lined-skink` (direct): Museums Victoria: woodland and grassland, basks on tussocks
- `eastern-blue-tongue` (direct): Australian Museum: open country with tussock grass
- `shingleback` (direct): Australian Museum: open inland country with tussock grass
- `eastern-bearded-dragon` (direct): Museums Victoria: open sclerophyll woodland with logs as perches
- `eastern-brown-snake` (direct): Australian Museum: open woodland and grassland
- `red-naped-snake` (direct): Cogger 2014 via Wikipedia: dry woodland and grassland
- `southern-death-adder` (direct): Australian Museum: forests, woodlands, grasslands and heath
- `snake-eyed-skink` (direct): Australian Museum: woodlands and grasslands
- `robust-ctenotus` (genus): Museums Victoria, genus account: grassland
- `oriental-ctenotus` (genus): Museums Victoria, genus account: grassland
- `whites-skink` (direct): Museums Victoria: open woodland near rock outcrops
- `tree-skink` (direct): Canberra Nature Map: open woodland
- `cunninghams-skink` (judgement): Australian Museum: open woodland with rock outcrops
- `burtons-legless-lizard` (judgement): Cogger 2000 via Wikipedia: leaf litter and grass
- `sheoak-skink` (judgement): Australian Museum paper: tussock grass in mountain and dry forest
- `eastern-tree-dtella` (judgement): Wikipedia: dry woodland with big old red gum, black box and buloke, which are grassy woodland trees
- `nobbi-dragon` (judgement): NSW National Parks: dry box and cypress woodland
- `eastern-stone-gecko` (judgement): Museums Victoria: woodland, shelters under rocks and debris
- `spotted-marsh-frog` (direct): FrogID: water bodies with grassy surroundings
- `verreauxs-tree-frog` (direct): FrogID: open woodland and grassland
- `dusky-toadlet` (direct): FrogID: grassland and open woodland
- `tylers-toadlet` (direct): FrogID: open woodland and grassland
- `perons-tree-frog` (direct): FrogID: open woodland and grassland
- `common-eastern-froglet` (direct): FrogID: grassland
- `ornate-burrowing-frog` (direct): FrogID: grassland, flooded grassland
- `green-thighed-frog` (direct): FrogID: flooded grassy ditches
- `broad-palmed-rocket-frog` (direct): FrogID: open woodland
- `smooth-toadlet` (direct): FrogID: open woodland
- `striped-rocket-frog` (direct): FrogID: grassland
- `barking-marsh-frog` (direct): NSW Government, FrogID: woodland and grassland
- `beeping-froglet` (direct): NSW Government: grassland and cleared pasture
- `sudells-frog` (direct): NSW Government: woodland, grassland and cleared pasture
- `wrinkled-toadlet` (direct): NSW Government: dry woodland and grassland

No species should gain `rainforest`, because the zone is not recommended.
