import type { CreateLibraryView, LibraryServices, PageBook } from './view.ts';

/** The library as a printed catalogue: the view for when nothing three-dimensional is wanted. */
export const createListView: CreateLibraryView = (host, services) => {
  const list = document.createElement('ol');
  list.className = 'catalogue';
  host.replaceChildren(list);
  return {
    setBooks: (books) => list.replaceChildren(...books.map((book) => entry(book, services))),
    setTheme() {},
    dispose: () => list.remove(),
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
