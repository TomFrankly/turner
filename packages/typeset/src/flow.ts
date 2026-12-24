import type { Block, DisplayItem, Inline } from '@turner/core';
import type { Hyphenator } from './hyphenate.ts';
import { makeInitial } from './initial.ts';
import { asterism, type Ornament } from './ornaments.ts';
import type { FlowBlock } from './paginate.ts';
import type { Steps } from './steps.ts';
import { Paragraph, type ParagraphShape } from './paragraph.ts';
import { TextShaper, type StyledRun, type TextStyle } from './text.ts';

/** How far a line count may stray from the best one in the hope of a better page. */
const LOOSENESS = 2;

export interface FlowContext {
  shaper: TextShaper;
  hyphenator: Hyphenator;
  measure: number;
}

interface Column {
  left: number;
  right: number;
  size: number;
  italic: boolean;
}

export function drawOrnament(
  ornament: Ornament,
  x: number,
  y: number,
  width: number,
  color?: 'accent' | 'muted',
): DisplayItem {
  const scale = Math.round((width / ornament.width) * 1e4) / 1e4;
  const item: DisplayItem = {
    type: 'path',
    d: ornament.d,
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    scale,
  };
  if (color) item.color = color;
  return item;
}

export const space = (lines: number, visible = false): FlowBlock => ({
  kind: 'space',
  options: [{ lines, cost: 0 }],
  minHead: 0,
  minTail: 0,
  visibleSpace: visible,
});

/** A block of fixed depth that stays in one piece. */
export const solid = (lines: number, draw: (x: number, y: number) => DisplayItem[]): FlowBlock => ({
  kind: 'text',
  options: [{ lines, cost: 0 }],
  minHead: lines,
  minTail: lines,
  draw: (_, line, x, y) => (line === 0 ? draw(x, y) : []),
});

/** Turns the semantic blocks of a section into measured blocks on the baseline grid. */
export class FlowBuilder {
  readonly blocks: FlowBlock[] = [];
  readonly #context: FlowContext;
  readonly #base: number;
  /** The next paragraph starts something, so it takes no indent. */
  #flush = true;
  /** Rows still to be indented beside an initial, when its paragraph was too short. */
  #beside: number[] = [];

  constructor(context: FlowContext) {
    this.#context = context;
    this.#base = context.shaper.style.fontSize;
  }

  /** Adds a section's blocks. With `initial`, the first paragraph opens with a drop capital. */
  *section(blocks: readonly Block[], initial: boolean): Steps<void> {
    const column: Column = { left: 0, right: 0, size: this.#base, italic: false };
    for (const [i, block] of blocks.entries()) {
      if (i === 0 && initial && block.type === 'paragraph') {
        if (yield* this.#opening(block.inlines)) continue;
      }
      yield* this.#block(block, column);
    }
  }

  #push(block: FlowBlock): void {
    this.blocks.push(block);
  }

  /** Vertical space; adjacent spaces merge into the larger. */
  #space(lines: number, visible = false): void {
    const last = this.blocks[this.blocks.length - 1];
    if (!last) return;
    if (last.kind === 'space') {
      const option = last.options[0]!;
      option.lines = Math.max(option.lines, lines);
      last.visibleSpace ||= visible;
    } else this.#push(space(lines, visible));
  }

