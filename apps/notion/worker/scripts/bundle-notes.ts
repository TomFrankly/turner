/**
 * Puts `@turner/notes`, which turns pages into books, into one module inside the Worker's directory: Notion builds the
 * Worker from there, without the repository's packages. The result is not committed. With `--check` nothing is written,
 * and the script fails if the module differs from what the package would give now.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build, type Rolldown } from 'vite';

const directory = resolve(import.meta.dirname, '..');
const target = resolve(directory, 'src/generated/notes.ts');
const entry = 'virtual:notes';

export async function bundleNotes(): Promise<string> {
  const result = (await build({
    configFile: false,
    root: directory,
    logLevel: 'warn',
    // Whatever the module needs has to be in it.
    ssr: { noExternal: true },
    plugins: [
      {
        name: 'turner:notes-entry',
        resolveId: (id) => (id === entry ? `\0${entry}` : undefined),
        // The Markdown parser stays behind, since the Worker reads blocks.
        load: (id) =>
          id === `\0${entry}`
            ? `export { applyEdits, commentsIn, editedPage, estimateLength, isOwnContent, notionToBook, Refused } from '@turner/notes';
               export { pendingBatches, readBatches, writeBatches } from '@turner/core';`
            : undefined,
      },
    ],
    build: {
      target: 'es2022',
      write: false,
      minify: false,
      ssr: true,
      rolldownOptions: { input: entry, output: { format: 'es' } },
    },
  })) as Rolldown.RolldownOutput;
  const [chunk, ...others] = result.output;
  if (others.length > 0 || chunk.imports.length > 0)
    throw new Error(`Not self-contained: ${[...chunk.imports, ...others.map((o) => o.fileName)]}`);
  // TypeScript, so that the Worker's own build picks it up; `to-book.ts` gives it its types.
  return `// @ts-nocheck\n// Generated from packages/notes by scripts/bundle-notes.ts. Do not edit.\n${chunk.code}`;
}

export function currentNotes(): string {
  try {
    return readFileSync(target, 'utf8');
  } catch {
    return '';
  }
}

/**
 * The address at which the block can call the Worker. It is known only once the Worker has been deployed, and has the
 * workspace's ID in it, so it comes from the environment and is not committed. Notion does not have this environment when
 * it builds the Worker.
 */
function writeAddress(): void {
  const address = process.env.EDITS_WEBHOOK_URL?.trim() ?? '';
  if (address && !/^https:\/\/[\w.-]+\/\S+\/editsWaiting$/.test(address))
    throw new Error('EDITS_WEBHOOK_URL is not the address of the webhook editsWaiting');
  if (!address && process.argv.includes('--deploy'))
    console.warn('Without EDITS_WEBHOOK_URL, what readers write takes a minute to be published.');
  const code = `// Made by scripts/bundle-notes.ts. Do not edit.\nexport const editsWebhook: string = ${JSON.stringify(address)};\n`;
  const file = resolve(dirname(target), 'address.ts');
  if (!existsSync(file) || readFileSync(file, 'utf8') !== code) writeFileSync(file, code);
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const code = await bundleNotes();
  if (!process.argv.includes('--check')) {
    mkdirSync(dirname(target), { recursive: true });
    if (code !== currentNotes()) writeFileSync(target, code);
    writeAddress();
  } else if (code !== currentNotes()) {
    console.error('src/generated/notes.ts is out of date. Run `npm run notes`.');
    process.exitCode = 1;
  }
}
