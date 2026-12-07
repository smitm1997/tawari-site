#!/usr/bin/env node
// Regenerate the families and essays lists of the Learn pages (aprender.html, en/learn.html)
// from the production database, READ ONLY, with the app's own rules, so the page lists
// exactly what the app's Learn tab shows:
//
//   - the family and group pages: taxon_education rows whose gate_state is one the app
//     renders (utils/learnPack.ts LEARN_GATE_STATES: pass, warn);
//   - grouped, ordered and named by the app's own code (utils/familyGroups.ts groupFamilies,
//     familyRowName), bundled on the fly with the app repo's esbuild; the icon of each row is
//     the one the app draws (family, then order, then the group's mark), whose key list and
//     buckets are read from utils/taxonIcon.ts as text (that file require()s PNGs);
//   - the essays: themed_essays with status 'published' and is_web_exclusive = false (the
//     app's listPublishedEssays), ordered by first theme, then title.
//
//   NODE_PATH=~/dev/Tawari/node_modules node tools/build_learn.js [--app ~/dev/Tawari] [--check]
//
// It writes assets/learn/icons/<key>.webp (176 px, from final-icons/ in the app repo) for
// every icon a row uses, and rewrites the parts of the two pages between the
// <!-- learn:families:start/end --> and <!-- learn:essays:start/end --> markers, plus every
// element marked data-learn="families" | "essays" | "biomes" | "asof" (the counts). With
// --check it writes nothing and exits 1 when a page differs from what it would write.
// It writes nothing to the database.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const argApp = process.argv.indexOf('--app');
const APP = argApp > -1 ? process.argv[argApp + 1] : path.join(os.homedir(), 'dev/Tawari');
const CHECK = process.argv.includes('--check');
const SITE = path.join(__dirname, '..');
const { openReadOnly } = require(path.join(APP, 'scripts/register/registerCanary.js'));
const esbuild = require(path.join(APP, 'node_modules/esbuild'));
const sharp = require(path.join(APP, 'node_modules/sharp'));

// The app's grouping code, bundled to CommonJS (it imports only pure modules).
function loadFamilyGroups() {
  const out = esbuild.buildSync({
    entryPoints: [path.join(APP, 'utils/familyGroups.ts')],
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'error',
  });
  const m = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
  return m.exports;
}

// TAXON_ICONS keys and TAXON_BUCKET, read from utils/taxonIcon.ts as text.
function loadIconMap() {
  const src = fs.readFileSync(path.join(APP, 'utils/taxonIcon.ts'), 'utf8');
  const iconsPart = src.slice(src.indexOf('export const TAXON_ICONS'), src.indexOf('export const TAXON_BUCKET'));
  const keys = new Set([...iconsPart.matchAll(/^  "([a-z0-9_]+)": \{/gm)].map((x) => x[1]));
  const bucketPart = src.slice(src.indexOf('export const TAXON_BUCKET'));
  const bucket = {};
  for (const x of bucketPart.slice(0, bucketPart.indexOf('};')).matchAll(/"([a-z0-9_]+)": "([a-z_]+)"/g)) bucket[x[1]] = x[2];
  if (keys.size < 50) throw new Error(`taxonIcon.ts: only ${keys.size} icon keys read; has its shape changed?`);
  return { keys, bucket };
}

// The master drawing of an icon key: final-icons/<bucket>/<families|orders|groups|buckets>/<key>.png.
function findMaster(key) {
  const root = path.join(APP, 'final-icons');
  for (const b of fs.readdirSync(root)) {
    if (b.startsWith('_')) continue;
    const dir = path.join(root, b);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const sub of fs.readdirSync(dir)) {
      const p = path.join(dir, sub, key + '.png');
      if (fs.existsSync(p)) return p;
    }
    const flat = path.join(dir, key + '.png');
    if (fs.existsSync(flat)) return flat;
  }
  return null;
}