  #keepWithPrevious(): void {
    const last = this.blocks[this.blocks.length - 1];
    if (last) last.keepWithNext = true;
  }

  *#block(block: Block, column: Column): Steps<void> {
    yield;
    const { shaper } = this.#context;
    const text = this.#textStyle(column);
    switch (block.type) {
      case 'paragraph': {
        const indent = this.#flush || block.continuation ? 0 : shaper.style.indent * this.#base;
        this.#flush = false;
        yield* this.#paragraph(shaper.fromInlines, block.inlines, text, column, indent);
        break;
      }
      case 'heading': {
        this.#space(1);
        const style =
          block.level === 1
            ? shaper.smallCaps(this.#base * 1.08, 0.12)
            : block.level === 2
              ? shaper.smallCaps(this.#base, 0.08)
              : shaper.body({ face: 'italic' });
        yield* this.#centered(
          shaper.fromInlines(block.inlines, style).map((r) => ({ ...r, style })),
          block.inlines,
        );
        this.#keepWithPrevious();
        this.#flush = true;
        break;
      }
      case 'quote': {
        this.#space(1);
        this.#flush = true;
        const inset = 1.5 * this.#base;
        const inner: Column =
          block.variant === 'inscription'
            ? { ...column, left: column.left + 2 * inset, right: column.right + 2 * inset }
            : { ...column, left: column.left + inset, right: column.right + inset };
        if (block.variant === 'extract') inner.size = column.size * 0.94;
        for (const child of block.blocks) {
          if (block.variant === 'inscription' && child.type === 'paragraph') {
            yield* this.#centered(this.#capsRuns(child.inlines), child.inlines, inner);
          } else yield* this.#block(child, inner);
        }
        this.#space(1);
        // A paragraph after a quotation is a new one unless the source says otherwise.
        this.#flush = false;
        break;
      }
      case 'verse':
        yield* this.#verse(block, column);
        break;
      case 'attribution': {
        // It belongs to the lines above, so it closes up to them.
        if (this.blocks[this.blocks.length - 1]?.kind === 'space') this.blocks.pop();
        this.#keepWithPrevious();
        const { measure } = this.#context;
        const runs = shaper.fromInlines(block.inlines, text);
        const shape: ParagraphShape = {
          measure: measure - column.right - this.#base * 1.2,
          align: 'right',
          left: () => column.left,
        };
        yield* this.#set(runs, shape, block.inlines);
        break;
      }
      case 'break':
        this.#flush = true;
        if (block.ornament) {
          this.#space(1);
          this.#keepWithPrevious();
          const { measure } = this.#context;
          const mark = solid(1, (x, y) => [
            drawOrnament(asterism, x + measure / 2, y - 0.2 * this.#base, 30),
          ]);
          mark.keepWithNext = true;
          this.#push(mark);
          this.#space(1);
        } else this.#space(1, true);
        break;
    }
  }

  #textStyle(column: Column): TextStyle {
    return this.#context.shaper.body({
      size: column.size,
      face: column.italic ? 'italic' : 'roman',
    });
  }

  #capsRuns(inlines: readonly Inline[]): StyledRun[] {
    const style = this.#context.shaper.smallCaps(this.#base * 0.96, 0.07);
    return inlines.map(({ text }) => ({ text, style }));
  }

  *#paragraph(
    convert: TextShaper['fromInlines'],
    inlines: readonly Inline[],
    style: TextStyle,
    column: Column,
    indent: number,
  ): Steps<void> {
    const beside = this.#beside;
    this.#beside = [];
    const shape: ParagraphShape = {
      measure: this.#context.measure - column.right,
      align: 'justify',
      left: (n) => column.left + (beside[n] ?? 0) + (n === 0 ? indent : 0),
    };
    const runs = convert.call(this.#context.shaper, inlines, style);
    if (beside.length === 0) return yield* this.#set(runs, shape, inlines);
    const paragraph = yield* this.#compose(runs, shape);
    this.#fixed(paragraph, beside);
  }

  #compose(runs: StyledRun[], shape: ParagraphShape, final = true): Steps<Paragraph> {
    const { shaper, hyphenator } = this.#context;
    return Paragraph.compose(runs, shape, shaper, hyphenator, final);
  }

  /** Adds a paragraph, breaking it where its inlines force a new line. */
  *#set(runs: StyledRun[], shape: ParagraphShape, inlines: readonly Inline[]): Steps<void> {
    const pieces = splitAtBreaks(runs, inlines);
    for (const [i, piece] of pieces.entries()) {
      const continued: ParagraphShape = i === 0 ? shape : { ...shape, left: () => shape.left(1e6) };
      if (i > 0) this.#keepWithPrevious();
      this.#push(textBlock(yield* this.#compose(piece, continued, i === pieces.length - 1)));
    }
  }

  *#centered(runs: StyledRun[], inlines: readonly Inline[], column?: Column): Steps<void> {
    const { measure } = this.#context;
    const left = column?.left ?? measure * 0.08;
    const right = column?.right ?? measure * 0.08;
    const shape: ParagraphShape = { measure: measure - right, align: 'center', left: () => left };
    const pieces = splitAtBreaks(runs, inlines);
    for (const [i, piece] of pieces.entries()) {
      const last = i === pieces.length - 1;
      const block = textBlock(yield* this.#compose(piece, shape, last));
      this.#push({ ...block, minHead: 99, minTail: 99, keepWithNext: !column || !last });
    }
  }

  *#verse(verse: Extract<Block, { type: 'verse' }>, column: Column): Steps<void> {
    const { shaper, measure } = this.#context;
    const style = this.#textStyle(column);
    const step = this.#base * 1.2;
    const room = measure - column.left - column.right;
    const lines = verse.lines.map((line) => ({
      runs: shaper.fromInlines(line.inlines, style),
      indent: line.indent * step,
    }));
    const widest = Math.max(
      0,
      ...lines.map((l) => l.indent + (l.runs.length ? shaper.fragment(l.runs).width : 0)),
    );
    // The poem is centred on its longest line; lines that do not fit turn over with an indent.
    const left = column.left + Math.max(0, (room - widest) / 2);
    this.#space(1);
    for (const [i, { runs, indent }] of lines.entries()) {
      if (!runs.some((r) => r.text.trim())) {
        this.#space(1);
        continue;
      }
      const shape: ParagraphShape = {
        measure: measure - column.right,
        align: 'left',
        left: (n) => left + indent + (n > 0 ? 2 * step : 0),
      };
      if (i === lines.length - 1) this.#keepWithPrevious();
      const block = textBlock(yield* this.#compose(runs, shape));
      this.#push(i === 0 ? { ...block, keepWithNext: true } : block);
    }
    this.#space(1);
    this.#flush = false;
  }

  /** The first paragraph of a chapter. Returns false if it cannot carry an initial. */
  *#opening(inlines: readonly Inline[]): Steps<boolean> {
    const { shaper, measure } = this.#context;
    const initial = makeInitial(inlines, shaper.style.dropCapLines, shaper);
    if (!initial) return false;
    const paragraph = yield* this.#compose(initial.rest, {
      measure,
      align: 'justify',
      left: (n) => initial.indents[n] ?? 0,
    });
    this.#flush = false;
    const block = paragraph.bestCount >= initial.lines ? textBlock(paragraph) : null;
    if (block) {
      this.#push({
        ...block,
        options: block.options.filter((o) => o.lines >= initial.lines),
        draw: (option, line, x, y) => {
          const items = block.draw!(option, line, x, y);
          return line === 0 ? [...initial.draw(x, y), ...items] : items;
        },
      });
    } else this.#fixed(paragraph, initial.indents, initial.draw);
    return true;
  }

  /**
   * A paragraph that ends before the initial does. It keeps its best setting, so that the rows
   * left over can be promised to the paragraph after it.
   */
  #fixed(
    paragraph: Paragraph,
    indents: number[],
    decorate?: (x: number, y: number) => DisplayItem[],
  ): void {
    const count = paragraph.bestCount;
    this.#beside = indents.slice(count);
    this.#push({
      kind: 'text',
      options: [{ lines: count, cost: 0 }],
      minHead: count,
      minTail: count,
      keepWithNext: this.#beside.length > 0,
      draw: (_, line, x, y) => [
        ...(line === 0 && decorate ? decorate(x, y) : []),
        ...paragraph.draw(count, line, x, y),
      ],
    });
  }

  /** Call after the last section: gives an initial the depth its text did not fill. */
  finish(): FlowBlock[] {
    if (this.#beside.length > 0) this.#push(space(this.#beside.length));
    this.#beside = [];
    return this.blocks;
  }
}

