// Legends, witch lore and folk history for each place.
//
// Three sources, best first:
//  1. LORE: stories written up by hand from published local sources, each with
//     its sources. These are the ones a local would expect (Kastav, Rijeka,
//     Opatija, Učka). Coordinates are matched to the mapped place by name when
//     the map data has it, so a story lands on the right building.
//  2. Wikipedia articles near the place (or the place's own article), read in
//     full, keeping the sentences about legends, witches, devils, dragons,
//     miracles and the like.
//  3. The user's own notes on this device: a local knows stories no source has.
//
// Story shape: { id, title, kind: 'witch'|'legend', claim: 'history'|'traditional',
//   text, when?, sources: [{ title, url }], lat?, lng?, place?, origin: 'curated'|'wikipedia'|'mine' }
import { fetchJSON } from './api.js';
import { distance } from './geo.js';

const S = {
  muzur: { title: 'Amir Muzur, “Vještice i vampiri Liburnije i Istre”, Hrvatska revija 2/2003', url: 'https://www.matica.hr/hr/330/amir-muzur-vjestice-i-vampiri-liburnije-i-istre-20931/' },
  poducku: { title: 'PodUčkun.net, “Vještice na kastavskoj duši”', url: 'https://poduckun.net/vjestice-na-kastavskoj-dusi/' },
  cvergla: { title: 'Cvergla blog, “Kastav: Žudika”', url: 'https://cverglablog.blogspot.com/2022/01/kastav-zudika.html' },
  zavicaj: { title: 'Kastav zavičaj, “Nekoliko legendi o Kastvu”', url: 'https://kastavzavicaj.wordpress.com/neke-legende-o-kastvu/' },
  fumic: { title: 'Katarina Fumić, “Mitovi i legende Kastavštine” (thesis, Pula 2018)', url: 'https://repozitorij.unipu.hr/islandora/object/unipu:3051' },
  dnevno: { title: 'Dnevno.hr, after Ivo Jardas (1994), on Šparožna jama', url: 'https://www.dnevno.hr/planet-x/sparoznu-jamu-izgradili-su-pohlepni-divovi-u-kastavstini-se-i-danas-prica-zlokobna-legenda-2279116/' },
  mojaRijeka: { title: 'Grad Rijeka, “Moja Rijeka” (local heritage handbook for schools)', url: 'https://www.rijeka.hr/wp-content/uploads/2016/05/Moja-Rijeka-Priru%C4%8Dnik-za-zavi%C4%8Dajnu-nastavu-u-rije%C4%8Dkim-osnovnim-%C5%A1kolama.pdf' },
  stube: { title: 'Wikipedia, Petar Kružić staircase', url: 'https://en.wikipedia.org/wiki/Petar_Kru%C5%BEi%C4%87_staircase' },
  vitus: { title: 'Visit Rijeka, St Vitus’ Cathedral', url: 'https://visitrijeka.hr/en/st-vitus-cathedral' },
  trsat: { title: 'Wikipedia, Trsat', url: 'https://en.wikipedia.org/wiki/Trsat' },
  gate: { title: 'Visit Rijeka, The Old Gate or the Roman Arch', url: 'https://visitrijeka.hr/en/the-old-gate-or-the-roman-arch' },
  mitski: { title: 'TZ Mošćenička Draga, Mitski park Trebišća (education handbook)', url: 'https://www.tz-moscenicka.hr/upload/2024/Obrazovni_prirucnik-Mitski-park.pdf' },
  unesco: { title: 'UNESCO, Annual carnival bell ringers’ pageant from the Kastav area', url: 'https://ich.unesco.org/en/RL/annual-carnival-bell-ringers-pageant-from-the-kastav-area-00243' },
};

/**
 * Hand-written stories. `match` finds the mapped place by name within `within`
 * metres of lat/lng (the fallback position). `near` is how close a place must
 * be to get the story when its name does not match.
 */