const GROUP_LABEL = {
  es: { plants: 'Plantas', birds: 'Aves', invertebrates: 'Invertebrados', reptiles_amphibians: 'Reptiles y anfibios', mammals: 'Mamíferos', fungi: 'Hongos', fish: 'Peces', other: 'Otros' },
  en: { plants: 'Plants', birds: 'Birds', invertebrates: 'Invertebrates', reptiles_amphibians: 'Reptiles and amphibians', mammals: 'Mammals', fungi: 'Fungi', fish: 'Fish', other: 'Other' },
};
const THEME_LABEL = {
  es: { concepts: 'Conceptos', conservation: 'Conservación', culture: 'Cultura', ecology: 'Ecología', identification: 'Identificación', regions: 'Regiones', taxonomy_concepts: 'Taxonomía', evolution: 'Evolución', history_of_science: 'Historia de la ciencia', naturalist_skills: 'En el campo' },
  en: { concepts: 'Concepts', conservation: 'Conservation', culture: 'Culture', ecology: 'Ecology', identification: 'Identification', regions: 'Regions', taxonomy_concepts: 'Taxonomy', evolution: 'Evolution', history_of_science: 'History of science', naturalist_skills: 'In the field' },
};
const THEME_ORDER = ['conservation', 'ecology', 'identification', 'concepts', 'regions', 'culture', 'taxonomy_concepts', 'evolution', 'history_of_science', 'naturalist_skills'];
const MONTHS = {
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
// Long scientific names break inside the narrow tiles: a soft hyphen before the family ending.
const soft = (name) => (name.length < 12 ? esc(name) : esc(name).replace(/(aceae|idae|iformes|ales)$/, '&shy;$1'));
// Spanish titles keep «» for a quoted word; the database stores straight quotes.
const quoteEs = (t) => t.replace(/'([^']+)'/g, '«$1»');
const num = (n, lang) => (lang === 'es' ? n.toLocaleString('es-CO').replace(/,/g, '.') : n.toLocaleString('en-US'));

function familiesHtml(sections, lang) {
  const L = [];
  for (const s of sections) {
    const open = s.rows.length <= 12 ? ' open' : '';
    L.push(`    <details class="lr-kingdom"${open}>`);
    L.push(`      <summary><h3 class="lr-k">${GROUP_LABEL[lang][s.group]} <span class="c">${s.rows.length}</span></h3></summary>`);
    L.push('      <ul class="lr-fam">');
    for (const r of s.rows) {
      const img = r.iconKey ? `<img src="${lang === 'en' ? '../' : ''}assets/learn/icons/${r.iconKey}.webp" alt="" width="176" height="176" loading="lazy" decoding="async">` : '';
      const n = r.name;
      const primary = n.primaryItalic ? `<i class="sn" lang="la">${soft(n.primary)}</i>` : `<span>${esc(n.primary)}</span>`;
      // Only the scientific name goes under a common name: the app's English fallback is
      // never printed as a Spanish name (localSpeciesName's rule), on either page.
      const secondary = n.secondary && n.secondaryItalic ? `<i class="sn" lang="la">${soft(n.secondary)}</i>` : '';
      L.push(`        <li>${img}${primary}${secondary}</li>`);
    }
    L.push('      </ul>');
    if (s.group === 'fungi' && s.shared) L.push(`      <p class="lr-note">${lang === 'es' ? 'En los hongos, las familias de forma parecida comparten dibujo.' : 'Among the fungi, families of a similar shape share a drawing.'}</p>`);
    L.push('    </details>');
  }
  return L.join('\n');
}

function essaysHtml(essays, lang) {
  return essays.map((e) => {
    const title = lang === 'es' ? quoteEs(e.es) : e.en;
    return `      <li><p class="eb">${THEME_LABEL[lang][e.theme] || e.theme} · ${e.minutes} min</p><h3 class="tt">${esc(title)}</h3></li>`;
  }).join('\n');
}

function replaceBetween(html, name, body, file) {
  const a = `<!-- learn:${name}:start -->`;
  const b = `<!-- learn:${name}:end -->`;
  const i = html.indexOf(a);
  const j = html.indexOf(b);
  if (i < 0 || j < i) throw new Error(`${file}: markers for ${name} missing`);
  return html.slice(0, i + a.length) + '\n' + body + '\n    ' + html.slice(j);
}

function setCounts(html, counts, lang) {
  return html
    .replace(/(data-learn="families"[^>]*>)[^<]*/g, `$1${num(counts.families, lang)}`)
    .replace(/(data-learn="essays"[^>]*>)[^<]*/g, `$1${num(counts.essays, lang)}`)
    .replace(/(data-learn="biomes"[^>]*>)[^<]*/g, `$1${num(counts.biomes, lang)}`)
    .replace(/(data-learn="asof"[^>]*>)[^<]*/g, `$1${counts.asof[lang]}`);
}

