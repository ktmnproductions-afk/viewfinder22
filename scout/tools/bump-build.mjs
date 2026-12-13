// Stamp a new build version on every file scout/index.html loads, and list every module in
// the import map. Run after any change in scout/:  node scout/tools/bump-build.mjs
// Why: GitHub Pages lets browsers reuse files for 10 minutes, so without a fresh ?v= a new
// page can load with old cached styles or scripts and show no menu at all.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const page = root + 'index.html';
const now = new Date();
const build = process.argv[2] || now.toISOString().slice(0, 16).replace(/[-:T]/g, '');
const files = readdirSync(root + 'js').filter(f => f.endsWith('.js')).sort();

let html = readFileSync(page, 'utf8');
html = html.replace(/<meta name="scout-build" content="[^"]*">/, `<meta name="scout-build" content="${build}">`);
html = html.replace(/\?v=[\w.-]+/g, `?v=${build}`);
const map = files.map(f => `        "./js/${f}": "./js/${f}?v=${build}"`).join(',\n');
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>/,
  `<script type="importmap">\n    {\n      "imports": {\n${map}\n      }\n    }\n  </script>`);
writeFileSync(page, html);
console.log(`scout build ${build}: ${files.length} modules`);