/** Groups runs into lines or paragraphs that end where an inline forces a break. */
function splitAtBreaks(runs: StyledRun[], inlines: readonly Inline[]): StyledRun[][] {
  const pieces: StyledRun[][] = [[]];
  runs.forEach((run, i) => {
    pieces[pieces.length - 1]!.push(run);
    if (inlines[i]?.break) pieces.push([]);
  });
  return pieces.filter((p) => p.some((r) => r.text.trim()));
}

function textBlock(paragraph: Paragraph): FlowBlock {
  const best = paragraph.bestCount;
  const least = paragraph.settings.get(best)!.demerits;
  // Verse and centred matter are broken for sense; only justified text can give or take a line.
  const looseness = paragraph.shape.align === 'justify' ? LOOSENESS : 0;
  const counts = [...paragraph.settings.keys()]
    .filter((c) => Math.abs(c - best) <= looseness)
    .sort((a, b) => Math.abs(a - best) - Math.abs(b - best));
  return {
    kind: 'text',
    options: counts.map((c) => ({
      lines: c,
      cost: (paragraph.settings.get(c)!.demerits - least) / 4,
    })),
    minHead: 2,
    minTail: 2,
    endsInHyphen: (option, line) => paragraph.endsInHyphen(counts[option]!, line),
    draw: (option, line, x, y) => paragraph.draw(counts[option]!, line, x, y),
  };
}
