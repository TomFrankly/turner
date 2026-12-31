import type {
  Block,
  CodeBlock,
  DisplayItem,
  EquationBlock,
  ImageBlock,
  Inline,
  ListBlock,
  TableBlock,
} from '@turner/core';
import { isEditable, partId } from '@turner/core';
import type { Hyphenator } from './hyphenate.ts';
import { makeInitial } from './initial.ts';
import { graphemes, IDEOGRAPH } from './fallback.ts';
import { asterism, openBox, tickedBox, type Ornament } from './ornaments.ts';
import type { FlowBlock } from './paginate.ts';
import { roman } from './numerals.ts';
import type { LayoutMemory, Remembered, Source } from './memory.ts';
import type { CaretLine, PageCarets } from './carets.ts';
import type { Steps } from './steps.ts';
import { Paragraph, type ParagraphShape, type Steady } from './paragraph.ts';
import { RunBuilder, TextShaper, type StyledRun, type TextStyle } from './text.ts';

const IDEOGRAPHS = new RegExp(IDEOGRAPH.source, 'gu');

/** How far a line count may stray from the best one in the hope of a better page. */
const LOOSENESS = 2;

/** A ragged paragraph set a line long or short looks careless, whatever its demerits. */
const RAGGED_VARIANT_COST = 8000;

/** Fewest characters to a line that can be justified without gaping. */
const JUSTIFIABLE = 38;
/** Cost of each line left blank before a heading, a picture or the like that begins the next page. */
/** Headings stand nearer the text they head than the grid would have them, by this many lines. */
const HEADING_LIFT = 0.28;
const CAPTION_DROP = 0.18;
const HEADING_MOVE_COST = 4e4;
const FIGURE_MOVE_COST = 6e4;
/** Printed size of a picture's pixels, in points: about 130 to the inch. */
const POINTS_PER_PIXEL = 0.55;
/** Of a picture that does not say, until it is drawn. */
const USUAL_ASPECT = 2 / 3;
/** Reductions by which a picture may be made to fit the page it falls on. */
const PICTURE_SCALES = [1, 0.88, 0.76, 0.64];
const PICTURE_REDUCTION_COST = 6e5;
/** Paragraphs this short, in lines of code or cells of a table, are kept in one piece. */
const SHORT_BLOCK = 5;
/** Lines of a table that is kept on one page. */
const SMALL_TABLE = 10;

export interface FlowContext {
  shaper: TextShaper;
  /** Null when words are not to be divided. */
  hyphenator: Hyphenator | null;
  measure: number;
  /** Lines on a page. */
  lines: number;
  /** For a layout to be edited: keeps what has been set, and makes room for carets. */
  memory?: LayoutMemory | undefined;
}

interface Column {
  left: number;
  right: number;
  size: number;
  italic: boolean;
  /** Lists around this one, and how many of them are numbered. */
  depth: number;
  numbered: number;
}

interface Marker {
  /** The same for markers that are drawn the same. */
  stamp: string;
  draw(x: number, y: number): DisplayItem[];
  boxes?(x: number, y: number): PageCarets['boxes'];
}

/** Finds the places for a caret on the lines of a paragraph. */
interface CaretsOf {
  source: Source;
  line(paragraph: Paragraph, count: number, line: number, x: number, y: number): CaretLine;
}

