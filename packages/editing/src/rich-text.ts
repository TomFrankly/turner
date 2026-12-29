import type { Inline, InlineStyle, Mention } from '@turner/core';

/** What a stretch of text has besides its characters. */
export interface Marks {
  readonly styles: readonly InlineStyle[];
  readonly link?: string;
  /** TeX of an equation. */
  readonly equation?: string;
  /** The text stands for something else, and the caret passes over the whole of it, as over an equation. */
  readonly atom?: true;
  /** What an atom stands for. */
  readonly mention?: Mention;
}

interface Span {
  readonly length: number;
  readonly marks: Marks;
}

export const PLAIN: Marks = { styles: [] };

const isWhole = ({ atom, equation }: Marks): boolean => atom === true || equation !== undefined;

const sameMarks = (a: Marks, b: Marks): boolean =>
  a === b ||
  (a.link === b.link &&
    a.equation === b.equation &&
    a.atom === b.atom &&
    (a.mention === b.mention || JSON.stringify(a.mention) === JSON.stringify(b.mention)) &&
    a.styles.length === b.styles.length &&
    a.styles.every((style) => b.styles.includes(style)));

/**
 * The text of one paragraph with its marks. Never changes: every operation gives a new one. Offsets count UTF-16
 * units of the runs' texts, and a line break within the paragraph as one, being "\n" here.
 */
export class RichText {
  static readonly empty = new RichText('', []);

  private constructor(
    readonly text: string,
    private readonly spans: readonly Span[],
    /** The runs that this was made of, given back untouched if nothing was changed. */
    private readonly source?: Inline[],
  ) {}

  static of(inlines: Inline[]): RichText {
    let text = '';
    const spans: Span[] = [];
    for (const inline of inlines) {
      const { text: words, styles = [], link, equation, atom, mention, break: lineBreak } = inline;
      const own = words + (lineBreak ? '\n' : '');
      if (!own) continue;
      text += own;
      const marks: Marks = {
        styles,
        ...(link !== undefined && { link }),
        ...(equation !== undefined && { equation }),
        ...(atom && { atom }),
        ...(mention && { mention }),
      };
      // The end of a line is no part of what comes before it.
      if (!isWhole(marks) || !lineBreak) spans.push({ length: own.length, marks });
      else {
        if (words) spans.push({ length: words.length, marks });
        spans.push({ length: 1, marks: PLAIN });
      }
    }
    return new RichText(text, spans, inlines);
  }

  static plain(text: string, marks: Marks = PLAIN): RichText {
    return text ? new RichText(text, [{ length: text.length, marks }]) : RichText.empty;
  }

  get length(): number {
    return this.text.length;
  }

  toInlines(): Inline[] {
    if (this.source) return this.source;
    const inlines: Inline[] = [];
    let at = 0;
    for (const { length, marks } of this.spans) {
      const { styles, link, equation, atom, mention } = marks;
      const lines = this.text.slice(at, at + length).split('\n');
      at += length;
      lines.forEach((text, i) => {
        const breaks = i < lines.length - 1;
        if (!text && !breaks) return;
        const last = inlines.at(-1);
        if (!text && last && !last.break) inlines[inlines.length - 1] = { ...last, break: true };
        else
          inlines.push({
            text,
            ...(styles.length > 0 && { styles: [...styles] }),
            ...(link !== undefined && { link }),
            ...(equation !== undefined && { equation }),
            ...(atom && { atom }),
            ...(mention && { mention }),
            ...(breaks && { break: true }),
          });
      });
    }
    return inlines;
  }

  slice(from: number, to = this.length): RichText {
    if (from <= 0 && to >= this.length) return this;
    if (from >= to) return RichText.empty;
    const spans: Span[] = [];
    let at = 0;
    for (const { length, marks } of this.spans) {
      const within = Math.min(to, at + length) - Math.max(from, at);
      if (within > 0) spans.push({ length: within, marks });
      at += length;
    }
    return new RichText(this.text.slice(from, to), spans);
  }

  concat(other: RichText): RichText {
    if (!other.length) return this;
    if (!this.length) return other;
    const spans = [...this.spans];
    const [last, first] = [spans.at(-1)!, other.spans[0]!];
    const joined = sameMarks(last.marks, first.marks) && !isWhole(last.marks);
    if (joined) spans[spans.length - 1] = { ...last, length: last.length + first.length };
    return new RichText(this.text + other.text, [...spans, ...other.spans.slice(joined ? 1 : 0)]);
  }

  replace(from: number, to: number, by: RichText = RichText.empty): RichText {
    return this.slice(0, from).concat(by).concat(this.slice(to));
  }

