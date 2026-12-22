// Stamps one version on every module: node strike/tools/release.mjs [version]
// Without an argument it only refreshes the import map from CLIENT_VER in src/core/state.js.
// The game has no build step. The import map in index.html adds ?v=<version> to each module, so a browser never mixes files of two releases.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..'), stateFile = join(root, 'src/core/state.js'), page = join(root, 'index.html');
let st = readFileSync(stateFile, 'utf8'); const re = /const CLIENT_VER = '([^']+)'/; let ver = st.match(re)[1];
if (process.argv[2]) { ver = process.argv[2]; st = st.replace(re, `const CLIENT_VER = '${ver}'`); writeFileSync(stateFile, st); }
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : []; });
const files = walk(join(root, 'src')).map((p) => './' + relative(root, p)).sort();
// a module may import only what another module exports: catch a typo here, not in the player's browser
const ex = {}, bad = []; const src = Object.fromEntries(files.map((f) => [f, readFileSync(join(root, f), 'utf8')]));
for (const f of files) ex[f] = new Set([...src[f].matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => m[1].split(',').map((s) => s.trim().split(' as ').pop())).concat([...src[f].matchAll(/^export (?:async )?(?:const|let|function|class) (\w+)/gm)].map((m) => m[1])));
for (const f of files) for (const m of src[f].matchAll(/^import \{([^}]*)\} from '([^']+)'/gm)) { const to = './' + join(dirname(f), m[2]); for (const n of m[1].split(',').map((s) => s.trim().split(' as ')[0]).filter(Boolean)) if (!ex[to] || !ex[to].has(n)) bad.push(`${f}: ${n} from ${to}`); }
if (bad.length) { console.error('Broken imports:\n' + bad.join('\n')); process.exit(1); }
const map = JSON.stringify({ imports: Object.fromEntries(files.map((f) => [f, `${f}?v=${ver}`])) });
const block = `<!-- modules:start (written by tools/release.mjs) -->\n<link rel="stylesheet" href="strike.css?v=${ver}">\n<script type="importmap">${map}</script>\n${files.map((f) => `<link rel="modulepreload" href="${f}?v=${ver}">`).join('\n')}\n<!-- modules:end -->`;
let html = readFileSync(page, 'utf8'); html = html.replace(/<!-- modules:start[\s\S]*?modules:end -->/, () => block).replace(/src="\.\/src\/main\.js[^"]*"/, `src="./src/main.js?v=${ver}"`);
writeFileSync(page, html); console.log(`${ver}: ${files.length} modules, imports ok`);
