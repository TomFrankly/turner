import { type BookMeta, type DisplayItem, type Section, TITLE_ID } from '@turner/core';
import type { CaretLine } from './carets.ts';
import type { DisplayComposer } from './compose.ts';
import { rankTitle, tint } from './compose.ts';
import { drawOrnament } from './flow.ts';
import { graphemes } from './fallback.ts';
import { penLine } from './pen.ts';
import { leafPair, spray } from './ornaments.ts';
import type { TextStyle } from './text.ts';

/** Draws one page of display matter, given the left edge of its text block. */
export type PageArt = (x: number) => DisplayItem[];

export interface ContentsEntry {
  kind: Section['kind'];
  label: string | undefined;
  title: string | undefined;
  folio: string;
}

/** A small ornament; a stroke of the pen in handwriting. */
const leaves = (c: DisplayComposer, x: number, y: number, width: number): DisplayItem =>
  c.shaper.hand ? penLine(x - width / 2, y, width, 0.9) : drawOrnament(leafPair, x, y, width);

const titleOf = (meta: BookMeta): string => meta.title.trim();

export function halfTitle(c: DisplayComposer, meta: BookMeta): PageArt {
  const { measure } = c.metrics;
  return (x) => {
    const style = c.shaper.smallCaps(15, 0.16);
    const lines = c.titleLines(titleOf(meta), style, measure * 0.85);
    return lines.flatMap((l, i) => c.line(l, style, x + measure / 2, c.row(7) + i * 22, 'center'));
  };
}

const TITLE_LEADING = 1.24;
const titleTop = (c: DisplayComposer): number => c.row(5.2);

/** The title as large as it can well be on its page. */
function titleSetting(
  c: DisplayComposer,
  title: string,
): { lines: string[]; size: number; type: TextStyle } {
  const { measure } = c.metrics;
  // Large type is welcome, but not at the price of a line that ends in "of".
  const largest = 38;
  let size = 15;
  let lines: string[] = [];
  let least = Infinity;
  for (let s = largest; s >= 15; s -= 1) {
    const type = c.shaper.capitals(s, 0.09);
    const ranked = rankTitle(
      c.shaper.display(title),
      measure,
      (t) => c.width(t, type),
      s > 28 ? 3 : 5,
    );
    if (!ranked) continue;
    const cost = ranked.cost + (largest - s) * 0.06;
    if (cost < least) [size, lines, least] = [s, ranked.lines, cost];
  }
  const type = c.shaper.capitals(size, 0.09);
  if (lines.length === 0) lines = c.titleLines(c.shaper.display(title), type, measure, 8);
  return { lines, size, type };
}

/** Where a caret can stand in the title on its page. */
export function titleCarets(c: DisplayComposer, title: string, x: number): CaretLine[] {
  const { lines, size, type } = titleSetting(c, title.trim());
  const baseline = (line: number): number => titleTop(c) + line * size * TITLE_LEADING;
  return centredCarets(
    c,
    { title, lines, type, baseline, shown: (letter) => c.shaper.display(letter) },
    x,
  );
}

export interface CentredTitle {
  /** As it is written. It may have spaces that are not shown. */
  title: string;
  lines: readonly string[];
  type: TextStyle;
  /** Of a line, by its index. */
  baseline: (line: number) => number;
  /** What is shown for a letter, if not itself. */
  shown?: (letter: string) => string;
}

