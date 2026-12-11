// Photo ideas: composition, timing and Canon R50 settings for a subject and spot.
// These are rule-based suggestions from the place type, the distance and the light.
import { longExposureFor, ND_FILTERS } from './longexposure.js';

const S = {
  landscape: 'f/8, ISO 100, 1/125 s or tripod; focus a third into the scene',
  blue: 'Tripod, f/8, ISO 100, 2–10 s, 2 s self-timer, IS off on the tripod',
  detail: 'f/5.6–6.3 at 100–150 mm, 1/500 s, auto ISO: blurs a busy background',
  street: 'f/5.6, 1/250 s, auto ISO up to 3200, continuous AF with eye/body detection',
  interior: 'f/4–5.6, ISO 1600–6400, 1/30 s at 18 mm with IS; check photo rules inside',
  silhouette: 'Expose for the sky (−1 to −2 EV), f/8, ISO 100',
  water: 'Tripod, f/11, ISO 100, ND filter for 1–30 s to smooth water',
  compress: 'f/8 at 120–150 mm, 1/400 s+ or tripod; zoom in to stack layers',
};

const BY_KIND = {
  castle: [
    ['Walls against the sky', 'Low angle from the approach path; let the walls lead to the keep.', S.landscape],
    ['Framed through a gateway', 'Use an arch or window as a dark frame around a sunlit part of the castle.', S.landscape],
  ],
  fort: [
    ['Ramparts as leading lines', 'Walk the walls and shoot along them toward the landscape or sea.', S.landscape],
  ],
  church: [
    ['Facade, straight on', 'Stand on the centre line, keep the camera level to avoid leaning walls; step back and zoom rather than tilt.', S.landscape],
    ['Bell tower over the rooftops', 'From a higher street or viewpoint, put the tower above the roofs at 70–150 mm.', S.compress],
    ['Interior light', 'Look for light beams through windows; brace on a pew at 18 mm.', S.interior],
  ],
  cathedral: [
    ['Facade, straight on', 'Centre line, camera level, include people at the doors for scale.', S.landscape],
    ['Details of portals and carvings', 'Zoom in on doorways, rosettes and saints; side light shows depth.', S.detail],
  ],
  chapel: [
    ['Chapel in its setting', 'Step back so the chapel sits small in the landscape or street, with space around it.', S.landscape],
  ],
  tower: [
    ['Vertical from below', 'Shoot vertical at 18 mm from close, or from far at 100 mm+ to keep the lines straight.', S.landscape],
  ],
  lighthouse: [
    ['Lighthouse at blue hour', 'After sunset the lamp and sky balance; frame with rocks or sea in front.', S.blue],
    ['Long exposure seascape', 'Smooth the sea and keep the lighthouse sharp.', S.water],
  ],
  bridge: [
    ['Bridge from the bank', 'Shoot from the water level for reflections and the full arch.', S.landscape],
    ['Lines from the deck', 'Stand on the bridge and use the railings as leading lines.', S.street],
  ],
  statue: [
    ['Isolate the statue', 'Long end of the zoom, plain sky or dark shade behind; fill the frame with the head and shoulders.', S.detail],
    ['Statue with its square', 'Step back to 24–35 mm and show the statue among people and buildings.', S.street],
  ],
  artwork: [
    ['Art with people', 'Wait for someone to walk past or interact for scale and story.', S.street],
  ],
  monument: [
    ['Monument with sky', 'Low angle so it rises above the horizon; side light for texture.', S.landscape],
  ],
  memorial: [
    ['Quiet detail', 'Names, flowers and textures; keep it respectful.', S.detail],
  ],
  fountain: [
    ['Freeze or blur the water', 'Freeze drops at 1/1000 s, or blur at 1/4 s on a tripod.', S.water],
  ],
  ruins: [
    ['Stone textures in side light', 'Early or late sun across the stones shows every surface.', S.detail],
    ['Ruins under a dramatic sky', 'Wide and low, leave room for clouds.', S.landscape],
  ],
  archaeological: [
    ['Columns and lines', 'Use rows of columns or walls as leading lines to the horizon.', S.landscape],
  ],
  palace: [
    ['Symmetry', 'Centre the facade from the garden or square; keep the camera level.', S.landscape],
  ],
  gate: [
    ['Through the gate', 'Frame the street beyond through the arch; expose for the bright side.', S.street],
  ],
  waterfall: [
    ['Silky water', 'Shade or overcast light, tripod, 0.5–2 s.', S.water],
  ],
  peak: [
    ['Hill in the landscape', 'From a distance, compress the hill behind a village, church or trees.', S.compress],
    ['Summit at golden hour', 'Long light rakes across the slopes; include a path or trees as foreground.', S.landscape],
  ],
  viewpoint: [
    ['Panorama', 'Shoot overlapping vertical frames at 24–35 mm and stitch them later.', S.landscape],
    ['Layers at the long end', 'Zoom to 100–150 mm and pick out ridges, roofs or boats stacked in the haze.', S.compress],
  ],
  museum: [
    ['Architecture and visitors', 'Entrance or courtyard with people walking through.', S.street],
  ],
  building: [
    ['Facade details', 'Doors, windows, balconies, house numbers; textures in side light.', S.detail],
  ],
  attraction: [
    ['Hero shot and a detail', 'One wide shot that shows the place, one close detail that tells its story.', S.landscape],
  ],
  water: [
    ['Mirror reflection', 'Get low, close to the water, and frame the subject and its reflection with the waterline in the middle. Needs wind under about 10 km/h; dawn is usually calmest.', 'f/8–f/11, ISO 100, polariser off (it removes reflections); tripod at blue hour'],
    ['Abstract reflections', 'Zoom to 100–150 mm on coloured facades or boats broken up by ripples.', S.detail],
  ],
  lines: [
    ['Lines into the frame', 'Stand at the end, camera low, and let the line run from a bottom corner toward the subject or the light.', 'f/8–f/11 at 18–24 mm, focus a third of the way in'],
    ['Person at the vanishing point', 'Wait for someone to walk into the far end of the line for scale.', S.street],
  ],
  rooftop: [
    ['Rooftops from above', 'From the top, zoom to 50–150 mm and pick out roof patterns, domes and streets.', S.compress],
    ['Panorama from the top', 'Overlapping vertical frames at 24 mm, stitched later. Shoot through gaps in railings, lens hood touching any glass.', S.landscape],
  ],
  waterfront: [
    ['Leading lines into the water', 'Low over a pier, breakwater or rocks so they run toward the horizon.', S.landscape],
    ['Boats and reflections', 'Calm water at dawn mirrors boats and facades; zoom to 70–150 mm for clean shapes.', S.compress],
  ],
  megalith: [
    ['Stones under the stars', 'Come back after blue hour: stones in the foreground, the Milky Way or star trails behind. Light-paint the stone softly with a torch for a second.', 'Tripod, 18 mm, f/4–5.6, ISO 3200–6400, 15–20 s; or 30 s × many frames for trails'],
    ['Low sun, deep texture', 'At sunrise or sunset get low so the stone rises above the horizon and side light rakes across its surface.', S.landscape],
  ],
  mound: [
    ['Shape of the mound', 'Mounds read best in very low side light or a thin mist; shoot from a little higher ground at 50–100 mm.', S.compress],
  ],
  ancient: [
    ['Ancient site in its landscape', 'Step well back and show how the site sits on the hill or by the water; people for scale.', S.landscape],
    ['Fog and first light', 'Old hillforts and walls look their age on misty mornings; arrive before sunrise.', S.landscape],
  ],
  holywell: [
    ['Offerings and water', 'Ribbons, coins, candles and the water surface: zoom in close and keep it respectful.', S.detail],
    ['Silky spring water', 'A 1–2 s exposure turns the flowing spring into silk; keep the stonework sharp.', S.water],
  ],
  shrine: [
    ['Shrine on the old road', 'Frame the shrine with the path or crossroads it guards, at 24–35 mm.', S.landscape],
    ['Candle at dusk', 'If a candle burns inside, wait for blue hour so it glows against the sky.', S.blue],
  ],
  sacred: [
    ['Rays through the trees', 'Morning mist plus low sun gives light rays in groves; shoot toward the sun with the trunk blocking its disc.', S.silhouette],
    ['The place, quiet and empty', 'Wide and simple; let the space feel still. Come early to avoid people.', S.landscape],
  ],
  myth: [
    ['Tell the legend', 'A place named for a god, fairy or witch: show the feature the story belongs to (the peak, cave, spring or rock) with mood: mist, storm light or blue hour.', S.landscape],
  ],
  energy: [
    ['Long exposure for the “energy”', 'Clouds or water streaking across a still place sells the feeling; 30 s or more with an ND filter.', S.water],
  ],
  curiosity: [
    ['Scale and mystery', 'Put a person small next to the stone, arch or cave mouth; shoot from low for drama.', S.landscape],
  ],
  town: [
    ['Town panorama', 'From the high ground, overlapping frames at 35 mm, stitched later.', S.landscape],
    ['Rooftops compressed', 'At 120–150 mm, stack roofs, towers and hills into layers.', S.compress],
    ['Lights at blue hour', 'Wait 15–30 min after sunset for lit windows and a deep blue sky.', S.blue],
  ],
};

