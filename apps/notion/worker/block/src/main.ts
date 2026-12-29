import '@notionhq/custom-blocks/nds.css';
import '@notionhq/custom-blocks/scrollbars.css';
import './style.css';
import { getInstance, getManifest, initCustomBlock } from '@notionhq/custom-blocks';
import { NotionDataSource } from '@notionhq/custom-blocks/data-sources';
import { openExternalUrl, openPage } from '@notionhq/custom-blocks/navigation';
import { subscribeToTheme } from '@notionhq/custom-blocks/preferences';
import { booksKey, notesKey, tagsKey } from '../../src/config.ts';
import { NotionCabinet } from './cabinet-source.ts';
import { NotionLibrary, type LibrarySource } from './library-source.ts';
import { createListView } from './list-view.ts';
import { bookMessages, messageFor, noteMessages } from './messages.ts';
import type { Filing } from '@turner/library';
import type { CreateLibraryView, LibraryServices, LibraryView, PageBook } from './view.ts';

const root = document.getElementById('root')!;
const shelf = document.createElement('main');
const notice = document.createElement('p');
notice.setAttribute('role', 'status');
root.append(shelf, notice);

// Fetched while Notion is asked for the books.
const shelves = offersWebGL()
  ? import('./shelf-view.ts')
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
  // Both blocks of the Worker are this one build, and are told apart by what they were declared with.
  const isCabinet = notesKey in (getManifest().dataSources ?? {});
  shelves.then(({ fetchAhead }) => fetchAhead(isCabinet ? 'cabinet' : 'shelf')).catch(() => {});
  document.title = isCabinet ? 'Filing cabinet' : 'Bookshelf';
  const messages = isCabinet ? noteMessages : bookMessages;
  const library: LibrarySource = isCabinet
    ? new NotionCabinet(NotionDataSource.fromKey(notesKey), NotionDataSource.fromKey(tagsKey))
    : new NotionLibrary(NotionDataSource.fromKey(booksKey));
  const services: LibraryServices = {
    form,
    instance: instance.type === 'view' ? instance.viewId : instance.blockId,
    loadBook: (id) => library.loadBook(id),
    saver: (id) => library.saver(id),
    loadImage: (id, src) => library.loadImage(id, src),
    coverUrl: (id, failed) => library.coverUrl(id, failed),
    iconUrl: (id, failed) => library.iconUrl(id, failed),
    ...(library.filer && { filer: library.filer }),
    openLink: (href) => void openExternalUrl(href),
    openPage: (id) => void open(id),
  };
  let books: PageBook[] = [];
  let filing: Filing | undefined;
  let theme: 'light' | 'dark' = 'light';
  let view: LibraryView | undefined;
  let choosing = false;

  library.subscribe((state) => {
    if (state.kind === 'ready') ({ books, filing } = state);
    // Empty drawers are worth showing if something can be put in them.
    const { createNote } = library.filer ?? {};
    const isFillable = createNote !== undefined && (filing?.drawers.length ?? 0) > 0;
    const stocked = state.kind === 'ready' && (books.length > 0 || isFillable);
    notice.textContent = messageFor(state, messages);
    shelf.hidden = !stocked;
    // The shelves say themselves that they are on their way.
    root.toggleAttribute('data-stocked', stocked);
    if (!stocked) return;
    if (view) view.setBooks(books, filing);
    else if (!choosing) void choose();
  });
  // Bubbling, so that whoever is writing has handed over the last words before.
  window.addEventListener('pagehide', () => library.flush());
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') library.flush();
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
      await show((await shelves).createShelfView);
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
    view.setBooks(books, filing);
    return view.ready;
  }

  async function open(id: string): Promise<void> {
    const page = library.page(id);
    if (!page) return;
    const result = await openPage(page, { mode: 'side_peek' });
    if (result.status === 'error') notice.textContent = result.error.message;
  }
}

function offersWebGL(): boolean {
  const context = document.createElement('canvas').getContext('webgl2');
  // Browsers allow only a few at a time.
  context?.getExtension('WEBGL_lose_context')?.loseContext();
  return context !== null;
}