  /**
   * The marks that text typed at `offset` takes on: those of the character before it, or at the start of a line of
   * the one after. A link is carried on only from within.
   */
  marksAt(offset: number): Marks {
    const lineStart = offset === 0 || this.text[offset - 1] === '\n';
    const beside = this.at(lineStart ? offset : offset - 1);
    if (!beside || isWhole(beside)) return PLAIN;
    const { styles, link } = beside;
    const inside = link !== undefined && !lineStart && this.at(offset)?.link === link;
    return inside ? { styles, link } : { styles };
  }

  /** Whether all characters of the range have this style. */
  has(style: InlineStyle, from: number, to: number): boolean {
    let at = 0;
    for (const { length, marks } of this.spans) {
      if (at < to && at + length > from && !marks.styles.includes(style)) return false;
      at += length;
    }
    return true;
  }

  styled(style: InlineStyle, on: boolean, from = 0, to = this.length): RichText {
    const middle = this.slice(from, to);
    let changed = RichText.empty;
    let at = 0;
    for (const { length, marks } of middle.spans) {
      const others = marks.styles.filter((other) => other !== style);
      const styles = on ? [...others, style] : others;
      const piece = middle.text.slice(at, at + length);
      changed = changed.concat(new RichText(piece, [{ length, marks: { ...marks, styles } }]));
      at += length;
    }
    return this.replace(from, to, changed);
  }

  get isPlain(): boolean {
    return this.spans.every(({ marks }) => sameMarks(marks, PLAIN));
  }

  linked(link: string): RichText {
    const spans = this.spans.map(({ length, marks }) => ({ length, marks: { ...marks, link } }));
    return new RichText(this.text, spans);
  }

  /** The nearest offset in this direction that is not within an atom. */
  clear(offset: number, direction: -1 | 1): number {
    let at = 0;
    for (const { length, marks } of this.spans) {
      if (isWhole(marks) && offset > at && offset < at + length)
        return direction < 0 ? at : at + length;
      at += length;
    }
    return Math.max(0, Math.min(this.length, offset));
  }

  equals(other: RichText): boolean {
    if (this === other) return true;
    if (this.text !== other.text) return false;
    const [a, b] = [this.merged(), other.merged()];
    return (
      a.length === b.length &&
      a.every((span, i) => span.length === b[i]!.length && sameMarks(span.marks, b[i]!.marks))
    );
  }

  private at(offset: number): Marks | undefined {
    let end = 0;
    for (const { length, marks } of this.spans) if (offset < (end += length)) return marks;
    return undefined;
  }

  private merged(): Span[] {
    const spans: Span[] = [];
    for (const span of this.spans) {
      const last = spans.at(-1);
      if (last && sameMarks(last.marks, span.marks) && !isWhole(span.marks))
        spans[spans.length - 1] = { ...last, length: last.length + span.length };
      else spans.push(span);
    }
    return spans;
  }
}

const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const words = new Intl.Segmenter(undefined, { granularity: 'word' });

/** The next place for the caret in this direction: past a whole character, however it is encoded, or a word. */
export function step(
  rich: RichText,
  offset: number,
  direction: -1 | 1,
  unit: 'character' | 'word',
): number {
  const { text } = rich;
  const far = direction < 0 ? 0 : text.length;
  let to = far;
  if (unit === 'word') {
    for (const { segment, index, isWordLike } of words.segment(text)) {
      if (!isWordLike) continue;
      const end = index + segment.length;
      if (direction < 0 && index >= offset) break;
      if (direction < 0) to = index;
      else if (end > offset) {
        to = end;
        break;
      }
    }
  } else {
    // No character spans a space, so the search can start at one: a long paragraph is not divided at every key.
    const start = offset < 2 ? 0 : Math.max(0, text.lastIndexOf(' ', offset - 2));
    for (const { segment, index } of characters.segment(text.slice(start))) {
      const [begin, end] = [start + index, start + index + segment.length];
      if (direction < 0 && begin >= offset) break;
      if (direction < 0) to = begin;
      else if (end > offset) {
        to = end;
        break;
      }
    }
  }
  return rich.clear(to, direction);
}

/** The word around or beside an offset, for a double click. */
export function wordAt({ text }: RichText, offset: number): { from: number; to: number } {
  let found = { from: offset, to: offset };
  for (const { segment, index, isWordLike } of words.segment(text)) {
    const to = index + segment.length;
    if (index > offset) break;
    if (to < offset) continue;
    if (index === offset && !isWordLike && found.to > found.from) break;
    found = { from: index, to };
  }
  return found;
}
