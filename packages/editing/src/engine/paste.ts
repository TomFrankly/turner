import {
  type EditorView,
  looksLikeMarkdown,
  type Node,
  nodesFromHtml,
  standaloneUrl,
  textToBlocks,
} from '@parasolui/editor';
import type { Piece } from '../draft.ts';
import { RichText } from '../rich-text.ts';
import type { Bridge } from './bridge.ts';

/** HTML that says more than the text beside it. Editors of code put plain lines in coloured boxes. */
const FORMATTED =
  'a[href], ul, ol, h1, h2, h3, h4, h5, h6, table, blockquote, pre, strong, b, em, i, u, s, code';

export type Pasted =
  /** For the selected words, or by itself. */
  { address: string } | { pieces: readonly Piece[] };

/** Reads what is pasted: HTML, Markdown or lines of text. `plain` takes it by the letter. */
export function readPaste(
  view: EditorView,
  bridge: Bridge,
  { html, text }: { html: string; text: string },
  plain: boolean,
): Pasted {
  if (plain) return { pieces: linesOf(text) };
  const address = /^mailto:\S+$/i.test(text.trim()) ? text.trim() : standaloneUrl(text);
  if (address) return { address };
  const body = html ? inert(html) : null;
  if (body && (!text || body.querySelector(FORMATTED)))
    return { pieces: piecesOf(bridge, nodesFromHtml(view, body.innerHTML)) };
  if (!looksLikeMarkdown(text)) return { pieces: linesOf(text) };
  return { pieces: piecesOf(bridge, textToBlocks(text, bridge.schema) ?? []) };
}

const linesOf = (text: string): Piece[] =>
  text
    .split(/\r\n?|\n/)
    .filter((line) => line.trim())
    .map((line) => ({ kind: 'paragraph', text: RichText.plain(line) }));

/** Parsed where nothing loads or runs, with each paragraph of a quotation a quotation, as quotes have one text here. */
function inert(html: string): HTMLElement {
  const { body } = document.implementation.createHTMLDocument('');
  body.innerHTML = html;
  for (const quote of body.querySelectorAll('blockquote')) {
    const paragraphs = quote.querySelectorAll(':scope > p, :scope > div');
    if (!paragraphs.length) continue;
    for (const paragraph of paragraphs) {
      const own = quote.ownerDocument.createElement('blockquote');
      own.append(...paragraph.childNodes);
      paragraph.replaceWith(own);
    }
    quote.replaceWith(...quote.childNodes);
  }
  return body;
}

export function piecesOf(bridge: Bridge, nodes: readonly Node[]): Piece[] {
  const pieces: Piece[] = [];
  let loose: Node[] = [];
  const add = (node: Node) => {
    const isCode = node.type.name === 'code_block' && bridge.takesAll;
    const text = isCode ? RichText.plain(node.textContent) : bridge.textOf(node).text;
    if (!text.text.trim()) return;
    const own = bridge.kindOf(node);
    const isPart = own === 'title' || own === 'caption' || own === 'cell';
    const kind = isCode ? 'code' : isPart || own === 'code' ? 'paragraph' : own;
    pieces.push({
      kind: kind === 'callout' && !bridge.takesAll ? 'quote' : kind,
      text,
      depth: Number(node.attrs.depth ?? 0),
      ...(kind === 'todo' && { checked: Boolean(node.attrs.checked) }),
    });
  };
  const gather = () => {
    if (loose.length) add(bridge.schema.nodes.paragraph!.create(null, loose));
    loose = [];
  };
  for (const node of nodes) {
    if (node.isInline) {
      loose.push(node);
      continue;
    }
    gather();
    if (node.isTextblock) add(node);
    else node.descendants((inner) => void (inner.isTextblock && add(inner)));
  }
  gather();
  return pieces;
}
