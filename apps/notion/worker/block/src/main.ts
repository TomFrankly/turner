import '@notionhq/custom-blocks/nds.css';
import '@notionhq/custom-blocks/scrollbars.css';
import './style.css';
import { getInstance, initCustomBlock } from '@notionhq/custom-blocks';
import { NotionDataSource } from '@notionhq/custom-blocks/data-sources';
import { openPage } from '@notionhq/custom-blocks/navigation';
import { subscribeToTheme } from '@notionhq/custom-blocks/preferences';
import { booksKey } from '../../src/config.ts';
import { NotionLibrary, rowLimit, type LibraryState } from './library-source.ts';
import { createListView } from './list-view.ts';
import type { LibraryView } from './view.ts';

const root = document.getElementById('root')!;
const shelf = document.createElement('main');
const notice = document.createElement('p');
notice.setAttribute('role', 'status');
root.append(shelf, notice);

try {
  await initCustomBlock();
  start();
} catch (error) {
  notice.textContent = `This block runs inside Notion. ${error instanceof Error ? error.message : error}`;
}

function start(): void {
  const form = getInstance().type === 'block' ? 'block' : 'page';
  root.dataset.form = form;
  const library = new NotionLibrary(NotionDataSource.fromKey(booksKey));
  let view: LibraryView | undefined;

  library.subscribe((state) => {
    notice.textContent = message(state);
    shelf.hidden = state.kind !== 'ready';
    if (state.kind !== 'ready') return;
    view ??= createListView(shelf, {
      form,
      loadBook: (id) => library.loadBook(id),
      loadImage: (id, src) => library.loadImage(id, src),
      coverUrl: (id, failed) => library.coverUrl(id, failed),
      openPage: (id) => void open(id),
    });
    view.setBooks(state.books);
  });
  // The tokens in the style sheet follow the theme by themselves; a scene drawn on a canvas has to be told.
  subscribeToTheme((theme) => view?.setTheme(theme));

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
