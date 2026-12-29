import { createReadStream, existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { FILED_NOTES, NOTES, readNotes } from './notes.ts';

/** Where notes are found beside the app, and in the repository. */
const PLACES = { notes: NOTES, cabinet: FILED_NOTES };

/**
 * Makes the notes available beside the app as books: `notes/library.json` lists them, `notes/<id>.json` is the text
 * of one, and their pictures are in `notes/images/`. Those under `cabinet/` have tags besides. In development they
 * are read anew each time.
 */
export function notes(): Plugin {
  const files = async (directory: string): Promise<Map<string, string>> => {
    const all = await readNotes(undefined, directory);
    const tags = join(directory, 'tags.json');
    const list = {
      books: all.map(({ entry }) => entry),
      ...(existsSync(tags) && {
        tags: JSON.parse(await readFile(tags, 'utf8')) as unknown,
        tagged: Object.fromEntries(all.map(({ entry, tags }) => [entry.id, tags])),
      }),
    };
    return new Map([
      ['library.json', JSON.stringify(list)],
      ...all.map(({ entry, book }) => [`${entry.id}.json`, JSON.stringify(book)] as const),
    ]);
  };
  const picturesIn = async (directory: string): Promise<string[]> => {
    const images = join(directory, 'images');
    return existsSync(images) ? readdir(images) : [];
  };
  return {
    name: 'turner:notes',
    configureServer(server) {
      for (const [place, directory] of Object.entries(PLACES)) {
        server.middlewares.use(`/${place}`, async (request, response, next) => {
          const path = decodeURIComponent(new URL(request.url ?? '/', 'http://host').pathname);
          const image = /^\/images\/([\w-]+\.webp)$/.exec(path)?.[1];
          if (image && (await picturesIn(directory)).includes(image)) {
            response.setHeader('content-type', 'image/webp');
            createReadStream(join(directory, 'images', image)).pipe(response);
            return;
          }
          try {
            const text = (await files(directory)).get(path.slice(1));
            if (text === undefined) return next();
            response.setHeader('content-type', 'application/json').end(text);
          } catch (error) {
            next(error);
          }
        });
      }
    },
    async generateBundle() {
      for (const [place, directory] of Object.entries(PLACES)) {
        for (const [name, source] of await files(directory))
          this.emitFile({ type: 'asset', fileName: `${place}/${name}`, source });
        for (const name of await picturesIn(directory))
          this.emitFile({
            type: 'asset',
            fileName: `${place}/images/${name}`,
            source: await readFile(join(directory, 'images', name)),
          });
      }
    },
  };
}