export const LORE = [
  {
    id: 'kastav-zudika', title: 'Žudika: the tower where Kastav’s witches were executed', kind: 'witch', claim: 'history', when: 'April 1716',
    place: 'Žudika tower, Kastav', match: /žudika|zudika/i, lat: 45.37433, lng: 14.34787, near: 40,
    text: 'Žudika is the tallest of Kastav’s towers, restored in 2019. Its name is usually traced to the Italian giudicare, “to judge”: punishments were carried out here, from whippings to executions. On 3 April 1716 a court under captain Domenico Pessi, acting for the Jesuits who then held the Kastav lordship, condemned seven men and seven women of Kastav as witches. Among the names in the record (the spellings are uncertain) are Antun Zamlić, Matija Trinajstić, Petar Puhar, Jelena Kućel, Ana Mihelić and three women called Kata. They were accused of meeting at night, denying the Holy Trinity and making a pact with an evil spirit, of harming births, cattle, vineyards and crops, of raising storms and of digging up the dead. The sentence was to be cut down with a sabre and then burned, and the record adds “and so it was done”. Historians read the trial as a warning to a town that revolted against its Jesuit lords again and again (1638, 1666, 1684, 1695, 1709 and later). It was the largest witch trial of the Kastav lordship, which also held smaller ones in Veprinac and Mošćenice.',
    sources: [S.muzur, S.poducku, S.cvergla],
  },
  {
    id: 'kastav-lokvina', title: 'Lokvina: “Si smo ga!”, the drowned captain', kind: 'legend', claim: 'history', when: '1666',
    place: 'Lokvina, Kastav', match: /lokvin/i, lat: 45.37335, lng: 14.34837, near: 30,
    text: 'Lokvina is the old square with the town cistern (lokva, a pond or well). In 1666, during one of the risings against the Jesuit lordship, the people of Kastav dragged the greedy captain Frano Morelli out of the Kaštel and drowned him in the Lokvina well. When judges came from Vienna and Trieste to find the guilty, every Kastav man answered “Si smo ga!” (“We all did it!”). Those with no proof against them were made to wear a rope around the neck and were nicknamed obešenjaki, “the hanged ones”. A record of the event is set on the Lokvina cistern. (This is a captain’s drowning, not a witch’s: the witches of 1716 were executed at Žudika.)',
    sources: [S.zavicaj, S.muzur],
  },
  {
    id: 'kastav-crekvina', title: 'Crekvina: the church a widow cursed', kind: 'legend', claim: 'traditional',
    place: 'Crekvina, Kastav', match: /crekvin/i, lat: 45.37390, lng: 14.34845, near: 25,
    text: 'Crekvina is the roofless shell of the great church of St Mary that the Jesuits began in Kastav and never finished. The legend says the villagers were forced to haul the stone, and the sand from the bay of Preluk, hours away on foot. A widow with four children begged the Jesuit overseer to spare her and was whipped instead. When the church was almost roofed she stood by a pillar and cursed it, and the church fell. She walked out unharmed and found white bread in her sack. The walls are still standing, and today they frame open-air concerts and the Kastav Summer of Culture.',
    sources: [S.zavicaj, S.fumic],
  },
  {
    id: 'kastav-sparozna', title: 'Šparožna jama: the sunken palace of the giants', kind: 'legend', claim: 'traditional',
    place: 'Šparožna jama, Lužina forest', match: /šparož|sparoz/i, lat: 45.40799, lng: 14.33250, near: 150, within: 4000,
    text: 'The cave lies in Lužina, the largest forest of the Kastav area: more than 540 m long and 101 m deep, and closed to everyone but cavers. Long ago proud giants, the Hajdi, lived in a castle in Lužina under King Rukan. They cut down the forest and turned the stream for their own use. Rukan’s three daughters complained of the cold, so his adviser, the witch Štriga, talked him into catching the Sun and he had the castle built ever higher to reach it. His son Šutan opposed him and fell in love with a village girl, Jana Bršljančeva, after finding the red dress she had lost in the stream; Rukan locked them both up. At noon the Hajdi threw a net woven by Štriga over the Sun. Darkness fell, the ground split and the castle sank into the earth as water flooded in. Malik, a forest dwarf, helped the lovers, and some say Šutan and Jana went on to found Kastav. Cavers say the halls are the sunken palace: stone curtains, dresses of crystal, a petrified net, and at the bottom a pillar shaped like the prince, wrapped in ivy.',
    sources: [S.dnevno, S.zavicaj],
  },
  {
    id: 'kastav-teuta', title: 'Castua, the “pure” town of Queen Teuta', kind: 'legend', claim: 'traditional',
    place: 'Kastav old town', match: /^kastav$/i, lat: 45.37317, lng: 14.34872, near: 60, within: 600,
    text: 'The legend says the Illyrian queen Teuta ruled Liburnia from here. When a knight tried to assault a girl in the town, she decreed that no knight without honour could ever enter it, and so the town was called Casta, “pure”, which became Castua and Kastav. St Jerome is said to have praised her for it. The old town is also the heart of the Kastav witch trials (Žudika tower, 1716) and of the Lokvina rising (1666).',
    sources: [S.zavicaj],
  },
  {
    id: 'kastav-zvoncari', title: 'Zvončari: bell ringers who chase off winter and evil', kind: 'legend', claim: 'traditional',
    place: 'Kastav area', lat: 45.3727, lng: 14.3486, near: 0, region: 5000,
    text: 'Every carnival the zvončari of the Kastav area walk from village to village in sheepskins and animal masks, with heavy bells tied at the waist. The noise is meant to drive out winter and evil spirits and wake up the spring. UNESCO lists the pageant as intangible heritage. In the same villages people told of štrige (witches) and štriguni who met at night at crossroads, and of the krsnik, born with a caul, who turned into a white dog to fight them, while the witches came as black dogs.',
    sources: [S.unesco, S.poducku],
  },
  {
    id: 'rijeka-stara-vrata', title: 'Stara vrata: an arch the witches built in one night', kind: 'witch', claim: 'traditional',
    place: 'Stara vrata (Roman arch), Rijeka', match: /stara vrata|rimski luk|roman arch|old gate/i, lat: 45.32723, lng: 14.44364, near: 40,
    text: 'Rijeka folklore says the štrige, the witches, built the Old Gate in a single night. In fact it is the monumental entrance to the headquarters (principia) of late Roman Tarsatica, the base for the Claustra Alpium Iuliarum wall system, on whose ruins medieval Rijeka grew. People long called it a Roman triumphal arch, and much of its carved facade ended up built into medieval houses.',
    sources: [S.mojaRijeka, S.gate],
  },
  {
    id: 'rijeka-stube', title: 'Trsat stairs: the devil’s steps no one can count', kind: 'legend', claim: 'traditional',
    place: 'Stube Petra Kružića, Rijeka–Trsat', match: /kružić|kruzic|trsatske stube/i, lat: 45.32836, lng: 14.45098, near: 60, within: 1200,
    text: 'The Franciscans are said to have made a deal with the devil: he would build the stairway up to Trsat and take the first soul to climb it. When it was finished they sent a goat up first. The cheated devil scrambled and broke the steps so that no one can ever count them, and people still come up with different numbers. Today there are 561 stone steps; Petar Kružić began the stair in 1531 with about a hundred, and it was lengthened several times, which may be where the story comes from.',
    sources: [S.stube, S.mojaRijeka],
  },
  {
    id: 'rijeka-st-vitus', title: 'St Vitus: the crucifix that bled', kind: 'legend', claim: 'traditional',
    place: 'Cathedral of St Vitus, Rijeka', match: /sv\.? vid|svetog vida|st\.? vitus|san vito/i, lat: 45.32779, lng: 14.44445, near: 50,
    text: 'The cathedral was built around a Miraculous Crucifix from the small church that stood here before (building began in 1638, consecration in 1742). In the popular legend Petar Lončarić, furious after losing at cards, threw a stone at the crucifix and it began to bleed; in the usual telling the ground opened and swallowed him, leaving only his hand. The early Gothic crucifix is on the Baroque high altar, with Lončarić’s stone and a small bronze hand beside it.',
    sources: [S.vitus],
  },
  {
    id: 'trsat-holy-house', title: 'Trsat: where angels set down the House of Nazareth', kind: 'legend', claim: 'traditional', when: 'May 1291',
    place: 'Sanctuary of Our Lady of Trsat', match: /crkva gospe trsatske|svetište majke božje trsatske|our lady of trsat/i, lat: 45.33111, lng: 14.45718, near: 50, within: 400,
    text: 'In May 1291, the legend says, angels carried the house of Mary from Nazareth to Trsat hill. It stayed here three years, then vanished and was found at Loreto in Italy, where it still stands. Nikola Frankopan is said to have sent men to Nazareth to measure the foundations, and they matched. To console Trsat for its loss, Pope Urban V sent a painting of the Virgin in 1367, believed to be by St Luke, and Martin Frankopan added a nave in 1453 to house it. The sanctuary is still Croatia’s oldest Marian pilgrimage site.',
    sources: [S.trsat],
  },
  {
    id: 'trsat-basilisk', title: 'The basilisk of Trsat castle', kind: 'legend', claim: 'traditional',
    place: 'Trsat castle', match: /trsatski kaštel|trsat castle|gradina trsat|mir junaka/i, lat: 45.33249, lng: 14.45542, near: 60, within: 900,
    text: 'In the castle courtyard, in front of Count Laval Nugent’s mausoleum (a Doric temple he called the Temple of Peace of Heroes), crouches a basilisk by the sculptor Anton Dominik Fernkorn. Locals call it the Trsat dragon (zmaj), and Rijeka has its own dragon legend.',
    sources: [S.mojaRijeka, S.trsat],
  },
  {
    id: 'grobnik-morcic', title: 'Grobnik field: the stones from the sky and the morčić', kind: 'legend', claim: 'traditional',
    place: 'Grobničko polje', match: /^grobni[cč]ko polje$/i, lat: 45.3786, lng: 14.5373, near: 1500, within: 4000,
    text: 'When the Turks threatened Rijeka across the Grobnik field, the legend says the women of Rijeka prayed, and stones fell from the sky and crushed the army. Only the turbans were left on the field, and Rijeka’s jewellers made them into the morčić, the black-faced figure in a turban that became the city’s symbol. Sailors wore morčić earrings for protection at sea. (An older tradition puts a great victory over the Tatars on the same field in 1242.)',
    sources: [S.mojaRijeka],
  },
  {
    id: 'opatija-vampire', title: 'Opatija’s vampire, staked in 1881', kind: 'witch', claim: 'history', when: '17 June 1881',
    place: 'Old Opatija cemetery (by St James’ church)', match: /sv\.? jakov|st\.? james|svetog jakova/i, lat: 45.33404, lng: 14.30728, near: 80, within: 400,
    text: 'Opatija’s first cemetery lay near St James’ church, about where the Juraj Šporer pavilion stands. On 17 June 1881 Pasquale Jačić, a town councillor who ran Opatija’s first public bath, paid a servant (Antun Benčina) and the gravedigger (Ivan Franković) a forint each to dig up Ivan Varljen, said to walk as a vampire. They drove a stake through him, cut his tendons and buried him face down. The gravedigger confessed, all three got two to three months in prison, and Jačić kept his seat on the council. Two years later the Hotel Kvarner opened, and in 1885 the cemetery was moved to make room for hotels.',
    sources: [S.muzur],
  },
  {
    id: 'veprinac-trials', title: 'Veprinac: witch trials of the Kastav lordship', kind: 'witch', claim: 'history', when: 'early 18th century',
    place: 'Veprinac', match: /^veprinac$/i, lat: 45.33527, lng: 14.27622, near: 300, within: 1500,
    text: 'Veprinac belonged to the Kastav lordship, which reached from Kastav to Brseč. Besides the great trial of 1716 in Kastav, smaller witch trials were held here and in Mošćenice, under the same courts and the same charges: night meetings, spells on births, cattle and crops, storms and graves.',
    sources: [S.muzur],
  },
  {
    id: 'moscenice-trials', title: 'Mošćenice: witch trials of the Kastav lordship', kind: 'witch', claim: 'history', when: 'early 18th century',
    place: 'Mošćenice', match: /^mošćenice$/i, lat: 45.22668, lng: 14.24874, near: 300, within: 1500,
    text: 'Mošćenice belonged to the Kastav lordship, which reached from Kastav to Brseč. Besides the great trial of 1716 in Kastav, smaller witch trials were held here and in Veprinac, under the same courts and the same charges: night meetings, spells on births, cattle and crops, storms and graves.',
    sources: [S.muzur],
  },
  {
    id: 'trebisca-perun', title: 'Trebišća and Perun: the old gods above Mošćenička Draga', kind: 'legend', claim: 'traditional',
    place: 'Trebišća and Perun hill', match: /^trebišća$|^perun$/i, lat: 45.25526, lng: 14.21747, near: 600, within: 3000,
    text: 'Trebišća is an abandoned village with a ruined mill in a canyon under Učka; the name is read as coming from treba, an old Slavic word for sacrifice. Above it rises Perun (880 m), the mountain of the Slavic sky and thunder god, who made thunder by grinding the mill’s stones. Below, in the caves under Potoki at the rock called Volovski kuk, lived Veles, god of the underworld and cattle. Their battle, and Mokoš, tied to the Baba stone and “Babin grob”, make up the reconstructed sacred landscape that the Mythical Park trail follows.',
    sources: [S.mitski],
  },
];

