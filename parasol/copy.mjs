// Copies the files of the kit that `editor/index.js` and `ui/index.js` need, unchanged, and notes the kit's commit:
//   node parasol/copy.mjs <a checkout of Parasol UI>
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const here = import.meta.dirname;
const kit = resolve(process.argv[2] ?? '.');
const packages = join(kit, 'packages');
if (!existsSync(join(packages, 'editor/src'))) throw new Error(`No Parasol UI in ${kit}`);

const IMPORT =
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\sfrom\s+)?'([^']+)'|import\('([^']+)'\)/g;
const importsOf = (file) =>
  file.endsWith('.json')
    ? []
    : [...readFileSync(file, 'utf8').matchAll(IMPORT)].map(([, fixed, late]) => fixed ?? late);
const fileOf = (base) =>
  ['', '.ts', '/index.ts']
    .map((end) => base + end)
    .find((file) => existsSync(file) && statSync(file).isFile());

const needed = new Set();
function need(file) {
  if (!file || needed.has(file)) return;
  needed.add(file);
  for (const name of importsOf(file)) {
    const upload = /^@parasolui\/uploads\/(.+)$/.exec(name)?.[1];
    if (name.startsWith('.')) need(fileOf(resolve(dirname(file), name)));
    else if (upload) need(fileOf(join(packages, 'uploads/src', upload)));
  }
}
for (const part of ['editor', 'ui'])
  for (const name of importsOf(join(here, part, 'index.js')))
    if (name.startsWith('.')) need(fileOf(join(packages, part, name)));
needed.add(join(packages, 'ui/assets/emoji/LICENSE.txt'));

for (const copies of ['editor/src', 'uploads/src', 'ui/src', 'ui/assets'])
  rmSync(join(here, copies), { recursive: true, force: true });
for (const file of needed) cpSync(file, join(here, relative(packages, file)));
cpSync(join(kit, 'LICENSE'), join(here, 'LICENSE'));
const commit = execFileSync('git', ['-C', kit, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
writeFileSync(join(here, 'kit-commit.txt'), commit);
console.log(`${needed.size} files of ${commit.trim()}`);
