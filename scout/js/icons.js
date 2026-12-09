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
  pin: '<path d="M12 21s7-6.2 7-12A7 7 0 0 0 5 9c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
};

export function icon(name, size = 16) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.nature}</svg>`;
}

export const LAYERS = [
  { id: 'all', label: 'All' },
  { id: 'history', label: 'History' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'art', label: 'Statues & art' },
  { id: 'nature', label: 'Views & nature' },
  { id: 'long', label: 'Long exposure' },
  { id: 'reflection', label: 'Reflections' },
  { id: 'lines', label: 'Leading lines' },
  { id: 'rooftop', label: 'Rooftops & towers' },
  { id: 'gem', label: 'Hidden gems' },
];