/** Where a caret can stand in the title of the book, set in centred lines. */
export function centredCarets(
  c: DisplayComposer,
  { title, lines, type, baseline: baselineOf, shown: display = (letter) => letter }: CentredTitle,
  x: number,
): CaretLine[] {
  const { shaper } = c;
  const { above, below } = shaper.extent(type);
  const mid = x + c.metrics.measure / 2;
  /** Where each letter shown is from. A capital may stand for less than its own length, as SS for ß. */
  const letters = graphemes(title).reduce<{ from: number[]; at: number }>(
    ({ from, at }, letter) => {
      if (letter.trim()) from.push(...Array.from({ length: display(letter).length }, () => at));
      return { from, at: at + letter.length };
    },
    { from: [], at: 0 },
  ).from;
  let shown = 0;
  return (lines.length > 0 ? lines : ['']).map((line, i, all) => {
    const fragment = shaper.fragment([{ text: line, style: type }]);
    const left = mid - (line ? fragment.width - type.tracking : 0) / 2;
    const offsets: number[] = [];
    const xs: number[] = [];
    let counted = 0;
    for (const { at, from } of shaper.cells(fragment)) {
      for (; counted < at; counted++) if (line[counted]!.trim()) shown++;
      const offset = line[at]!.trim() ? letters[shown] : offsets.at(-1)! + 1;
      if (offset === undefined || offset <= (offsets.at(-1) ?? -1)) continue;
      offsets.push(offset);
      xs.push(round(left + from));
    }
    for (; counted < line.length; counted++) if (line[counted]!.trim()) shown++;
    const isLast = i === all.length - 1;
    offsets.push(isLast ? title.length : title.slice(0, letters[shown]).trimEnd().length);
    xs.push(round(left + (line ? fragment.width - type.tracking : 0)));
    const baseline = baselineOf(i);
    return {
      block: TITLE_ID,
      top: round(baseline - above),
      height: round(above + below),
      baseline: round(baseline),
      offsets,
      xs,
    };
  });
}

const round = (value: number): number => Math.round(value * 100) / 100;

export function titlePage(c: DisplayComposer, meta: BookMeta): PageArt {
  const { measure } = c.metrics;
  const { style } = c.shaper;
  return (x) => {
    const mid = x + measure / 2;
    const items: DisplayItem[] = [];
    const title = titleOf(meta);

    const { lines, size, type } = titleSetting(c, title);
    let y = titleTop(c);
    lines.forEach((line, i) => {
      items.push(...c.line(line, type, mid, y, 'center'));
      if (i < lines.length - 1) y += size * TITLE_LEADING;
    });

    if (meta.subtitle) {
      const sub = c.shaper.body({ face: 'italic', size: 15 });
      const parts = c.titleLines(meta.subtitle, sub, measure * 0.9, 5);
      y += 0.6 * size + 20;
      parts.forEach((p, i) => {
        items.push(...c.line(p, sub, mid, y, 'center'));
        if (i < parts.length - 1) y += 20;
      });
    }

    const by = c.shaper.body({ face: 'italic', size: 13 });
    if (meta.author) {
      const name = c.shaper.smallCaps(18, 0.13);
      y += 46;
      items.push(...c.line('by', by, mid, y, 'center'));
      y += 5;
      const fits = c.width(meta.author, name) <= measure;
      for (const line of fits ? [meta.author] : c.titleLines(meta.author, name, measure)) {
        items.push(...c.line(line, name, mid, (y += 22), 'center'));
      }
    }

    const foot = c.row(c.metrics.lines - 1);
    if (foot - y > 90 && !c.shaper.hand) {
      items.push(drawOrnament(spray, mid, (y + foot) / 2 + 4, measure * 0.6, 'accent'));
    }
    if (style.imprint) {
      items.push(...c.line(style.imprint, c.shaper.smallCaps(12.5, 0.2), mid, foot, 'center'));
    }
    return items;
  };
}

/** Sources whose every text is out of copyright in the United States. */
const FREE_LIBRARIES = /gutenberg|standard ?ebooks|wikisource/i;

/** Edition notice, set small at the foot of the page. Claims nothing the metadata does not say. */
export function copyrightPage(c: DisplayComposer, meta: BookMeta): PageArt {
  const { measure, lines } = c.metrics;
  const { source, year, publisher } = meta;
  const notes: string[] = [];
  if (year) {
    notes.push(
      `*${titleOf(meta)}* was first published in ${year}${publisher ? ` by ${publisher}` : ''}.`,
    );
  }
  const { rights } = meta;
  const free = rights ? rights === 'public-domain' : FREE_LIBRARIES.test(source?.name ?? '');
  if (typeof rights === 'object') notes.push(rights.text);
  if (free) {
    notes.push(
      'The text of this work is in the public domain in the United States and may be read, copied ' +
        'and shared without restriction. Elsewhere, please consult the law of your own country.',
    );
  }
  if (source && free) {
    const id = source.id ? `, no. ${source.id}` : '';
    const where = source.url ? ` (${source.url.replace(/^https?:\/\/(www\.)?/, '')})` : '';
    notes.push(
      `This setting follows the transcription at ${source.name}${id}${where}. It is an ` +
        'independent edition, neither made nor endorsed by the source of the text.',
    );
  }
  notes.push('Typeset by Turner.');

  return (x) => {
    const { headSize, fontSize } = c.shaper.style;
    const scale = (headSize ?? fontSize) / 11.5;
    let type = c.shaper.body({ size: 9 * scale });
    let leading = 12.4 * scale;
    const box = { x, width: measure * 0.82 };
    const set = (from: number): { items: DisplayItem[]; next: number } => {
      const items: DisplayItem[] = [];
      let y = from;
      for (const note of notes) {
        const p = c.paragraph(c.marked(note, type), box, y, leading, 'left');
        items.push(...p.items);
        y = p.next + leading * 0.55;
      }
      return { items, next: y - leading * 0.55 };
    };
    while (set(0).next > c.metrics.leading * (lines - 1) && type.size > 6) {
      type = { ...type, size: type.size * 0.94 };
      leading *= 0.94;
    }
    // Set once to learn the depth, then again standing on the last line of the grid.
    return set(c.row(lines - 1) + leading - set(0).next).items;
  };
}

