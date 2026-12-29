import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { sampleTexts } from '../scripts/sample-notes.ts';
import { appConfig, packAssets } from '../../../../scripts/vite-books.ts';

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
    // Notion refuses to deploy a block that holds MP3 files, though its dev shell serves them.
    plugins: [
      packAssets('mp3'),
      bundledBooks(),
      jackets(),
      sampleNotes(),
      withoutStudy(),
      shelvesAnnounced(),
      withoutUnusedAssets(),
      onlyAcceptedFiles(),
    ],
    build: {
      target: 'es2022',
      outDir: '../site',
      emptyOutDir: true,
      // The block may not use images from `blob:` or scripts from `data:` URLs, so assets stay files.
      assetsInlineLimit: 0,
      chunkSizeWarningLimit: 1200,
    },
    server: { fs: { allow: [repository] } },
  };
});

/**
 * Books are read before the shelves here, and notes there or at the desk beside the cabinet. So the study, a room of its
 * own, is not built: nobody would ever fetch it.
 */
function withoutStudy(): Plugin {
  const id = '\0no-study';
  return {
    name: 'turner:without-study',
    enforce: 'pre',
    resolveId: (source) => (source === '@turner/scene/study' ? id : undefined),
    load: (source) =>
      source === id ? `throw new Error('The study is not part of this block')` : undefined,
  };
}

/** Has the page itself ask for the code of the shelves, which would otherwise wait for the code that asks for it. */
function shelvesAnnounced(): Plugin {
  return {
    name: 'turner:shelves-announced',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle = {} }) {
        const files = new Set<string>();
        const announce = (fileName: string) => {
          const chunk = bundle[fileName];
          if (chunk?.type !== 'chunk' || chunk.isEntry || files.has(fileName)) return;
          files.add(fileName);
          chunk.imports.forEach(announce);
        };
        for (const file of Object.values(bundle))
          if (file.type === 'chunk' && file.facadeModuleId?.endsWith('/shelf-view.ts'))
            announce(file.fileName);
        const news = [...files].filter((file) => !html.includes(file));
        return news.map((file) => ({
          tag: 'link',
          attrs: { rel: 'modulepreload', crossorigin: true, href: `./${file}` },
          injectTo: 'head' as const,
        }));
      },
    },
  };
}

/** Files that belong to code which was not needed are written all the same, unless they are taken away. */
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

/** Types of files with which a deployment has been accepted. Notion does not say which others it refuses, as it does MP3. */
const accepted = /\.(css|html|js|json|ttf|wasm|webp|woff2)$/;

function onlyAcceptedFiles(): Plugin {
  return {
    name: 'turner:only-accepted-files',
    generateBundle(_, bundle) {
      const others = Object.keys(bundle).filter((fileName) => !accepted.test(fileName));
      if (others.length > 0)
        this.error(
          `Notion may refuse to deploy these files: ${others.join(', ')}. See packAssets.`,
        );
    },
  };
}

/**
 * With `BUNDLE_BOOKS=1` in the environment, ships the texts of the repository's books with the block, for rows that have
 * a Gutenberg ID but no text of their own.
 */
function bundledBooks(): Plugin {
  const isWanted = process.env.BUNDLE_BOOKS === '1';
  return shipped(
    'virtual:bundled-books',
    isWanted ? collectBooks() : { files: new Map(), index: {} },
  );
}

/** With `SAMPLE_NOTES=1`, has the texts for the rows that `npm run sample` makes. Not for a deployment. */
const sampleNotes = (): Plugin =>
  shipped('virtual:sample-notes', {
    files: process.env.SAMPLE_NOTES === '1' ? sampleTexts() : new Map(),
    index: {},
  });

/** Ships the jackets that were made for particular books. */
const jackets = (): Plugin => shipped('virtual:jackets', collectJackets());

interface Collection {
  /** Contents of the files to serve, by served path. */
  files: Map<string, () => string | Buffer>;
  /** Served paths, by Gutenberg ID. */
  index: Record<string, string>;
}

/** Serves files beside the block, and gives it their index as the module `id`. */
function shipped(id: string, { files, index }: Collection): Plugin {
  return {
    name: `turner:${id}`,
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load: (source) =>
      source === `\0${id}` ? `export default ${JSON.stringify(index)}` : undefined,
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = new URL(request.url ?? '/', 'http://host').pathname.slice(1);
        const contents = files.get(decodeURI(path));
        if (!contents) return next();
        response.setHeader(
          'content-type',
          path.endsWith('.json') ? 'application/json' : 'image/webp',
        );
        response.end(contents());
      });
    },
    generateBundle() {
      for (const [fileName, contents] of files)
        this.emitFile({
          type: 'asset',
          fileName,
          source: contents(),
        });
    },
  };
}

function collectJackets(): Collection {
  const library = join(repository, 'library');
  const files: Collection['files'] = new Map();
  const index: Record<string, string> = {};
  for (const name of readdirSync(library)) {
    const manifest = read<{ book: string; cover?: string }>(join(library, name));
    const id = gutenbergId(join(library, manifest.book));
    if (!id || !manifest.cover) continue;
    const cover = join(library, manifest.cover);
    const painting = read<{ painting?: { src: string } }>(cover).painting?.src;
    index[id] = `jackets/${id}/cover.json`;
    files.set(index[id], textOf(cover));
    if (painting) {
      const image = join(dirname(cover), painting);
      files.set(`jackets/${id}/${painting}`, () => readFileSync(image));
    }
  }
  return { files, index };
}

function collectBooks(): Collection {
  const shelf = join(repository, 'books');
  const files: Collection['files'] = new Map();
  const index: Record<string, string> = {};
  for (const name of readdirSync(shelf)) {
    const file = join(shelf, name, 'book.json');
    if (!existsSync(file)) continue;
    const id = gutenbergId(file);
    if (!id) continue;
    index[id] = `books/${name}.json`;
    files.set(index[id], textOf(file));
  }
  return { files, index };
}

function gutenbergId(book: string): string | undefined {
  const { source } = read<{ meta: { source?: { name: string; id?: string } } }>(book).meta;
  return source?.name === 'gutenberg.org' ? source.id : undefined;
}

/** As text, so that `withoutUnusedAssets` sees the names of the files that it refers to. */
const textOf = (path: string) => () => readFileSync(path, 'utf8');

function read<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}
