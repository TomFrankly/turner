import {
  ATOM,
  flatText,
  fold,
  isAtom,
  isSameAtom,
  mentionKey,
  sameWords,
  type Folded,
  type Inline,
  type InlineStyle,
} from '@turner/core';
import { rawInlines, safeLink, type Reading } from './inline.ts';
import {
  bodyOf,
  richText,
  type NotionAnnotations,
  type NotionBlock,
  type NotionRichText,
} from './notion.ts';

const EDITABLE = new Set([
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'heading_4',
  'bulleted_list_item',
  'numbered_list_item',
  'to_do',
  'quote',
  'callout',
]);

/** The API takes back mentions of these kinds. The others would be lost when the text around them is written. */
const MENTIONS = new Set(['user', 'date', 'page', 'database', 'template_mention', 'custom_emoji']);

/** Longer texts would make edits that are too large to send. */
const LONGEST = 8000;
/** Beyond this the API may leave out items. */
const MOST_MENTIONS = 20;
const MOST_ITEMS = 80;

const isMention = (item: NotionRichText): boolean =>
  item.type === 'mention' || Boolean(item.mention);
const isSolid = (item: NotionRichText): boolean =>
  isMention(item) || item.type === 'equation' || Boolean(item.equation);

/** Whether the text of a block can be written again without losing any of it. */
export function canRewrite(items: readonly NotionRichText[]): boolean {
  if (items.length > MOST_ITEMS || items.filter(isMention).length > MOST_MENTIONS) return false;
  return items.every((item) => {
    if (isMention(item)) return MENTIONS.has(item.mention?.type ?? '');
    if (isSolid(item)) return Boolean(item.equation?.expression);
    const link = item.text?.link?.url;
    return typeof item.text?.content === 'string' && (!link || isWritable(link));
  });
}

const isWritable = (link: string): boolean =>
  /^(?:https?:\/\/|mailto:|tel:)/i.test(link) && link.length <= 2000;

/** Whether readers can change the text of a block, of which `inlines` is all that the book has. */
export function canEdit(block: NotionBlock, inlines: readonly Inline[], reading: Reading): boolean {
  const items = richText(bodyOf(block).rich_text);
  const text = flatText(inlines);
  return (
    EDITABLE.has(block.type ?? '') &&
    text.length <= LONGEST &&
    !(block.type!.startsWith('heading') && text.includes('\n')) &&
    canRewrite(items) &&
    sameWords(inlines, wordsIn(items, reading))
  );
}

/** Some rich text of a block that is not its own text, such as a caption or a cell, as if it were a block. */
export const asBlock = (items: unknown, id?: string): NotionBlock =>
  ({
    ...(id && { id }),
    type: 'paragraph',
    paragraph: { rich_text: richText(items) },
  }) as NotionBlock;

/** Whether readers can change code. It has no typography, and nothing in it but characters. */
export function canEditCode(items: readonly NotionRichText[]): boolean {
  const length = items.reduce((sum, { text }) => sum + (text?.content?.length ?? 0), 0);
  return length <= LONGEST && canRewrite(items) && !items.some(isSolid);
}

export const codeOf = (items: unknown): string =>
  richText(items)
    .map((item) => item.text?.content ?? '')
    .join('')
    .replace(/\r\n?/g, '\n');

/** Rich text for code that has been changed. What it looks like stays where it is the same. */
export function writeCode(
  items: readonly NotionRichText[],
  text: string,
): Record<string, unknown>[] {
  const before = items.flatMap(piecesOf);
  const isSame = (at: number, i: number) => before.at(at)?.text === text.at(i);
  const most = Math.min(before.length, text.length);
  let head = 0;
  while (head < most && isSame(head, head)) head++;
  let tail = 0;
  while (tail < most - head && isSame(-1 - tail, -1 - tail)) tail++;
  const { annotations = {} } = before[head - 1] ?? before[head] ?? {};
  const added = text.slice(head, text.length - tail).split('');
  return joined([
    ...before.slice(0, head),
    ...added.map((text) => ({ text, annotations })),
    ...before.slice(before.length - tail),
  ]);
}

/** Rich text that the API returned as it takes it. */
export const asRequest = (items: readonly NotionRichText[]): Record<string, unknown>[] =>
  joined(items.flatMap(piecesOf));

