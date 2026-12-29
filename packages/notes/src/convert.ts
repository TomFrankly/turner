import type { Block, Inline, ListBlock, ListItem, TableBlock } from '@turner/core';
import { dateInWords } from './date.ts';
import { asBlock, canEdit, canEditCode } from './edit-text.ts';
import {
  inlinesOf,
  isTemporary,
  oneLine,
  passagesOf,
  safeLink,
  tidyUrl,
  withStyle,
  wordsOf,
  type Reading,
} from './inline.ts';
import {
  bareId,
  bodyOf,
  childrenOf,
  richText,
  type BlockBody,
  type NotionBlock,
  type NotionFile,
  type NotionRichText,
} from './notion.ts';
import type { DropReason, Labels, NoteOptions } from './options.ts';
import { canRebuild } from './rebuild.ts';
import { texToText } from './tex.ts';

/** The top level of a page: what may start a chapter, and what stands between. */
export type FlowItem =
  | { kind: 'block'; block: Block }
  | {
      kind: 'heading';
      /**
       * `heading` is one the author made and may start a chapter; `inner` stands inside a toggle or tab and may
       * not; `label` is the title of a toggle or tab itself; `page` is the title of a page within the page.
       */
      role: 'heading' | 'inner' | 'label' | 'page';
      /** 1 to 4, as the author chose. */
      level: number;
      /** Number of pages within the page around it. */
      pages: number;
      /** Number of toggles or tabs around it. */
      depth: number;
      /** Of the block it is from, if the book names those. */
      id?: string;
      editable?: true;
      inlines: Inline[];
    };

interface Place {
  /** Inside a list item, quotation or callout, where nothing can start a chapter. */
  nested: boolean;
  /** Number of toggles or tabs around this place. */
  depth: number;
  /** Number of pages within the page around this place. */
  pages: number;
  /** Synced blocks being copied, against loops. */
  copying: ReadonlySet<string>;
  /** Inside something that belongs to another page or that Notion made, which readers cannot change. */
  foreign?: boolean;
}

const TOP: Place = { nested: false, depth: 0, pages: 0, copying: new Set() };
const DEEPEST = 60;

/** Longer titles of toggles read as sentences, not as headings. */
const LABEL_LENGTH = 90;

const LISTS: Record<string, ListBlock['marker']> = {
  bulleted_list_item: 'bullet',
  numbered_list_item: 'number',
  to_do: 'todo',
};

const paragraph = (inlines: Inline[]): Block => ({ type: 'paragraph', inlines });

export interface ConverterOptions extends NoteOptions {
  language: string;
  labels: Labels;
}

export class Converter {
  readonly #options: ConverterOptions;
  readonly #reading: Reading;
  /** Original synced blocks in this tree, by id, for the copies that came without contents. */
  readonly #originals = new Map<string, NotionBlock>();
  #level = 0;

