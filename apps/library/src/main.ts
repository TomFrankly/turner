import '@turner/experience/style.css';
import './style.css';
import { LibraryExperience, manifestArtwork } from '@turner/experience';
import type { Book, BookSaver } from '@turner/core';
import type { ReadingSession } from '@turner/reading';
import { Address, type Place } from './address.ts';
import { Chooser } from './chooser.ts';
import { type Collection, loadCollections } from './collections.ts';

const host = document.querySelector('main')!;
const query = new URLSearchParams(location.search);
const quality = (['low', 'medium', 'high'] as const).find((each) => each === query.get('quality'));
const setting = (['room', 'plain'] as const).find((each) => each === query.get('setting'));
const way = (['full', 'light', 'auto'] as const).find((each) => each === query.get('way'));

const collections = await loadCollections();
const holderOf = (id: string | undefined): Collection | undefined =>
  collections.find(({ books }) => books.some((book) => book.id === id));
const named = (name: string | null | undefined): Collection =>
  collections.find((each) => each.name === name) ?? collections[0]!;
const linked = new URLSearchParams(location.hash.slice(1)).get('book') ?? undefined;
let shown = holderOf(linked) ?? named(query.get('shelves'));
const { cabinet } = shown;

/** With `debug` and `write` in the address, what is written goes nowhere: for trying it out and for timing it. */
const nowhere: BookSaver | undefined =
  query.has('debug') && query.has('write')
    ? { save() {}, flush() {}, state: { kind: 'saved' }, subscribe: () => () => {} }
    : undefined;

const library = new LibraryExperience(host, {
  title: 'The Library',
  books: shown.books,
  ...(cabinet && {
    furnishing: 'cabinet',
    filing: cabinet.filing,
    filer: cabinet,
    memoryPrefix: 'cabinet',
    type: { typeface: 'caveat', paper: 'ruled', spacing: 'open' },
  }),
  keys: window,
  ...(way ? { way } : !cabinet && { way: 'light' as const }),
  ...(quality && { quality }),
  ...(setting && { setting }),
  // The address says which book is open, but not which drawer; blocks in other pages have no address.
  comeBack: query.has('come-back') || cabinet !== undefined,
  artwork: manifestArtwork(),
  canRead: (book) => holderOf(book.id)?.canRead(book) ?? false,
  async loadText(book) {
    const made = cabinet?.textOf(book.id);
    if (made) return made;
    const url = await holderOf(book.id)!.textOf(book);
    return nowhere ? ((await (await fetch(url)).json()) as Book) : url;
  },
  ...((nowhere || cabinet) && { saver: ({ id }) => cabinet?.saverFor(id) ?? nowhere }),
  // Pictures are given relative to the text that they are in.
  async loadImage(book, src) {
    const text = await holderOf(book.id)!.textOf(book);
    const response = await fetch(new URL(src, text));
    if (!response.ok) throw new Error(`The picture ${src} could not be found.`);
    return response.blob();
  },
});

const chooser = new Chooser(collections, (collection) => address.show(collection.name));
host.append(chooser.element);
chooser.show(shown);

/** Where to go when the book in hand is back in its place, if that is on other shelves. */
let next: Place | undefined;

function go(place: Place | undefined, shelves: string | undefined): void {
  next = undefined;
  const wanted = holderOf(place?.book) ?? named(shelves);
  // Other furniture, for which everything is built anew.
  if (!wanted.cabinet !== !shown.cabinet) return location.reload();
  if (wanted !== shown) {
    if (library.book) {
      next = place;
      library.putBack();
      return;
    }
    shown = wanted;
    chooser.show(shown);
    library.setBooks(shown.books);
  }
  if (!place) library.putBack();
  else
    library.open(place.book, (folios) =>
      place.page === undefined ? undefined : folios.indexOf(place.page),
    );
}

const address = new Address(go);
library.addEventListener('take', ({ book }) => {
  chooser.hidden = true;
  address.enter(book.id);
});
library.addEventListener('place', ({ book, page, session }) => {
  if (page !== null) address.move(book.id, folioOf(session, page));
});
library.addEventListener('return', () => {
  chooser.hidden = false;
  if (next) address.follow();
  else address.leave();
  next = undefined;
});

await library.ready;
if (library.book) {
  chooser.hidden = true;
  address.enter(library.book.id);
} else address.follow();
if (query.has('debug')) Object.assign(window, { __turner: library });

function folioOf({ folios }: ReadingSession, page: number): string | undefined {
  return folios.nameOf(page) ?? folios.nameOf(page - 1) ?? undefined;
}
