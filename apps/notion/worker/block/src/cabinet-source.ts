import { file, fromRows, type Filer, type FilingTag } from '@turner/library';
import type {
  DataSourceQueryItem,
  DataSourceQuerySnapshot,
  DataSourceState,
  NotionDataSource,
} from '@notionhq/custom-blocks/data-sources';
import type { NotionPage } from '@notionhq/custom-blocks/pages';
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
import { TagChanges } from './tag-changes.ts';

/** The pages of one data source as notes, filed by their relations to the pages of another. */
export class NotionCabinet implements LibrarySource {
  readonly #notes: NotionLibrary;
  readonly #tags: NotionDataSource;
  readonly #icons = new RowFiles(iconFiles);
  readonly #newTags = new NewRows();
  readonly #changes = new TagChanges();
  /** As the query has them. */
  #known: FilingTag[] = [];
  #binding: DataSourceState = { status: 'success', type: 'loading' };
  #snapshot: DataSourceQuerySnapshot | undefined;
  readonly #refused = new Set<TagDeed>();
  #tell: () => void = () => {};
  readonly filer: Filer;

  constructor(notes: NotionDataSource, tags: NotionDataSource) {
    this.#notes = new NotionLibrary(notes, { fromBothEnds: true });
    this.#tags = tags;
    this.filer = filerOf({
      createNote: () => this.#notes.canAdd && ((note) => this.#notes.add(note)),
      createTag: () => this.#canChange('createTag') && ((tag) => this.#createTag(tag)),
      renameTag: () => this.#canChange('renameTag') && ((id, title) => this.#renameTag(id, title)),
      setTagIcon: () =>
        this.#canChange('setTagIcon') && ((id, emoji) => this.#setTagIcon(id, emoji)),
    });
  }

  #canChange(what: TagDeed): boolean {
    return (
      !this.#refused.has(what) &&
      (what === 'setTagIcon' || hasColumn(this.#binding, 'title', 'title')) &&
      problemOf(this.#binding, this.#snapshot) === undefined
    );
  }

  #withdraw(what: TagDeed, error: unknown): void {
    if (!(error instanceof Refusal) || !error.isFinal) return;
    this.#refused.add(what);
    this.#tell();
  }

  async #createTag({
    title,
    color,
    icon,
  }: Parameters<NonNullable<Filer['createTag']>>[0]): Promise<FilingTag> {
    try {
      const values = {
        title: words('title', title.trim()),
        ...(color && { colour: words('rich_text', color) }),
      };
      const item = await addRow(
        this.#tags,
        this.#binding,
        values,
        'The drawer',
        icon ? { type: 'emoji', emoji: icon } : null,
      );
      this.#newTags.add(item);
      this.#tell();
      return readTags([item])[0]!;
    } catch (error) {
      this.#withdraw('createTag', error);
      throw error;
    }
  }

  #renameTag(id: string, title: string): Promise<void> {
    const to = title.trim();
    const change = { properties: { title: words('title', to) } };
    return this.#changeTag('renameTag', id, change, { title: to || UNTITLED }, 'The new title');
  }

  #setTagIcon(id: string, emoji: string): Promise<void> {
    const change = { icon: { type: 'emoji' as const, emoji } };
    return this.#changeTag('setTagIcon', id, change, { icon: { emoji } }, 'The icon');
  }

  /**
   * @param look how the tag is to be shown until the answer to the query has it so
   * @param what is changed, as in "The new title"
   */
  async #changeTag(
    deed: TagDeed,
    id: string,
    change: Parameters<NotionPage['updateByKey']>[0],
    look: Partial<Pick<FilingTag, 'title' | 'icon'>>,
    what: string,
  ): Promise<void> {
    const result = await this.#tags.page(id).updateByKey(change);
    if (result.status === 'error') {
      const error = refusalOf(result.error, what);
      this.#withdraw(deed, error);
      throw error;
    }
    const tag = this.#known.find((tag) => bare(tag.id) === bare(id));
    if (tag) this.#changes.add(tag, look);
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
    this.#known = readTags(items);
    return this.#known.map((tag) => this.#changes.on(tag));
  }
}

type TagDeed = 'createTag' | 'renameTag' | 'setTagIcon';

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
