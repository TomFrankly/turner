import type { Block, Inline, Section, SectionKind } from '@turner/core';
import { plainText } from '@turner/prose';
import { clampLevel, type FlowItem } from './convert.ts';
import { oneLine } from './inline.ts';
import { weighItems } from './length.ts';
import { isLabel, isPartLabel, nameKinds, readHeading } from './numbering.ts';

type Heading = Extract<FlowItem, { kind: 'heading' }>;

/** A chapter should fill a page of 280 words, or most of the page it opens on. */
const CHAPTER_WORDS = 250;
/** Chapters shorter than this are tolerated, as long as they are the minority. */
const SHORT_CHAPTER = 120;
/** So many numbered headings make chapters however short they are: the poems of a cycle, for instance. */
const MANY_NUMBERS = 10;

export const sameTitle = (a: string, b: string): boolean => {
  const bare = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return bare(a) === bare(b) && bare(a) !== '';
};

const isHeading = (item: FlowItem): item is Heading => item.kind === 'heading';
/** A heading of the page itself, not of a page within it, nor of a toggle. */
const isMain = (item: FlowItem): item is Heading =>
  isHeading(item) && item.role === 'heading' && item.pages === 0;
const isPage = (item: FlowItem): boolean =>
  isHeading(item) && item.role === 'page' && item.pages === 0 && item.depth === 0;

/** The title that a text opens with: its only main heading, before anything else. */
export function leadingTitle(items: readonly FlowItem[]): Heading | undefined {
  const first = items[0];
  if (!first || !isHeading(first) || first.role !== 'heading' || first.level !== 1)
    return undefined;
  const others = items.filter((item) => isMain(item) && item.level === 1);
  return others.length === 1 ? first : undefined;
}

/** Divides at every heading that `starts` accepts. What comes before the first has no heading. */
function divide(
  items: readonly FlowItem[],
  starts: (heading: Heading) => boolean,
): { heading?: Heading; items: FlowItem[] }[] {
  const groups: { heading?: Heading; items: FlowItem[] }[] = [{ items: [] }];
  for (const item of items) {
    if (isHeading(item) && starts(item)) groups.push({ heading: item, items: [] });
    else groups.at(-1)!.items.push(item);
  }
  return groups[0]!.items.length === 0 ? groups.slice(1) : groups;
}

const firstLine = (heading: Heading): string => plainText(heading.inlines).split('\n')[0]!.trim();
const isNumbered = ({ heading }: { heading?: Heading }): boolean =>
  heading !== undefined && isLabel(firstLine(heading));

/** Whether the groups are long enough to be chapters. */
function deserveChapters(groups: { heading?: Heading; items: FlowItem[] }[]): boolean {
  const numbered = groups.filter(isNumbered);
  if (numbered.length >= MANY_NUMBERS) return true;
  // Front matter may well be short.
  const measured = numbered.length > 1 ? numbered : groups.filter((g) => g.heading);
  const lengths = measured.map((g) => weighItems(g.items).prose);
  if (lengths.length < 2) return false;
  const mean = lengths.reduce((sum, n) => sum + n, 0) / lengths.length;
  const short = lengths.filter((n) => n < SHORT_CHAPTER).length;
  return mean >= CHAPTER_WORDS && short * 2 < lengths.length;
}

/**
 * Turns the flow of a page into sections. The main headings start chapters if they divide the text into pieces of
 * a page or more; a shorter text is one section without a title, and all its headings are subheads.
 */
