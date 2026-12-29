import { file, fromRows, type FilingTag } from '@turner/library';
import type {
  DataSourceQueryItem,
  DataSourceQuerySnapshot,
  DataSourceState,
  NotionDataSource,
} from '@notionhq/custom-blocks/data-sources';
import { followRows } from './follow-rows.ts';
import {
  NotionLibrary,
  problemOf,
  type LibrarySource,
  type LibraryState,
} from './library-source.ts';
import { RowFiles } from './row-files.ts';
import { iconFiles, plainValue, relatedPages } from './rows.ts';
import { canFetch } from './same-book.ts';

/** The pages of one data source as notes, filed by their relations to the pages of another. */
export class NotionCabinet implements LibrarySource {
  readonly #notes: NotionLibrary;
  readonly #tags: NotionDataSource;
  readonly #icons = new RowFiles(iconFiles);

  constructor(notes: NotionDataSource, tags: NotionDataSource) {
    this.#notes = new NotionLibrary(notes, { fromBothEnds: true });
    this.#tags = tags;
  }

  page = (noteId: string) => this.#notes.page(noteId);
  loadBook = (noteId: string) => this.#notes.loadBook(noteId);
  saver = (noteId: string) => this.#notes.saver(noteId);
  flush = () => this.#notes.flush();
  loadImage = (noteId: string, src: string) => this.#notes.loadImage(noteId, src);
  coverUrl = (noteId: string, failed?: string) => this.#notes.coverUrl(noteId, failed);

  /** @param id of a note or a tag */
  async iconUrl(id: string, failed?: string): Promise<string | undefined> {
    return (await this.#icons.resolve(id, failed))?.url ?? this.#notes.iconUrl(id, failed);
  }

  subscribe(listener: (state: LibraryState) => void): () => void {
    let notes: LibraryState = { kind: 'loading' };
    let binding: DataSourceState = { status: 'success', type: 'loading' };
    let snapshot: DataSourceQuerySnapshot | undefined;
    const update = () => {
      if (notes.kind !== 'ready') return listener(notes);
      const problem = problemOf(binding, snapshot);
      if (problem?.kind === 'loading') return listener(problem);
      const tags = problem ? [] : this.#read(snapshot!.items);
      const filed = fileNotes(
        notes.books.map((book) => ({
          book,
          tagIds: relatedPages(this.#notes.row(book.id), 'tags'),
        })),
        tags,
      );
      listener({
        ...notes,
        filing: filed.filing,
        untagged: problem?.kind ?? (filed.strangers ? 'elsewhere' : undefined),
      });
    };
    const stops = [
      this.#notes.subscribe((state) => {
        notes = state;
        update();
      }),
      this.#tags.subscribe((state) => {
        binding = state;
        update();
      }),
      followRows(this.#tags, (next) => {
        snapshot = next;
        update();
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }

  #read(items: DataSourceQueryItem[]): FilingTag[] {
    this.#icons.update(items);
    return readTags(items);
  }
}

export function readTags(items: DataSourceQueryItem[]): FilingTag[] {
  const rows = items.map(({ page, data }) => ({
    id: page.target.pageId,
    title: plainValue(data.getPropertyByKey('title')) ?? 'Untitled',
    color: plainValue(data.getPropertyByKey('colour')),
    icon: data.icon,
  }));
  return fromRows(rows, { id: 'id', title: 'title', color: 'color', icon: 'icon' }).map(
    ({ id, title, color, icon }) => ({
      id,
      title,
      ...(color && { color }),
      ...(icon && (!('url' in icon) || canFetch(icon.url)) && { icon }),
    }),
  );
}

/** Notion writes the same ID with and without hyphens. */
const bare = (id: string): string => id.replaceAll('-', '').toLowerCase();

/** `strangers`: there are tags, and notes with relations, but no relation leads to any of the tags. */
export function fileNotes(notes: Parameters<typeof file>[0], tags: FilingTag[]) {
  const ids = new Map(tags.map(({ id }) => [bare(id), id]));
  let related = 0;
  let found = 0;
  const filed = notes.map(({ book, tagIds }) => {
    const known = tagIds.flatMap((id) => ids.get(bare(id)) ?? []);
    related += tagIds.length;
    found += known.length;
    return { book, tagIds: known };
  });
  return {
    filing: file(filed, tags),
    strangers: tags.length > 0 && related > 0 && found === 0,
  };
}
