/** A book, and a page in it by its printed number. */
export interface Place {
  book: string;
  page?: string;
}

/**
 * The reader's place in the address bar, as `#book=emma&page=37`, so that the browser's Back button puts a
 * book away and a link leads to a page. The shelves are in the query, as `?shelves=notes`. Some frames forbid all this, and then nothing happens.
 */
export class Address {
  readonly #follow: (place: Place | undefined, shelves: string | undefined) => void;
  /** Whether an entry of ours can be gone back from. */
  #entered = false;

  constructor(follow: (place: Place | undefined, shelves: string | undefined) => void) {
    this.#follow = follow;
    window.addEventListener('popstate', () => {
      this.#entered = false;
      this.follow();
    });
  }

  /** Goes where the address says. */
  follow(): void {
    const values = new URLSearchParams(location.hash.slice(1));
    const book = values.get('book');
    const page = values.get('page');
    const shelves = new URLSearchParams(location.search).get('shelves') ?? undefined;
    this.#follow(book ? { book, ...(page && { page }) } : undefined, shelves);
  }

  /** Goes to other shelves. */
  show(shelves: string): void {
    const query = new URLSearchParams(location.search);
    query.set('shelves', shelves);
    try {
      history.replaceState(null, '', `${location.pathname}?${query}`);
      this.follow();
    } catch {
      this.#follow(undefined, shelves);
    }
  }

  enter(book: string): void {
    const values = new URLSearchParams(location.hash.slice(1));
    if (values.get('book') === book) return;
    if (values.has('book')) this.#write('replaceState', { book });
    else this.#entered = this.#write('pushState', { book });
  }

  move(book: string, page: string | undefined): void {
    this.#write('replaceState', { book, ...(page && { page }) });
  }

  leave(): void {
    if (!location.hash) return;
    if (this.#entered) history.back();
    else this.#write('replaceState', undefined);
  }

  #write(how: 'pushState' | 'replaceState', place: Place | undefined): boolean {
    const hash = place ? `#${new URLSearchParams({ ...place })}` : '';
    try {
      history[how](null, '', location.pathname + location.search + hash);
      return true;
    } catch {
      return false;
    }
  }
}
