import '@notionhq/custom-blocks/nds.css';
import '@notionhq/custom-blocks/scrollbars.css';
import './style.css';
import { getInstance, initCustomBlock } from '@notionhq/custom-blocks';
import { NotionDataSource } from '@notionhq/custom-blocks/data-sources';
import { openExternalUrl, openPage } from '@notionhq/custom-blocks/navigation';
import { subscribeToTheme } from '@notionhq/custom-blocks/preferences';
import { booksKey } from '../../src/config.ts';
import { NotionLibrary, rowLimit, type LibraryState } from './library-source.ts';
import { createListView } from './list-view.ts';
import type { CreateLibraryView, LibraryServices, LibraryView, PageBook } from './view.ts';

const root = document.getElementById('root')!;
const shelf = document.createElement('main');
const notice = document.createElement('p');
notice.setAttribute('role', 'status');
root.append(shelf, notice);

// Fetched while Notion is asked for the books.
const shelves = offersWebGL()
  ? import('./shelf-view.ts').then(({ createShelfView }) => createShelfView)
  : Promise.reject(new Error('WebGL 2 is not available'));
shelves.catch(() => {});

try {
  await initCustomBlock();
  start();
} catch (error) {
  notice.textContent = `This block runs inside Notion. ${error instanceof Error ? error.message : error}`;
}

function start(): void {
  const instance = getInstance();
  const form = instance.type === 'block' ? 'block' : 'page';
  root.dataset.form = form;
  const library = new NotionLibrary(NotionDataSource.fromKey(booksKey));
  const services: LibraryServices = {
    form,
    instance: instance.type === 'view' ? instance.viewId : instance.blockId,
    loadBook: (id) => library.loadBook(id),
    loadImage: (id, src) => library.loadImage(id, src),
    coverUrl: (id, failed) => library.coverUrl(id, failed),
    iconUrl: (id, failed) => library.iconUrl(id, failed),
    openLink: (href) => void openExternalUrl(href),
    openPage: (id) => void open(id),
  };
  let books: PageBook[] = [];
  let theme: 'light' | 'dark' = 'light';
  let view: LibraryView | undefined;
  let choosing = false;

  library.subscribe((state) => {
    if (state.kind === 'ready') books = state.books;
    const stocked = state.kind === 'ready' && books.length > 0;
    notice.textContent = message(state);
    shelf.hidden = !stocked;
    // The shelves say themselves that they are on their way.
    root.toggleAttribute('data-stocked', stocked);
    if (!stocked) return;
    if (view) view.setBooks(books);
    else if (!choosing) void choose();
  });
  // The tokens in the style sheet follow the theme by themselves; a scene drawn on a canvas has to be told.
  subscribeToTheme((next) => {
    theme = next;
    view?.setTheme(theme);
  });

  /** Bookcases, or the plain list where they cannot be drawn. */
  async function choose(): Promise<void> {
    choosing = true;
    root.dataset.view = 'shelves';
    try {
      await show(await shelves);
    } catch (error) {
      console.warn('Showing a list of the books, since the shelves cannot be drawn.', error);
      root.dataset.view = 'list';
      view?.dispose();
      await show(createListView);
    }
  }

  function show(create: CreateLibraryView): Promise<void> | undefined {
    view = create(shelf, services);
    view.setTheme(theme);
    view.setBooks(books);
    return view.ready;
  }

  async function open(id: string): Promise<void> {
    const page = library.page(id);
    if (!page) return;
    const result = await openPage(page, { mode: 'side_peek' });
    if (result.status === 'error') notice.textContent = result.error.message;
  }
}

function message(state: LibraryState): string {
  switch (state.kind) {
    case 'loading':
      return 'Fetching the books…';
    case 'unbound':
      return 'Choose a data source for Books under Data access in this block’s settings.';
    case 'forbidden':
      return 'You don’t have access to these books. Ask the owner of the page to share the data source with you.';
    case 'failed':
      return `The books could not be loaded. ${state.message}`;
    case 'ready':
      if (state.books.length === 0)
        return 'The shelves are empty. Each page you add becomes a book.';
      return state.truncated
        ? `Showing the first ${rowLimit} books by title; Notion does not return more.`
        : '';
  }
}

function offersWebGL(): boolean {
  const context = document.createElement('canvas').getContext('webgl2');
  // Browsers allow only a few at a time.
  context?.getExtension('WEBGL_lose_context')?.loseContext();
  return context !== null;
}
