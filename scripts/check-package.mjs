// Runs before `npm publish`: the package must hold a whole build of THIS version. `npm run build` empties
// dist first, so a build that was cut off left a package without its engine (2026-12-27, caught in time).
import fs from 'node:fs'; import { createRequire } from 'node:module';
const root = new URL('../', import.meta.url), req = createRequire(root), at = (f) => new URL(f, root);
const { version } = JSON.parse(fs.readFileSync(at('package.json'), 'utf8')), bad = [];
for (const f of ['bunnyquery.js', 'bunnyquery.css', 'dist/engine.mjs', 'dist/engine.cjs', 'dist/engine.d.ts', 'dist/engine.d.mts'])
    if (!fs.existsSync(at(f)) || fs.statSync(at(f)).size < 5000) bad.push(f + ' is missing or cut off');
if (!bad.length) {
    if (!fs.readFileSync(at('bunnyquery.js'), 'utf8').includes(version)) bad.push('bunnyquery.js is not built for ' + version);
    if (typeof req('./dist/engine.cjs').ChatSession !== 'function') bad.push('dist/engine.cjs does not load');
}
if (bad.length) { console.error('\nNOT PUBLISHED: ' + bad.join('; ') + '.\nRun `npm run build` to its end, then publish again.\n'); process.exit(1); }
console.log('package complete: bunnyquery ' + version);
