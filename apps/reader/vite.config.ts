import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const root = import.meta.dirname;
const repository = resolve(root, '../..');
const typesetter = join(repository, 'packages/typeset');

export default defineConfig(async () => ({
  root,
  // Relative URLs, so that the build runs from any folder of any host.
  base: './',
  plugins: [books()],
  worker: { format: 'es' as const },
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
    rolldownOptions: {
      // The page needs the typesetter's style sheet but never its shaping engine; that lives in the worker.
      treeshake: { moduleSideEffects: (id: string) => !/harfbuzzjs|[\\/]hyphen[\\/]/.test(id) },
    },
  },
  server: { port: 5307, fs: { allow: [repository] } },
  preview: { port: 5307 },
}));

/** Directories of the repository that hold books, as opposed to code. */
const shelves = ['books', 'assets/covers'];

/**
 * Makes the shelves available beside the app. In development all of them are served; a build takes only
 * the files that the manifests in `public/library/` lead to.
 */
function books(): Plugin {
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
      const library = join(root, 'public/library');
      const files = new Set<string>();
      for (const name of await readdir(library)) {
        const manifest = JSON.parse(await readFile(join(library, name), 'utf8')) as {
          book: string;
          cover: string;
        };
        // `library/` and the shelves are siblings once served, but not in the repository.
        const locate = (url: string) => resolve(repository, 'library', url);
        files.add(locate(manifest.book));
        const cover = locate(manifest.cover);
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
