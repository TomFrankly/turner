import '@turner/experience/style.css';
import './shelf-view.css';
import type { ShelfBook } from '@turner/core';
import { memory } from '@turner/reading';
import { RestfulLibrary } from './restful-library.ts';
import { canFetch, sameOrNew } from './same-book.ts';
import type { CreateLibraryView, PageBook } from './view.ts';

type Setting = 'plain' | 'room';

/** The library as bookcases, whose books can be taken out and read. */
export const createShelfView: CreateLibraryView = (container, services) => {
  const { form } = services;
  const host = document.createElement('div');
  host.className = 'library';
  container.replaceChildren(host);
  const abort = new AbortController();
  // Blocks on a page and full pages are looked at differently, so each kind remembers its own.
  const settingKey = `setting:${form}`;
  let setting: Setting = memory.recall<Setting>(settingKey) ?? (form === 'page' ? 'room' : 'plain');
  let theme: 'light' | 'dark' = 'light';
  let books = new Map<string, ShelfBook>();
  let experience: RestfulLibrary | undefined;
  let inHand: string | undefined;

  const corner = document.createElement('div');
  corner.className = 'corner';
  const settingButton = button('', () => {
    setting = setting === 'room' ? 'plain' : 'room';
    memory.keep(settingKey, setting);
    build().catch(() => {}); // It was drawn before, and the message says what is wrong.
  });
  const pageButton = button('Open in Notion', () => {
    if (inHand) services.openPage(inHand);
  });
  corner.append(settingButton, pageButton);
  if (form === 'block') leaveTheWheelToThePage(host, abort.signal);

  return {
    setBooks(pages) {
      const next = new Map(pages.map((page) => [page.id, sameOrNew(books.get(page.id), page)]));
      const order = [...books.values()];
      const changed =
        next.size !== books.size || [...next.values()].some((book, i) => book !== order[i]);
      books = next;
      if (changed) experience?.setBooks([...books.values()]);
      this.ready ??= build();
    },
    setTheme(next) {
      theme = next;
      experience?.setMood(moodOf(theme));
    },
    dispose() {
      abort.abort();
      experience?.dispose();
      host.remove();
    },
  };

  function build(): Promise<void> {
    experience?.dispose();
    corner.remove();
    experience = new RestfulLibrary(host, {
      books: [...books.values()],
      setting,
      mood: moodOf(theme),
      canRead: ({ id }) => (books.get(id) as PageBook | undefined)?.readable ?? false,
      loadText: ({ id }) => services.loadBook(id),
      loadImage: ({ id }, src) => services.loadImage(id, src),
      openPage: ({ id }) => services.openPage(id),
      openLink: services.openLink,
      // Consulted before each time that a book's pictures are fetched, by when their addresses may have expired.
      artwork: { artwork: (book) => renewPictures(book) },
    });
    experience.addEventListener('take', ({ book }) => show(book.id));
    experience.addEventListener('return', () => show(undefined));
    settingButton.textContent = setting === 'room' ? 'Bookcase only' : 'Whole room';
    host.append(corner);
    show(undefined);
    return experience.ready;
  }

  function show(id: string | undefined): void {
    inHand = id;
    settingButton.hidden = id !== undefined;
    pageButton.hidden = id === undefined;
  }

  async function renewPictures(book: ShelfBook): Promise<undefined> {
    const [cover, icon] = await Promise.all([
      book.coverUrl && services.coverUrl(book.id),
      book.icon && 'url' in book.icon && services.iconUrl(book.id),
    ]);
    if (cover && canFetch(cover)) book.coverUrl = cover;
    if (icon) book.icon = { url: icon };
    return undefined;
  }
};

const moodOf = (theme: 'light' | 'dark') => (theme === 'dark' ? 'evening' : 'afternoon');

/**
 * Someone scrolling down a page passes over the block, and must not be stopped by it. The wheel moves the shelves only
 * from a click or a key in the block until the pointer leaves it.
 */
function leaveTheWheelToThePage(host: HTMLElement, signal: AbortSignal): void {
  let engaged = false;
  const engage = () => (engaged = true);
  const disengage = () => (engaged = false);
  host.addEventListener('pointerdown', engage, { capture: true, signal });
  host.addEventListener('keydown', engage, { capture: true, signal });
  document.documentElement.addEventListener('pointerleave', disengage, { signal });
  window.addEventListener('blur', disengage, { signal });
  host.addEventListener('wheel', (event) => engaged || event.stopPropagation(), {
    capture: true,
    passive: true,
    signal,
  });
}

function button(label: string, action: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.addEventListener('click', action);
  return element;
}