export function partPage(
  c: DisplayComposer,
  label: string | undefined,
  title: string | undefined,
): PageArt {
  const { measure } = c.metrics;
  return (x) => {
    const mid = x + measure / 2;
    const items: DisplayItem[] = [];
    let y = c.row(Math.min(10.5, c.metrics.lines * 0.34));
    const main = label ?? title ?? '';
    const head = c.shaper.capitals(21, 0.17);
    c.titleLines(c.shaper.display(main), head, measure).forEach((line, i) => {
      items.push(...c.line(line, head, mid, i === 0 ? y : (y += 28), 'center'));
    });
    if (label && title) {
      const type = c.shaper.body({ face: 'italic', size: 16 });
      const lines = c.titleLines(title, type, measure * 0.85);
      y += 12;
      for (const l of lines) items.push(...c.line(l, type, mid, (y += 21), 'center'));
    }
    items.push(leaves(c, mid, y + 29, 54));
    return items;
  };
}

/** Text of a dedication or an epigraph page is laid out by the flow; this marks its position. */
export const DISPLAY_SINK = 8;

/** The contents, on as many pages as it takes. */
export function contentsPages(c: DisplayComposer, entries: ContentsEntry[]): PageArt[] {
  const { measure, lines: full } = c.metrics;
  const heading = (x: number): DisplayItem[] => [
    ...c.line('Contents', c.shaper.smallCaps(16, 0.18), x + measure / 2, c.row(2), 'center'),
    leaves(c, x + measure / 2, c.row(3.6), 40),
  ];
  const top = 7;
  const compact = compactContents(c, entries, top);
  if (compact && compact.rows <= full) return [(x) => [...heading(x), ...compact.draw(x)]];

  interface Row {
    height: number;
    draw(x: number, row: number): DisplayItem[];
    /** Should not be the last on its page. */
    heads?: boolean;
  }
  const { shaper } = c;
  const body = shaper.body();
  const caps = shaper.smallCaps(undefined, 0.08);
  const numerals = Math.max(
    0,
    ...entries
      .filter((e) => e.kind !== 'part' && e.title)
      .map((e) => (e.label ? c.width(e.label, caps) : 0)),
  );
  const rows: Row[] = entries.map((e) => {
    const folio = (x: number, y: number): DisplayItem[] =>
      c.line(e.folio, body, x + measure, y, 'right');
    if (e.kind === 'part') {
      const text = [e.label, e.title].filter(Boolean).join(' · ');
      return {
        height: 2,
        heads: true,
        draw: (x, r) => [
          ...c.line(text, shaper.smallCaps(undefined, 0.12), x, c.row(r + 1)),
          ...folio(x, c.row(r + 1)),
        ],
      };
    }
    const left = numerals > 0 ? numerals + 12 : 0;
    const width = measure - left - Math.max(40, c.width('0', body) * 3.5 + 12);
    const main = e.title ?? e.label ?? '';
    const box = { x: 0, width };
    const height = Math.round(c.paragraph([{ text: main, style: body }], box, 0, 1, 'left').next);
    return {
      height,
      draw: (x, r) => [
        ...(e.title && e.label ? c.line(e.label, caps, x + numerals, c.row(r), 'right') : []),
        ...c.paragraph(
          [{ text: main, style: body }],
          { x: x + left, width },
          c.row(r),
          c.metrics.leading,
          'left',
        ).items,
        ...folio(x, c.row(r + height - 1)),
      ],
    };
  });

  const pages: { row: Row; at: number }[][] = [[]];
  let at = top;
  rows.forEach((row, i) => {
    const need = row.height + (row.heads ? (rows[i + 1]?.height ?? 0) : 0);
    if (at + need > full) {
      pages.push([]);
      at = 0;
    }
    pages[pages.length - 1]!.push({ row, at });
    at += row.height;
  });
  return pages.map((page, i) => (x) => [
    ...(i === 0 ? heading(x) : []),
    ...page.flatMap(({ row, at: r }) => row.draw(x, r)),
  ]);
}