const wordsIn = (items: readonly NotionRichText[], reading: Reading): Inline[] =>
  rawInlines(items, { ...reading, atoms: true });

/** Whether a block says one of these. */
export function says(
  block: NotionBlock,
  texts: readonly (readonly Inline[])[],
  reading: Reading,
): boolean {
  const words = wordsIn(richText(bodyOf(block).rich_text), reading);
  return texts.some((text) => sameWords(words, text));
}

/** A piece of rich text as the API takes it. */
export interface Piece {
  /** One character for a mention or equation. */
  text: string;
  annotations: NotionAnnotations;
  link?: string;
  /** What to write for a mention or equation. */
  solid?: Record<string, unknown>;
}

/** What a reader's text is like at each character. */
interface Look {
  run: Inline;
}

/** Text of the source beside the same text as the reader had it. */
export interface Original {
  source: Piece[];
  sourceFold: Folded;
  sourceText: string;
  base: Look[];
  baseFold: Folded;
  baseText: string;
}

/**
 * @param base what the reader had, which says the same as `block`
 */
export function original(block: NotionBlock, base: readonly Inline[]): Original {
  // One piece for each character, so that positions in the text are positions in the list.
  const source = richText(bodyOf(block).rich_text).flatMap(piecesOf);
  const sourceText = source.map(({ text }) => text).join('');
  const baseText = flatText(base);
  return {
    source,
    sourceText,
    sourceFold: fold(sourceText),
    base: looks(base),
    baseText,
    baseFold: fold(baseText),
  };
}

export function piecesOf(item: NotionRichText): Piece[] {
  const annotations = item.annotations ?? {};
  if (isSolid(item)) {
    const { type = '' } = item.mention ?? {};
    const value = (item.mention as Record<string, unknown> | undefined)?.[type];
    // What the API returns for a person or an emoji has more than it takes back.
    const isRef = type !== 'date' && type !== 'template_mention';
    const solid = item.mention
      ? {
          type: 'mention',
          mention: { type, [type]: isRef ? { id: (value as { id: string }).id } : value },
        }
      : { type: 'equation', equation: { expression: item.equation!.expression } };
    return [{ text: ATOM, annotations, solid }];
  }
  const link = item.text?.link?.url;
  return (item.text?.content ?? '')
    .split('')
    .map((text) => ({ text, annotations, ...(link && { link }) }));
}

const looks = (inlines: readonly Inline[]): Look[] =>
  inlines.flatMap((run) =>
    Array.from({ length: (isAtom(run) ? 1 : run.text.length) + (run.break ? 1 : 0) }, () => ({
      run,
    })),
  );

/** A word, or a single character that is not in one, at `from` to `to` of a folded text. */
interface Token {
  from: number;
  to: number;
  key: string;
}

function tokensOf(text: string, folded: Folded, looks: readonly Look[]): Token[] {
  const tokens: Token[] = [];
  const isWord = (c: string) => /[\p{L}\p{N}\p{M}\ud800-\udfff]/u.test(c) && c !== ATOM;
  for (let from = 0; from < folded.text.length;) {
    let to = from + 1;
    if (isWord(folded.text[from]!))
      while (to < folded.text.length && isWord(folded.text[to]!)) to++;
    else while (to < folded.text.length && folded.at[to] === folded.at[from]) to++;
    const start = folded.at[from]!;
    const run = looks[start]!.run;
    const key =
      text[start] === ATOM && isAtom(run)
        ? `${ATOM}${run.equation ?? ''} ${mentionKey(run) ?? run.text}`
        : text.slice(start, folded.at[to] ?? text.length).trimEnd() || text[start]!;
    tokens.push({ from, to, key });
    from = to;
  }
  return tokens;
}

type Step = { kept: [number, number] } | { removed: [number, number]; added: [number, number] };

/** Beyond this many differences two texts have nothing to do with each other. */
const MOST_CHANGES = 400;

