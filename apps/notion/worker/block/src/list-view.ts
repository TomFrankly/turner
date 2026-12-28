import type { CreateLibraryView, LibraryServices, PageBook } from './view.ts';

/** The library as a printed catalogue: the view for when nothing three-dimensional is wanted. */
export const createListView: CreateLibraryView = (host, services) => {
  const catalogue = document.createElement('div');
  host.replaceChildren(catalogue);
  const listOf = (books: PageBook[]) => {
    const list = document.createElement('ol');
    list.className = 'catalogue';
    list.append(...books.map((book) => entry(book, services)));
    return list;
  };
  return {
    setBooks(books, filing) {
      if (!filing) return catalogue.replaceChildren(listOf(books));
      const byId = new Map(books.map((book) => [book.id, book]));
      const open = new Set(
        [...catalogue.querySelectorAll<HTMLElement>('details[open]')].map((d) => d.dataset.id),
      );
      catalogue.replaceChildren(
        ...filing.drawers.map((drawer) => {
          const notes = drawer.folders.flatMap(({ bookIds }) =>
            bookIds.flatMap((id) => byId.get(id) ?? []),
          );
          const element = document.createElement('details');
          element.className = 'drawer';
          element.dataset.id = drawer.id;
          element.open = open.has(drawer.id);
          const summary = document.createElement('summary');
          const icon = drawer.icon && 'emoji' in drawer.icon ? `${drawer.icon.emoji} ` : '';
          summary.textContent = `${icon}${drawer.title} (${drawer.count})`;
          element.append(summary, listOf(notes));
          return element;
        }),
      );
    },
    setTheme() {},
    dispose: () => catalogue.remove(),
  };
};

function entry(book: PageBook, services: LibraryServices): HTMLElement {
  const item = document.createElement('li');
  const details = document.createElement('div');
  details.className = 'details';
  const title = button('title', book.title, () => services.openPage(book.id));
  const byline = [book.author, book.year].filter(Boolean).join(', ');
  details.append(title, text('byline', byline));
  item.append(jacket(book, services), details);
  if (book.readable) {
    const read = button('read', 'Read', async () => {
      if (item.querySelector('.opening')) return item.querySelector('.opening')!.remove();
      const opening = text('opening', await services.loadBook(book.id).then(firstWords, messageOf));
      details.append(opening);
    });
    item.append(read);
  }
  return item;
}

function jacket(book: PageBook, services: LibraryServices): HTMLElement {
  const jacket = text('jacket', book.icon && 'emoji' in book.icon ? book.icon.emoji : '');
  if (book.color) jacket.style.backgroundColor = book.color;
  if (book.coverUrl) {
    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.src = book.coverUrl;
    let retried = false;
    image.addEventListener('error', async () => {
      const url = retried ? undefined : await services.coverUrl(book.id, image.src);
      retried = true;
      if (url) image.src = url;
      else image.remove();
    });
    jacket.append(image);
  }
  return jacket;
}

/** The first paragraph, as a sample of the text. */
function firstWords({ sections }: Awaited<ReturnType<LibraryServices['loadBook']>>): string {
  for (const { blocks } of sections)
    for (const block of blocks)
      if (block.type === 'paragraph') return block.inlines.map((run) => run.text).join('');
  return '';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function button(className: string, label: string, action: () => void): HTMLElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  element.addEventListener('click', action);
  return element;
}

function text(className: string, content: string): HTMLElement {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = content;
  return element;
}