const KM = 1000;

/** Curated stories for a place: by name nearby, or by being right next to the story's spot. */
export function curatedFor(place) {
  const name = place.name || place.tags?.name || '';
  return LORE.filter(l => {
    const d = distance(place, l);
    if (l.match && name && l.match.test(name) && d <= (l.within || 500)) return true;
    if (l.near && d <= l.near) return true;
    return false;
  }).map(l => ({ ...l, origin: 'curated' }));
}

/** Stories for an area (the Energy & myth layer), placed on the mapped place when found. */
export function curatedInArea(origin, radius, mapped = []) {
  const out = [];
  for (const l of LORE) {
    if (l.region) { if (distance(origin, l) <= l.region) out.push({ ...l, origin: 'curated', areaWide: true }); continue; }
    const hit = l.match && mapped.find(p => p.name && l.match.test(p.name) && distance(p, l) <= (l.within || 500));
    const at = hit ? { lat: hit.lat, lng: hit.lng } : { lat: l.lat, lng: l.lng };
    if (distance(origin, at) <= radius * 1.05) out.push({ ...l, ...at, origin: 'curated', mappedId: hit?.id });
  }
  return out;
}

// ---------- Wikipedia ----------

// Words that mark a sentence as a story, per language (stems, matched case-free).
// A bare "legend" is not enough ("a legend of Croatian pop music"): it has to
// be told as one ("according to legend", "prema legendi", "legenda kaže").
export const LORE_WORDS = {
  en: 'according to (a |the )?(local )?legend|legend (says|has it|tells|goes|holds)|the legend of|folklore|folk tale|witch|sorcer|devil|satan|demon|dragon|ghost|haunt|fairy|fairies|giants?\\b|vampire|werewolf|mythical|miracul|cursed|superstition|pagan',
  hr: 'prema legend|po legend|legenda kaže|legenda govori|legenda priča|kaže legenda|govori legenda|prema predaj|po predaj|narodn[aoi] predaj|pučk[aio]|narodn[aio] (vjerovanj|priče|pripovijet)|vješti|štrig|coprnic|vrag|vražj|đavl|đavao|sotona|zmaj|vilin|vilensk|divov|vampir|vukodlak|krsnik|mitološ|mitsk|čudotvor|ukleti|kletv|prokle|poganski|perun|veles|mokoš',
  sl: 'po legendi|legenda pravi|pripovedk|ljudsko izročilo|čarovnic|copern|hudič|zmaj|vilinsk|velikan|ajd[io]|vampir|mitološ|čudež|poganski',
  it: 'secondo la leggenda|la leggenda (narra|vuole|racconta)|strega|streghe|stregon|diavol|demonio|drago |fata |fate |gigant|fantasm|vampir|mitolog|miracol|maledi|pagan',
  de: 'der sage nach|einer sage|die sage|sagen|legende nach|hexe|teufel|drache|riese|gespenst|spuk|vampir|wunderwirk|fluch|heidn',
};
// Words for Wikipedia's search, which is limited to the area by nearcoord:
// (its radius must be a whole number: "6.00km" is silently ignored).
const SEARCH_TERMS = {
  en: 'legend OR folklore OR witch OR witches OR devil OR dragon OR ghost',
  hr: 'legenda OR legende OR predaja OR vještice OR štrige OR vrag OR zmaj',
  sl: 'legenda OR pripovedka OR čarovnice OR hudič OR zmaj',
  it: 'leggenda OR strega OR streghe OR diavolo OR drago OR fantasma',
  de: 'Sage OR Legende OR Hexe OR Teufel OR Drache',
};
const wordRe = lang => new RegExp(LORE_WORDS[lang] || LORE_WORDS.en, 'i');
const WITCH_RE = /witch|sorcer|vješti|vjesti|štrig|strig|coprnic|čarovnic|copern|strega|streghe|stregon|hexe|vampir|vukodlak|krsnik|werewolf/i;