/** The shortest way from one list of tokens to another, after Myers. */
export function compare(a: readonly { key: string }[], b: readonly { key: string }[]): Step[] {
  const same = (i: number, j: number) => a[i]!.key === b[j]!.key;
  let head = 0;
  while (head < a.length && head < b.length && same(head, head)) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    same(a.length - 1 - tail, b.length - 1 - tail)
  )
    tail++;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  const pairs: [number, number][] = [];
  const trace: Map<number, number>[] = [];
  let furthest = new Map<number, number>([[1, 0]]);
  search: for (let d = 0; d <= Math.min(n + m, MOST_CHANGES); d++) {
    trace.push(furthest);
    const next = new Map(furthest);
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && furthest.get(k - 1)! < furthest.get(k + 1)!);
      let x = down ? furthest.get(k + 1)! : furthest.get(k - 1)! + 1;
      while (x < n && x - k < m && same(head + x, head + x - k)) x++;
      next.set(k, x);
      if (x < n || x - k < m) continue;
      let [i, j] = [n, m];
      for (let step = d; step >= 0; step--) {
        const before = trace[step]!;
        const at = i - j;
        const wasDown = at === -step || (at !== step && before.get(at - 1)! < before.get(at + 1)!);
        const from = wasDown ? at + 1 : at - 1;
        const px = step === 0 ? 0 : before.get(from)!;
        const py = step === 0 ? 0 : px - from;
        while (i > px && j > py && i > 0 && j > 0 && same(head + i - 1, head + j - 1))
          pairs.push([head + --i, head + --j]);
        [i, j] = [px, py];
      }
      break search;
    }
    furthest = next;
  }
  pairs.reverse();
  for (let i = 0; i < head; i++) pairs.splice(i, 0, [i, i]);
  for (let i = tail; i > 0; i--) pairs.push([a.length - i, b.length - i]);

  const steps: Step[] = [];
  let [i, j] = [0, 0];
  for (const [x, y] of [...pairs, [a.length, b.length] as const]) {
    if (x > i || y > j) steps.push({ removed: [i, x], added: [j, y] });
    if (x < a.length) steps.push({ kept: [x, y] });
    [i, j] = [x + 1, y + 1];
  }
  return steps;
}

/** Text that a reader took from its place, and may have put somewhere else. */
export interface Taken {
  from: Original;
  start: number;
  end: number;
}

/** What a reader took out of a block. */
export function takenFrom(from: Original, inlines: readonly Inline[]): Taken[] {
  const before = tokensOf(from.baseText, from.baseFold, from.base);
  const text = flatText(inlines);
  const after = tokensOf(text, fold(text), looks(inlines));
  return compare(before, after).flatMap((step) =>
    'kept' in step || step.removed[0] === step.removed[1]
      ? []
      : [{ from, start: before[step.removed[0]]!.from, end: before[step.removed[1] - 1]!.to }],
  );
}

/** Shorter than this, the same words are chance. */
const SHORTEST = 6;

/**
 * Rich text for what a reader wrote. Words that were in the source keep what the book does not show of them: colours,
 * mentions, the characters as they were typed. Only what the reader did to them is changed.
 * @param from what the text was before, if it is not a new one
 * @param taken where words that are new here may come from
 */
