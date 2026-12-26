import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import type { Plugin, UserConfig } from 'vite';

const repository = resolve(import.meta.dirname, '..');
const typesetter = join(repository, 'packages/typeset');

/** What every app here has in common. */
export async function appConfig(root: string, port: number): Promise<UserConfig> {
  return {
    root,
    // Relative URLs, so that the build runs from any folder of any host.
    base: './',
    worker: { format: 'es' },
    define: {
      __TYPESETTER_VERSION__: JSON.stringify(
        await hashOf(join(typesetter, 'src'), join(typesetter, 'fonts')),
      ),
    },
    // Two copies of three.js would each keep their own caches, and fail to recognise the other's objects.
    resolve: { dedupe: ['three'] },
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 1200,
    },
    server: { port, fs: { allow: [repository] } },
    preview: { port },
  };
}

/**
 * With `PACK_MODELS=1` in the environment, a build holds its 3D models as text in `.json` files, a third
 * larger, for hosts that do not serve `.glb`. Leaves everything as it is otherwise.
 */
export function packModels(packed = process.env.PACK_MODELS === '1'): Plugin {
  return packAssets('glb', packed);
}

/**
 * Makes a build hold the assets of one type as text, `{ "base64": … }`, in `.json` files, for hosts that refuse
 * that type. The code that loads them has to understand both.
 */
export function packAssets(extension: 'glb' | 'mp3', packed = true): Plugin {
  const suffix = `.${extension}`;
  const reference = new RegExp(
    String.raw`new URL\('([^']+\.${extension})', import\.meta\.url\)\.href`,
    'g',
  );
  return {
    name: `turner:pack-${extension}`,
    apply: 'build',
    enforce: 'pre',
    async transform(code, id) {
      if (!packed || !code.includes(suffix)) return undefined;
      let result = code;
      for (const [whole, path] of code.matchAll(reference)) {
        const asset = await readFile(join(dirname(id), path!));
        const file = this.emitFile({
          type: 'asset',
          name: `${basename(path!, suffix)}.json`,
          source: JSON.stringify({ base64: asset.toString('base64') }),
        });
        result = result.replace(whole, `import.meta.ROLLUP_FILE_URL_${file}`);
      }
      return { code: result, map: null };
    },
  };
}

/** Directories of the repository that hold books, as opposed to code. */
const shelves = ['library', 'books', 'assets/covers'];

/**
 * Makes the shelves available beside the app. In development all of them are served; a build takes only
 * the manifests in `library/` and the files they lead to, and the list of books if `catalogue` is set.
 */
export function books({ catalogue = false } = {}): Plugin {
  const types: Record<string, string> = {
    '.json': 'application/json',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
  };
  return {
    name: 'turner:books',
    configureServer(server) {
      for (const shelf of shelves) {
        server.middlewares.use(`/${shelf}`, async (request, response, next) => {
          const { pathname } = new URL(request.url ?? '/', 'http://host');
          const path = join(repository, shelf, decodeURIComponent(pathname));
          const type = types[extname(path)];
          if (!type || !(await stat(path).catch(() => undefined))?.isFile()) return next();
          response.setHeader('content-type', type);
          createReadStream(path).pipe(response);
        });
      }
    },
    async generateBundle() {
      const library = join(repository, 'library');
      const files = new Set<string>();
      if (catalogue) files.add(join(repository, 'books/library.json'));
      for (const name of await readdir(library)) {
        files.add(join(library, name));
        const manifest = JSON.parse(await readFile(join(library, name), 'utf8')) as {
          book: string;
          cover?: string;
        };
        files.add(resolve(library, manifest.book));
        if (!manifest.cover) continue;
        const cover = resolve(library, manifest.cover);
        files.add(cover);
        for (const value of strings(JSON.parse(await readFile(cover, 'utf8')))) {
          if (types[extname(value).toLowerCase()] && !URL.canParse(value))
            files.add(resolve(cover, '..', value));
        }
      }
      for (const file of files) {
        this.emitFile({
          type: 'asset',
          fileName: relative(repository, file),
          source: await readFile(file),
        });
      }
    },
  };
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
}

async function hashOf(...directories: string[]): Promise<string> {
  const hash = createHash('sha256');
  for (const directory of directories) {
    for (const entry of (await readdir(directory, { recursive: true, withFileTypes: true })).sort(
      (a, b) => join(a.parentPath, a.name).localeCompare(join(b.parentPath, b.name)),
    )) {
      if (entry.isFile())
        hash.update(entry.name).update(await readFile(join(entry.parentPath, entry.name)));
    }
  }
  return hash.digest('hex').slice(0, 16);
}