/**
 * When chapters have numbers but no titles, a full-width list is mostly air. This sets them in
 * two short columns under each part instead.
 */
function compactContents(
  c: DisplayComposer,
  entries: ContentsEntry[],
  top: number,
): { rows: number; draw: PageArt } | null {
  if (entries.some((e) => e.kind === 'chapter' && (e.title || !e.label))) return null;
  if (entries.filter((e) => e.kind === 'chapter').length < 8) return null;
  const { measure } = c.metrics;
  const caps = c.shaper.smallCaps(undefined, 0.08);
  const body = c.shaper.body();
  const draws: PageArt[] = [];
  let row = top;
  let i = 0;
  while (i < entries.length) {
    const entry = entries[i]!;
    if (entry.kind !== 'chapter') {
      const at = row;
      const part = entry.kind === 'part';
      const text = [entry.label, entry.title].filter(Boolean).join(' · ');
      const type = c.shaper.smallCaps(c.shaper.style.fontSize * (part ? 1.08 : 1), 0.14);
      draws.push((x) =>
        c.line(part ? text : `${text}  ${entry.folio}`, type, x + measure / 2, c.row(at), 'center'),
      );
      row += part ? 1.6 : 1.5;
      i++;
      continue;
    }
    let end = i;
    while (entries[end]?.kind === 'chapter') end++;
    const group = entries.slice(i, end);
    const deep = Math.ceil(group.length / 2);
    const start = row;
    group.forEach((e, k) => {
      const column = Math.floor(k / deep);
      const at = start + (k % deep);
      draws.push((x) => {
        const axis = x + measure * (column === 0 ? 0.26 : 0.7);
        const y = c.row(at);
        return [
          ...c.line(e.label!, caps, axis, y, 'right'),
          ...c.line(e.folio, body, axis + 36, y, 'right'),
        ];
      });
    });
    row += deep + 1;
    i = end;
  }
  return { rows: Math.ceil(row - 1), draw: (x) => draws.flatMap((d) => d(x)) };
}

/** The last printed page: what the text and the type are, and how the pages were made. */
export function colophonPage(c: DisplayComposer): PageArt {
  const { measure } = c.metrics;
  const { style } = c.shaper;
  const paragraphs = [
    style.family.note,
    'Pages were composed by Turner. The words are shaped by HarfBuzz and divided by the patterns ' +
      'of Franklin Liang; the lines are broken, a paragraph at a time, by the method of Donald ' +
      'Knuth and Michael Plass, and the pages by a method of the same kind.',
  ].filter((p): p is string => !!p);
  return (x) => {
    const mid = x + measure / 2;
    const box = { x: x + measure * 0.09, width: measure * 0.82 };
    const items = c.line(
      'A note on the type',
      c.shaper.smallCaps(undefined, 0.14),
      mid,
      c.row(7),
      'center',
    );
    const foot = c.row(c.metrics.lines - 1);
    const set = (scale: number): { items: DisplayItem[]; next: number } => {
      const type = c.shaper.body({ size: style.fontSize * 0.94 * scale });
      const leading = c.metrics.leading * scale;
      const text: DisplayItem[] = [];
      let y = c.row(9);
      for (const p of paragraphs) {
        const { items: lines, next } = c.paragraph(c.marked(p, type), box, y, leading);
        text.push(...lines);
        y = next + leading * 0.5;
      }
      return { items: text, next: y };
    };
    let scale = 1;
    let note = set(scale);
    while (note.next + 12 > foot && scale > 0.4) note = set((scale *= 0.94));
    items.push(...note.items);
    items.push(...tint([leaves(c, mid, note.next + 12, 46)], 'text'));
    return items;
  };
}