/** Blocks that hold others. Their id goes to the first paragraph inside. */
const HOLDERS: ReadonlySet<string> = new Set(['quote', 'callout', 'list']);
/** Blocks that an editor steps over. */
const SOLID: ReadonlySet<string> = new Set(['image', 'table', 'equation', 'divider', 'break']);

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
  #leadsIn = false;
  /** The last block was a figure or an equation, which may have interrupted a sentence. */
  #displayed = false;
  /** The next paragraph starts something, so it takes no indent. */
  #flush = true;
  /** Rows still to be indented beside an initial, when its paragraph was too short. */
  #beside: number[] = [];
  /** Characters of the source set so far; see `TextAnchor`. */
  #offset = 0;
  /** Bullets and numbers waiting for the first line of their items. */
  #markers: Marker[] = [];
  /** Id of the block being set, while an editor may put a caret in its text. */
  #id: string | undefined;
  /** Whether it is one to write in, whose empty lines count: then the page is the same before the writing begins. */
  #isWritable = false;
  /** Id of a quotation or an item of a list, for the first paragraph in it. */
  #handedDown: string | undefined;
  /** Whether every line has to stand on the grid, because the grid can be seen. */
  get #onLines(): boolean {
    return this.#context.shaper.style.paper !== 'plain';
  }

  /** Whether the text opened with an initial. */
  hasInitial = false;

  constructor(context: FlowContext) {
    this.#context = context;
    this.#base = context.shaper.style.fontSize;
  }

  /** Adds a section's blocks. With `initial`, the first paragraph opens with a drop capital. */
  *section(blocks: readonly Block[], initial: boolean): Steps<void> {
    const column: Column = {
      left: 0,
      right: 0,
      size: this.#base,
      italic: false,
      depth: 0,
      numbered: 0,
    };
    for (const [i, block] of blocks.entries()) {
      if (i === 0 && initial && block.type === 'paragraph') {
        const next = blocks[1];
        this.#id = this.#context.memory && block.id;
        this.#isWritable = isEditable(block);
        if (yield* this.#opening(block.inlines, !next || next.type === 'paragraph')) continue;
      }
      yield* this.#block(block, column);
    }
  }

  #push(block: FlowBlock): void {
    const { draw, carets } = block;
    if (this.#markers.length > 0 && block.kind === 'text') {
      const markers = this.#markers;
      this.#markers = [];
      const marked: FlowBlock = {
        ...block,
        draw: (option, line, x, y) => [
          ...(line === 0 ? markers.flatMap((marker) => marker.draw(x, y)) : []),
          ...(draw?.(option, line, x, y) ?? []),
        ],
      };
      if (this.#context.memory) {
        marked.stamp = `${markers.map(({ stamp }) => stamp).join()} ${block.stamp ?? ''}`;
        marked.carets = (option, line, x, y) => {
          const { lines = [], boxes = [] } = carets?.(option, line, x, y) ?? {};
          const own = line === 0 ? markers.flatMap((marker) => marker.boxes?.(x, y) ?? []) : [];
          return { lines, boxes: [...own, ...boxes] };
        };
      }
      this.blocks.push(marked);
    } else this.blocks.push(block);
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

  #keepWithPrevious(how: true | 'firm' = true): void {
    const last = this.blocks[this.blocks.length - 1];
    if (last) last.keepWithNext = how;
  }

  /** Space around something set apart, unless a heading or a sentence leads into it. */
  #apart(): void {
    if (this.blocks[this.blocks.length - 1]?.keepWithNext !== 'firm') this.#space(1);
  }

  /** Pushes a block whose text starts `offset` characters into the section. */
  #figure(block: FlowBlock, offset = this.#offset): void {
    this.#push({ offsetAt: () => offset, ...block, moveCost: FIGURE_MOVE_COST });
  }

  *#block(block: Block, column: Column): Steps<void> {
    yield;
    const { shaper, memory } = this.#context;
    const from = this.blocks.length;
    this.#isWritable = isEditable(block);
    if (memory) {
      this.#id = block.id ?? this.#handedDown;
      this.#handedDown = HOLDERS.has(block.type) ? this.#id : undefined;
      if (SOLID.has(block.type)) this.#id = undefined;
    }
    if (block.type !== 'paragraph') {
      if (this.#beside.length > 0) this.#push(space(this.#beside.length));
      this.#beside = [];
      if (this.#leadsIn) this.#keepWithPrevious('firm');
    }
    this.#leadsIn = false;
    const text = this.#textStyle(column);
    switch (block.type) {
      case 'paragraph': {
        // After an equation or the like, a small letter shows that the sentence goes on.
        const resumes = this.#displayed && /^\p{Ll}/u.test(block.inlines[0]?.text ?? '');
        this.#displayed = false;
        const indent =
          this.#flush || block.continuation || resumes ? 0 : shaper.style.indent * this.#base;
        this.#flush = false;
        yield* this.#paragraph(block.inlines, text, column, indent);
        // A line that leads into a list or the like stays with it.
        if (/:\s*$/.test(block.inlines.at(-1)?.text ?? '')) this.#leadsIn = true;
        break;
      }
      case 'heading': {
        this.#space(block.level === 1 ? 2 : 1);
        if (shaper.hand) {
          yield* this.#writtenHeading(block, column);
          break;
        }
        const style =
          block.level === 1
            ? shaper.smallCaps(this.#base * 1.08, 0.12)
            : block.level === 2
              ? shaper.smallCaps(this.#base, 0.08)
              : shaper.body({ face: 'italic' });
        const from = this.blocks.length;
        yield* this.#centered(
          shaper.fromInlines(block.inlines, style).map((r) =>
            // Emphasis within a heading would only quarrel with it; code and links still show.
            r.style.face === 'mono' ? r : { ...r, style: { ...r.style, ...style } },
          ),
        );
        for (let k = from; k < this.blocks.length; k++) {
          const set = this.blocks[k]!;
          if (!this.#onLines) set.shift = -HEADING_LIFT * shaper.style.leading;
          set.moveCost = HEADING_MOVE_COST;
        }
        this.#keepWithPrevious('firm');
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
            this.#id = memory && child.id;
            yield* this.#centered(this.#capsRuns(child.inlines), inner);
            this.#offset++;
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
        yield* this.#set(runs, shape);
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
      case 'divider': {
        this.#flush = true;
        const { measure } = this.#context;
        const width = (measure - column.left - column.right) * 0.3;
        const x0 = (measure + column.left - column.right - width) / 2;
        this.#space(1);
        this.#keepWithPrevious();
        this.#push(solid(1, (x, y) => [hairline(x + x0, y - 0.25 * this.#base, width)]));
        this.#space(1);
        break;
      }
      case 'callout':
        yield* this.#callout(block, column);
        break;
      case 'list':
        yield* this.#list(block, column);
        break;
      case 'code':
        yield* this.#code(block, column);
        break;
      case 'image':
        yield* this.#image(block, column);
        break;
      case 'table':
        yield* this.#table(block, column);
        break;
      case 'equation':
        yield* this.#equation(block, column);
        break;
    }
    if (memory && !HOLDERS.has(block.type)) this.#stampFrom(from, block, column);
    if (block.type !== 'paragraph') {
      this.#displayed = ['equation', 'code', 'image', 'table'].includes(block.type);
    }
    this.#offset++;
  }

  /** Tells the blocks made from one of the source apart from others, and gives it a box if it has no text. */
  #stampFrom(from: number, block: Block, column: Column): void {
    const { measure, shaper } = this.#context;
    const { leading } = shaper.style;
    let stamp: string | undefined;
    for (let k = from; k < this.blocks.length; k++) {
      const set = this.blocks[k]!;
      if (set.kind !== 'text' || set.stamp?.includes('¶')) continue;
      stamp ??= JSON.stringify([block, column]);
      set.stamp = `${set.stamp ?? ''} ${k - from} ${stamp}`;
      const { id } = block;
      if (id === undefined || !SOLID.has(block.type)) continue;
      const { carets } = set;
      set.carets = (option, line, x, y) => {
        const { lines = [], boxes = [] } = carets?.(option, line, x, y) ?? {};
        if (line > 0) return { lines, boxes };
        const box = {
          block: id,
          kind: 'solid' as const,
          x: round(x + column.left),
          y: round(y - 0.8 * leading),
          width: round(measure - column.left - column.right),
          height: round(set.options[option]!.lines * leading),
        };
        return { lines, boxes: [...boxes, box] };
      };
    }
  }

  *#callout(block: Extract<Block, { type: 'callout' }>, column: Column): Steps<void> {
    const { shaper, measure } = this.#context;
    const size = column.size * 0.96;
    const inset = this.#base;
    const icon = block.icon ? shaper.fragment([{ text: block.icon, style: shaper.body() }]) : null;
    const left = column.left + inset;
    const inner: Column = {
      ...column,
      size,
      left: left + (icon ? icon.width + 0.6 * this.#base : 0),
      right: column.right + inset,
    };
    const rule = (): FlowBlock =>
      solid(1, (x, y) => [
        hairline(x + column.left, y - 0.3 * this.#base, measure - column.left - column.right),
      ]);
    const stamp = `rule ${column.left} ${column.right}`;
    this.#figure({ ...rule(), stamp, keepWithNext: 'firm' });
    this.#flush = true;
    if (icon) {
      this.#markers.push({
        stamp: `${block.icon} ${left}`,
        draw(x, y) {
          const line = new RunBuilder(y);
          line.add(icon, x + left);
          return line.items();
        },
      });
    }
    for (const [i, child] of block.blocks.entries()) {
      yield* this.#block(child, inner);
      const heads =
        child.type === 'paragraph' && child.inlines.every(({ styles }) => styles?.includes('bold'));
      if (i === 0 && heads && block.blocks.length > 1) {
        this.#keepWithPrevious('firm');
        this.#flush = true;
      }
    }
    this.#markers = [];
    this.#trimSpace();
    this.#keepWithPrevious('firm');
    this.#figure({ ...rule(), stamp });
    this.#flush = false;
  }

  /** Takes back the space after the last block, where something else closes it off. */
  #trimSpace(): void {
    if (this.blocks[this.blocks.length - 1]?.kind === 'space') this.blocks.pop();
  }

  *#list(list: ListBlock, column: Column): Steps<void> {
    const { shaper, measure } = this.#context;
    const { depth } = column;
    const style = this.#textStyle(column);
    const first = list.start ?? 1;
    const labels = list.items.map((_, i) =>
      list.marker === 'number'
        ? `${ordinal(first + i, column.numbered)}.`
        : list.marker === 'bullet'
          ? ['•', '–', '·'][(depth - column.numbered) % 3]!
          : '',
    );
    const fragments = labels.map((text) => shaper.fragment([{ text, style }]));
    const gap = 0.55 * column.size;
    const box = 0.68 * column.size;
    const label =
      list.marker === 'todo'
        ? box + 0.15 * column.size
        : Math.max(0.75 * column.size, ...fragments.map((f) => f.width));
    // Deep lists stop moving in when little of the line is left.
    const deep = shaper.charactersIn(measure - column.left - column.right, column.size) < 24;
    const left = column.left + (deep && depth > 1 ? 0 : label + gap);
    if (depth === 0) this.#apart();
    const numbered = column.numbered + (list.marker === 'number' ? 1 : 0);

    for (const [i, item] of list.items.entries()) {
      const fragment = fragments[i]!;
      const { id } = item;
      const todo = list.marker === 'todo';
      this.#markers.push({
        stamp: `${labels[i]} ${todo ? !!item.checked : ''} ${left} ${column.size}`,
        draw(x, y) {
          if (todo) {
            const ornament = item.checked ? tickedBox : openBox;
            return [drawOrnament(ornament, x + left - gap - box, y + 0.03 * column.size, box)];
          }
          const line = new RunBuilder(y);
          // Numbers align on their full points, bullets on the left.
          const at = list.marker === 'number' ? left - gap - fragment.width : left - gap - label;
          line.add(fragment, x + at);
          return line.items();
        },
        ...(todo && id !== undefined
          ? {
              boxes: (x, y) => [
                {
                  block: id,
                  kind: 'todo' as const,
                  x: round(x + left - gap - box),
                  y: round(y + 0.03 * column.size - box),
                  width: round(box),
                  height: round(box),
                },
              ],
            }
          : {}),
      });
      this.#flush = true;
      const from = this.blocks.length;
      let { blocks } = item;
      if (this.#context.memory && id !== undefined) {
        this.#handedDown = id;
        // An item that has just been added.
        if (blocks.length === 0) blocks = [{ type: 'paragraph', inlines: [] }];
      }
      for (const child of blocks) {
        yield* this.#block(child, { ...column, left, depth: depth + 1, numbered });
      }
      if (this.#markers.length > 0) this.#push(solid(1, () => []));
      // One short item should not stand alone at the foot or the head of a page.
      const lone = this.blocks[from];
      if (lone && this.blocks.length === from + 1 && lone.options[0]!.lines === 1) {
        if (i === 0 && list.items.length > 1) lone.keepWithNext ||= true;
        if (i === list.items.length - 1 && from > 0 && i > 0) {
          this.blocks[from - 1]!.keepWithNext ||= true;
        }
      }
    }
    if (depth === 0) this.#space(1);
    this.#flush = false;
  }

  *#code(block: CodeBlock, column: Column): Steps<void> {
    const { shaper, measure } = this.#context;
    const inset = 0.9 * this.#base;
    const left = column.left + inset;
    const room = measure - column.right - left;
    const id = this.#id;
    const source = (id === undefined ? block.text.replace(/\s+$/, '') : block.text)
      .replace(/\t/g, '  ')
      .split('\n');
    const style = shaper.code(column.size * 0.94);
    const cell = shaper.fragment([{ text: '0', style }]).width / style.size;
    const longest = Math.max(...source.map((line) => graphemes(line).length));
    // Slightly smaller type is better than turned lines, if it is enough to avoid them.
    const fitting = room / (cell * longest);
    if (fitting < style.size && fitting >= 0.84 * style.size) style.size = fitting * 0.999;
    const width = Math.max(8, Math.floor(room / (cell * style.size) + 1e-6));

    const rows: { text: string; indent: number; offset: number }[] = [];
    let offset = this.#offset;
    for (const line of source) {
      yield;
      for (const row of turnLines(line, width)) rows.push({ ...row, offset: offset + row.offset });
      offset += line.length + 1;
    }
    const start = this.#offset;
    this.#offset = offset;

    this.#space(1);
    const { leading } = shaper.style;
    const count = rows.length;
    const small = count <= SHORT_BLOCK;
    this.#figure({
      kind: 'text',
      options: [{ lines: count, cost: 0 }],
      minHead: small ? count : 2,
      minTail: small ? count : 2,
      whole: small,
      offsetAt: (_, line) => rows[line]!.offset,
      draw: (_, line, x, y) => {
        const { text, indent } = rows[line]!;
        const builder = new RunBuilder(y);
        if (text.trim())
          builder.add(shaper.fragment([{ text, style }]), x + left + indent * cell * style.size);
        builder.text('\n');
        // The bar down the side is drawn a line at a time, so that it divides with the code.
        const bar: DisplayItem = {
          type: 'rule',
          x: round(x + column.left),
          y: round(y - 0.72 * leading),
          width: 0.7,
          height: round(leading),
          color: 'muted',
        };
        return [bar, ...builder.items()];
      },
      ...(id === undefined
        ? {}
        : {
            carets: (_, line, x, y) => {
              const { text, indent, offset: at } = rows[line]!;
              const { above, below } = shaper.extent(style);
              const offsets = [0];
              for (const letter of graphemes(text)) offsets.push(offsets.at(-1)! + letter.length);
              const from = x + left + indent * cell * style.size;
              const place: CaretLine = {
                block: id,
                top: round(y - above),
                height: round(above + below),
                baseline: round(y),
                offsets: offsets.map((n) => sourceOffset(block.text, at - start + n)),
                xs: offsets.map((_, n) => round(from + n * cell * style.size)),
              };
              return { lines: [place], boxes: [] };
            },
          }),
    });
    yield* this.#caption(block, column);
    this.#space(1);
    this.#flush = false;
  }

  /** Small italics under a figure, which they follow onto the next page. */
  *#caption(block: CodeBlock | ImageBlock | TableBlock, column: Column): Steps<void> {
    const { shaper, memory } = this.#context;
    const inlines = block.caption ?? [];
    const { id, captionEditable } = block as Block & ImageBlock;
    this.#id = memory && id && captionEditable ? partId(id, 'caption') : undefined;
    // One without words has no line until the caret is in it.
    const isBegun = this.#id !== undefined && this.#id === memory?.writing;
    if (!isBegun && !inlines.some((i) => i.text.trim())) return;
    this.#keepWithPrevious('firm');
    const inset = 1.5 * this.#base;
    const style = shaper.body({ face: 'italic', size: column.size * 0.92 });
    const from = this.blocks.length;
    yield* this.#centered(shaper.fromInlines(inlines, style), {
      ...column,
      left: column.left + inset,
      right: column.right + inset,
    });
    for (let k = from; k < this.blocks.length; k++) {
      if (!this.#onLines) this.blocks[k]!.shift = CAPTION_DROP * shaper.style.leading;
    }
    this.#offset++;
  }

  *#image(block: ImageBlock, column: Column): Steps<void> {
    const { shaper, measure, lines: page } = this.#context;
    const { leading } = shaper.style;
    const room = measure - column.left - column.right;
    const aspect = block.width && block.height ? block.height / block.width : USUAL_ASPECT;
    // The first line of the block gives only the height of its letters.
    const ascent = 0.7 * this.#base;
    const captioned = block.caption?.some((i) => i.text.trim());
    const deepest = (page - (captioned ? 6 : 3)) * leading + ascent;
    const widest = Math.min(
      room,
      (block.width ?? Infinity) * POINTS_PER_PIXEL,
      deepest / aspect,
      // Upright pictures would tower over the text at full width.
      (0.62 * page * leading) / aspect,
    );
    const options = PICTURE_SCALES.map((scale) => {
      const width = widest * scale;
      const height = width * aspect;
      const lines = Math.max(1, Math.ceil((height - ascent) / leading + 0.12) + 1);
      return { width, height, lines, cost: (1 - scale) * PICTURE_REDUCTION_COST };
    }).filter((o, i, all) => i === 0 || o.lines < all[i - 1]!.lines);

    this.#space(1);
    this.#figure({
      kind: 'text',
      options: options.map(({ lines, cost }) => ({ lines, cost })),
      minHead: 1,
      minTail: 1,
      whole: true,
      draw: (option, line, x, y) => {
        if (line > 0) return [];
        const { width, height, lines } = options[option]!;
        const slack = (lines - 1) * leading + ascent - height;
        const item: DisplayItem = {
          type: 'image',
          src: block.src,
          x: round(x + column.left + (room - width) / 2),
          y: round(y - ascent + slack / 2),
          width: round(width),
          height: round(height),
        };
        if (block.alt) item.alt = block.alt;
        return [item];
      },
    });
    this.#offset++;
    yield* this.#caption(block, column);
    this.#space(1);
    this.#flush = false;
  }

  *#equation(block: EquationBlock, column: Column): Steps<void> {
    const { shaper } = this.#context;
    const { text, tex } = block;
    const runs =
      text === undefined
        ? [{ text: tex, style: shaper.code(column.size) }]
        : shaper.mathematics(text, shaper.body({ size: column.size * 1.06 }));
    this.#space(1);
    yield* this.#centered(runs, column);
    this.#space(1);
    this.#flush = false;
  }

  /** Columns as wide as their matter asks, between rules above and below. */
  *#table(block: TableBlock, column: Column): Steps<void> {
    const { shaper, measure } = this.#context;
    const columns = Math.max(0, ...block.rows.map((row) => row.length));
    if (columns === 0) return;
    const { leading } = shaper.style;
    const room = measure - column.left - column.right;
    const gap = Math.min(1.3 * this.#base, (0.25 * room) / columns);
    const available = room - gap * (columns - 1);

    const runsAt = (size: number): StyledRun[][][] =>
      block.rows.map((row, r) =>
        Array.from({ length: columns }, (_, c) => {
          const head = (block.headerRow && r === 0) || (block.headerColumn && c === 0);
          const style = shaper.body({ size, face: head ? 'italic' : 'roman' });
          return shaper.fromInlines(row[c] ?? [], style);
        }),
      );
    /** Of the widest text in each column: a whole line, or with `split` a single word. */
    function* widths(cells: StyledRun[][][], split: boolean): Steps<number[]> {
      const widest = Array.from({ length: columns }, () => 0);
      let measured = 0;
      for (const row of cells) {
        for (const [c, runs] of row.entries()) {
          for (const piece of splitAtBreaks(split ? splitWords(runs) : runs)) {
            if (++measured % 20 === 0) yield;
            widest[c] = Math.max(widest[c]!, shaper.fragment(trimRuns(piece.runs)).width);
          }
        }
      }
      return widest;
    }
    const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

    let size = column.size * 0.94;
    let cells = runsAt(size);
    let least = yield* widths(cells, true);
    while (sum(least) > available && size > 0.72 * column.size) {
      yield;
      size *= 0.94;
      cells = runsAt(size);
      least = yield* widths(cells, true);
    }
    const natural = yield* widths(cells, false);
    let set: number[];
    if (sum(natural) <= available) set = natural;
    else if (sum(least) <= available) {
      const wanting = natural.map((w, c) => w - least[c]!);
      const spare = (available - sum(least)) / sum(wanting);
      set = least.map((w, c) => w + wanting[c]! * spare);
    } else set = least.map((w) => (w * available) / sum(least));
    // Nearly full tables may as well be full.
    if (sum(set) > 0.7 * available) set = set.map((w) => w + (available - sum(set)) / columns);
    const total = sum(set) + gap * (columns - 1);
    const left = column.left + (room - total) / 2;

    const body = block.headerRow ? cells.slice(1) : cells;
    const numeric = set.map((_, c) => {
      const texts = body.map((row) =>
        row[c]!.map((r) => r.text)
          .join('')
          .trim(),
      );
      return (
        texts.some(Boolean) &&
        texts.every((t) => /^(—|[\p{Sc}+−–-]?[\d.,\s]+[%\p{Sc}]?)?$/u.test(t))
      );
    });

    interface Line {
      paragraph: Paragraph;
      line: number;
      x: number;
    }
    const rows: { cells: Line[][]; lines: number; offset: number; carets: CaretsOf[][] }[] = [];
    for (const [r, row] of cells.entries()) {
      const offset = this.#offset;
      const lines: Line[][] = [];
      const carets: CaretsOf[][] = [];
      const written = this.#context.memory && block.rowSources?.[r];
      let x = left;
      for (const [c, runs] of row.entries()) {
        const shape: ParagraphShape = {
          measure: set[c]! + 0.01,
          align: numeric[c] ? 'right' : 'left',
          left: () => 0,
        };
        const at: Line[] = [];
        const places: CaretsOf[] = [];
        const isWritten = written?.editable && c < block.rows[r]!.length;
        const source = isWritten ? { block: partId(written.id, c), piece: 0 } : undefined;
        for (const [i, piece] of splitAtBreaks(runs, isWritten).entries()) {
          const { paragraph } = yield* this.#compose(piece.runs, shape);
          const found = this.#caretsOf(piece.runs, piece.at + i, source);
          for (let n = 0; n < paragraph.bestCount; n++) {
            at.push({ paragraph, line: n, x });
            if (found) places.push(found);
          }
        }
        lines.push(at);
        carets.push(places);
        this.#advance(runs);
        this.#offset++;
        x += set[c]! + gap;
      }
      const deepest = Math.max(1, ...lines.map((l) => l.length));
      rows.push({ cells: lines, lines: deepest, offset, carets });
    }

    const turned = rows.some((row) => row.lines > 1);
    const together = sum(rows.map((row) => row.lines)) <= SMALL_TABLE;
    const rule = (x: number, y: number, weight: number, muted = false): DisplayItem => ({
      type: 'rule',
      x: round(x + left),
      y: round(y),
      width: round(total),
      height: weight,
      ...(muted ? { color: 'muted' as const } : {}),
    });
    this.#space(1);
    for (const [r, { cells: lines, lines: count, offset, carets }] of rows.entries()) {
      const last = r === rows.length - 1;
      const heads = !!block.headerRow && r === 0;
      const whole = count <= SHORT_BLOCK;
      const near = r === 0 || r === rows.length - 2;
      this.#figure(
        {
          kind: 'text',
          options: [{ lines: count, cost: 0 }],
          minHead: whole ? count : 2,
          minTail: whole ? count : 2,
          whole,
          ...((heads || together) && !last
            ? { keepWithNext: 'firm' as const }
            : near && !last
              ? { keepWithNext: true }
              : {}),
          draw: (_, line, x, y) => {
            const items: DisplayItem[] = [];
            if (r === 0 && line === 0) items.push(rule(x, y - 0.8 * leading, 0.8));
            for (const cell of lines) {
              const at = cell[line];
              if (at) {
                items.push(...at.paragraph.draw(at.paragraph.bestCount, at.line, x + at.x, y));
              }
            }
            if (line === count - 1) {
              const foot = y + 0.29 * leading;
              if (last) items.push(rule(x, foot, 0.8));
              else if (heads) items.push(rule(x, foot, 0.45));
              else if (turned) items.push(rule(x, foot, 0.25, true));
            }
            return items;
          },
          carets: (_, line, x, y) => ({
            boxes: [],
            lines: carets.flatMap((places, c) => {
              const at = lines[c]![line];
              if (!at || !places[line]) return [];
              const edges = { left: x + at.x - gap / 2, right: x + at.x + set[c]! + gap / 2 };
              const { paragraph } = at;
              const place = places[line].line(paragraph, paragraph.bestCount, at.line, x + at.x, y);
              return [{ ...place, cell: { row: block.rowSources![r]!.id, ...edges } }];
            }),
          }),
        },
        offset,
      );
    }
    yield* this.#caption(block, column);
    this.#space(1);
    this.#flush = false;
  }

  #textStyle(column: Column): TextStyle {
    return this.#context.shaper.body({
      size: column.size,
      face: column.italic ? 'italic' : 'roman',
    });
  }

  #capsRuns(inlines: readonly Inline[]): StyledRun[] {
    const style = this.#context.shaper.smallCaps(this.#base * 0.96, 0.07);
    return inlines.map(({ text, break: ends }) => ({ text, style, break: !!ends }));
  }

  *#paragraph(
    inlines: readonly Inline[],
    style: TextStyle,
    column: Column,
    indent: number,
  ): Steps<void> {
    const beside = this.#beside;
    this.#beside = [];
    const shape: ParagraphShape = {
      ...this.#alignment(column, inlines),
      left: (n) => column.left + (beside[n] ?? 0) + (n === 0 ? indent : 0),
    };
    const runs = this.#context.shaper.fromInlines(inlines, style);
    if (beside.length === 0) return yield* this.#set(runs, shape);
    const source = this.#sourceOf(0);
    const set = yield* this.#compose(runs, shape, true, source);
    this.#fixed(set, beside, this.#advance(runs), this.#caretsOf(runs, 0, source));
  }

  /** Straight or ragged right edges, by the reader's choice and the width of the column. */
  #alignment(
    column: Column,
    inlines: readonly Inline[],
  ): Pick<ParagraphShape, 'measure' | 'align' | 'hyphenate'> {
    const { shaper, measure } = this.#context;
    const right = measure - column.right;
    const { align } = shaper.style;
    const characters = shaper.charactersIn(right - column.left, column.size);
    // Ideographs are set solid; there are no spaces to stretch.
    const text = inlines.map((i) => i.text).join('');
    const solidText = (text.match(IDEOGRAPHS)?.length ?? 0) > text.length * 0.3;
    if (align !== 'left' && !solidText && (align === 'justify' || characters >= JUSTIFIABLE)) {
      return { measure: right, align: 'justify' };
    }
    return { measure: right, align: 'left', hyphenate: characters < 60 };
  }

  /** Moves past the text of `runs`; returns where it began. */
  #advance(runs: readonly StyledRun[]): number {
    const start = this.#offset;
    for (const { text } of runs) this.#offset += text.length;
    return start;
  }

  *#compose(
    runs: StyledRun[],
    shape: ParagraphShape,
    final = true,
    source?: Source,
  ): Steps<Remembered> {
    const { shaper, hyphenator, memory } = this.#context;
    const always = shaper.style.flow === 'steady' ? { starts: [] as number[] } : undefined;
    const compose = (steady: Steady | undefined = always): Steps<Paragraph> =>
      Paragraph.compose(runs, shape, shaper, hyphenator, final, steady);
    if (!memory) return { paragraph: yield* compose(), stamp: '' };
    return yield* memory.paragraph(runs, shape, final, source, compose);
  }

  #sourceOf(piece: number): Source | undefined {
    return this.#id === undefined ? undefined : { block: this.#id, piece };
  }

  /** How to find the places for a caret in text that starts `at` characters into its block. */
  #caretsOf(
    runs: readonly StyledRun[],
    at: number,
    source: Source | undefined,
  ): CaretsOf | undefined {
    if (!source) return undefined;
    const { shaper } = this.#context;
    const { above, below } = shaper.extent(runs[0]?.style ?? shaper.body());
    const { block } = source;
    return {
      source,
      line(paragraph, count, line, x, y) {
        const { offsets, xs, ends } = paragraph.stops(count, line, x);
        return {
          block,
          top: round(y - above),
          height: round(above + below),
          baseline: round(y),
          offsets: at === 0 ? offsets : offsets.map((offset) => at + offset),
          xs,
          ...(ends ? { ends } : {}),
        };
      },
    };
  }

  /** Adds a paragraph, breaking it where its inlines force a new line. */
  *#set(runs: StyledRun[], shape: ParagraphShape, before = 0): Steps<void> {
    const pieces = splitAtBreaks(runs, this.#isWritable || this.#id !== undefined);
    const offset = this.#advance(runs);
    for (const [i, { runs: piece, at }] of pieces.entries()) {
      const continued: ParagraphShape = i === 0 ? shape : { ...shape, left: () => shape.left(1e6) };
      if (i > 0) this.#keepWithPrevious();
      const source = this.#sourceOf(before + i);
      const set = yield* this.#compose(piece, continued, i === pieces.length - 1, source);
      this.#push(textBlock(set, offset + at, this.#caretsOf(piece, before + at + i, source)));
    }
  }

  *#centered(runs: StyledRun[], column?: Column, align: 'center' | 'left' = 'center'): Steps<void> {
    const { measure } = this.#context;
    const left = column?.left ?? measure * 0.08;
    const right = column?.right ?? measure * 0.08;
    const shape: ParagraphShape = { measure: measure - right, align, left: () => left };
    const pieces = splitAtBreaks(runs, this.#isWritable || this.#id !== undefined);
    const offset = this.#advance(runs);
    for (const [i, { runs: piece, at }] of pieces.entries()) {
      const last = i === pieces.length - 1;
      const source = this.#sourceOf(i);
      const set = yield* this.#compose(piece, shape, last, source);
      const block = textBlock(set, offset + at, this.#caretsOf(piece, at + i, source));
      this.#push({ ...block, minHead: 99, minTail: 99, keepWithNext: !column || !last });
    }
  }

  /** On the left and underlined, the greater ones in larger letters. */
  *#writtenHeading(
    { level, inlines }: Extract<Block, { type: 'heading' }>,
    column: Column,
  ): Steps<void> {
    const { shaper } = this.#context;
    const style = shaper.body({ size: this.#base * [1.32, 1.14, 1][level - 1]! });
    const runs = shaper.fromInlines(inlines, style).map((run): StyledRun => {
      if (run.style.face === 'mono') return run;
      const { link } = run.style.decoration ?? {};
      return { ...run, style: { ...style, decoration: { pen: 1, ...(link ? { link } : {}) } } };
    });
    yield* this.#centered(runs, column, 'left');
    this.#keepWithPrevious('firm');
    this.#flush = true;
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
    const start = this.#offset;
    for (const [i, { runs, indent }] of lines.entries()) {
      const offset = this.#advance(runs);
      this.#offset++;
      const source = this.#sourceOf(i);
      if (!source && !runs.some((r) => r.text.trim())) {
        this.#space(1);
        continue;
      }
      const shape: ParagraphShape = {
        measure: measure - column.right,
        align: 'left',
        left: (n) => left + indent + (n > 0 ? 2 * step : 0),
      };
      if (i === lines.length - 1) this.#keepWithPrevious();
      const set = yield* this.#compose(runs, shape, true, source);
      const block = textBlock(set, offset, this.#caretsOf(runs, offset - start, source));
      this.#push(i === 0 ? { ...block, keepWithNext: true } : block);
    }
    this.#space(1);
    this.#flush = false;
  }

  /** The first paragraph of a chapter. Returns false if it cannot carry an initial. */
  *#opening(inlines: readonly Inline[], followed: boolean): Steps<boolean> {
    const { shaper, measure } = this.#context;
    if (inlines.some((inline) => inline.break)) return false;
    const initial = makeInitial(inlines, shaper.style.dropCapLines, shaper);
    if (!initial) return false;
    const source = this.#sourceOf(0);
    const shape: ParagraphShape = {
      ...this.#alignment(
        { left: 0, right: 0, size: this.#base, italic: false, depth: 0, numbered: 0 },
        inlines,
      ),
      left: (n) => initial.indents[n] ?? 0,
    };
    const set = yield* this.#compose(initial.rest, shape, true, source);
    const { paragraph } = set;
    // Only another paragraph can fill the space beside an initial that this one leaves.
    if (paragraph.bestCount < initial.lines && !followed) return false;
    this.#flush = false;
    const start = this.#advance(initial.rest) + initial.taken;
    this.#offset += initial.taken + 1;
    this.hasInitial = true;
    const text = this.#caretsOf(initial.rest, initial.taken, source);
    const carets: CaretsOf | undefined = text && {
      source: text.source,
      line(paragraph, count, line, x, y) {
        const found = text.line(paragraph, count, line, x, y);
        if (line > 0) return found;
        const before = Array.from({ length: initial.taken }, (_, i) => i);
        const xs = [...before.map(() => round(x)), ...found.xs];
        const ends = before.map((i) => (i < initial.taken - 1 ? x : xs[i + 1]!));
        return {
          ...found,
          offsets: [...before, ...found.offsets],
          xs,
          ...(found.ends && { ends: [...ends, ...found.ends] }),
        };
      },
    };
    const block = paragraph.bestCount >= initial.lines ? textBlock(set, start, carets) : null;
    if (block) {
      this.#push({
        ...block,
        ...(block.stamp ? { stamp: `initial ${block.stamp}` } : {}),
        options: block.options.filter((o) => o.lines >= initial.lines),
        draw: (option, line, x, y) => {
          const items = block.draw!(option, line, x, y);
          return line === 0 ? [...initial.draw(x, y), ...items] : items;
        },
      });
    } else this.#fixed(set, initial.indents, start, carets, initial.draw);
    return true;
  }

  /**
   * A paragraph that ends before the initial does. It keeps its best setting, so that the rows
   * left over can be promised to the paragraph after it.
   */
  #fixed(
    { paragraph, stamp }: Remembered,
    indents: number[],
    offset: number,
    carets?: CaretsOf,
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
      offsetAt: (_, line) => offset + paragraph.startOf(count, line),
      draw: (_, line, x, y) => [
        ...(line === 0 && decorate ? decorate(x, y) : []),
        ...paragraph.draw(count, line, x, y),
      ],
      ...(stamp ? { stamp: `${decorate ? 'initial ' : ''}${stamp}` } : {}),
      ...(carets ? { ...caretsOn(paragraph, carets, () => count) } : {}),
    });
  }

  /** Call after the last section: gives an initial the depth its text did not fill. */
  finish(): FlowBlock[] {
    if (this.#beside.length > 0) this.#push(space(this.#beside.length));
    this.#beside = [];
    return this.blocks;
  }
}

