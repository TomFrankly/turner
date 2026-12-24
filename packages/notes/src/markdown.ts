import type { BookMeta } from '@turner/core';
import type { List, Nodes, Parents, PhrasingContent, RootContent } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { looksEnhanced, modernise } from './enhanced.ts';
import { isTemporary, tidyUrl } from './inline.ts';
import type { BlockBody, NotionAnnotations, NotionBlock, NotionRichText } from './notion.ts';
import type { DropListener } from './options.ts';
import { languageTag, type PageDetails } from './properties.ts';
import { Extractor, FenceTracker, parseAttributes, STAND_IN, type Tag } from './tags.ts';

export interface MarkdownOptions {
  onDrop?: DropListener;
  /**
   * `enhanced` is Notion's older dialect (`markdown_version` v1), where each line is a block of its own. `auto`
   * recognises it by its mark-up, which a page of plain paragraphs does not have; say so if you know.
   */
  dialect?: 'auto' | 'notion' | 'enhanced';
}

/** Markdown as the block tree that Notion's API would return for it. */
export function markdownToBlocks(markdown: string, options: MarkdownOptions = {}): NotionBlock[] {
  return markdownDocument(markdown, options).blocks;
}

export function markdownDocument(
  markdown: string,
  options: MarkdownOptions,
): { blocks: NotionBlock[]; meta: Partial<BookMeta> } {
  const front = frontMatter(normal(markdown));
  let source = front.rest;
  const dialect = options.dialect ?? 'auto';
  if (dialect === 'enhanced' || (dialect === 'auto' && looksEnhanced(source))) {
    source = modernise(source);
  }
  const { title, subtitle, author, language, date } = front.details;
  const year = Number(date?.slice(0, 4));
  const meta = {
    ...(title && { title }),
    ...(subtitle && { subtitle }),
    ...(author && { author }),
    ...(language && { language }),
    ...(year > 0 && { year }),
  };
  return { blocks: new Reader(source, options.onDrop).read(source), meta };
}

/** What a file says about itself in the `key: value` lines between two rules at its head. */
export function readFrontMatter(markdown: string): PageDetails {
  return frontMatter(normal(markdown)).details;
}

const normal = (markdown: string): string =>
  markdown.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');