(async () => {
  const fg = loadFamilyGroups();
  const icons = loadIconMap();
  const c = await openReadOnly();
  let pages, essays, biomes;
  try {
    pages = (await c.query(
      `SELECT rank, name, category, parent_rank, parent_name, name_localized
         FROM taxon_education WHERE gate_state IN ('pass', 'warn')`)).rows;
    essays = (await c.query(
      `SELECT slug, title->>'es' AS es, title->>'en' AS en, reading_minutes AS minutes, themes
         FROM themed_essays WHERE status::text = 'published' AND is_web_exclusive = false`)).rows;
    biomes = Number((await c.query('SELECT COUNT(*)::int AS n FROM biomes')).rows[0].n);
  } finally {
    await c.end();
  }

  const lookup = { hasIcon: (k) => icons.keys.has(k), iconBucket: (k) => icons.bucket[k] };
  const build = (lang) => fg.groupFamilies(pages, lang, lookup).map((s) => {
    const rows = s.rows.map((r) => ({ name: r.name, iconKey: r.image.startsWith('icon:') ? r.image.slice(5) : null }));
    const keys = rows.map((r) => r.iconKey);
    return { group: s.group, rows, shared: new Set(keys).size < keys.length };
  });
  const sections = { es: build('es'), en: build('en') };

  for (const e of essays) e.theme = (e.themes || [])[0] || 'concepts';
  essays.sort((a, b) => THEME_ORDER.indexOf(a.theme) - THEME_ORDER.indexOf(b.theme) || a.es.localeCompare(b.es, 'es'));
  const essaysEn = [...essays].sort((a, b) => THEME_ORDER.indexOf(a.theme) - THEME_ORDER.indexOf(b.theme) || a.en.localeCompare(b.en, 'en'));

  // Icons: every key a row draws, as a 176 px WebP from its master drawing.
  const used = new Set(sections.es.flatMap((s) => s.rows.map((r) => r.iconKey)).filter(Boolean));
  const ICON_DIR = path.join(SITE, 'assets/learn/icons');
  const missing = [];
  let made = 0;
  for (const key of used) {
    const out = path.join(ICON_DIR, key + '.webp');
    if (fs.existsSync(out)) continue;
    const master = findMaster(key);
    if (!master) { missing.push(key); continue; }
    if (!CHECK) await sharp(master).resize(176, 176, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 80 }).toFile(out);
    made++;
  }
  if (missing.length) throw new Error(`no master drawing in final-icons for: ${missing.join(', ')}`);

  const d = new Date();
  const asof = {
    es: `Cifras del ${d.getDate()} de ${MONTHS.es[d.getMonth()]} de ${d.getFullYear()}.`,
    en: `Counted on ${d.getDate()} ${MONTHS.en[d.getMonth()]} ${d.getFullYear()}.`,
  };
  const counts = { families: pages.length, essays: essays.length, biomes, asof };
  let differs = false;
  for (const [file, lang] of [['aprender.html', 'es'], ['en/learn.html', 'en']]) {
    const p = path.join(SITE, file);
    const before = fs.readFileSync(p, 'utf8');
    let html = replaceBetween(before, 'families', familiesHtml(sections[lang], lang), file);
    html = replaceBetween(html, 'essays', essaysHtml(lang === 'es' ? essays : essaysEn, lang), file);
    html = setCounts(html, counts, lang);
    if (html !== before) { differs = true; if (!CHECK) fs.writeFileSync(p, html); }
  }
  // Icon files no row uses any more.
  const unused = fs.readdirSync(ICON_DIR).filter((f) => f.endsWith('.webp') && !used.has(f.replace(/\.webp$/, '')));
  console.log(`families and groups: ${pages.length} (${sections.es.map((s) => `${s.group} ${s.rows.length}`).join(', ')})`);
  console.log(`essays: ${essays.length} · biomes: ${biomes}`);
  console.log(`icons: ${used.size} used, ${made} ${CHECK ? 'to make' : 'made'}, ${unused.length} unused${unused.length ? ': ' + unused.join(' ') : ''}`);
  if (CHECK) process.exit(differs ? 1 : 0);
  for (const f of unused) fs.unlinkSync(path.join(ICON_DIR, f));
})().catch((e) => { console.error(e.message || e); process.exit(1); });
