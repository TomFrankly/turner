import type { Book, BookDimensions, BookText, LaidOutBook } from '@turner/core';
import type { ImageLoader, StyleOverrides } from '@turner/typeset';

/** A text that can be opened: what a session needs to know, whatever its host found it in. */
export interface ReadingText {
  /** Stable; the reader's place and stored layouts are filed under it. */
  id: string;
  title: string;
  author: string;
  /**
   * The text itself, the URL of its JSON, or a function that fetches it, which may be called more than once.
   * A book without a text can be looked at from both sides, but not opened.
   */
  book?: Book | string | (() => Promise<Book | string>);
  /** Fetches the pictures in the text, where their `src` is not simply a URL. */
  loadImage?: ImageLoader;
  /** Overrides for the typesetter's defaults. */
  style?: StyleOverrides;
  /**
   * Page count of the finished layout. Lets the closed book have its true thickness before the text has
   * been set. A stale value costs one swap of the closed book, nothing more.
   */
  pages?: number;
  /**
   * The physical book, given the number of its leaves if that is known: for a book from a shelf, which
   * must not change size when it is taken down. The page follows its shape.
   */
  binding?: (leafCount?: number) => BookDimensions;
  /** The reader may write in it: it is bound with some empty leaves at the end. */
  writable?: boolean;
  /** The finished layout in this style, or the URL of its JSON, which saves setting the text. */
  layout?: LaidOutBook | string;
}

/**
 * Everything the reader needs to know about one title. A manifest is data: adding a book means adding
 * one of these, and a catalogue of any kind only has to produce them. URLs in the file are relative to it.
 */
export interface BookManifest extends ReadingText {
  book: string;
  /** The jacket specification, as JSON. Without one a cover is designed. */
  cover?: string;
  layout?: string;
}

/** Loads a manifest and makes its URLs absolute; undefined if there is none at `url`. */
export async function loadManifest(url: string | URL): Promise<BookManifest | undefined> {
  const base = new URL(url, document.baseURI);
  const response = await fetch(base);
  // Static hosts and development servers may answer a missing file with an HTML page and a 200.
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) return undefined;
  const manifest = (await response.json()) as BookManifest;
  const absolute = (path: string) => new URL(path, base).href;
  return {
    ...manifest,
    book: absolute(manifest.book),
    ...(manifest.cover ? { cover: absolute(manifest.cover) } : {}),
    ...(manifest.layout ? { layout: absolute(manifest.layout) } : {}),
  };
}

/** What a host can do about texts that are not at a URL of its own. */
export interface TextLoaders {
  /**
   * Fetches and parses a Project Gutenberg text. The site forbids requests from other origins, so this
   * goes through whatever proxy or copy the host has.
   */
  gutenberg?(id: string): Promise<Book>;
}

/** The text behind a book on a shelf. */
export async function resolveText(
  book: { id: string; title: string; author: string; pageCount?: number; text?: BookText },
  loaders: TextLoaders = {},
): Promise<ReadingText | BookManifest> {
  const { id, title, author, text } = book;
  if (!text) throw new Error(`There is no text of “${title}” to open.`);
  if (text.kind === 'manifest') {
    const manifest = await loadManifest(text.url);
    if (!manifest) throw new Error(`The text of “${title}” could not be found.`);
    return manifest;
  }
  if (!loaders.gutenberg) {
    throw new Error(`“${title}” is at Project Gutenberg, and this library has no way to fetch it.`);
  }
  return { id, title, author, book: await loaders.gutenberg(text.id) };
}