/** Anything that is not a block of such lines is left in the text. */
function frontMatter(source: string): { details: PageDetails; rest: string } {
  const m = /^---\n((?:[\w -]+:.*\n|[ \t]+.*\n|\n|#.*\n)*?)---[ \t]*(?:\n|$)/.exec(source);
  if (!m || m[1]!.trim() === '') return { details: { dated: false }, rest: source };
  const values = new Map<string, string>();
  for (const line of m[1]!.split('\n')) {
    const pair = /^([\w -]+):\s*(.*?)\s*$/.exec(line);
    if (!pair) continue;
    values.set(
      pair[1]!.toLowerCase().trim(),
      pair[2]!.replace(/^(["'])(.*)\1$/, '$2').replace(/^\[(.*)\]$/, '$1'),
    );
  }
  const of = (...keys: string[]) => keys.map((key) => values.get(key)).find(Boolean);
  const [title, subtitle, icon, url] = [of('title'), of('subtitle'), of('icon'), of('url')];
  const author = of('author', 'authors');
  const category = of('category', 'type');
  const cover = of('cover');
  const date = /^\d{4}(?:-\d\d(?:-\d\d)?)?(?=\D|$)/.exec(of('date') ?? '')?.[0];
  const language = languageTag(of('language', 'lang') ?? '');
  const details: PageDetails = {
    ...(title && { title }),
    ...(subtitle && { subtitle }),
    ...(author && { author }),
    ...(language && { language }),
    ...(category && { category }),
    ...(date && { date }),
    dated: date !== undefined,
    ...(cover && { cover: { url: cover, temporary: isTemporary(cover) } }),
    ...(icon && { icon }),
    ...(url && { url }),
  };
  return { details, rest: source.slice(m[0].length) };
}

type Style = { annotations: NotionAnnotations; href?: string };

const STYLE_TAGS: Record<string, NotionAnnotations> = {
  b: { bold: true },
  strong: { bold: true },
  i: { italic: true },
  em: { italic: true },
  cite: { italic: true },
  s: { strikethrough: true },
  del: { strikethrough: true },
  strike: { strikethrough: true },
  u: { underline: true },
  ins: { underline: true },
  code: { code: true },
  kbd: { code: true },
  mark: { color: 'yellow_background' },
  sup: { superscript: true },
};
/** Known to browsers and of no consequence here. Other tags are text, as they are to Notion. */
const IDLE_TAGS = new Set(
  'sub small big font abbr q samp var time wbr picture source p div center section article nav header footer main aside figure figcaption dl dt dd table thead tbody tr td th ul ol li h1 h2 h3 h4 h5 h6 blockquote hr button input label form iframe object script style svg path g details summary'.split(
    ' ',
  ),
);

const TAG = /^<(\/)?([a-z][\w-]*)([\s\S]*?)(\/)?>$/i;

const plainRun = (text: string, style: Style = { annotations: {} }): NotionRichText => ({
  type: 'text',
  plain_text: text,
  annotations: style.annotations,
  ...(style.href && { href: style.href }),
});

const textOf = (items: readonly NotionRichText[]): string =>
  items.map((item) => item.plain_text ?? '').join('');

function block(type: string, body: BlockBody = {}, children: NotionBlock[] = []): NotionBlock {
  return { type, [type]: body, ...(children.length > 0 && { children }) } as NotionBlock;
}

/** Marks a line that begins with a tag as prose; CommonMark would take the whole of it for HTML. */
const PROSE = '\ue002';

class Reader {
  readonly #extractor: Extractor;
  readonly #onDrop: DropListener;
  /** Link definitions, which may stand in another part of the text than the links that use them. */
  readonly #definitions: string;
  readonly #targets = new Map<string, string>();
  readonly #footnotes: NotionBlock[] = [];
  #quoteDepth = 0;

  constructor(source: string, onDrop: DropListener = () => {}) {
    this.#onDrop = onDrop;
    this.#extractor = new Extractor((text) => onDrop('malformed', text));
    const fences = new FenceTracker();
    this.#definitions = source
      .split('\n')
      .filter((line) => !fences.take(line) && /^ {0,3}\[[^\]^][^\]]*\]:\s*\S/.test(line))
      .join('\n');
  }

  read(source: string): NotionBlock[] {
    const blocks = this.#parse(source);
    if (this.#footnotes.length > 0) blocks.push(block('divider'), ...this.#footnotes);
    return blocks;
  }

  #parse(source: string): NotionBlock[] {
    if (source.trim() === '') return [];
    const text = `${this.#extractor.extract(source)}\n\n${this.#definitions}`;
    return this.#blocks(this.#tree(text));
  }

  #tree(text: string): RootContent[] {
    const root = fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
    const visit = (node: Nodes): void => {
      if (node.type === 'definition') this.#targets.set(node.identifier, node.url);
      if ('children' in node) (node as Parents).children.forEach(visit);
    };
    visit(root);
    return root.children;
  }

  #blocks(nodes: readonly RootContent[]): NotionBlock[] {
    return nodes.flatMap((node) => this.#block(node));
  }

  #block(node: RootContent): NotionBlock[] {
    switch (node.type) {
      case 'paragraph':
        return this.#paragraph(node.children);
      case 'heading': {
        const level = Math.min(4, node.depth);
        return this.#split(node.children, `heading_${level}`);
      }
      case 'blockquote':
        return this.#quote(node.children);
      case 'list':
        return this.#list(node);
      case 'code':
        return [block('code', { rich_text: [plainRun(node.value)], language: node.lang ?? '' })];
      case 'thematicBreak':
        return [block('divider')];
      case 'table': {
        const rows = node.children.map((row) =>
          block('table_row', {
            cells: row.children.map((cell) => this.#inlines(cell.children)),
          }),
        );
        return [block('table', { has_column_header: true }, rows)];
      }
      case 'html':
        return this.#html(node.value);
      case 'footnoteDefinition': {
        const [first, ...rest] = this.#blocks(node.children);
        const words = first?.type === 'paragraph' ? (textsOf(first) ?? []) : [];
        const mark = plainRun(node.label ?? node.identifier, {
          annotations: { superscript: true },
        });
        const others = first && first.type !== 'paragraph' ? [first, ...rest] : rest;
        this.#footnotes.push(
          block('paragraph', { rich_text: [mark, plainRun(' '), ...words] }, others),
        );
        return [];
      }
      case 'definition':
      case 'yaml':
        return [];
      default:
        // Anything else is phrasing content that has strayed to the top.
        return this.#paragraph([node as PhrasingContent]);
    }
  }

  #paragraph(nodes: readonly PhrasingContent[]): NotionBlock[] {
    const only = nodes.length === 1 && nodes[0]!.type === 'text' ? nodes[0]!.value : '';
    const m = new RegExp(`^${STAND_IN.source}$`).exec(only.trim());
    const kept = m && this.#extractor.kept[Number(m[1])];
    if (kept?.type === 'element') return this.#element(kept.tag, kept.body);
    if (kept?.type === 'math' && kept.display) return [block('equation', { expression: kept.tex })];
    return this.#split(nodes, 'paragraph');
  }

  /** Text with the images taken out of it, since a block of text cannot hold them. */
  #split(nodes: readonly PhrasingContent[], type: string): NotionBlock[] {
    const images: NotionBlock[] = [];
    const words = this.#inlines(nodes, images);
    const own =
      textOf(words).trim() === '' && !words.some((w) => w.equation)
        ? []
        : [block(type, { rich_text: words })];
    return [...own, ...images];
  }

  #quote(nodes: readonly RootContent[]): NotionBlock[] {
    this.#quoteDepth++;
    const blocks = this.#blocks(nodes);
    this.#quoteDepth--;
    const alert = /^\[!(\w+)\][ \t]*\n?/.exec(textOf(textsOf(blocks[0]) ?? []));
    if (!alert) return [titled('quote', blocks)];
    // GitHub's alerts: a quotation that opens with "[!NOTE]".
    const [first, ...rest] = blocks;
    const words = dropLead(textsOf(first) ?? [], alert[0].length);
    const name = alert[1]![0]!.toUpperCase() + alert[1]!.slice(1).toLowerCase();
    const title = plainRun(name, { annotations: { bold: true } });
    const body = textOf(words).trim() ? [block('paragraph', { rich_text: words })] : [];
    return [block('callout', { rich_text: [title] }, [...body, ...rest])];
  }

  #list(list: List): NotionBlock[] {
    return list.children.map((item, i) => {
      const contents = this.#blocks(item.children);
      if (typeof item.checked === 'boolean') {
        return titled('to_do', contents, { checked: item.checked });
      }
      if (!list.ordered) return titled('bulleted_list_item', contents);
      const start = i === 0 ? { list_start_index: list.start ?? 1 } : {};
      return titled('numbered_list_item', contents, start);
    });
  }

  #html(value: string): NotionBlock[] {
    const visible = value.replace(/<!--[\s\S]*?(?:-->|$)/g, (comment) => {
      this.#onDrop('unsupported', comment);
      return '';
    });
    if (visible.trim() === '') return [];
    const lines = visible.trim().replace(/\n[ \t]*(?=\n)/g, '');
    return this.#blocks(this.#tree(PROSE + lines));
  }

  #inlines(nodes: readonly PhrasingContent[], images: NotionBlock[] = []): NotionRichText[] {
    const out: NotionRichText[] = [];
    this.#phrases(nodes, { annotations: {} }, out, images);
    return out;
  }

  #phrases(
    nodes: readonly PhrasingContent[],
    outer: Style,
    out: NotionRichText[],
    images: NotionBlock[],
  ): void {
    /** Tags that are open, innermost last. */
    const open: { name: string; style: Style }[] = [];
    /** Collects the label of a mention, which decides whether it needs another. */
    let mention: { from: number; url: string } | null = null;
    const current = (): Style => open.at(-1)?.style ?? outer;
    const add = (extra: NotionAnnotations, href?: string): Style => ({
      annotations: { ...current().annotations, ...extra },
      ...((href ?? current().href) && { href: href ?? current().href }),
    });

    for (const node of nodes) {
      switch (node.type) {
        case 'text':
          this.#text(node.value, current(), out);
          break;
        case 'inlineCode':
          out.push(plainRun(this.#extractor.restore(node.value), add({ code: true })));
          break;
        case 'break':
          out.push(plainRun('\n', current()));
          break;
        case 'emphasis':
          this.#phrases(node.children, add({ italic: true }), out, images);
          break;
        case 'strong':
          this.#phrases(node.children, add({ bold: true }), out, images);
          break;
        case 'delete':
          this.#phrases(node.children, add({ strikethrough: true }), out, images);
          break;
        case 'link':
          this.#phrases(node.children, add({}, this.#extractor.restore(node.url)), out, images);
          break;
        case 'linkReference':
          this.#phrases(node.children, add({}, this.#targets.get(node.identifier)), out, images);
          break;
        case 'image':
          images.push(this.#picture(this.#extractor.restore(node.url), node.alt, node.title));
          break;
        case 'imageReference':
          images.push(this.#picture(this.#targets.get(node.identifier) ?? '', node.alt));
          break;
        case 'footnoteReference':
          out.push(plainRun(node.label ?? node.identifier, add({ superscript: true })));
          break;
        case 'html': {
          if (node.value.startsWith('<!--')) {
            this.#onDrop('unsupported', node.value);
            break;
          }
          const m = TAG.exec(node.value);
          if (!m) {
            out.push(plainRun(node.value, current()));
            break;
          }
          const [, closes, tagName, rest, isEmpty] = m;
          const name = tagName!.toLowerCase();
          if (closes) {
            if (mention && isMention(name)) {
              if (out.length === mention.from) this.#mention(mention.url, current(), out);
              mention = null;
            }
            const at = open.findLastIndex((tag) => tag.name === name);
            if (at >= 0) open.splice(at);
            else if (!isInlineTag(name) && !IDLE_TAGS.has(name))
              out.push(plainRun(node.value, current()));
            break;
          }
          const attributes = parseAttributes(rest!);
          if (name === 'br') out.push(plainRun('\n', current()));
          else if (name === 'date' || name === 'mention-date')
            out.push(dateRun(attributes, current()));
          else if (name === 'link-preview') {
            const url = attributes.url ?? attributes.source ?? '';
            if (url) out.push(plainRun(tidyUrl(url), add({}, url)));
          } else if (name === 'img') {
            images.push(this.#picture(attributes.src ?? '', attributes.alt));
          } else if (isMention(name)) {
            const url = attributes.url ?? '';
            if (isEmpty) this.#mention(url, current(), out);
            else {
              mention = { from: out.length, url };
              open.push({ name, style: add({}, url) });
            }
          } else if (name in STYLE_TAGS) open.push({ name, style: add(STYLE_TAGS[name]!) });
          else if (name === 'span') {
            open.push({ name, style: add(attributes.color ? { color: attributes.color } : {}) });
          } else if (name === 'a') open.push({ name, style: add({}, attributes.href) });
          else if (!IDLE_TAGS.has(name)) out.push(plainRun(node.value, current()));
          break;
        }
      }
    }
  }

  #text(value: string, style: Style, out: NotionRichText[]): void {
    const parts = value.replaceAll(PROSE, '').split(STAND_IN);
    parts.forEach((part, i) => {
      const kept = i % 2 === 1 ? this.#extractor.kept[Number(part)] : undefined;
      if (i % 2 === 0) {
        // A line end in the source is a space, except before the source of a quotation.
        const ends =
          this.#quoteDepth > 0 ? /[ \t]*\n[ \t]*(?!(?:[—–―]|--?) ?\p{Lu})/gu : /[ \t]*\n[ \t]*/g;
        if (part) out.push(plainRun(part.replace(ends, ' '), style));
      } else if (kept?.type === 'math') {
        out.push({
          ...plainRun(kept.tex, style),
          type: 'equation',
          equation: { expression: kept.tex },
        });
      } else if (kept?.type === 'code') {
        out.push(
          plainRun(kept.text, { ...style, annotations: { ...style.annotations, code: true } }),
        );
      } else if (kept?.type === 'citation') {
        out.push(plainRun(` (${tidyUrl(kept.url)})`, { ...style, href: kept.url }));
      } else if (kept) {
        // A block in the middle of a line, such as in a table cell: its words are all that fits.
        out.push(...this.#flatten(this.#element(kept.tag, kept.body), style));
      }
    });
  }

  #flatten(blocks: readonly NotionBlock[], style: Style): NotionRichText[] {
    return blocks.flatMap((inner) => [
      ...(textsOf(inner) ?? []).map((run) => ({
        ...run,
        annotations: { ...style.annotations, ...run.annotations },
      })),
      ...this.#flatten(inner.children ?? [], style),
    ]);
  }

  #mention(url: string, style: Style, out: NotionRichText[]): void {
    if (/^https?:/.test(url)) out.push(plainRun(tidyUrl(url), { ...style, href: url }));
    else this.#onDrop('not-loaded', `name of ${url.replace(/:.*/, '') || 'a mention'}`);
  }

  #picture(url: string, alt?: string | null, title?: string | null): NotionBlock {
    // In Notion's Markdown the text in brackets is the caption, and in general it is the best there is.
    const caption = title || alt;
    return block('image', {
      ...(url && { external: { url } }),
      caption: caption ? [plainRun(this.#extractor.restore(caption))] : [],
      ...(alt && { alt }),
    } as BlockBody);
  }

  #element({ name, attributes }: Tag, body: string): NotionBlock[] {
    const contents = (): NotionBlock[] => this.#parse(body);
    const url = attributes.source ?? attributes.src ?? attributes.url;
    const words = (): NotionRichText[] => this.#flatten(contents(), { annotations: {} });
    const title = (): string => textOf(words()).trim();

    if (/^h[1-6]$/.test(name)) {
      return [titled(`heading_${Math.min(4, Number(name[1]))}`, contents())];
    }
    switch (name) {
      case 'p':
        return body.trim() === '' ? [] : [titled('paragraph', contents())];
      case 'quote':
      case 'blockquote':
        return [titled('quote', contents())];
      case 'toggle': {
        const level = /^h([1-4])$/.exec(attributes.heading ?? '')?.[1];
        return [titled(level ? `heading_${level}` : 'toggle', contents())];
      }
      case 'details': {
        const m = /^\s*<summary[^>]*>([\s\S]*?)<\/summary>/i.exec(body);
        const heading = m ? this.#flatten(this.#parse(m[1]!), { annotations: {} }) : [];
        return [
          block('toggle', { rich_text: heading }, this.#parse(m ? body.slice(m[0].length) : body)),
        ];
      }
      case 'ul':
      case 'ol':
        return contents().map((item) =>
          item.type === 'list_item'
            ? retyped(item, name === 'ul' ? 'bulleted_list_item' : 'numbered_list_item')
            : item,
        );
      case 'li':
        return [titled('list_item', contents())];
      case 'todo':
        return [titled('to_do', contents(), { checked: attributes.checked === 'true' })];
      case 'callout': {
        const icon = attributes.icon;
        return [
          titled(
            'callout',
            contents(),
            icon && !/[\w:/]/.test(icon) ? { icon: { emoji: icon } } : {},
          ),
        ];
      }
      case 'columns':
        return [block('column_list', {}, contents())];
      case 'column':
        return [block('column', {}, contents())];
      case 'tabs':
        return [block('tab', {}, contents())];
      case 'tab':
        return [titled('paragraph', contents())];
      case 'equation':
        return [
          block('equation', {
            expression: body
              .trim()
              .replace(/^\$\$?|\$\$?$/g, '')
              .trim(),
          }),
        ];
      case 'image':
        return [
          block('image', { ...(url && { external: { url } }), caption: words() } as BlockBody),
        ];
      case 'pdf':
      case 'file':
      case 'audio':
      case 'video':
        return [block(name, { ...(url && { external: { url } }), caption: words() } as BlockBody)];
      case 'bookmark':
      case 'embed':
        return [block(name, { ...(url && { url }), caption: words() })];
      case 'external_object_instance': {
        const label = words();
        if (label.length === 0 && attributes.integration)
          label.push(plainRun(attributes.integration));
        return [block('embed', { ...(url && { url }), caption: label })];
      }
      case 'page':
      case 'folder':
        return [block('child_page', { title: title(), ...(url && { url }) })];
      case 'database':
        return [block('child_database', { title: title(), ...(url && { url }) })];
      case 'synced-block':
      case 'synced_block':
      case 'synced-block-reference':
      case 'synced_block_reference': {
        const children = contents();
        return [{ ...block('synced_block', {}, children), has_children: true }];
      }
      case 'meeting-notes':
        return this.#meeting(body);
      case 'mail': {
        const head = ['from', 'to', 'cc', 'bcc', 'subject', 'attachments']
          .filter((key) => attributes[key])
          .map((key) => `${key[0]!.toUpperCase()}${key.slice(1)}: ${attributes[key]}`);
        const lines = head.length > 0 ? [plainRun(head.join('\n'))] : [];
        return [block('callout', { rich_text: lines }, contents())];
      }
      case 'table':
        return this.#table(attributes, body, contents());
      case 'tr':
        return [block('table_row', { cells: contents().map((cell) => this.#cell(cell)) })];
      case 'td':
      case 'th':
        return [block('cell', {}, contents())];
      case 'custom-block':
        return [block('unsupported', { block_type: 'custom_block' })];
      case 'unknown':
        if (attributes.alt === 'bookmark' || attributes.alt === 'embed') {
          // The address is that of the block in Notion, not of the page it shows.
          return [block('unsupported', { block_type: attributes.alt })];
        }
        return [block('unsupported', { block_type: attributes.alt ?? 'unknown' })];
      case 'table-of-contents':
      case 'table_of_contents':
        return [block('table_of_contents')];
      case 'empty-block':
      case 'colgroup':
        return [];
      default:
        // Containers with no meaning of their own.
        return contents();
    }
  }

  #cell(cell: NotionBlock): NotionRichText[] {
    const lines = (cell.type === 'cell' ? (cell.children ?? []) : [cell]).map((inner) =>
      this.#flatten([inner], { annotations: {} }),
    );
    return lines.flatMap((line, i) => (i === 0 ? line : [plainRun('\n'), ...line]));
  }

  #table(attributes: Record<string, string>, source: string, rows: NotionBlock[]): NotionBlock[] {
    const firstRow = /<tr\b[^>]*>([\s\S]*?)<\/tr>/i.exec(source)?.[1] ?? '';
    const isHeader =
      attributes['header-row'] === 'true' || (/<th\b/i.test(firstRow) && !/<td\b/i.test(firstRow));
    const body = {
      has_column_header: isHeader,
      has_row_header: attributes['header-column'] === 'true',
    };
    const own = rows.filter((row) => row.type === 'table_row');
    const others = rows.filter((row) => row.type !== 'table_row');
    return [...others, block('table', body, own)];
  }

  /** `<meeting-notes>` in either dialect: a title, then sections. */
  #meeting(body: string): NotionBlock[] {
    const section = /<(meeting-notes-section-)?(summary|notes|transcript)>([\s\S]*?)<\/\1\2>/gi;
    const parts = [...body.matchAll(section)].map((m) => ({
      name: m[2]!.toLowerCase(),
      children: this.#parse(m[3]!),
    }));
    const lead = this.#parse(body.replace(section, '\n\n'));
    const title = lead[0]?.type === 'paragraph' ? lead[0] : undefined;
    const ids = Object.fromEntries(parts.map((part) => [`${part.name}_block_id`, part.name]));
    const children = parts
      .filter((part) => part.children.length > 0)
      .map((part) => ({ id: part.name, type: 'paragraph', children: part.children }));
    return [
      {
        type: 'meeting_notes',
        meeting_notes: { title: textsOf(title) ?? [], children: ids },
        children: [...(title ? [...(title.children ?? []), ...lead.slice(1)] : lead), ...children],
      } as NotionBlock,
    ];
  }
}

const isMention = (name: string): boolean => name.startsWith('mention') && name !== 'mention-date';
const isInlineTag = (name: string): boolean =>
  name in STYLE_TAGS ||
  isMention(name) ||
  ['span', 'a', 'br', 'date', 'mention-date', 'link-preview', 'img'].includes(name);

const textsOf = (block: NotionBlock | undefined): readonly NotionRichText[] | undefined =>
  block &&
  ((block as Record<string, unknown>)[block.type ?? ''] as BlockBody | undefined)?.rich_text;

/** A block whose own text is its first paragraph, and whose children are the rest. */
function titled(type: string, contents: NotionBlock[], body: BlockBody = {}): NotionBlock {
  const [first, ...rest] = contents;
  if (first?.type !== 'paragraph') return block(type, { ...body, rich_text: [] }, contents);
  return block(type, { ...body, rich_text: textsOf(first) ?? [] }, [
    ...(first.children ?? []),
    ...rest,
  ]);
}

function retyped(item: NotionBlock, type: string): NotionBlock {
  return block(type, { rich_text: textsOf(item) ?? [] }, [...(item.children ?? [])]);
}

function dropLead(items: readonly NotionRichText[], length: number): NotionRichText[] {
  let left = length;
  return items.flatMap((item) => {
    const text = item.plain_text ?? '';
    const cut = Math.min(left, text.length);
    left -= cut;
    return cut === text.length && cut > 0 ? [] : [{ ...item, plain_text: text.slice(cut) }];
  });
}

function dateRun(attributes: Record<string, string>, style: Style): NotionRichText {
  const at = (day: string | undefined, time: string | undefined): string | null =>
    day ? (time ? `${day}T${time}` : day) : null;
  const start = at(attributes.start, attributes['start-time'] ?? attributes.starttime);
  const end = at(attributes.end, attributes['end-time'] ?? attributes.endtime);
  return {
    ...plainRun(start ?? '', style),
    type: 'mention',
    mention: { type: 'date', date: { ...(start && { start }), end } },
  };
}