/** Languages to read for a point: English, plus the languages of the region. */
export function langsFor(p) {
  const out = ['en'];
  const { lat, lng } = p;
  if (lat > 42 && lat < 46.6 && lng > 13.3 && lng < 19.5) out.push('hr');
  if (lat > 45.4 && lat < 46.9 && lng > 13.3 && lng < 16.6) out.push('sl');
  if (lat > 36 && lat < 47.2 && lng > 6.5 && lng < 14) out.push('it');
  if (lat > 45.8 && lat < 55.2 && lng > 5.8 && lng < 17.2) out.push('de');
  return [...new Set(out)];
}

/** Split plain article text into sentences, without section headings. */
export function sentences(text) {
  return String(text || '')
    .replace(/^=+[^=\n]*=+\s*$/gm, '\n')
    .split(/\n+/)
    .flatMap(par => par.match(/[^.!?]+(?:[.!?]+["”’)]?|$)/g) || [])
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(s => s.length > 15);
}

/** The sentences of an article that tell a story, with one sentence of context after each. */
export function loreSentences(text, lang = 'en', { max = 6 } = {}) {
  const re = wordRe(lang);
  const all = sentences(text);
  const keep = new Set();
  all.forEach((s, i) => {
    if (keep.size >= max * 2) return;
    // "Legend" also names map keys and sports clubs; skip those.
    if (re.test(s)) { keep.add(i); if (all[i + 1] && all[i + 1].length < 260) keep.add(i + 1); }
  });
  return [...keep].sort((a, b) => a - b).slice(0, max).map(i => all[i]);
}

const wikiApi = lang => `https://${lang}.wikipedia.org/w/api.php?format=json&origin=*&formatversion=2`;

/** The plain text of one article. */
export async function articleText(lang, title, { signal } = {}) {
  const data = await fetchJSON(`${wikiApi(lang)}&action=query&prop=extracts|coordinates&explaintext=1&redirects=1&titles=${encodeURIComponent(title)}`, { signal, timeout: 10000 });
  const pg = data?.query?.pages?.[0];
  if (!pg || pg.missing) return null;
  return { title: pg.title, text: pg.extract || '', lat: pg.coordinates?.[0]?.lat, lng: pg.coordinates?.[0]?.lon };
}

/** Articles with coordinates within `radius` m that mention a legend (Wikipedia's own search, nearcoord:). */
export const nearQuery = (lang, p, radius) =>
  `(${SEARCH_TERMS[lang] || SEARCH_TERMS.en}) nearcoord:${Math.max(100, Math.min(50000, Math.round(radius)))}m,${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
export async function searchNear(lang, p, radius, { signal, limit = 12 } = {}) {
  const data = await fetchJSON(`${wikiApi(lang)}&action=query&list=search&srnamespace=0&srlimit=${limit}&srprop=&srsearch=${encodeURIComponent(nearQuery(lang, p, radius))}`, { signal, timeout: 10000 });
  return (data?.query?.search || []).map(r => r.title);
}

/** Turn an article into a story, or null when it tells none. */
export function storyFromArticle(lang, art, { max = 6 } = {}) {
  if (!art?.text) return null;
  const lines = loreSentences(art.text, lang, { max });
  if (!lines.length) return null;
  const text = lines.join(' ');
  return {
    id: `wp/${lang}/${art.title}`, title: art.title, kind: WITCH_RE.test(text) ? 'witch' : 'legend', claim: 'traditional', origin: 'wikipedia',
    text, lat: art.lat, lng: art.lng,
    sources: [{ title: `Wikipedia (${lang}), ${art.title}`, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(art.title.replace(/ /g, '_'))}` }],
  };
}