const fmt = (d, tz) => d ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', timeZone: tz || undefined }).format(d) : '—';

/**
 * Ideas for a subject, optionally from a vantage. `light` is the vantage's light
 * plan, `tz` an IANA time zone for showing times.
 */
export function ideasFor(subject, { vantage = null, tz = null, times = null } = {}) {
  const kind = subject.kind || 'attraction';
  const ideas = (BY_KIND[kind] || BY_KIND.attraction).map(([title, how, settings]) => ({ title, how, settings }));

  if (vantage) {
    const f = vantage.lens.focal;
    const lensIdea = f >= 90
      ? { title: `Compressed view at ${f} mm`, how: `From ${Math.round(vantage.distance)} m the zoom stacks ${subject.name} against what lies behind it. Look for a layer in front: roofs, trees, boats.`, settings: S.compress }
      : f <= 28
        ? { title: `Wide view at ${f} mm`, how: 'Close and wide: put something interesting in the bottom third as foreground and keep verticals straight.', settings: S.landscape }
        : { title: `Natural view at ${f} mm`, how: 'A natural perspective: frame the subject off-centre with its surroundings.', settings: S.landscape };
    ideas.unshift(lensIdea);

    const L = vantage.light;
    if (L?.best) {
      const when = `${L.best.label.toLowerCase()} (around ${fmt(L.best.time, tz)})`;
      const how = L.best.light === 'front-lit'
        ? `The sun will be behind you in the ${when}, lighting the subject evenly.`
        : L.best.light === 'side-lit'
          ? `The sun comes from the side in the ${when}: best for texture and depth.`
          : `The sun will be behind the subject in the ${when}: go for a silhouette or rim light.`;
      ideas.unshift({ title: 'Best light from this spot', how, settings: L.best.light === 'backlit' ? S.silhouette : S.landscape });
    }
  }

  if (['fountain', 'waterfront'].includes(kind)) {
    ideas.push({ title: 'Reflections', how: 'On a calm day get low over the water and include the reflection of the buildings or boats. Wet stone after rain reflects too.', settings: 'f/8, ISO 100; no polariser' });
  }

  const le = longExposureFor(kind);
  if (le) {
    const filter = ND_FILTERS.find(f => f.stops === le.stops);
    ideas.push({
      title: `Long exposure: ${le.scene}`,
      how: `${le.tip} Aim for ${le.target}.`,
      settings: le.stops ? `Tripod, f/8–f/11, ISO 100, ${filter ? filter.name : le.stops + '-stop ND'}; 2 s timer or remote; cover the viewfinder` : 'Tripod, f/8–f/11, ISO 100, no ND; 2 s timer or remote',
      longExposure: true,
    });
  }

  if (times?.blueEveningEnd && !['memorial', 'wayside'].includes(kind) && !ideas.some(i => i.settings === S.blue)) {
    ideas.push({ title: 'Blue hour', how: `Between sunset (${fmt(times.sunset, tz)}) and ${fmt(times.blueEveningEnd, tz)} lit buildings balance with the sky.`, settings: S.blue });
  }
  // Keep the long-exposure idea even when the list is trimmed.
  const le2 = ideas.find(i => i.longExposure);
  const top = ideas.filter(i => !i.longExposure).slice(0, le2 ? 4 : 5);
  return le2 ? [...top, le2] : top;
}
