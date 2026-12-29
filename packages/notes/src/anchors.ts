import { compare, piecesOf, PLAIN, type Piece } from './edit-text.ts';
import { bareId, bodyOf, richText, type NotionBlock, type NotionRichText } from './notion.ts';

/**
 * Comments on some words of a block are not in what the API returns of the block, and go when its text is written again.
 * They are in the page's Markdown, as `<span discussion-urls="discussion://page/block/discussion">words</span>`, and stay
 * if the text is changed there. This finds what to replace in the Markdown for a text to become another.
 */
export interface Replacement {
  old_str: string;
  new_str: string;
}

type Style = (typeof PLAIN)[number];

/** Markup that is open around some characters. */
interface Tag {
  styles: Style[];
  color?: string;
  isLink?: boolean;
  /** As it is in the Markdown, if it holds a comment. */
  comment?: string;
  /** What it ends with. */
  close: string;
  /** Whether it is a marker such as `**`, that means something only beside certain characters. */
  isMarker?: boolean;
  /** Where it opens and where it has closed. */
  from: number;
  to: number;
  first: number;
  last: number;
}

/** Where a character of the text is in the Markdown. */
interface Cell {
  from: number;
  to: number;
  tags: Tag[];
}

interface Place {
  from: number;
  to: number;
  cells: Cell[];
}