export function makeSections(
  items: readonly FlowItem[],
  chapters: 'auto' | 'always' | 'never',
  /** Keeps rules that divide nothing, as readers may have put them there and go on writing after them. */
  withRules = false,
): Section[] {
  const levels = new Set(items.filter(isMain).map((h) => h.level));
  const top = levels.has(1) || !levels.has(2) ? 1 : 2;
  const startsAt =
    (level: number) =>
    (h: Heading): boolean =>
      isPage(h) || (isMain(h) && h.level === level);

  if (chapters !== 'never') {
    const groups = divide(items, startsAt(top));
    const always = chapters === 'always';
    const titled = groups.filter((g) => g.heading).length;
    // A lone main heading over several long ones is the title of a part. So are all, if they say so.
    const mains = groups.flatMap(({ heading }) => heading ?? []);
    const areParts = titled === 1 || mains.every((h) => isPartLabel(firstLine(h)));
    if (titled > 0 && areParts && levels.has(1) && levels.has(2)) {
      const either = divide(items, (h) => startsAt(1)(h) || startsAt(2)(h));
      const inner = either.filter((g) => g.heading?.level === 2);
      if (inner.length > 1 && (always || deserveChapters(inner)))
        return build(either, 2, true, withRules);
    }
    if (titled > 0 && (always || deserveChapters(groups)))
      return build(groups, top, false, withRules);
  }
  return build([{ items: [...items] }], 0, false, withRules);
}

function build(
  groups: { heading?: Heading; items: FlowItem[] }[],
  top: number,
  hasParts: boolean,
  withRules: boolean,
): Section[] {
  const base = Math.max(1, top);
  const isOwn = (h: Heading): boolean =>
    h.role === 'heading' || (h.role === 'page' && h.depth === 0);
  // The headings of a page within the page come below its title, which ranks with the main headings.
  const depthOf = (h: Heading): number =>
    h.role === 'page' ? base + h.pages : h.pages > 0 ? base + h.pages - 1 + h.level : h.level;
  const subheads = groups.flatMap((g) => g.items.filter(isHeading));
  const ranks = [
    ...new Set(
      subheads
        .filter(isOwn)
        .map(depthOf)
        .filter((n) => n > top),
    ),
  ].sort((a, b) => a - b);
  const isBook =
    groups.filter(isNumbered).length > 1 ||
    (hasParts && groups.some((g) => g.heading && isPartLabel(firstLine(g.heading))));
  // Notes may skip a level for its looks; a book means what it says.
  const levelOf = (h: Heading): number =>
    isBook ? depthOf(h) - top : Math.max(1, ranks.indexOf(depthOf(h)) + 1);

  const sections = groups.map(({ heading, items }, i): Section => {
    // Titles of toggles, and headings inside them, rank below the heading they follow.
    let current = 0;
    const blocks = items.map((item): Block => {
      if (item.kind === 'block') return item.block;
      const own = isOwn(item);
      const level = own ? levelOf(item) : current + 1 + item.depth;
      if (own) current = level;
      return {
        type: 'heading',
        level: clampLevel(level),
        ...(item.id && { id: item.id }),
        ...(item.editable && { editable: true }),
        inlines: singleLine(item.inlines),
      };
    });
    const kind: SectionKind = hasParts && heading?.level === 1 ? 'part' : 'chapter';
    return {
      id: `section-${i + 1}`,
      kind,
      ...(heading && readHeading(plainText(heading.inlines))),
      ...(heading?.id && { headingId: heading.id }),
      blocks: withRules ? blocks : trimRules(blocks),
    };
  });
  return nameKinds(sections, isBook);
}

const singleLine = (inlines: readonly Inline[]): Inline[] =>
  inlines.map(({ break: lineBreak, ...run }) =>
    lineBreak ? { ...run, text: `${run.text.trimEnd()} ` } : run,
  );

/** Rules divide things; at either end of a section there is nothing to divide. */
function trimRules(blocks: Block[]): Block[] {
  const isRule = (block: Block | undefined): boolean => block?.type === 'divider';
  let from = 0;
  let to = blocks.length;
  while (from < to && isRule(blocks[from])) from++;
  while (to > from && isRule(blocks[to - 1])) to--;
  return blocks.slice(from, to).filter((block, i, all) => !isRule(block) || !isRule(all[i - 1]));
}