const round = (v: number): number => Math.round(v * 100) / 100;

const hairline = (x: number, y: number, width: number): DisplayItem => ({
  type: 'rule',
  x: round(x),
  y: round(y),
  width: round(width),
  height: 0.5,
  color: 'muted',
});

/** Figures, then letters, then small roman numerals, as lists go deeper. */
function ordinal(n: number, depth: number): string {
  if (depth % 3 === 0 || n < 1) return String(n);
  if (depth % 3 === 2) return roman(n);
  let letters = '';
  for (let rest = n; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    letters = String.fromCharCode(97 + ((rest - 1) % 26)) + letters;
  }
  return letters;
}

/** The place in code that corresponds to one in the same code with two spaces for each tab. */
function sourceOffset(text: string, at: number): number {
  let shown = 0;
  let offset = 0;
  while (offset < text.length && shown < at) shown += text[offset++] === '\t' ? 2 : 1;
  return offset;
}

/** Divides a line of code that is too long, by preference after a space or a mark. */
function turnLines(
  line: string,
  width: number,
): { text: string; indent: number; offset: number }[] {
  const clusters = graphemes(line);
  if (clusters.length <= width) return [{ text: line, indent: 0, offset: 0 }];
  const own = /^ */.exec(line)![0].length;
  const hang = Math.min(own + 4, Math.floor(width / 2));
  const rows: { text: string; indent: number; offset: number }[] = [];
  let at = 0;
  let offset = 0;
  while (at < clusters.length) {
    const indent = at === 0 ? 0 : hang;
    const room = width - indent;
    let end = Math.min(clusters.length, at + room);
    if (end < clusters.length) {
      for (let i = end; i > at + room * 0.6; i--) {
        if (/[\s,;(){}[\]|&+=/.-]/.test(clusters[i - 1]!)) {
          end = i;
          break;
        }
      }
    }
    const text = clusters.slice(at, end).join('');
    rows.push({ text, indent, offset });
    offset += text.length;
    at = end;
  }
  return rows;
}