/** The place's own article ("hr:Title" tag or Wikidata sitelinks), in the languages given. */
async function ownArticles(tags, langs, { signal } = {}) {
  const titles = new Map();
  if (tags.wikipedia?.includes(':')) {
    const [l, ...t] = tags.wikipedia.split(':');
    titles.set(l, t.join(':'));
  }
  if (tags.wikidata) {
    try {
      const wd = await fetchJSON(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(tags.wikidata)}&props=sitelinks&format=json&origin=*`, { signal, timeout: 8000 });
      const links = wd.entities?.[tags.wikidata]?.sitelinks || {};
      for (const l of langs) if (links[`${l}wiki`] && !titles.has(l)) titles.set(l, links[`${l}wiki`].title);
    } catch { /* the wikipedia tag is enough */ }
  }
  return [...titles];
}

/**
 * Every story for one place: hand-written ones, the stories in its own
 * Wikipedia articles, and legends in articles about spots right next to it.
 */
export async function storiesFor(place, { signal, near = 250 } = {}) {
  const tags = place.tags || {};
  const langs = langsFor(place);
  const out = curatedFor(place);
  const seen = new Set(out.map(s => s.id));
  const add = s => { if (s && !seen.has(s.id)) { seen.add(s.id); out.push(s); } };
  const own = await ownArticles(tags, langs, { signal }).catch(() => []);
  const ownTitles = new Set(own.map(([l, t]) => `${l}/${t}`));
  const arts = await Promise.all(own.map(([l, t]) => articleText(l, t, { signal }).then(a => [l, a]).catch(() => [l, null])));
  for (const [l, a] of arts) add(storyFromArticle(l, a, { max: 8 }));
  // Legends in articles right next to the place (a chapel's legend may live in the village article).
  const found = await Promise.all(langs.slice(0, 3).map(l => searchNear(l, place, near, { signal, limit: 5 }).then(ts => ts.map(t => [l, t])).catch(() => [])));
  const extra = found.flat().filter(([l, t]) => !ownTitles.has(`${l}/${t}`)).slice(0, 4);
  const more = await Promise.all(extra.map(([l, t]) => articleText(l, t, { signal }).then(a => [l, a]).catch(() => [l, null])));
  for (const [l, a] of more) {
    const s = storyFromArticle(l, a, { max: 4 });
    // Only articles about this spot: close enough, or naming the place.
    if (s && (!Number.isFinite(a.lat) || distance(place, { lat: a.lat, lng: a.lng }) <= near * 1.5 || (place.name && a.text.includes(place.name)))) add(s);
  }
  for (const s of loadMine(place.id)) add(s);
  return out;
}

/** Legend articles across an area, as places for the Energy & myth layer. */
export async function wikiLegendsInArea(origin, radius, { signal, perLang = 15 } = {}) {
  const langs = langsFor(origin).slice(0, 3);
  const titles = (await Promise.all(langs.map(l => searchNear(l, origin, radius, { signal, limit: perLang }).then(ts => ts.map(t => [l, t])).catch(() => [])))).flat();
  const arts = await Promise.all(titles.slice(0, 30).map(([l, t]) => articleText(l, t, { signal }).then(a => [l, a]).catch(() => [l, null])));
  const out = [];
  for (const [l, a] of arts) {
    if (!a || !Number.isFinite(a.lat)) continue;
    const s = storyFromArticle(l, a, { max: 5 });
    if (s && distance(origin, s) <= radius * 1.05) out.push(s);
  }
  return out;
}

// ---------- The user's own stories ----------

const MINE_KEY = 'photo-scout-my-stories';
function readMine() {
  try { return JSON.parse(localStorage.getItem(MINE_KEY) || '{}'); } catch { return {}; }
}
/** Stories the user wrote for a place, on this device. */
export function loadMine(placeId) {
  return (readMine()[placeId] || []).map((s, i) => ({ id: `mine/${placeId}/${i}`, title: 'Your note', kind: WITCH_RE.test(s.text) ? 'witch' : 'legend', claim: 'traditional', origin: 'mine', text: s.text, when: s.date, sources: [] }));
}
export function addMine(placeId, text) {
  const all = readMine();
  (all[placeId] ||= []).push({ text: String(text).trim().slice(0, 4000), date: new Date().toISOString().slice(0, 10) });
  try { localStorage.setItem(MINE_KEY, JSON.stringify(all)); } catch { /* storage full or blocked */ }
}
export function removeMine(placeId, index) {
  const all = readMine();
  all[placeId]?.splice(index, 1);
  try { localStorage.setItem(MINE_KEY, JSON.stringify(all)); } catch { /* ignore */ }
}
