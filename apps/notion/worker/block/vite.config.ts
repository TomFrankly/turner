import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { appConfig } from '../../../../scripts/vite-books.ts';

const repository = resolve(import.meta.dirname, '../../../..');

export default defineConfig(async () => {
  const { define, resolve, worker } = await appConfig(import.meta.dirname, 5323);
  return {
    root: import.meta.dirname,
    // A deployed block's files are served from the root of its own origin; relative URLs work there and anywhere else.
    base: './',
    define,
    resolve,
    worker,
    plugins: [bundledBooks(), withoutUnusedAssets()],
    build: {
      target: 'es2022',
      outDir: '../site',
      emptyOutDir: true,
      // The block may not use images from `blob:` or scripts from `data:` URLs, so assets stay files.
      assetsInlineLimit: 0,
      chunkSizeWarningLimit: 1200,
      rolldownOptions: {
        // The modules of the packages do nothing when loaded but define things, so the desk and its furniture, which
        // the block has no use for, can be left out.
        treeshake: {
          moduleSideEffects: (id: string) => !/\/packages\/[^/]+\/src\/.*\.ts$/.test(id),
        },
      },
    },
    server: { fs: { allow: [repository] } },
  };
});

/** Files that belong to code which was left out are written all the same, unless they are taken away. */
function withoutUnusedAssets(): Plugin {
  return {
    name: 'turner:without-unused-assets',
    generateBundle(_, bundle) {
      const files = Object.values(bundle);
      const code = files
        .map((file) =>
          file.type === 'chunk' ? file.code : typeof file.source === 'string' ? file.source : '',
        )
        .join('\n');
      for (const { type, fileName } of files) {
        const isMedia = type === 'asset' && /\.(glb|webp|mp3|ttf|woff2|wasm)$/.test(fileName);
        if (isMedia && !code.includes(basename(fileName))) delete bundle[fileName];
      }
    },
  };
}

/**
 * Ships the texts of the reader's books with the block, and lists them in `virtual:bundled-books` as
 * `{ [Gutenberg ID]: path }`.
 */
function bundledBooks(): Plugin {
  const id = 'virtual:bundled-books';
  const { files, index } = collectBooks();
  return {
    name: 'turner:bundled-books',
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load: (source) =>
      source === `\0${id}` ? `export default ${JSON.stringify(index)}` : undefined,
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = files.get(new URL(request.url ?? '/', 'http://host').pathname.slice(1));
        if (!file) return next();
        response.setHeader('content-type', 'application/json');
        response.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [fileName, file] of files)
        this.emitFile({ type: 'asset', fileName, source: readFileSync(file) });
    },
  };
}

/** Files to serve, by served path. */
function collectBooks(): { files: Map<string, string>; index: Record<string, string> } {
  const shelf = join(repository, 'books');
  const files = new Map<string, string>();
  const index: Record<string, string> = {};
  for (const name of readdirSync(shelf)) {
    const file = join(shelf, name, 'book.json');
    if (!existsSync(file)) continue;
    const { source } = read<{ meta: { source?: { name: string; id?: string } } }>(file).meta;
    if (source?.name !== 'gutenberg.org' || !source.id) continue;
    index[source.id] = `books/${name}.json`;
    files.set(index[source.id]!, file);
  }
  return { files, index };
}

function read<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}
