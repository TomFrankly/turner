import type { InlineStyle, TextKind } from '@turner/core';
import type { Piece } from './draft.ts';
import { type Marks, PLAIN, RichText } from './rich-text.ts';

const MARKERS: readonly [RegExp, TextKind][] = [
  [/^\s*[-*+•] \[([ xX])\] /, 'todo'],
  [/^\s*\[([ xX]?)\] /, 'todo'],
  [/^\s*[-*+•] /, 'bullet'],
  [/^\s*\d{1,3}[.)] /, 'number'],
  [/^# /, 'heading1'],
  [/^## /, 'heading2'],
  [/^### /, 'heading3'],
  [/^> /, 'quote'],
];

/** Every line becomes a block. Blank ones only stand between two. */
export function piecesFromText(text: string): Piece[] {
  const lines = text.replace(/\r\n?|[\u2028\u2029]/g, '\n').split('\n');
  if (lines.length === 1) return [{ kind: 'paragraph', text: RichText.plain(lines[0]!) }];
  const pieces: Piece[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const [pattern, kind] = MARKERS.find(([marker]) => marker.test(line)) ?? [null, 'paragraph'];
    const found = pattern?.exec(line);
    const words = RichText.plain(line.slice(found?.[0].length ?? 0));
    pieces.push({ kind, text: words, ...(kind === 'todo' && { checked: /x/i.test(found![1]!) }) });
  }
  return pieces;
}

export function textFromPieces(pieces: readonly Piece[]): string {
  if (pieces.length === 1) return pieces[0]!.text.text;
  let number = 0;
  return pieces
    .map(({ kind, text, checked }) => {
      number = kind === 'number' ? number + 1 : 0;
      if (kind === 'bullet') return `- ${text.text}`;
      if (kind === 'number') return `${number}. ${text.text}`;
      if (kind === 'todo') return `- [${checked ? 'x' : ' '}] ${text.text}`;
      return text.text;
    })
    .join('\n');
}

const TAGS: Partial<Record<InlineStyle, string>> = {
  bold: 'strong',
  italic: 'em',
  underline: 'u',
  strikethrough: 's',
  code: 'code',
  highlight: 'mark',
  superscript: 'sup',
};

const escaped = (text: string): string =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function htmlFromPieces(pieces: readonly Piece[]): string {
  const words = ({ text }: Piece) =>
    text
      .toInlines()
      .map(({ text, styles = [], link, break: lineBreak }) => {
        let html = escaped(text);
        for (const style of styles)
          if (TAGS[style]) html = `<${TAGS[style]}>${html}</${TAGS[style]}>`;
        if (link) html = `<a href="${escaped(link)}">${html}</a>`;
        return html + (lineBreak ? '<br>' : '');
      })
      .join('');
  let html = '';
  let open = '';
  for (const piece of pieces) {
    const { kind, checked } = piece;
    const list = kind === 'number' ? 'ol' : kind === 'bullet' || kind === 'todo' ? 'ul' : '';
    if (list !== open) html += (open && `</${open}>`) + (list && `<${list}>`);
    open = list;
    const box = kind === 'todo' ? `<input type="checkbox"${checked ? ' checked' : ''}>` : '';
    const heading = /^heading(\d)$/.exec(kind)?.[1];
    const tag = list ? 'li' : heading ? `h${heading}` : kind === 'quote' ? 'blockquote' : 'p';
    html += pieces.length > 1 ? `<${tag}>${box}${words(piece)}</${tag}>` : words(piece);
  }
  return html + (open && `</${open}>`);
}

const STYLES: Record<string, InlineStyle> = {
  B: 'bold',
  STRONG: 'bold',
  I: 'italic',
  EM: 'italic',
  U: 'underline',
  S: 'strikethrough',
  DEL: 'strikethrough',
  CODE: 'code',
  MARK: 'highlight',
  SUP: 'superscript',
};
const BLOCKS =
  /^(P|DIV|H[1-6]|LI|UL|OL|BLOCKQUOTE|PRE|TABLE|TR|SECTION|ARTICLE|HEADER|FOOTER|HR|FIGURE)$/;
const SILENT = /^(SCRIPT|STYLE|TEMPLATE|HEAD|TITLE|NOSCRIPT)$/;

/** Reads the simple formatting of what was copied elsewhere. The page it makes for that is never shown or run. */
export function piecesFromHtml(html: string): Piece[] {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const pieces: Piece[] = [];
  let kind: TextKind = 'paragraph';
  let checked = false;
  let text = RichText.empty;
  const end = () => {
    const words = text.text;
    const from = words.length - words.trimStart().length;
    const rest = text.slice(from, words.trimEnd().length);
    if (rest.length) pieces.push({ kind, text: rest, ...(kind === 'todo' && { checked }) });
    text = RichText.empty;
  };
  const read = (node: Node, marks: Marks, inside: TextKind, preserved: boolean): void => {
    if (node.nodeType === 3) {
      let words = node.nodeValue ?? '';
      if (!preserved) {
        words = words.replace(/[ \t\r\n]+/g, ' ');
        if (!text.length || /\s$/.test(text.text)) words = words.trimStart();
      }
      for (const [i, line] of words.split(/\n+/).entries()) {
        if (i > 0) end();
        kind = inside;
        text = text.concat(RichText.plain(line, marks));
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as HTMLElement;
    const { tagName: tag, style } = element;
    if (SILENT.test(tag)) return;
    if (tag === 'BR') {
      if (text.length && !text.text.endsWith('\n')) text = text.concat(RichText.plain('\n'));
      else end();
      return;
    }
    if (tag === 'INPUT') {
      checked = element.hasAttribute('checked');
      return;
    }
    const styles = new Set(marks.styles);
    if (STYLES[tag]) styles.add(STYLES[tag]);
    // Some word processors wrap everything in a <b> that is not bold.
    if (/^(normal|[1-4]00)$/.test(style.fontWeight)) styles.delete('bold');
    if (/^(bold|[6-9]00)$/.test(style.fontWeight)) styles.add('bold');
    if (style.fontStyle === 'italic') styles.add('italic');
    const href = tag === 'A' ? element.getAttribute('href') : null;
    const link = href && /^(https?|mailto):/i.test(href) ? href : marks.link;
    const own: Marks = { styles: [...styles], ...(link !== undefined && { link }) };

    const isBlock = BLOCKS.test(tag);
    let within = inside;
    if (isBlock) end();
    if (/^H[1-6]$/.test(tag)) within = `heading${Math.min(3, Number(tag[1])) as 1 | 2 | 3}`;
    else if (tag === 'BLOCKQUOTE') within = 'quote';
    else if (tag === 'LI') {
      const box = element.querySelector(
        ':scope > input[type=checkbox], :scope > label > input[type=checkbox]',
      );
      checked = box?.hasAttribute('checked') ?? false;
      within = box ? 'todo' : element.closest('ul, ol')?.tagName === 'OL' ? 'number' : 'bullet';
    }
    for (const child of element.childNodes) read(child, own, within, preserved || tag === 'PRE');
    if (isBlock) end();
  };
  for (const child of body.childNodes) read(child, PLAIN, 'paragraph', false);
  end();
  return pieces;
}
