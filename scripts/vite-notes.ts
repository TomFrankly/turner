import { createReadStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { NOTES, readNotes } from './notes.ts';

/**
 * Makes the notes available beside the app as books: `notes/library.json` lists them, `notes/<id>.json` is
 * the text of one, and their pictures are in `notes/images/`. In development they are read anew each time.
 */
export function notes(): Plugin {
  const images = join(NOTES, 'images');
  const files = async (): Promise<Map<string, string>> => {
    const all = await readNotes();
    return new Map([
      ['library.json', JSON.stringify({ books: all.map(({ entry }) => entry) })],
      ...all.map(({ entry, book }) => [`${entry.id}.json`, JSON.stringify(book)] as const),
    ]);
  };
  return {
    name: 'turner:notes',
    configureServer(server) {
      server.middlewares.use('/notes', async (request, response, next) => {
        const path = decodeURIComponent(new URL(request.url ?? '/', 'http://host').pathname);
        const image = /^\/images\/([\w-]+\.webp)$/.exec(path)?.[1];
        if (image && (await readdir(images)).includes(image)) {
          response.setHeader('content-type', 'image/webp');
          createReadStream(join(images, image)).pipe(response);
          return;
        }
        try {
          const text = (await files()).get(path.slice(1));
          if (text === undefined) return next();
          response.setHeader('content-type', 'application/json').end(text);
        } catch (error) {
          next(error);
        }
      });
    },
    async generateBundle() {
      for (const [name, source] of await files())
        this.emitFile({ type: 'asset', fileName: `notes/${name}`, source });
      for (const name of await readdir(images))
        this.emitFile({
          type: 'asset',
          fileName: `notes/images/${name}`,
          source: await readFile(join(images, name)),
        });
    },
  };
}
