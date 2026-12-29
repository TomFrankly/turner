import { file, fromRows, type Filer, type FilingTag } from '@turner/library';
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
import { addRow, bare, hasColumn, NewRows, Refusal, refusalOf, words } from './new-rows.ts';
import { RowFiles } from './row-files.ts';
import { iconFiles, plainValue, relatedPages, UNTITLED } from './rows.ts';
import { canFetch } from './same-book.ts';

/** The pages of one data source as notes, filed by their relations to the pages of another. */
export class NotionCabinet implements LibrarySource {
  readonly #notes: NotionLibrary;
  readonly #tags: NotionDataSource;
  readonly #icons = new RowFiles(iconFiles);
  readonly #newTags = new NewRows();
  /** New titles that the answers to queries do not have yet, by the ID of the tag, with those they have. */
  readonly #renamed = new Map<string, { from: string; to: string }>();
  #known: FilingTag[] = [];
  #binding: DataSourceState = { status: 'success', type: 'loading' };
  #snapshot: DataSourceQuerySnapshot | undefined;
  readonly #refused = new Set<'createTag' | 'renameTag'>();
  #tell: () => void = () => {};
  readonly filer: Filer;

  constructor(notes: NotionDataSource, tags: NotionDataSource) {
    this.#notes = new NotionLibrary(notes, { fromBothEnds: true });
    this.#tags = tags;
    this.filer = filerOf({
      createNote: () => this.#notes.canAdd && ((note) => this.#notes.add(note)),
      createTag: () => this.#canChange('createTag') && ((tag) => this.#createTag(tag)),
      renameTag: () => this.#canChange('renameTag') && ((id, title) => this.#renameTag(id, title)),
    });
  }

  #canChange(what: 'createTag' | 'renameTag'): boolean {
    return (
      !this.#refused.has(what) &&
      hasColumn(this.#binding, 'title', 'title') &&
      problemOf(this.#binding, this.#snapshot) === undefined
    );
  }

  #withdraw(what: 'createTag' | 'renameTag', error: unknown): void {
    if (!(error instanceof Refusal) || !error.isFinal) return;
    this.#refused.add(what);
    this.#tell();
  }

  async #createTag({
    title,
    color,
  }: Parameters<NonNullable<Filer['createTag']>>[0]): Promise<FilingTag> {
    try {
      const values = {
        title: words('title', title.trim()),
        ...(color && { colour: words('rich_text', color) }),
      };
      const item = await addRow(this.#tags, this.#binding, values, 'The drawer');
      this.#newTags.add(item);
      this.#tell();
      return readTags([item])[0]!;
    } catch (error) {
      this.#withdraw('createTag', error);
      throw error;
    }
  }

  async #renameTag(id: string, title: string): Promise<void> {
    const to = title.trim();
    const properties = { title: words('title', to) };
    const result = await this.#tags.page(id).updateByKey({ properties });
    if (result.status === 'error') {
      const error = refusalOf(result.error, 'The new title');
      this.#withdraw('renameTag', error);
      throw error;
    }
    const from = this.#known.find((tag) => bare(tag.id) === bare(id))?.title;
    if (from !== undefined) this.#renamed.set(bare(id), { from, to: to || UNTITLED });
    this.#tell();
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
    const update = () => {
      if (notes.kind !== 'ready') return listener(notes);
      const problem = problemOf(this.#binding, this.#snapshot);
      if (problem?.kind === 'loading') return listener(problem);
      const tags = problem ? [] : this.#read(this.#newTags.with(this.#snapshot!.items));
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
    this.#tell = update;
    const stops = [
      this.#notes.subscribe((state) => {
        notes = state;
        update();
      }),
      this.#tags.subscribe((state) => {
        this.#binding = state;
        update();
      }),
      followRows(this.#tags, (next) => {
        this.#snapshot = next;
        update();
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }

  #read(items: DataSourceQueryItem[]): FilingTag[] {
    this.#icons.update(items);
    this.#known = readTags(items).map((tag) => {
      const renamed = this.#renamed.get(bare(tag.id));
      if (!renamed) return tag;
      // Whatever else it is called now has come from Notion.
      if (tag.title === renamed.from) return { ...tag, title: renamed.to };
      this.#renamed.delete(bare(tag.id));
      return tag;
    });
    return this.#known;
  }
}

/** A `Filer` that has only those methods that are possible at the time. */
function filerOf(possible: {
  [Name in keyof Filer]-?: () => NonNullable<Filer[Name]> | false;
}): Filer {
  const filer = {};
  for (const [name, method] of Object.entries(possible))
    Object.defineProperty(filer, name, { enumerable: true, get: () => method() || undefined });
  return filer;
}

export function readTags(items: DataSourceQueryItem[]): FilingTag[] {
  const rows = items.map(({ page, data }) => ({
    id: page.target.pageId,
    title: plainValue(data.getPropertyByKey('title')) ?? UNTITLED,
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