export function writeText(
  inlines: readonly Inline[],
  from?: Original,
  taken: readonly Taken[] = [],
  /** Whether mentions that a reader put in become mentions, and not only words. */
  withMentions = true,
): Record<string, unknown>[] {
  const text = flatText(inlines);
  const target = looks(inlines);
  const folded = fold(text);
  const tokens = tokensOf(text, folded, target);
  const out: Piece[] = [];
  const end = (f: Folded, at: number, whole: string) => f.at[at] ?? whole.length;

  /**
   * Copies from the source what the reader kept, with the reader's changes to its look.
   * @param isLast whether something else follows than in the source
   */
  const keep = (old: Original, a: number, b: number, at: number, stop: number, isLast = true) => {
    const { sourceFold, baseFold, sourceText, baseText } = old;
    const start = a === 0 && at === 0 ? 0 : sourceFold.at[a]!;
    let pieces = old.source.slice(start, end(sourceFold, b, sourceText));
    const base = baseFold.at[a]!;
    // The spaces after a word that typography or the end of the text takes away are in neither text's words.
    const spaceIn = (whole: string) => /(?<=\S)[^\S\n]*$/.exec(whole)?.[0] ?? '';
    const now = spaceIn(text.slice(at, stop));
    const was = spaceIn(baseText.slice(base, end(baseFold, b, baseText)));
    const isChanged = was !== now;
    if (isChanged || (isLast && stop < text.length)) {
      const hidden = spaceIn(pieces.map((piece) => piece.text).join('')).length;
      const extra = hidden - (isChanged ? 0 : was.length);
      if (extra > 0) pieces = pieces.slice(0, -extra);
    }
    const isAligned =
      pieces.length <= end(baseFold, b, baseText) - base &&
      pieces.every((piece, i) => piece.text === baseText[base + i]);
    pieces.forEach((piece, i) => {
      const offset = isAligned ? i : 0;
      out.push(restyled(piece, old.base[base + offset]!.run, target[at + offset]!.run));
    });
    if (isChanged)
      for (let i = stop - now.length; i < stop; i++)
        out.push(...written(target[i]!.run, text[i]!, out.at(-1)));
  };

  /** @param like what the words take the place of */
  const add = (a: number, b: number, like?: Piece, depth = 0): void => {
    if (a >= b) return;
    const words = folded.text.slice(a, b);
    let best: (Taken & { at: number }) | undefined;
    if (depth < 20)
      for (const item of taken) {
        let { start, end } = item;
        const old = item.from.baseFold.text;
        while (start < end && /\s/.test(old[start]!)) start++;
        while (end > start && /\s/.test(old[end - 1]!)) end--;
        const phrase = old.slice(start, end);
        const at = words.indexOf(phrase);
        const isLong = phrase.length >= SHORTEST || phrase === words.trim();
        if (phrase === '' || at < 0 || !isLong) continue;
        if (!sameAtoms(item.from, start, end, a + at)) continue;
        if (!best || end - start > best.end - best.start) best = { ...item, start, end, at };
      }
    if (best) {
      const at = a + best.at;
      const size = best.end - best.start;
      add(a, at, like, depth + 1);
      keep(best.from, best.start, best.end, folded.at[at]!, end(folded, at + size, text));
      add(at + size, b, like, depth + 1);
      return;
    }
    for (let i = folded.at[a]!; i < end(folded, b, text); i++) {
      const { run } = target[i]!;
      const mention = isAtom(run) && text[i] === ATOM ? mentionFor(run) : undefined;
      if (mention) out.push(restyled(mention.piece, mention.run, run));
      else out.push(...written(run, text[i]!, like ?? out.at(-1), withMentions));
    }
  };

  const sameAtoms = (old: Original, start: number, stop: number, at: number): boolean => {
    for (let i = start; i < stop; i++) {
      if (old.baseFold.text[i] !== ATOM) continue;
      const was = old.base[old.baseFold.at[i]!]!.run;
      const is = target[folded.at[at + i - start]!]!.run;
      if (!isSameAtom(was, is)) return false;
    }
    return true;
  };

  const mentionFor = (run: Inline): { piece: Piece; run: Inline } | undefined => {
    for (const { from: old, start, end } of taken)
      for (let i = start; i < end; i++) {
        const was = old.base[old.baseFold.at[i]!]!.run;
        if (old.baseFold.text[i] === ATOM && isSameAtom(was, run))
          return { piece: old.source[old.sourceFold.at[i]!]!, run: was };
      }
    return undefined;
  };

  if (!from) add(0, folded.text.length);
  else {
    const before = tokensOf(from.baseText, from.baseFold, from.base);
    const steps = compare(before, tokens);
    for (const [i, step] of steps.entries()) {
      if ('kept' in step) {
        const { from: a, to: b } = before[step.kept[0]]!;
        const { from: at, to: stop } = tokens[step.kept[1]]!;
        const isLast = !steps[i + 1] || !('kept' in steps[i + 1]!);
        keep(from, a, b, folded.at[at]!, end(folded, stop, text), isLast);
      } else if (step.added[0] < step.added[1])
        add(
          tokens[step.added[0]]!.from,
          tokens[step.added[1] - 1]!.to,
          step.removed[0] < step.removed[1]
            ? from.source[from.sourceFold.at[before[step.removed[0]]!.from]!]
            : undefined,
        );
    }
  }
  return joined(out);
}