/** One run to a word, each ending its line, to find the widest. */
function splitWords(runs: readonly StyledRun[]): StyledRun[] {
  return runs.flatMap((run) =>
    run.text
      .split(/(?<=\s)/)
      .map((text) => ({ ...run, text, break: /\s$/.test(text) || !!run.break })),
  );
}

function trimRuns(runs: readonly StyledRun[]): StyledRun[] {
  return runs.map((run, i) => (i === runs.length - 1 ? { ...run, text: run.text.trimEnd() } : run));
}

/** Groups runs into lines or paragraphs that end where an inline forces a break, `all` with those that are empty. */
function splitAtBreaks(
  runs: readonly StyledRun[],
  all = false,
): { runs: StyledRun[]; at: number }[] {
  const pieces: { runs: StyledRun[]; at: number }[] = [{ runs: [], at: 0 }];
  let at = 0;
  for (const run of runs) {
    pieces[pieces.length - 1]!.runs.push(run);
    at += run.text.length;
    if (run.break) pieces.push({ runs: [], at });
  }
  if (all) return pieces;
  return pieces.filter((p) => p.runs.some((r) => r.text.trim()));
}

const NOWHERE: Omit<PageCarets, 'left'> = { lines: [], boxes: [] };

function caretsOn(
  paragraph: Paragraph,
  { source, line: caretLine }: CaretsOf,
  countOf: (option: number) => number,
): Pick<FlowBlock, 'source' | 'paragraph' | 'carets'> {
  return {
    source,
    paragraph,
    carets: (option, line, x, y) => ({
      ...NOWHERE,
      lines: [caretLine(paragraph, countOf(option), line, x, y)],
    }),
  };
}