  constructor(options: ConverterOptions) {
    this.#options = options;
    const { language, labels, ownContentOnly } = options;
    this.#reading = {
      language,
      ...(ownContentOnly && { linkedPage: labels.linkedPage }),
      ...(options.editable && { atoms: true }),
    };
  }

  page(blocks: readonly NotionBlock[]): FlowItem[] {
    // Whoever assembled the tree may have put `null` where a request failed.
    const present = blocks.filter((block) => typeof block === 'object' && block !== null);
    this.#index(present);
    return this.#flow(present, TOP);
  }

  #index(blocks: readonly NotionBlock[], level = 0): void {
    if (level > DEEPEST) return;
    for (const block of blocks) {
      const children = childrenOf(block);
      if (block.type === 'synced_block' && block.id && children.length > 0) {
        this.#originals.set(bareId(block.id), block);
      }
      this.#index(children, level + 1);
    }
  }

  #drop(reason: DropReason, text: string, block?: NotionBlock): void {
    this.#options.onDrop?.(reason, text, block);
  }

  #text(items: unknown): Inline[] {
    return inlinesOf(richText(items), this.#reading);
  }

  #paragraphs(items: unknown): Block[] {
    return passagesOf(richText(items), this.#reading);
  }

  #idOf(block: NotionBlock, place: Place): { id?: string } {
    return this.#options.editable && block.id && !place.foreign ? { id: block.id } : {};
  }

  #isCommented = (id: string): boolean => this.#options.isCommented?.(id) ?? false;

  /** Whether readers can change something that is written with all the rest of the block. */
  #canWrite(block: NotionBlock, place: Place): boolean {
    const { id } = this.#idOf(block, place);
    return id !== undefined && !this.#isCommented(id);
  }

  #captionOf(block: NotionBlock, place: Place): { caption?: Inline[]; captionEditable?: true } {
    const { caption: items } = bodyOf(block);
    const caption = this.#text(items);
    const isEditable =
      this.#canWrite(block, place) && canEdit(asBlock(items), caption, this.#reading);
    return {
      ...(caption.length > 0 && { caption }),
      ...(isEditable && { captionEditable: true }),
    };
  }

  /** Names the block that its own text is from, and says whether that can be changed. */
  #named(own: Block[], block: NotionBlock, place: Place): Block[] {
    const { id } = this.#idOf(block, place);
    const last = own.at(-1);
    if (!id || !last) return own;
    if (own.length > 1 || last.type !== 'paragraph') last.id = id;
    else
      Object.assign(
        last,
        { id },
        canEdit(block, last.inlines, this.#reading) && { editable: true },
      );
    return own;
  }

  #flow(blocks: readonly NotionBlock[], place: Place): FlowItem[] {
    if (this.#level > DEEPEST) {
      this.#drop('malformed', `${blocks.length} blocks nested too deeply`, blocks[0]);
      return [];
    }
    this.#level++;
    const out: FlowItem[] = [];
    for (let i = 0; i < blocks.length;) {
      const block = blocks[i]!;
      const marker = LISTS[block.type ?? ''];
      if (marker && !isTrashed(block)) {
        const run = [block];
        while (i + run.length < blocks.length) {
          const next = blocks[i + run.length]!;
          const restarts = bodyOf(next).list_start_index !== undefined;
          if (next.type !== block.type || isTrashed(next) || restarts) break;
          run.push(next);
        }
        const list = this.#list(run, marker, place);
        if (list) out.push({ kind: 'block', block: list });
        i += run.length;
      } else {
        out.push(...this.#solid(this.#block(block, place), block, place));
        i++;
      }
    }
    this.#level--;
    return out;
  }

  /** Names the block that a picture, table or the like is from, so that text can be put after it. */
  #solid(items: FlowItem[], block: NotionBlock, place: Place): FlowItem[] {
    const [item] = items;
    if (
      (items.length === 1 && item?.kind === 'block' && !childrenOf(block).length) ||
      block.type === 'table'
    )
      for (const found of items)
        if (found.kind === 'block' && found.block.id === undefined && found.block.type !== 'list')
          Object.assign(found.block, this.#idOf(block, place));
    return items;
  }

  /** Blocks inside another block, where headings are only headings. */
  #nested(blocks: readonly NotionBlock[], place: Place): Block[] {
    return this.#flow(blocks, { ...place, nested: true }).map((item) => {
      if (item.kind === 'block') return item.block;
      if (item.role === 'label')
        return { ...(item.id && { id: item.id }), ...paragraph(withStyle(item.inlines, 'bold')) };
      const { id, editable } = item;
      return {
        type: 'heading',
        level: clampLevel(item.level),
        ...(id && { id }),
        ...(editable && { editable }),
        inlines: item.inlines,
      };
    });
  }

  #children(block: NotionBlock): readonly NotionBlock[] {
    const children = childrenOf(block);
    if (children.length === 0 && block.has_children) {
      this.#drop('not-loaded', `contents of ${block.type ?? 'a block'}`, block);
    }
    return children;
  }

  /** The text of a block that is around others. What is not all of the text does not have the block's name. */
  #own(block: NotionBlock, place: Place): { blocks: Block[]; attribution: Block | null } {
    const blocks = this.#paragraphs(bodyOf(block).rich_text);
    const attribution =
      block.type === 'quote' && blocks.length > 0 ? splitAttribution(blocks) : null;
    if (blocks.length === 1 && !attribution) this.#named(blocks, block, place);
    return { blocks, attribution };
  }

  #list(
    blocks: readonly NotionBlock[],
    marker: ListBlock['marker'],
    place: Place,
  ): ListBlock | null {
    const items = blocks.flatMap((block): ListItem[] => {
      const body = bodyOf(block);
      const contents = [
        ...this.#own(block, place).blocks,
        ...this.#nested(this.#children(block), place),
      ];
      // An empty numbered item still counts.
      if (contents.length === 0 && marker !== 'number') return [];
      return [
        {
          ...this.#idOf(block, place),
          blocks: contents,
          ...(marker === 'todo' && { checked: body.checked === true }),
          ...(this.#idOf(block, place).id &&
            canRebuild(block, this.#isCommented) && { movable: true as const }),
        },
      ];
    });
    if (items.every((item) => item.blocks.length === 0)) return null;
    const start = bodyOf(blocks[0]!).list_start_index;
    return { type: 'list', marker, ...(start !== undefined && start !== 1 && { start }), items };
  }

  /** A title with contents: a heading where there is room for one, otherwise a line in bold. */
  #titled(
    title: Inline[],
    contents: readonly NotionBlock[],
    place: Place,
    named: { id?: string } = {},
  ): FlowItem[] {
    const inner = this.#flow(contents, { ...place, depth: place.depth + 1 });
    if (title.length === 0) return inner;
    if (inner.length === 0) return [{ kind: 'block', block: { ...named, ...paragraph(title) } }];
    const text = oneLine(title);
    if (text.length > LABEL_LENGTH) {
      const block = { ...named, ...paragraph(withStyle(title, 'bold')) };
      return [{ kind: 'block', block }, ...inner];
    }
    return [
      {
        kind: 'heading',
        role: 'label',
        level: 4,
        pages: place.pages,
        depth: place.depth,
        ...named,
        inlines: title,
      },
      ...inner,
    ];
  }

  #block(block: NotionBlock, place: Place): FlowItem[] {
    const type = block.type ?? '';
    const body = bodyOf(block);
    if (isTrashed(block)) {
      this.#drop('trashed', this.#words(block), block);
      return [];
    }
    if (this.#options.ownContentOnly && !isOwnContent(block)) {
      // Not even its words are reported, as reports may be read by others too.
      this.#drop('private', type, block);
      return [];
    }
    const single = (value: Block): FlowItem[] => [{ kind: 'block', block: value }];
    const plain = (blocks: Block[]): FlowItem[] =>
      blocks.map((value) => ({ kind: 'block', block: value }));
    const line = (inlines: Inline[]): FlowItem[] =>
      inlines.length > 0 ? single(paragraph(inlines)) : [];

    switch (type) {
      case 'paragraph':
        return [
          ...plain(this.#named(this.#paragraphs(body.rich_text), block, place)),
          ...this.#flow(this.#children(block), place),
        ];

      case 'heading_1':
      case 'heading_2':
      case 'heading_3':
      case 'heading_4': {
        const inlines = this.#text(body.rich_text);
        const contents = this.#flow(this.#children(block), place);
        if (inlines.length === 0) return contents;
        const role = place.depth > 0 || place.nested ? 'inner' : 'heading';
        const level = Number(type.at(-1));
        return [
          {
            kind: 'heading',
            role,
            level,
            pages: place.pages,
            depth: place.depth,
            ...this.#idOf(block, place),
            ...(this.#idOf(block, place).id &&
              canEdit(block, inlines, this.#reading) && { editable: true as const }),
            inlines,
          },
          ...contents,
        ];
      }

      case 'quote': {
        const { blocks: own, attribution } = this.#own(block, place);
        const blocks = [...own, ...this.#nested(this.#children(block), place)];
        if (attribution) blocks.push(attribution);
        return blocks.length > 0
          ? single({ type: 'quote', ...this.#idOf(block, place), blocks })
          : [];
      }

      case 'callout': {
        const blocks = [
          ...this.#own(block, place).blocks,
          ...this.#nested(this.#children(block), place),
        ];
        const icon = body.icon?.emoji;
        if (blocks.length === 0) return [];
        return single({
          type: 'callout',
          ...this.#idOf(block, place),
          blocks,
          ...(typeof icon === 'string' && { icon }),
        });
      }

      case 'toggle':
        return this.#titled(
          this.#text(body.rich_text),
          this.#children(block),
          place,
          this.#idOf(block, place),
        );

      case 'tab':
        return this.#children(block).flatMap((tab) =>
          this.#titled(this.#text(bodyOf(tab).rich_text), this.#children(tab), place),
        );

      case 'column_list':
      case 'column':
        return this.#flow(this.#children(block), place);

      case 'synced_block':
        return this.#synced(block, body, place);

      case 'code': {
        const text = richText(body.rich_text)
          .map((item) => wordsOf(item, this.#reading))
          .join('')
          .replace(/\r\n?/g, '\n');
        const caption = this.#text(body.caption);
        if (text.trim() === '') return line(caption);
        const language = body.language;
        const isEditable = this.#canWrite(block, place) && canEditCode(richText(body.rich_text));
        return single({
          type: 'code',
          text,
          ...(language && !/^(plain ?text|txt|text)$/i.test(language) && { language }),
          ...(isEditable && { editable: true }),
          ...this.#captionOf(block, place),
        });
      }

      case 'equation': {
        const tex = (body.expression ?? '').trim();
        return tex ? single({ type: 'equation', tex, text: texToText(tex) }) : [];
      }

      case 'table':
        return this.#table(block, body, place);

      case 'divider':
        return single({ type: 'divider' });

      case 'image':
        return this.#image(block, body, place);

      case 'video':
      case 'audio':
      case 'file':
      case 'pdf':
        return this.#file(block, type);

      case 'bookmark':
      case 'embed':
      case 'link_preview':
      case 'link_to_page':
        return this.#link(block, body, type);

      case 'child_page': {
        const title = this.#text([{ plain_text: stringOf(body.title) }]);
        const name = title.length > 0 ? title : [{ text: this.#options.labels.untitled }];
        const contents = childrenOf(block);
        if (contents.length === 0 || place.nested) {
          if (block.has_children && contents.length === 0) {
            this.#drop('not-loaded', oneLine(name), block);
          }
          const reference = this.#reference('page', name, body.url);
          return [...reference, ...this.#flow(contents, { ...place, foreign: true })];
        }
        return [
          {
            kind: 'heading',
            role: 'page',
            level: 1,
            pages: place.pages,
            depth: place.depth,
            inlines: name,
          },
          ...this.#flow(contents, { ...place, pages: place.pages + 1, foreign: true }),
        ];
      }

      case 'child_database': {
        const title = stringOf(body.title) || this.#options.labels.untitled;
        this.#drop('unsupported', `contents of the database ${title}`, block);
        return this.#reference('database', [{ text: title }], body.url);
      }

      case 'meeting_notes':
      case 'transcription':
        return this.#meeting(block, body, place);

      case 'breadcrumb':
      case 'table_of_contents':
        this.#drop('navigation', type, block);
        return [];

      case 'template':
        this.#drop('template', this.#words(block), block);
        return [];

      case 'unsupported':
        this.#drop('unsupported', body.block_type ?? 'unknown', block);
        return [];

      default:
        return this.#unknown(block, body, type, place);
    }
  }

  #synced(block: NotionBlock, body: BlockBody, place: Place): FlowItem[] {
    const own = childrenOf(block);
    if (own.length > 0)
      return this.#flow(own, body.synced_from === null ? place : { ...place, foreign: true });
    const source = bareId(body.synced_from?.block_id);
    const original = this.#originals.get(source);
    if (!original || place.copying.has(source)) {
      if (block.has_children || body.synced_from) {
        this.#drop('not-loaded', 'contents of synced_block', block);
      }
      return [];
    }
    const copying = new Set([...place.copying, source]);
    return this.#flow(childrenOf(original), { ...place, copying, foreign: true });
  }

  #table(block: NotionBlock, body: BlockBody, place: Place): FlowItem[] {
    const rows: Inline[][][] = [];
    const rowSources: NonNullable<TableBlock['rowSources']> = [];
    // Cells that others cover are given as empty.
    const isWritable = this.#canWrite(block, place) && !body.merged_cells?.length;
    for (const row of this.#children(block)) {
      if (isTrashed(row)) this.#drop('trashed', this.#words(row), row);
      else if (row.type === 'table_row') {
        const cells = bodyOf(row).cells;
        const words = Array.isArray(cells) ? cells.map((cell) => this.#text(cell)) : [];
        rows.push(words);
        const isEditable =
          this.#canWrite(row, place) &&
          words.every((cell, i) => canEdit(asBlock(cells![i]), cell, this.#reading));
        rowSources.push({ id: row.id ?? '', ...(isEditable && { editable: true }) });
      } else this.#drop('malformed', this.#words(row), row);
    }
    if (rows.every((row) => row.every((cell) => cell.length === 0))) return [];
    const caption = this.#text(body.caption);
    return [
      {
        kind: 'block',
        block: {
          type: 'table',
          rows,
          ...(body.has_column_header && { headerRow: true }),
          ...(body.has_row_header && { headerColumn: true }),
          ...(isWritable && rowSources.every(({ id }) => id) && { rowSources }),
          ...(caption.length > 0 && { caption }),
        },
      },
    ];
  }

  #image(block: NotionBlock, body: BlockBody, place: Place): FlowItem[] {
    const url = urlOf(body as NotionFile);
    const caption = this.#text(body.caption);
    const alt = body.alt ?? '';
    if (!url) {
      this.#drop('not-loaded', oneLine(caption) || alt || 'an image without an address', block);
      const words = caption.length > 0 ? caption : alt ? [{ text: alt }] : [];
      return words.length > 0 ? this.#reference('image', words) : [];
    }
    const { imageSource } = this.#options;
    const source = imageSource ? imageSource(url, block) : url;
    if (source === null) {
      this.#drop('image', oneLine(caption) || alt, block);
      return caption.length > 0 ? this.#reference('image', caption) : [];
    }
    return [
      {
        kind: 'block',
        block: {
          type: 'image',
          ...(typeof source === 'string' ? { src: source } : source),
          ...(alt && { alt }),
          ...this.#captionOf(block, place),
          ...(this.#idOf(block, place).id && { removable: pictureKey(body as NotionFile) }),
        },
      },
    ];
  }

  #file(block: NotionBlock, kind: 'video' | 'audio' | 'file' | 'pdf'): FlowItem[] {
    const file = bodyOf(block) as NotionFile;
    const url = urlOf(file);
    const caption = this.#text(file.caption);
    const name = file.name?.trim() || (url ? nameInUrl(url) : '');
    const words = caption.length > 0 ? caption : name ? [{ text: name }] : [];
    if (words.length === 0 && !url) {
      this.#drop('not-loaded', `${kind} without a name or address`, block);
      return [];
    }
    // The address of an uploaded file is good for an hour only, and for anyone.
    return this.#reference(kind, words, file.file ? undefined : url);
  }

  #link(block: NotionBlock, body: BlockBody, type: string): FlowItem[] {
    const words = this.#text(body.caption);
    if (!body.url) {
      if (type === 'link_to_page') this.#drop('not-loaded', 'title of a linked page', block);
      else if (words.length === 0) this.#drop('malformed', `${type} without an address`, block);
      return words.length > 0 ? this.#reference(null, words) : [];
    }
    return this.#reference(null, words, body.url);
  }

  /** One line for what a printed page cannot hold: "Video: The harbour in winter (example.com)". */
  #reference(kind: keyof Labels | null, words: readonly Inline[], url?: string): FlowItem[] {
    const { labels } = this.#options;
    const link = safeLink(url);
    const out: Inline[] = [];
    if (kind) out.push({ text: `${labels[kind]}: ` });
    if (words.length > 0) {
      out.push(...words.map((run) => (link && !run.link ? { ...run, link } : run)));
      const isInternal = kind === 'page' || kind === 'database';
      if (link && !isInternal) {
        const host = /^https?:/i.test(link) ? tidyUrl(new URL(link).origin) : '';
        if (host && !oneLine(words).includes(host)) out.push({ text: ` (${host})` });
      }
    } else if (link) out.push({ text: tidyUrl(link), link });
    else if (url && !isTemporary(url)) out.push({ text: tidyUrl(url) });
    else out.push({ text: labels.untitled });
    return [{ kind: 'block', block: paragraph(out) }];
  }

  #meeting(block: NotionBlock, body: BlockBody, around: Place): FlowItem[] {
    const place = { ...around, foreign: true };
    const { labels, language } = this.#options;
    const record = body as {
      title?: readonly NotionRichText[];
      children?: Record<string, unknown>;
      calendar_event?: { start_time?: string; end_time?: string };
    };
    const { ownContentOnly } = this.#options;
    // The name and time of the event come from a calendar, which the readers of the page may not share.
    const title = ownContentOnly ? [] : this.#text(record.title);
    const out: FlowItem[] = [];
    if (title.length > 0) {
      out.push({
        kind: 'heading',
        role: 'label',
        level: 4,
        pages: place.pages,
        depth: place.depth,
        inlines: title,
      });
    }
    const start = record.calendar_event?.start_time;
    if (start && !ownContentOnly) {
      const text = dateInWords({ start: start.slice(0, 10) }, language);
      out.push({ kind: 'block', block: paragraph([{ text }]) });
    }
    const parts = record.children ?? {};
    const partOf = (child: NotionBlock): 'summary' | 'notes' | 'transcript' | null => {
      for (const part of ['summary', 'notes', 'transcript'] as const) {
        const id = parts[`${part}_block_id`];
        if (typeof id === 'string' && id && bareId(id) === bareId(child.id)) return part;
      }
      return null;
    };
    const inner = { ...place, depth: place.depth + 1 };
    for (const child of this.#children(block)) {
      const part = partOf(child);
      if (part === 'transcript' && !this.#options.transcripts) {
        this.#drop('transcript', this.#words(child), child);
        continue;
      }
      // A part is a container of a kind the API does not name; only its contents matter.
      const contents = part && childrenOf(child).length > 0 ? childrenOf(child) : [child];
      const own = part && contents[0] !== child ? this.#paragraphs(bodyOf(child).rich_text) : [];
      const items = [
        ...own.map((value): FlowItem => ({ kind: 'block', block: value })),
        ...this.#flow(contents, { ...inner, depth: inner.depth + (part ? 1 : 0) }),
      ];
      if (items.length === 0) continue;
      if (part) {
        const inlines = [{ text: labels[part] }];
        out.push({
          kind: 'heading',
          role: 'label',
          level: 4,
          pages: place.pages,
          depth: inner.depth,
          inlines,
        });
      }
      out.push(...items);
    }
    return out;
  }

  /** Keeps whatever has the shape of text. */
  #unknown(block: NotionBlock, body: BlockBody, type: string, place: Place): FlowItem[] {
    // What it says may come from elsewhere; that cannot be known of a type that is not.
    if (this.#options.ownContentOnly) {
      this.#drop('unsupported', type, block);
      return this.#flow(this.#children(block), place);
    }
    const own: Block[] = this.#paragraphs(body.rich_text);
    if (own.length === 0 && body.title) {
      const title = Array.isArray(body.title)
        ? this.#text(body.title)
        : this.#text([{ plain_text: stringOf(body.title) }]);
      if (title.length > 0) own.push(paragraph(title));
    }
    if (body.caption) own.push(...this.#paragraphs(body.caption));
    const items: FlowItem[] = [
      ...own.map((value): FlowItem => ({ kind: 'block', block: value })),
      ...this.#flow(this.#children(block), place),
    ];
    const isCustom = /^custom_/.test(type);
    this.#drop(
      isCustom || items.length === 0 ? 'unsupported' : 'unrecognised',
      type || 'a block without a type',
      block,
    );
    return items;
  }

  /** The words of a block that is left out, for the report. */
  #words(block: NotionBlock, level = 0): string {
    if (level > DEEPEST) return '';
    const body = bodyOf(block);
    const cells = Array.isArray(body.cells) ? body.cells.flat() : [];
    const own = [...richText(body.rich_text), ...richText(body.caption), ...richText(cells)]
      .map((item) => wordsOf(item, this.#reading))
      .join('');
    const inner = childrenOf(block).map((child) => this.#words(child, level + 1));
    const words = [own || stringOf(body.title), ...inner].filter((text) => text !== '').join('\n');
    return words || (level === 0 ? (block.type ?? 'a block') : '');
  }
}

export const clampLevel = (level: number): 1 | 2 | 3 =>
  Math.min(3, Math.max(1, level)) as 1 | 2 | 3;

/**
 * Whether everyone who can read the page can read what is in this block. Pages and databases within a page can have
 * permissions of their own, and a synced copy shows part of another page.
 */
export function isOwnContent(block: NotionBlock): boolean {
  switch (block.type) {
    case 'child_page':
    case 'child_database':
    case 'link_to_page':
      return false;
    case 'synced_block':
      return bodyOf(block).synced_from === null;
    default:
      return true;
  }
}

const isTrashed = (block: NotionBlock): boolean =>
  block.in_trash === true || block.archived === true;

const stringOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Tells one picture from another. An address that Notion signs is another each time, but for the path. */
export function pictureKey(picture: NotionFile): string {
  const url = urlOf(picture) ?? '';
  const text = picture.file ? url.replace(/[?#].*$/s, '') : url;
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  return [a, b].map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('');
}

export function urlOf(file: NotionFile): string | undefined {
  return file.external?.url ?? file.file?.url;
}

/** "report.pdf" in "https://example.com/files/report.pdf"; nothing if the last part is not a file. */
function nameInUrl(url: string): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '');
    return /\.\w{2,5}$/.test(last) ? last : '';
  } catch {
    return '';
  }
}

/** Takes a last line like "— Shakespeare" from a quotation, as its attribution. */
function splitAttribution(own: Block[]): Block | null {
  const last = own.at(-1)!;
  if (last.type !== 'paragraph') return null;
  let from = last.inlines.length;
  while (from > 0 && !last.inlines[from - 1]!.break) from--;
  // It must be a line of its own, below the words it belongs to.
  if (from === 0 && own.length === 1) return null;
  const line = last.inlines.slice(from);
  const text = oneLine(line);
  if (!/^[—–―-]\s*\p{Lu}/u.test(text) || text.length > 80) return null;
  const [first, ...rest] = line as [Inline, ...Inline[]];
  const before = last.inlines.slice(0, from);
  const end = before.at(-1);
  if (end) delete end.break;
  if (before.length > 0) last.inlines = before;
  else own.pop();
  return {
    type: 'attribution',
    inlines: [{ ...first, text: first.text.replace(/^[—–―-]\s*/, '') }, ...rest],
  };
}
