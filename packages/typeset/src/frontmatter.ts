import type { BookMeta, DisplayItem, Section } from '@octavo/core';
import type { DisplayComposer } from './compose.ts';
import { breakTitle, rankTitle, tint } from './compose.ts';
import { drawOrnament } from './flow.ts';
import { leafPair, spray } from './ornaments.ts';

/** Draws one page of display matter, given the left edge of its text block. */
export type PageArt = (x: number) => DisplayItem[];

export interface ContentsEntry {
  kind: Section['kind'];
  label: string | undefined;
  title: string | undefined;
  folio: string;
}

const titleOf = (meta: BookMeta): string => meta.title.trim();

export function halfTitle(c: DisplayComposer, meta: BookMeta): PageArt {
  const { measure } = c.metrics;
  return (x) => {
    const style = c.shaper.smallCaps(15, 0.16);
    const lines = breakTitle(titleOf(meta), measure * 0.85, (t) => c.width(t, style)) ?? [
      titleOf(meta),
    ];
    return lines.flatMap((l, i) => c.line(l, style, x + measure / 2, c.row(7) + i * 22, 'center'));
  };
}

export function titlePage(c: DisplayComposer, meta: BookMeta): PageArt {
  const { measure } = c.metrics;
  const { style } = c.shaper;
  return (x) => {
    const mid = x + measure / 2;
    const items: DisplayItem[] = [];
    const title = titleOf(meta);

    // Large type is welcome, but not at the price of a line that ends in "of".
    const largest = 38;
    let size = 15;
    let lines = [title.toUpperCase()];
    let least = Infinity;
    for (let s = largest; s >= 15; s -= 1) {
      const type = c.shaper.capitals(s, 0.09);
      const ranked = rankTitle(
        title.toUpperCase(),
        measure,
        (t) => c.width(t, type),
        s > 28 ? 3 : 5,
      );
      if (!ranked) continue;
      const cost = ranked.cost + (largest - s) * 0.06;
      if (cost < least) [size, lines, least] = [s, ranked.lines, cost];
    }
    const type = c.shaper.capitals(size, 0.09);
    let y = c.row(5.2);
    lines.forEach((line, i) => {
      items.push(...c.line(line, type, mid, y, 'center'));
      if (i < lines.length - 1) y += size * 1.24;
    });

    if (meta.subtitle) {
      const sub = c.shaper.body({ face: 'italic', size: 15 });
      const parts = breakTitle(meta.subtitle, measure * 0.9, (t) => c.width(t, sub), 5) ?? [
        meta.subtitle,
      ];
      y += 0.6 * size + 20;
      parts.forEach((p, i) => {
        items.push(...c.line(p, sub, mid, y, 'center'));
        if (i < parts.length - 1) y += 20;
      });
    }

    const by = c.shaper.body({ face: 'italic', size: 13 });
    y += 46;
    items.push(...c.line('by', by, mid, y, 'center'));
    y += 27;
    items.push(...c.line(meta.author, c.shaper.smallCaps(18, 0.13), mid, y, 'center'));

    const foot = c.row(c.metrics.lines - 1);
    items.push(drawOrnament(spray, mid, (y + foot) / 2 + 4, measure * 0.6, 'accent'));
    if (style.imprint) {
      items.push(...c.line(style.imprint, c.shaper.smallCaps(12.5, 0.2), mid, foot, 'center'));
    }
    return items;
  };
}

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
  notes.push(
    'The text of this work is in the public domain in the United States and may be read, copied ' +
      'and shared without restriction. Elsewhere, please consult the law of your own country.',
  );
  if (source) {
    const id = source.id ? `, no. ${source.id}` : '';
    const where = source.url ? ` (${source.url.replace(/^https?:\/\/(www\.)?/, '')})` : '';
    notes.push(
      `This setting follows the transcription at ${source.name}${id}${where}. It is an ` +
        'independent edition, neither made nor endorsed by the source of the text.',
    );
  }
  notes.push('Typeset by Turner.');

  return (x) => {
    const type = c.shaper.body({ size: 9 });
    const leading = 12.4;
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
    let y = c.row(10.5);
    const main = label ?? title ?? '';
    items.push(...c.line(main.toUpperCase(), c.shaper.capitals(21, 0.17), mid, y, 'center'));
    if (label && title) {
      const type = c.shaper.body({ face: 'italic', size: 16 });
      const lines = breakTitle(title, measure * 0.85, (t) => c.width(t, type)) ?? [title];
      y += 12;
      for (const l of lines) items.push(...c.line(l, type, mid, (y += 21), 'center'));
    }
    items.push(drawOrnament(leafPair, mid, y + 29, 54));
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
    drawOrnament(leafPair, x + measure / 2, c.row(3.6), 40),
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
    const width = measure - left - 40;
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
  const type = c.shaper.body({ size: style.fontSize * 0.94 });
  const leading = c.metrics.leading;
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
    let y = c.row(9);
    for (const p of paragraphs) {
      const set = c.paragraph(c.marked(p, type), box, y, leading);
      items.push(...set.items);
      y = set.next + leading * 0.5;
    }
    items.push(...tint([drawOrnament(leafPair, mid, y + 12, 46)], 'text'));
    return items;
  };
}
