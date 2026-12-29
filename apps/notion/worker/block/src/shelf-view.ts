import '@turner/experience/style.css';
import './shelf-view.css';
import type { ShelfBook } from '@turner/core';
import type { Filer, Filing } from '@turner/library';
import { LibraryExperience } from '@turner/experience';
import { ownJackets } from './jackets.ts';
import { canFetch, sameOrNew } from './same-book.ts';
import type { CreateLibraryView, PageBook } from './view.ts';

export { fetchAhead } from '@turner/experience';

/** The library as bookcases, or as a filing cabinet, whose books can be taken out and read. */
export const createShelfView: CreateLibraryView = (container, services) => {
  const { form, instance } = services;
  const host = document.createElement('div');
  host.className = 'library';
  container.replaceChildren(host);
  const abort = new AbortController();
  let theme: 'light' | 'dark' = 'light';
  let books = new Map<string, ShelfBook>();
  let filing: Filing | undefined;
  /** What could be made when the books were last set. */
  let offers = '';
  let experience: LibraryExperience | undefined;
  if (form === 'block') leaveTheWheelToThePage(host, abort.signal);

  return {
    setBooks(pages, nextFiling) {
      const next = new Map(pages.map((page) => [page.id, sameOrNew(books.get(page.id), page)]));
      const order = [...books.values()];
      const refiled = JSON.stringify(nextFiling) !== JSON.stringify(filing);
      if (refiled) filing = nextFiling;
      const nowOffers = offersOf(services.filer);
      const changed =
        refiled ||
        nowOffers !== offers ||
        next.size !== books.size ||
        [...next.values()].some((book, i) => book !== order[i]);
      books = next;
      offers = nowOffers;
      experience ??= open();
      this.ready ??= experience.ready;
      if (changed) experience.setBooks([...books.values()], filing);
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

  function open(): LibraryExperience {
    return new LibraryExperience(host, {
      books: [...books.values()],
      ...(filing && {
        furnishing: 'cabinet',
        filing,
        type: { typeface: 'caveat', paper: 'ruled', spacing: 'open' },
      }),
      setting: form === 'page' ? 'room' : 'plain',
      chooseSetting: true,
      memoryPrefix: filing ? `cabinet:${instance}` : instance,
      comeBack: true,
      mood: moodOf(theme),
      artwork: ownJackets,
      canRead: ({ id }) => (books.get(id) as PageBook | undefined)?.readable ?? false,
      loadText: ({ id }) => services.loadBook(id),
      saver: ({ id }) => services.saver(id),
      mentionable: true,
      loadImage: ({ id }, src) => services.loadImage(id, src),
      coverUrl: (id, failed) => services.coverUrl(id, failed).then(fetchable),
      iconUrl: (id, failed) => services.iconUrl(id, failed).then(fetchable),
      ...(services.filer && { filer: services.filer }),
      openPage: ({ id }) => services.openPage(id),
      pageLabel: 'Open in Notion',
      openLink: services.openLink,
    });
  }
};

const offersOf = (filer: Filer = {}) =>
  [filer.createNote, filer.createTag, filer.renameTag].map(Boolean).join();

const moodOf = (theme: 'light' | 'dark') => (theme === 'dark' ? 'evening' : 'afternoon');

const fetchable = (url: string | undefined) => (url && canFetch(url) ? url : undefined);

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
