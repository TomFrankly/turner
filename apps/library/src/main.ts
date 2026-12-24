import '@turner/experience/style.css';
import './style.css';
import { LibraryExperience, manifestArtwork } from '@turner/experience';
import { jsonSource } from '@turner/library';
import { loadManifest, type ReadingSession } from '@turner/reading';
import { Address } from './address.ts';

const host = document.querySelector('main')!;
const query = new URLSearchParams(location.search);
const quality = (['low', 'medium', 'high'] as const).find((each) => each === query.get('quality'));
const setting = (['room', 'plain'] as const).find((each) => each === query.get('setting'));
const way = (['full', 'light', 'auto'] as const).find((each) => each === query.get('way'));

const library = new LibraryExperience(host, {
  title: 'The Library',
  books: await jsonSource('books/library.json').load(),
  keys: window,
  way: way ?? 'light',
  ...(quality && { quality }),
  ...(setting && { setting }),
  artwork: manifestArtwork(),
  // The other books say where their words are to be had, but that site answers no other pages.
  canRead: (book) => book.text?.kind === 'manifest',
  async loadText({ title, text }) {
    const manifest = text?.kind === 'manifest' ? await loadManifest(text.url) : undefined;
    if (!manifest) throw new Error(`The text of “${title}” could not be found.`);
    return manifest.book;
  },
});

const address = new Address((place) => {
  if (!place) library.putBack();
  else
    library.open(place.book, (folios) =>
      place.page === undefined ? undefined : folios.indexOf(place.page),
    );
});
library.addEventListener('take', ({ book }) => address.enter(book.id));
library.addEventListener('place', ({ book, page, session }) => {
  if (page !== null) address.move(book.id, folioOf(session, page));
});
library.addEventListener('return', () => address.leave());

await library.ready;
address.follow();
if (query.has('debug')) Object.assign(window, { __turner: library });

function folioOf({ folios }: ReadingSession, page: number): string | undefined {
  return folios.nameOf(page) ?? folios.nameOf(page - 1) ?? undefined;
}