/** What a reader wrote that is not from the source. It goes on in the colour of what is before it. */
function written(
  run: Inline,
  unit: string,
  before: Piece | undefined,
  withMentions = true,
): Piece[] {
  if (run.equation !== undefined) {
    if (unit === '\n') return [{ text: unit, annotations: {} }];
    const solid = { type: 'equation', equation: { expression: run.equation } };
    return [{ text: ATOM, annotations: annotationsOf(run), solid }];
  }
  const annotations = annotationsOf(run);
  const { color = 'default' } = before?.annotations ?? {};
  if (before && !before.solid && isGround(color) === Boolean(run.styles?.includes('highlight')))
    annotations.color = color;
  const mention = withMentions && unit === ATOM ? mentionOf(run) : undefined;
  if (mention) return [{ text: ATOM, annotations, solid: { type: 'mention', mention } }];
  // A mention that is not known here is only its words.
  const text = unit === ATOM && isAtom(run) ? run.text : unit;
  const link = safeLink(run.link);
  return text
    .split('')
    .map((unit) => ({ text: unit, annotations, ...(link && isWritable(link) && { link }) }));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/** A mention as the API takes it, if it makes sense. */
function mentionOf({ mention }: Inline): Record<string, unknown> | undefined {
  if (mention?.type === 'page')
    return /^[\w-]+$/.test(mention.id) ? { type: 'page', page: { id: mention.id } } : undefined;
  if (!mention) return undefined;
  const { start, end, timeZone } = mention;
  const isDate = (text: string) =>
    (DAY.test(text) || TIME.test(text)) &&
    new Date(`${text.slice(0, 10)}T00:00Z`).toJSON()?.startsWith(text.slice(0, 10));
  if (!isDate(start)) return undefined;
  const isTimed = TIME.test(start);
  // Both have a time or neither has, and a time zone says nothing of a day, nor of a time with an offset.
  const isRange = end !== undefined && isDate(end) && TIME.test(end) === isTimed && end >= start;
  const isLocal = isTimed && !/(?:Z|[+-]\d{2}:?\d{2})$/.test(start);
  return {
    type: 'date',
    date: { start, ...(isRange && { end }), ...(isLocal && timeZone && { time_zone: timeZone }) },
  };
}

const isGround = (color: string): boolean => /_(?:background|bg)$/.test(color);

export const PLAIN = ['bold', 'italic', 'underline', 'strikethrough', 'code'] as const;

function annotationsOf(run: Inline): NotionAnnotations {
  const has = (style: InlineStyle) => run.styles?.includes(style) ?? false;
  return {
    ...Object.fromEntries(PLAIN.map((style) => [style, has(style)])),
    color: has('highlight') ? 'yellow_background' : 'default',
  };
}

function restyled(piece: Piece, was: Inline, is: Inline): Piece {
  const annotations = { ...piece.annotations };
  const has = (run: Inline, style: InlineStyle) => run.styles?.includes(style) ?? false;
  for (const style of PLAIN)
    if (has(was, style) !== has(is, style)) annotations[style] = has(is, style);
  if (has(was, 'highlight') !== has(is, 'highlight'))
    annotations.color = has(is, 'highlight') ? 'yellow_background' : 'default';
  const { link: _link, ...rest } = piece;
  const link = was.link === is.link ? piece.link : safeLink(is.link);
  return { ...rest, annotations, ...(link && isWritable(link) && { link }) };
}

const TEXT_LENGTH = 2000;

function joined(pieces: readonly Piece[]): Record<string, unknown>[] {
  const out: (Piece & { key: string })[] = [];
  const keyOf = ({ annotations: a, link }: Piece) =>
    JSON.stringify([...PLAIN.map((style) => a[style] === true), a.color ?? 'default', link]);
  for (const piece of pieces) {
    const last = out.at(-1);
    const key = keyOf(piece);
    const isRoom =
      last &&
      (last.text.length < TEXT_LENGTH - 1 ||
        (last.text.length < TEXT_LENGTH && !/[\ud800-\udbff]/.test(piece.text)));
    if (last && isRoom && !last.solid && !piece.solid && last.key === key) last.text += piece.text;
    else out.push({ ...piece, key });
  }
  return out.map(({ text, annotations: a, link, solid }) => {
    const annotations = {
      ...Object.fromEntries(PLAIN.map((style) => [style, a[style] === true])),
      color: a.color ?? 'default',
    };
    if (solid) return { ...solid, annotations };
    return {
      type: 'text',
      text: { content: text, ...(link && { link: { url: link } }) },
      annotations,
    };
  });
}
