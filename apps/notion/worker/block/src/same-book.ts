import type { BookIcon, ShelfBook } from '@turner/core';
import { coverHosts, filesHost } from '../../src/config.ts';
import type { PageBook } from './view.ts';

/**
 * The book already on the shelf, if nothing that can be seen of it has changed: a book of another identity would be
 * bound and painted again. A new signature on the address of the same picture is no change.
 */
export function sameOrNew(known: ShelfBook | undefined, page: PageBook): ShelfBook {
  const { coverUrl, icon, ...rest } = page;
  const book: PageBook = {
    ...rest,
    ...(coverUrl && canFetch(coverUrl) && { coverUrl }),
    ...(icon && (!('url' in icon) || canFetch(icon.url)) && { icon }),
  };
  return known && look(known) === look(book) ? known : book;
}

const look = ({ coverUrl, icon, ...rest }: ShelfBook): string =>
  JSON.stringify([
    Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1)),
    coverUrl && unsigned(coverUrl),
    icon && 'url' in icon ? unsigned(icon.url) : (icon satisfies BookIcon | undefined),
  ]);

export const unsigned = (url: string): string =>
  url.startsWith(filesHost) ? url.split('?')[0]! : url;

/** Whether a picture can be read, as painting a cover takes. A page may show images from other places, but not read them. */
export function canFetch(url: string): boolean {
  return (
    URL.canParse(url) && [filesHost, ...coverHosts, location.origin].includes(new URL(url).origin)
  );
}
