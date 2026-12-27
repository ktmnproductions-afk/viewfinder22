# Photo Scout v2

A browser app for planning photographs anywhere in the world. Drop a pin, and it finds:

- **Parking:** the nearest free car parks first, then ones whose fee isn't mapped ("check on site"), then paid ones.
- **Things worth shooting:** castles, churches, statues, hills, viewpoints and more, ranked by a photo score.
- **Where to stand:** for any subject, camera positions you can reach (paths, squares, piers, viewpoints) at the distance where it fills the frame on a Canon R50 with the RF-S 18–150 mm lens. Each one has a focal length, a terrain sightline check, its height relative to the subject and the best golden-hour light.
- **Views of here:** where the place you pinned can really be seen from. The app loads the terrain all around (30 m elevation tiles), sweeps sightlines out from the pin across valleys and ridges, keeps the spots on a path or street with a clear view at a good focal length, and names the village each one is in (for Kastav: from Viškovo across the valley). Each says whether the whole place or only part of it is in view.
- **Shot planner** (Plan tab): when the sun, the moon or the Milky Way lines up with your subject from each camera spot. A list of the best dates in the next 12 months, a time line to drag, a simulated R50 viewfinder with the moon at its true size, the real skyline from terrain data, and direction lines on the map. Drag the camera to try any spot, or let it work out where to stand for a moment. Plans can be saved or added to a calendar.
- **Buildings in the way** (Buildings tab): every camera spot, for the place or for one subject, checked against the building footprints in OpenStreetMap. Blocked spots are dropped, and for a subject every street within 450 m is searched for places that do see it; partly blocked ones say what hides the view and how much, and the building to blame is red on the map. Where a height isn't mapped the result says whether it hangs on the guess.
- **Photo layers**, each with its own icon: long exposure, reflections, leading lines, rooftops and towers to climb, and hidden gems (photogenic places with almost no photos on Wikimedia Commons).
- **Light:** golden and blue hour for any date, sunrise and sunset directions on the map, cloud and wind forecast, tripod advice.
- **Shoot today:** the spots around the pin ranked for the light and weather of the next sunrise, day, sunset and blue hour. Each gets the photo that suits it best (coloured sky, golden light, city lights, long exposure, reflection, mist, wet streets), where to stand, when to be there, an ND hint and the reason for its score.
- **Photo ideas** with composition and R50 settings, plus an ND filter exposure calculator.
- **Energy & myth** (loads only when you ask): holy wells, standing stones, burial mounds, shrines, sacred trees, folklore place names (Perun, fairies, witches), odd places and claimed energy places from OpenStreetMap and Wikidata, each with its own icon and labelled traditional, claimed or computed. Lines: ley-style alignments worked out from the area's old sites (with a chance baseline from random points), candidate Damanhur synchronic lines (great circles from the Hall of Spheres through the most sacred sites near you), and famous claimed lines such as Saint Michael's line. On top come **legends and witch lore**: hand-written local stories with sources (Kastav's 1716 witch trial at Žudika, Lokvina, Crekvina, Šparožna jama, Rijeka's Stara vrata, the Trsat stairs, St Vitus, Trsat, Opatija's 1881 vampire and more) and legends found in Wikipedia articles of the area.
- **Legends & folklore on every place card**: the hand-written local story, the legend sentences of the place's own Wikipedia articles (English plus the local languages) and of articles about spots right next to it, and your own notes, kept on this device.
- **Offline trips:** "Save for offline" on a place keeps the area on the device: map (three styles), terrain, sights, parking, paths, a 16-day forecast, and history, legends and photos for the 20 best subjects. Without signal the app opens, finds sights and parking for any pin in the area, searches it, and works out camera spots. Satellite view needs signal, because Esri's terms don't allow storing it.
- **Saved spots** on the device, GPX export and shareable links.

Open it at `/scout/` on the GitHub Pages site, or run it locally:

```bash
python3 -m http.server 8000   # from the repository root
# then open http://localhost:8000/scout/
```

## How it works

There is no build step. The app is plain ES modules in `js/`, with MapLibre GL JS 5 in `vendor/` so the map doesn't depend on a CDN.

| File | What it does |
|---|---|
| `js/api.js` | Calls to Overpass (4 public servers, at most 2 asked at once, refusing servers rested, replies cached on the device for 3 days), Photon, Open-Meteo, Wikipedia/Wikidata and Commons, each with a deadline |
| `js/scan.js` | The one Overpass request per pin: sights, photo layers and parking together, split by marker elements |
| `js/places.js` | Subject and parking queries, classification, photo score, free/paid/check-on-site |
| `js/layers.js` | Reflections, leading lines (straightness ≥ 0.88), rooftops, hidden gems |
| `js/vantage.js` | Camera positions: distance band from the zoom range, ring sampling, snapping to walkable ways, terrain sightline. Wide views (towns, peaks) start from the terrain viewshed instead |
| `js/terrain.js` | Terrarium elevation tiles (AWS Open Data) decoded in the browser, viewshed sweep from the target, sightlines |
| `js/optics.js` | R50 sensor maths: focal length for a subject size and distance, field of view |
| `js/sun.js` | Sun position and golden/blue hour (SunCalc algorithm) |
| `js/today.js` | Shoot today: shooting windows, cloud layers here and toward the sun, weather fit per kind of photo, hills that hide a low sun, ranking |
| `js/sky.js` | Accurate positions of the sun, moon (with parallax, phase, size) and Milky Way (Meeus), tested against astronomy-engine |
| `js/planner.js` | Shot planner maths: skyline from the camera, line-up search over a year, where to stand, viewfinder projection, calendar file |
| `js/planui.js` | The Plan tab and its map lines |
| `js/buildings.js` | Buildings in the way: footprints and height ranges from OpenStreetMap, rays from the camera to a grid across the subject, visible share |
| `js/buildui.js` | The Buildings tab and its map layers |
| `js/longexposure.js` | ND exposure maths, long-exposure scenes, wind advice |
| `js/ideas.js` | Photo ideas per subject type, lens and light |
| `js/lore.js` | Legends & folklore: hand-written local stories with sources, Wikipedia legend search (nearcoord) and sentence picking, your own notes |
| `js/mystic.js` | Energy & myth layer: its own Overpass and Wikidata requests, place classification, ley-style alignment search, great-circle maths, synchronic candidates, famous lines |
| `js/store.js` | Saved spots, GPX, URL hash |
| `js/offline.js` | Reads saved trips; decides between the network and a saved copy |
| `js/trips.js` | Saves, updates, checks and removes trips, and the offline copy of the app |
| `js/tripsui.js` | Save bar, trip list, no-signal notice |
| `sw.js` | Service worker: opens the app without signal and feeds saved tiles to the map |
| `js/main.js` | Map and interface |

## Offline rules worth keeping

- **Never serve an old version of the app when the network answers.** `sw.js` is network-first for the app's own files; the stored copy is one complete build and is used only when the network fails or takes over 4 seconds.
- **OpenFreeMap's terms** ([tos](https://openfreemap.org/tos/)): an offline download is at most 3,000 tiles and 50 MB, at most 4 requests at once, and started by the user. Don't save or update map tiles automatically.
- All apps on this site share one cache store. A worker must only delete caches with its own prefix (the root `sw.js` once deleted everything).
- iPhones clear a website's storage after about a week without use unless the app is on the Home Screen. The app checks that trips are whole at start and says so when they aren't.

## Limits to know

- Sightlines use a 90 m terrain model for close subjects and 30 m tiles for towns and peaks: hills block views, buildings and trees don't. Check the spot on the satellite map.
- The Buildings tab only knows buildings in OpenStreetMap, and few have a mapped height (Dec 2026: 23% in the centre of Rijeka, about 1% in Kastav and Opatija). The rest get a usual height for their type and size; for 96% of Rijeka-area buildings with mapped floors, the true height was inside that range. Trees are not included.
- Parking comes from OpenStreetMap. A mapped car park doesn't guarantee space, legal access or the current price.
- Subject sizes are typical values unless OpenStreetMap has a mapped height.

- Shoot today scores are rules of thumb applied to a forecast, not calibrated against real sunsets. Without a forecast for the date, spots are ranked by light alone.

## Tests

```bash
npm install --no-save playwright-core@1
node --test scout/tests/unit.test.mjs
CHROME_PATH=/path/to/chrome node scout/tests/e2e.mjs   # all services replaced by fixtures
CHROME_PATH=/path/to/chrome node scout/tests/offline.mjs   # saves a trip, then runs with every server off
CHROME_PATH=/path/to/chrome node scout/tests/live.mjs 45.3271 14.4422   # real services
```

CI runs all three on every pull request (`.github/workflows/scout-check.yml`). The live check doesn't block a merge, because free public services can be slow.

## Releasing a change

After any change in `scout/`, run `node scout/tools/bump-build.mjs`. It gives every file the page loads a new `?v=` version and lists every module in the import map, so browsers never mix a new page with old cached styles or scripts (GitHub Pages lets browsers reuse files for 10 minutes). CI fails a pull request that changes the app without a new build version.
