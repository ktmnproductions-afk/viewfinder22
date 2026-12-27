// One icon per layer, drawn as inline SVG (24×24, stroke = currentColor).

const P = {
  history: '<path d="M4 20h16M5 17h14M6 17V9M10 17V9M14 17V9M18 17V9M4 9l8-5 8 5z"/>',
  architecture: '<path d="M4 20V10l8-6 8 6v10M9 20v-5h6v5M12 4v-2"/>',
  art: '<circle cx="12" cy="5" r="2.2"/><path d="M12 7.5v6M9 10l3-1.5L15 10M10 20l2-6.5 2 6.5M7 20h10"/>',
  nature: '<path d="M2 19l7-11 4 6 3-4 6 9z"/><circle cx="17" cy="5" r="1.8"/>',
  parking: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M10 17V8h3.5a2.5 2.5 0 0 1 0 5H10"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  reflection: '<path d="M3 11h18"/><path d="M6 11l6-7 6 7"/><path d="M6 13l6 7 6-7" stroke-dasharray="2 2"/>',
  lines: '<path d="M3 21L11 4M21 21L13 4M7.5 21L11.5 6M16.5 21L12.5 6"/>',
  rooftop: '<path d="M8 21V9l4-4 4 4v12M8 13h8M12 2v3"/><path d="M17 6l3-3M20 3h-3M20 3v3"/>',
  gem: '<path d="M6 4h12l3 5-9 11L3 9z"/><path d="M3 9h18M9 4l3 16 3-16"/>',
  long: '<circle cx="12" cy="13" r="7"/><path d="M12 13V9M10 3h4M2 20c3-2 5 2 8 0s5 2 8 0 3 0 4 0"/>',
  // Shoot today
  today: '<path d="M4 17h16M7 21h10"/><path d="M7 17a5 5 0 0 1 10 0"/><path d="M12 5v4M4.5 9.5l2 2M19.5 9.5l-2 2"/>',
  colour: '<path d="M3 18h18"/><path d="M7 18a5 5 0 0 1 10 0"/><path d="M4 9c2-2 4 1 6-1s4 1 6-1 3 0 4 0M8 4.5h8"/>',
  golden: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/>',
  blue: '<path d="M3 20h18M5 20V9h5v11M14 20V5h5v15M7.5 12.5v.1M7.5 16v.1M16.5 9v.1M16.5 12.5v.1M16.5 16v.1"/>',
  mist: '<path d="M4 8h12M8 12h12M3 16h13M19 16h2"/>',
  soft: '<path d="M7 18a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.6-1A4.5 4.5 0 0 1 17 18z"/>',
  wet: '<path d="M12 3s5 5.3 5 9a5 5 0 0 1-10 0c0-3.7 5-9 5-9z"/><path d="M4 20c2.5-1.5 5-1.5 8 0s5.5 1.5 8 0"/>',
  // Buildings in the way
  build: '<path d="M3 21h18M8 21V5h8v16M11 9h2M11 13h2"/><path d="M1.5 13H5M19 13h3.5" stroke-dasharray="2 2"/>',
  // Shot planner
  plan: '<path d="M3 18h18"/><path d="M6 18a6 6 0 0 1 12 0"/><path d="M12 8V4M4.5 10.5L3 9M19.5 10.5L21 9M9.8 5.8L12 3.6l2.2 2.2"/>',
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.3 5.3L7 7M17 17l1.7 1.7M18.7 5.3L17 7M7 17l-1.7 1.7"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
  core: '<path d="M4 21C7 13 13 8 20 3"/><path d="M8 21c2-5 7-9 12-12" stroke-dasharray="1 3"/><path d="M5 5v3M3.5 6.5h3M17 15v3M15.5 16.5h3"/>',
  // Energy & myth layer (loads on request)
  megalith: '<path d="M3 7.5h18l-1.5 3h-15z"/><path d="M7 10.5V20M17 10.5V20M3 20h18"/>',
  mound: '<path d="M2 19c2.5-7 17.5-7 20 0z"/><path d="M12 12.5V7M10 9h4"/>',
  ancient: '<path d="M4 20h16"/><path d="M6 20v-8l2-2 2 2v8M14 20v-5l2-2 2 2v5"/><path d="M3 6c3-2 6 2 9 0s6-2 9 0"/>',
  holywell: '<path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11z"/><path d="M12 11v6M9.5 13.5h5"/>',
  shrine: '<path d="M6 10l6-6 6 6M8 10v6h8v-6"/><path d="M12 16v5M9 21h6M12 11.5v2.5"/>',
  sacred: '<circle cx="12" cy="9" r="4.5"/><path d="M12 13.5V21M9 21h6M12 1.8v1.4M4.6 3.9l1 1M19.4 3.9l-1 1M2.5 9h1.4M20.1 9h1.4"/>',
  myth: '<path d="M15.5 3.5a8 8 0 1 0 5 13 6.5 6.5 0 0 1-5-13z"/><path d="M7 4.5l.7 1.6 1.6.7-1.6.7L7 9.1l-.7-1.6-1.6-.7 1.6-.7z"/>',
  energy: '<path d="M12 12a1 1 0 0 1 2 0 2 2 0 0 1-4 0 3 3 0 0 1 6 0 4 4 0 0 1-8 0 5 5 0 0 1 10 0 6 6 0 0 1-12 0"/>',
  curiosity: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>',
  ley: '<path d="M3 21L21 3"/><circle cx="5.5" cy="18.5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="18.5" cy="5.5" r="2"/>',
  synchronic: '<path d="M2 8c4-4 8 4 12 0s6-2 8 0M2 16c4 4 8-4 12 0s6 2 8 0"/><circle cx="12" cy="12" r="2"/>',
  fault: '<path d="M3 20l5-6 3 3 4-7 3 2 3-8"/><path d="M3 13l3 1M15 20l2-4"/>',
  famous: '<path d="M20 4L9.5 14.5M20 4h-4.5M20 4v4.5M6.5 11.5l6 6M4 20l3.8-3.8"/>',
  witch: '<path d="M3 19h18"/><path d="M6 19c1.5-2 2.5-6 4-10s3-6.5 7-7c-2 2.5-2.5 5-2 8s1.5 6.5 3 9"/><path d="M8.6 14h7.2"/>',
  legend: '<path d="M12 6.5C10 5 6.5 4.5 3 5v14c3.5-.5 7 0 9 1.5 2-1.5 5.5-2 9-1.5V5c-3.5-.5-7 0-9 1.5z"/><path d="M12 6.5V20"/>',
  mystic: '<path d="M12 2l2.4 6.6L21 9.5l-5.2 4.3L17.6 21 12 17.2 6.4 21l1.8-7.2L3 9.5l6.6-.9z"/>',
  offline: '<path d="M12 3v11M7.5 10l4.5 4.5L16.5 10"/><path d="M4 16v4h16v-4"/>',
  pin: '<path d="M12 21s7-6.2 7-12A7 7 0 0 0 5 9c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
};

export const ICON_NAMES = Object.keys(P);

export function icon(name, size = 16) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.nature}</svg>`;
}

/** How the filters and map key are grouped: what the subject is, and the kind of photo it suits. */
export const LAYER_GROUPS = [
  { id: 'subject', label: 'Subject' },
  { id: 'style', label: 'Photo style' },
];

export const LAYERS = [
  { id: 'all', label: 'All' },
  { id: 'history', label: 'History', group: 'subject' },
  { id: 'architecture', label: 'Architecture', group: 'subject' },
  { id: 'art', label: 'Statues & art', group: 'subject' },
  { id: 'nature', label: 'Views & nature', group: 'subject' },
  { id: 'long', label: 'Long exposure', group: 'style' },
  { id: 'reflection', label: 'Reflections', group: 'style' },
  { id: 'lines', label: 'Leading lines', group: 'style' },
  { id: 'rooftop', label: 'Rooftops & towers', group: 'style' },
  { id: 'gem', label: 'Hidden gems', group: 'style' },
];