const ATTRIBUTES = String.raw`(?:"[^"]*"|[^">])*`;
const SPAN = new RegExp(`<span\\b(${ATTRIBUTES})>`, 'gy');
const OPEN = new RegExp(`<(b|strong|i|em|s|del|u|span)(\\s${ATTRIBUTES})?>`, 'y');
const SOLID = new RegExp(
  `<(mention[\\w-]*|date|link-preview)\\b(?:"[^"]*"|[^">/]|/(?!>))*(?:/>|>.*?</\\1>)|\\$(?:\\\\.|[^$\\\\\\n])+\\$|:[\\w+-]+:`,
  'y',
);
const BREAK = /<br\s*\/?>|\\\n[\t ]*/y;
const ENTITY = /&(?:(lt|gt|amp|quot|nbsp)|#(\d+));/y;
const PREFIXES = [
  /[\t ]*(?:#{1,4} |[-*+] (?:\[[ xX]\] )?|\d+[.)] |> )?/y,
  /[\t ]*[a-z]+\. /y,
  new RegExp(
    `[\\t ]*(?:[-*+] |> )?<(?:p|h[1-4]|quote|li|todo|toggle|callout|summary)(?:\\s${ATTRIBUTES})?>`,
    'y',
  ),
];
const REST = /(?:<\/[\w-]+>|\{[^{}\n]*\}|[\t ])*(?:\n|$)/y;

const STYLES: Record<string, Style> = {
  b: 'bold',
  strong: 'bold',
  '**': 'bold',
  i: 'italic',
  em: 'italic',
  '*': 'italic',
  _: 'italic',
  s: 'strikethrough',
  del: 'strikethrough',
  '~~': 'strikethrough',
  u: 'underline',
};
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', nbsp: '\u00a0' };

function at(pattern: RegExp, text: string, position: number): RegExpExecArray | null {
  pattern.lastIndex = position;
  return pattern.exec(text);
}

const attribute = (attributes: string, name: string): string | undefined =>
  new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1];

/** Blocks that have comments on some of their words, or `true` for a comment that does not say on which block it is. */
export function commentedBlocks(markdown: string): Set<string | true> {
  const out = new Set<string | true>();
  for (const { urls } of anchors(markdown))
    for (const url of urls.split(',')) out.add(blockIn(url) ?? true);
  return out;
}

/** Blocks that have comments on them or on some of their words. */
export function discussedBlocks(markdown: string): Set<string | true> {
  const out = new Set<string | true>();
  for (const [url] of markdown.matchAll(/discussion:\/\/[^\s",<>]+/g))
    out.add(blockIn(url) ?? true);
  return out;
}

const blockIn = (url: string): string | undefined => {
  const [, block] = /^discussion:\/\/[^/]+\/([^/]+)\/[^/]+$/.exec(url.trim()) ?? [];
  return block && bareId(block);
};

function anchors(markdown: string): { from: number; urls: string }[] {
  return [...markdown.matchAll(new RegExp(SPAN, 'g'))].flatMap((match) => {
    const urls = attribute(match[1]!, 'discussion-urls');
    return urls ? [{ from: match.index, urls }] : [];
  });
}

const colorOf = ({ annotations }: Piece): string =>
  (annotations.color ?? 'default').replace(/_background$/, '_bg');
const lookOf = (piece: Piece): string =>
  JSON.stringify([
    PLAIN.map((style) => piece.annotations[style] === true),
    colorOf(piece),
    piece.link,
  ]);
const keyOf = (piece: Piece): string =>
  piece.text + lookOf(piece) + (piece.solid ? JSON.stringify(piece.solid) : '');

const isSpace = (text: string | undefined): boolean => text === undefined || /\s/.test(text);
const isPunctuation = (text: string): boolean => /[\p{P}\p{S}]/u.test(text);

/** Whether a marker between these can begin (`side` 1) or end (-1) something, as CommonMark has it. */
function isFlanking(before: string | undefined, after: string | undefined, isStrict: boolean) {
  if (isSpace(after)) return false;
  return !isStrict || !isPunctuation(after!) || isSpace(before) || isPunctuation(before!);
}

/**
 * Follows the text of a block through Markdown. Knowing what has to come, it cannot take a character for markup or the
 * other way round without noticing: then there is no result.
 */
function follow(
  markdown: string,
  start: number,
  pieces: readonly Piece[],
  { isStrict = false, underscores = false } = {},
): Place | undefined {
  const cells: Cell[] = [];
  const open: (Tag & { name: string })[] = [];
  let p = start;

  const push = (length: number, tag: Partial<Tag> & Pick<Tag, 'close'>, name: string) => {
    open.push({ styles: [], from: p, to: 0, first: cells.length, last: 0, ...tag, name });
    p += length;
  };
  const pop = (length: number) => {
    p += length;
    Object.assign(open.pop()!, { to: p, last: cells.length - 1 });
  };
  const closes = (): number => {
    const top = open.at(-1);
    if (!top || top.first === cells.length) return 0;
    if (top.isLink) {
      const [target] =
        at(/\]\((?:<[^>\n]*>|(?:\\.|[^()\s\\]|\((?:\\.|[^()\s\\])*\))*)\)/y, markdown, p) ?? [];
      return target?.length ?? 0;
    }
    if (!markdown.startsWith(top.close, p)) return 0;
    const isEnd =
      !top.isMarker || isFlanking(markdown[p + top.close.length], markdown[p - 1], isStrict);
    return isEnd ? top.close.length : 0;
  };
  const markup = (): boolean => {
    const length = closes();
    if (length > 0) {
      pop(length);
      return true;
    }
    if (open.at(-1)?.styles[0] === 'code') return false;
    const tag = at(OPEN, markdown, p);
    if (tag) {
      const [whole, name, attributes = ''] = tag;
      const color = attribute(attributes, 'color');
      const isAnchor = attribute(attributes, 'discussion-urls') !== undefined;
      const styles = STYLES[name!] ? [STYLES[name!]!] : [];
      if (attribute(attributes, 'underline') === 'true') styles.push('underline');
      push(
        whole.length,
        {
          styles,
          close: `</${name}>`,
          ...(color && { color }),
          ...(isAnchor && { comment: whole }),
        },
        name!,
      );
      return true;
    }
    const ticks = at(/`+/y, markdown, p)?.[0];
    if (ticks) {
      push(ticks.length, { styles: ['code'], close: ticks }, 'code');
      return true;
    }
    if (markdown[p] === '[') {
      push(1, { isLink: true, close: ']' }, 'link');
      return true;
    }
    for (const marker of ['**', '~~', '*', ...(underscores ? ['_'] : [])]) {
      if (!markdown.startsWith(marker, p)) continue;
      if (!isFlanking(markdown[p - 1], markdown[p + marker.length], isStrict)) continue;
      push(marker.length, { styles: [STYLES[marker]!], close: marker, isMarker: true }, marker);
      return true;
    }
    return false;
  };
  const character = ({ text, solid }: Piece): number => {
    if (solid) return at(SOLID, markdown, p)?.[0].length ?? 0;
    if (open.at(-1)?.styles[0] === 'code') return markdown[p] === text ? 1 : 0;
    if (text === '\n') return at(BREAK, markdown, p)?.[0].length ?? 0;
    const entity = at(ENTITY, markdown, p);
    if (entity) {
      const [whole, name, code] = entity;
      if ((name ? ENTITIES[name] : String.fromCharCode(Number(code))) === text) return whole.length;
    }
    if (markdown[p] === '\\' && markdown[p + 1] === text) return 2;
    return markdown[p] === text ? 1 : 0;
  };

  for (const [i, piece] of pieces.entries()) {
    while (markup());
    const length = character(piece);
    // Spaces at the end may be missing.
    if (length === 0 && pieces.slice(i).some(({ text }) => !isSpace(text))) return undefined;
    cells.push({ from: p, to: p + length, tags: [...open] });
    p += length;
  }
  for (let length: number; (length = closes()) > 0;) pop(length);
  if (open.length > 0) return undefined;
  const looksRight = cells.every(({ tags }, i) => {
    const piece = pieces[i]!;
    if (isSpace(piece.text)) return true;
    const has = new Set(tags.flatMap(({ styles }) => styles));
    const color = tags.findLast((tag) => tag.color)?.color ?? 'default';
    return (
      color === colorOf(piece) &&
      PLAIN.every((style) => has.has(style) === (piece.annotations[style] === true))
    );
  });
  return looksRight ? { from: start, to: p, cells } : undefined;
}

type Reader = (markdown: string, pieces: readonly Piece[]) => Place | undefined;

/** Finds the text of a block that has a comment on some of its words. */
function find(
  markdown: string,
  id: string,
  pieces: readonly Piece[],
): { place: Place; again: Reader } | undefined {
  const breaks = pieces.filter(({ text }) => text === '\n').length;
  for (const { from: anchor, urls } of anchors(markdown)) {
    const blocks = urls.split(',').map(blockIn);
    if (!blocks.includes(undefined) && !blocks.includes(bareId(id))) continue;
    let line = markdown.lastIndexOf('\n', anchor - 1) + 1;
    for (let i = 0; i <= breaks; i++) {
      for (const prefix of PREFIXES) {
        const length = at(prefix, markdown, line)?.[0].length;
        if (length === undefined) continue;
        for (const options of [
          { isStrict: true },
          {},
          { isStrict: true, underscores: true },
          { underscores: true },
        ]) {
          const again: Reader = (text, all) => {
            const place = follow(text, line + length, all, options);
            return place && at(REST, text, place.to) ? place : undefined;
          };
          const place = again(markdown, pieces);
          if (place && place.to > anchor) return { place, again };
        }
      }
      if (line === 0) break;
      line = markdown.lastIndexOf('\n', line - 2) + 1;
    }
  }
  return undefined;
}

const piecesIn = (items: readonly unknown[]): Piece[] =>
  (items as NotionRichText[]).flatMap(piecesOf);

/** Whether the block has this text, looks included, as far as the page's Markdown can say. */
export const isWritten = (
  markdown: string,
  id: string,
  text: readonly Record<string, unknown>[],
): boolean => find(markdown, id, piecesIn(text)) !== undefined;

/** Whether the block has this text, looks included. Addresses that Notion has made links of are no difference. */
export function hasText(block: NotionBlock, text: readonly Record<string, unknown>[]): boolean {
  const is = trimmed(piecesIn(richText(bodyOf(block).rich_text)));
  const wanted = trimmed(piecesIn(text));
  const same = (piece: Piece, other: Piece) =>
    isSpace(piece.text)
      ? piece.text === other.text
      : keyOf(piece) === keyOf(other) || (!other.link && keyOf(unlinked(piece)) === keyOf(other));
  return is.length === wanted.length && is.every((piece, i) => same(piece, wanted[i]!));
}

/** Markdown has no spaces at the end of a paragraph. */
const trimmed = (pieces: readonly Piece[]): readonly Piece[] =>
  pieces.slice(0, pieces.findLastIndex(({ text }) => !isSpace(text)) + 1);

const unlinked = ({ link: _, ...piece }: Piece): Piece => piece;

class Unsafe extends Error {}

/**
 * What to replace, one after another, so that the block gets the new text. Each `old_str` is in the page once.
 * @param isWhole whether the Markdown is of the whole page. Otherwise as much as possible of the block is given.
 * @returns `undefined` if that cannot be told for certain
 */
export function replacements(
  markdown: string,
  block: NotionBlock,
  text: readonly Record<string, unknown>[],
  isWhole = true,
): Replacement[] | undefined {
  const before = piecesIn(richText(bodyOf(block).rich_text));
  const after = piecesIn(text);
  const found = find(markdown, block.id!, before);
  if (!found || after.every((piece) => isSpace(piece.text))) return undefined;
  for (const isMinimal of [true, false])
    try {
      return steps(markdown, before, after, found.again, { isWhole, isMinimal });
    } catch (error) {
      if (!(error instanceof Unsafe)) throw error;
    }
  return undefined;
}

/** More would make a request of too many replacements. */
const MOST_STEPS = 60;

function steps(
  markdown: string,
  before: readonly Piece[],
  after: readonly Piece[],
  read: Reader,
  { isWhole, isMinimal }: { isWhole: boolean; isMinimal: boolean },
): Replacement[] {
  const place = read(markdown, before);
  if (!place) throw new Unsafe();
  const hunks = isMinimal
    ? differences(before, after, place.cells)
    : [{ from: 0, to: before.length, added: after }];
  if (hunks.length > MOST_STEPS) throw new Unsafe();
  const out: Replacement[] = [];
  let pieces = [...before];
  // From the end, so that what comes before stays where it is.
  for (const { from, to, added } of hunks.reverse()) {
    const place = read(markdown, pieces);
    if (!place) throw new Unsafe();
    const edit = isMinimal
      ? replaced(markdown, place.cells, pieces, from, to, added)
      : everything(markdown, place, pieces, after);
    const { old_str, new_str, at } = unique(markdown, place, edit, isWhole);
    out.push({ old_str, new_str });
    markdown = markdown.slice(0, at) + new_str + markdown.slice(at + old_str.length);
    pieces = [...pieces.slice(0, from), ...added, ...pieces.slice(to)];
    if (!read(markdown, pieces)) throw new Unsafe();
  }
  return out;
}

interface Hunk {
  from: number;
  to: number;
  added: readonly Piece[];
}

const saysOf = ({ text, solid }: Piece): string => text + (solid ? JSON.stringify(solid) : '');

/** Words under a comment that are in both texts once stay what they are. Between them, the words are compared. */
function differences(
  before: readonly Piece[],
  after: readonly Piece[],
  cells: readonly Cell[],
): Hunk[] {
  const [old, now] = [before.map(saysOf), after.map(saysOf)];
  const find = (all: string[], words: string[]) =>
    all.flatMap((_, i) => (words.every((word, j) => all[i + j] === word) ? [i] : []));
  const out: Hunk[] = [];
  let [from, start] = [0, 0];
  const compareTo = (to: number, end: number) => {
    out.push(
      ...comparedByWords(
        before.slice(from, to),
        after.slice(start, end),
        cells.slice(from, to),
      ).map((hunk) => ({ ...hunk, from: hunk.from + from, to: hunk.to + from })),
    );
    [from, start] = [to, end];
  };
  for (const { first, last } of new Set(cells.flatMap(commentsOf))) {
    const words = old.slice(first, last + 1);
    const [at, ...others] = find(now, words);
    if (first < from || at === undefined || at < start) continue;
    if (others.length > 0 || find(old, words).length > 1) continue;
    compareTo(first, at);
    compareTo(last + 1, at + words.length);
  }
  compareTo(before.length, after.length);
  return out;
}

function comparedByWords(
  before: readonly Piece[],
  after: readonly Piece[],
  cells: readonly Cell[],
): Hunk[] {
  const isWord = (piece?: Piece) =>
    piece && !piece.solid && /[\p{L}\p{N}\p{M}\ud800-\udfff]/u.test(piece.text);
  // Whatever they look like, or a change of looks would hide which words are the same.
  const tokens = (pieces: readonly Piece[]) => {
    const out: { from: number; to: number; key: string }[] = [];
    for (let from = 0; from < pieces.length;) {
      let to = from + 1;
      if (isWord(pieces[from])) while (isWord(pieces[to])) to++;
      const key = pieces.slice(from, to).map(saysOf);
      out.push({ from, to, key: key.join('') });
      from = to;
    }
    return out;
  };
  const [a, b] = [tokens(before), tokens(after)];
  const hunks: Hunk[] = [];
  for (const step of compare(a, b)) {
    if ('removed' in step) {
      const [[from, to], [start, end]] = [step.removed, step.added];
      const hunk = {
        from: a[from]?.from ?? before.length,
        to: a[to]?.from ?? before.length,
        added: after.slice(b[start]?.from ?? after.length, b[end]?.from ?? after.length),
      };
      hunks.push(hunk);
      continue;
    }
    const [{ from, to }, { from: start }] = [a[step.kept[0]]!, b[step.kept[1]]!];
    for (let i = from; i < to; i++) {
      const piece = after[start + i - from]!;
      if (keyOf(piece) === keyOf(before[i]!)) continue;
      const last = hunks.at(-1);
      const isNext =
        last?.to === i && last.to - last.from === last.added.length && last.to > last.from;
      if (isNext && sameTags(cells[i - 1]!, cells[i]!)) {
        hunks[hunks.length - 1] = { from: last.from, to: i + 1, added: [...last.added, piece] };
      } else hunks.push({ from: i, to: i + 1, added: [piece] });
    }
  }
  return hunks;
}

const sameTags = (a: Cell, b: Cell): boolean =>
  a.tags.length === b.tags.length && a.tags.every((tag) => b.tags.includes(tag));

/** A character of the new text, with the comments that it is under. */
interface Unit {
  piece: Piece;
  comments: Tag[];
  /** Its Markdown, if it can only be copied. */
  copy?: string;
}

interface Edit {
  from: number;
  to: number;
  text: string;
}

const commentsOf = (cell: Cell | undefined): Tag[] => cell?.tags.filter((tag) => tag.comment) ?? [];
const common = <T>(lists: readonly T[][]): T[] =>
  lists.length === 0 ? [] : lists[0]!.filter((item) => lists.every((list) => list.includes(item)));

function unitsOf(
  markdown: string,
  cells: readonly Cell[],
  pieces: readonly Piece[],
  from: number,
  to: number,
): Unit[] {
  return pieces.slice(from, to).map((piece, i) => {
    const cell = cells[from + i]!;
    const isCopied = piece.solid || piece.text === '\n';
    return {
      piece,
      comments: commentsOf(cell),
      ...(isCopied && { copy: markdown.slice(cell.from, cell.to) }),
    };
  });
}

/** New text, in place of what is from `from` to `to`. It is under a comment if all that it replaces is, or is around it. */
function addedUnits(
  markdown: string,
  cells: readonly Cell[],
  pieces: readonly Piece[],
  { from, to, added }: Hunk,
): Unit[] {
  const removed = cells.slice(from, to).map(commentsOf);
  const comments = common(
    removed.length > 0 ? removed : [commentsOf(cells[from - 1]), commentsOf(cells[from])],
  );
  return added.map((piece) => {
    if (!piece.solid && piece.text !== '\n') return { piece, comments };
    const i = pieces.findIndex((other) => keyOf(other) === keyOf(piece));
    if (i < 0) return { piece, comments, copy: mentionIn(piece) };
    return { piece, comments, copy: markdown.slice(cells[i]!.from, cells[i]!.to) };
  });
}

/** Markdown for a mention that is not in the text yet. */
function mentionIn({ solid }: Piece): string {
  const { type, date, page } = (solid?.mention ?? {}) as {
    type?: string;
    date?: { start: string; end?: string; time_zone?: string };
    page?: { id: string };
  };
  if (type === 'page') return `<mention url="https://www.notion.so/${bareId(page!.id)}" />`;
  if (type !== 'date' || /[Z+]|T.*-/.test(`${date!.start}${date!.end ?? ''}`)) throw new Unsafe();
  const [start, startTime] = date!.start.split('T');
  const [end, endTime] = (date!.end ?? '').split('T');
  const attributes = {
    start,
    end,
    'start-time': startTime?.slice(0, 5),
    'end-time': endTime?.slice(0, 5),
    'time-zone': date!.time_zone,
  };
  const all = Object.entries(attributes).flatMap(([name, value]) =>
    value ? [`${name}="${value}"`] : [],
  );
  return `<date ${all.join(' ')} />`;
}

function replaced(
  markdown: string,
  cells: readonly Cell[],
  pieces: readonly Piece[],
  from: number,
  to: number,
  added: readonly Piece[],
): Edit {
  const units = addedUnits(markdown, cells, pieces, { from, to, added });
  if (from < to) return within(markdown, cells, pieces, from, to, from, to, units);
  // What is added goes with what is before or after it.
  const ways = [from - 1, from].flatMap((beside) =>
    beside < 0 || beside >= cells.length
      ? []
      : [within(markdown, cells, pieces, beside, beside + 1, from, to, units)],
  );
  const cost = ({ from, to }: Edit) =>
    to - from + (markdown.slice(from, to).includes('discussion-urls') ? 1e6 : 0);
  return ways.sort((a, b) => cost(a) - cost(b))[0]!;
}

/**
 * Writes the text from `start` to `end` again, where `from` to `to` is replaced. More is written if markup begins or ends
 * in it, or does not fit the new text.
 */
function within(
  markdown: string,
  cells: readonly Cell[],
  pieces: readonly Piece[],
  start: number,
  end: number,
  from: number,
  to: number,
  added: readonly Unit[],
): Edit {
  let around = cells[start]!.tags.filter((tag, i) => cells[end - 1]!.tags[i] === tag);
  for (;;) {
    const opening = cells[start]!.tags[around.length];
    const closing = cells[end - 1]!.tags[around.length];
    const first = opening ? opening.first : start;
    const last = closing ? closing.last + 1 : end;
    const units = [
      ...unitsOf(markdown, cells, pieces, first, from),
      ...added,
      ...unitsOf(markdown, cells, pieces, to, last),
    ];
    const tag = around.at(-1);
    if (tag && !fits(tag, units, first, last, pieces)) {
      around = around.slice(0, -1);
      continue;
    }
    return {
      from: opening ? opening.from : cells[start]!.from,
      to: closing ? closing.to : cells[end - 1]!.to,
      text: written(units, around, first === 0 || pieces[first - 1]?.text === '\n'),
    };
  }
}

/** Whether these can be inside the markup, in place of what is there from `first` to `last`. */
function fits(
  tag: Tag,
  units: readonly Unit[],
  first: number,
  last: number,
  pieces: readonly Piece[],
): boolean {
  if (units.length === 0 && first <= tag.first && last > tag.last) return false;
  if (tag.isMarker && (first <= tag.first || last > tag.last)) return false;
  const { link } = pieces[tag.first]!;
  return units.every(
    ({ piece, comments }) =>
      tag.styles.every((style) => piece.annotations[style]) &&
      (!tag.color || tag.color === colorOf(piece)) &&
      (!tag.isLink || piece.link === link) &&
      (!tag.comment || comments.includes(tag)),
  );
}

/** The whole text again, for where the pieces do not fit together. */
function everything(
  markdown: string,
  { from, to, cells }: Place,
  before: readonly Piece[],
  after: readonly Piece[],
): Edit {
  const units: Unit[] = [];
  let done = 0;
  for (const hunk of differences(before, after, cells)) {
    units.push(...unitsOf(markdown, cells, before, done, hunk.from));
    units.push(...addedUnits(markdown, cells, before, hunk));
    done = hunk.to;
  }
  units.push(...unitsOf(markdown, cells, before, done, before.length));
  return { from, to, text: written(units, [], true) };
}

const runs = <T>(items: readonly T[], isSame: (a: T, b: T) => boolean): T[][] => {
  const out: T[][] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (last && isSame(last[0]!, item)) last.push(item);
    else out.push([item]);
  }
  return out;
};

/** Markdown for some text. Tags are used and not `**`, which would depend on what is beside it. */
function written(units: readonly Unit[], around: readonly Tag[], isStart: boolean): string {
  const inside = (all: readonly Unit[], depth: number, color: string | undefined): string =>
    runs(all, (a, b) => a.comments[depth] === b.comments[depth])
      .map((some) => {
        const tag = some[0]!.comments[depth];
        if (!tag) return looks(some, color);
        const text = inside(some, depth + 1, tag.color ?? color);
        return around.includes(tag) ? text : `${tag.comment}${text}${tag.close}`;
      })
      .join('');
  const looks = (all: readonly Unit[], color: string | undefined): string =>
    runs(all, (a, b) => lookOf(a.piece) === lookOf(b.piece))
      .map((some) => {
        const { annotations, link } = some[0]!.piece;
        const known = new Set(around.flatMap(({ styles }) => styles));
        const isRaw = known.has('code');
        const isCode = annotations.code === true;
        let text = '';
        for (const { piece, copy } of some) text += copy ?? (isCode ? piece.text : escaped(piece));
        if (isCode && /[`\n]/.test(text)) throw new Unsafe();
        if (!isCode) text = text.replace(/:(?=[\w+-]+:)/g, '\\:');
        if (isCode && !isRaw) text = `\`${text}\``;
        for (const [name, style] of TAGS)
          if (annotations[style] && !known.has(style)) text = `<${name}>${text}</${name}>`;
        const own = colorOf(some[0]!.piece);
        if (color === undefined && own !== 'default') text = `<span color="${own}">${text}</span>`;
        else if (color !== undefined && color !== own && text.trim() !== '') throw new Unsafe();
        if (!link || around.some(({ isLink }) => isLink)) return text;
        if (/[\s()<>\\]/.test(link)) throw new Unsafe();
        return `[${text}](${link})`;
      })
      .join('');
  const text = inside(units, 0, around.findLast((tag) => tag.color)?.color);
  if (!isStart) return text;
  // It must not become an indentation, a list or a heading.
  if (/^\s/.test(text)) throw new Unsafe();
  return text.replace(/^[-+#=]/, '\\$&').replace(/^(\d+)([.)])/, '$1\\$2');
}

const TAGS = [
  ['b', 'bold'],
  ['i', 'italic'],
  ['s', 'strikethrough'],
  ['u', 'underline'],
] as const satisfies [string, Style][];

const escaped = ({ text }: Piece): string => text.replace(/[\\*_~`$[\]<>{}|^&]/, '\\$&');

/** Takes in as much of what is around the edit as makes it the only place in the page. */
function unique(
  markdown: string,
  { from, to, cells }: Place,
  edit: Edit,
  isWhole: boolean,
): Replacement & { at: number } {
  let { from: start, to: end } = edit;
  const isOnly = () => {
    const old = markdown.slice(start, end);
    return old !== '' && markdown.indexOf(old) === start && markdown.indexOf(old, start + 1) < 0;
  };
  if (!isWhole) [start, end] = [from, to];
  while (!isOnly()) {
    if (start <= from && end >= to) throw new Unsafe();
    // A word more at each side.
    for (let i = 0; i < WIDER; i++) {
      start = cells.findLast((cell) => cell.from < start)?.from ?? from;
      end = cells.find((cell) => cell.to > end)?.to ?? to;
    }
  }
  return {
    at: start,
    old_str: markdown.slice(start, end),
    new_str: markdown.slice(start, edit.from) + edit.text + markdown.slice(edit.to, end),
  };
}

const WIDER = 8;