function textBlock(
  { paragraph, stamp, count }: Remembered,
  offset: number,
  carets?: CaretsOf,
): FlowBlock {
  const best = paragraph.bestCount;
  const least = paragraph.settings.get(best)!.demerits;
  // Verse and centred matter are broken for sense; only justified text can give or take a line.
  const { align, hyphenate } = paragraph.shape;
  const justified = align === 'justify';
  const looseness = justified ? LOOSENESS : hyphenate !== undefined && best > 3 ? 1 : 0;
  const counts = (count === undefined ? [...paragraph.settings.keys()] : [count])
    .filter((c) => c === count || Math.abs(c - best) <= looseness)
    .sort((a, b) => Math.abs(a - best) - Math.abs(b - best));
  return {
    kind: 'text',
    options: counts.map((c) => ({
      lines: c,
      cost:
        (paragraph.settings.get(c)!.demerits - least) / 4 +
        (justified || c === best ? 0 : RAGGED_VARIANT_COST),
    })),
    minHead: 2,
    minTail: 2,
    offsetAt: (option, line) => offset + paragraph.startOf(counts[option]!, line),
    endsInHyphen: (option, line) => paragraph.endsInHyphen(counts[option]!, line),
    draw: (option, line, x, y) => paragraph.draw(counts[option]!, line, x, y),
    ...(stamp ? { stamp } : {}),
    ...(carets ? caretsOn(paragraph, carets, (option) => counts[option]!) : {}),
  };
}
