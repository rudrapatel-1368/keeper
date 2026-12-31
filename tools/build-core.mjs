// Copies public/js/core.js into the Edge Function, wrapped so its `Date` can be a zoned one.
//   node tools/build-core.mjs          writes the copy
//   node tools/build-core.mjs --check  fails if the copy is out of date
import { readFileSync, writeFileSync } from 'node:fs';

const from = new URL('../public/js/core.js', import.meta.url), to = new URL('../supabase/functions/keeper-mcp/core.gen.js', import.meta.url);
const source = readFileSync(from, 'utf8').replace(/\r\n/g, '\n');
const names = [...source.matchAll(/^export (?:const|function) (\w+)/gm)].map(m => m[1]);
if (/^\s*import\b/m.test(source) || /^export (?!const |function )/m.test(source) || /\bDate\.\w/.test(source)) {
  console.error('core.js now uses an import, another kind of export, or Date.something(). Update tools/build-core.mjs and zoned-date.js to match.');
  process.exit(1);
}
const copy = `// Made from public/js/core.js by tools/build-core.mjs. Do not edit: change core.js, then run the tool again.
// deno-lint-ignore-file
export function rules(Date) {
${source.replace(/^export /gm, '').trimEnd()}
return { ${names.join(', ')} };
}
`;
if (process.argv.includes('--check')) {
  let old = '';
  try { old = readFileSync(to, 'utf8').replace(/\r\n/g, '\n'); } catch { /* reported below */ }
  if (old !== copy) { console.error('core.gen.js does not match public/js/core.js. Run: node tools/build-core.mjs'); process.exit(1); }
  console.log('core.gen.js matches public/js/core.js.');
} else {
  writeFileSync(to, copy);
  console.log(`Wrote core.gen.js with ${names.length} exports.`);
}
