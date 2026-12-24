import type { Block, Inline, Section, SectionKind } from '@turner/core';
import { plainText, typographicInlines, typographicLines, typographicText } from '@turner/prose';
import { attributionOf } from './blocks.ts';
import { setPlay } from './drama.ts';
import type { DropListener, DropReason, Flow, Source } from './flow.ts';
import {
  ENDING,
  interpretHeading,
  isDisplayCaps,
  titleCase,
  type HeadingMeaning,
} from './headings.ts';

export interface StructureOptions {
  title: string;
  author: string;
  onDrop: DropListener;
  /** Headings (as printed, any case) of sections to leave out. */
  dropSections?: string[];
  /** Section kinds by heading, where the heuristics guess wrong. */
  sectionKinds?: Record<string, SectionKind>;
}

type HeadingFlow = Extract<Flow, { type: 'heading' }>;
type Heading = HeadingFlow & { meaning: HeadingMeaning; text: string };

const key = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();

export function blockText(block: Block): string {
  switch (block.type) {
    case 'quote':
      return block.blocks.map(blockText).join('\n');
    case 'verse':
      return block.lines.map((line) => plainText(line.inlines)).join('\n');
    case 'break':
      return block.ornament ?? '';
    case 'paragraph':
    case 'heading':
    case 'attribution':
      return plainText(block.inlines);
    default:
      // Lists, code and the like come from other sources; this parser never makes them.
      return '';
  }
}

const flowText = (flow: Flow): string =>
  flow.type === 'heading'
    ? plainText(flow.inlines)
    : flow.type === 'block'
      ? blockText(flow.block)
      : flow.type === 'contents'
        ? flow.text
        : '';

/** Decides what each heading heads and gathers the blocks beneath it into sections. */
export function buildSections(source: Source, options: StructureOptions): Section[] {
  const drop = (reason: DropReason, flows: Flow[]) => {
    for (const flow of flows) {
      const text = flowText(flow);
      if (text) options.onDrop(reason, text);
    }
  };

  const flows = withoutBoilerplate(source.flows, drop);
  const groups = withoutStrayNumbers(groupByHeading(flows, source.contentsTitles), drop);
  const kept = selectGroups(groups, options, drop);
  const ranks = rankHeadings(kept);
  const sections = assemble(kept, ranks, options, drop);
  promoteParts(sections);
  numberSections(sections);
  return setPlay(sections.map(finishSection));
}

/** Older files mark the start and end of the licence with "***" lines instead of markup. */
function withoutBoilerplate(
  flows: Flow[],
  drop: (reason: DropReason, flows: Flow[]) => void,
): Flow[] {
  const marker = (word: string) =>
    new RegExp(`\\*\\*\\*\\s*${word} OF (THE|THIS) PROJECT GUTENBERG`, 'i');
  const start = flows.findIndex((flow) => marker('START').test(flowText(flow)));
  const end = flows.findIndex((flow, i) => i > start && marker('END').test(flowText(flow)));
  const body = flows.slice(start + 1, end < 0 ? undefined : end);
  drop('boilerplate', flows.slice(0, start + 1));
  if (end >= 0) drop('boilerplate', flows.slice(end));
  return body.filter((flow) => {
    const text = flowText(flow);
    const foreign =
      /project gutenberg/i.test(text) ||
      /^(this )?(etext |e-text |text )?(was )?(produced|prepared|transcribed|scanned) (by|from)\b/i.test(
        text,
      );
    if (foreign) drop('boilerplate', [flow]);
    return !foreign;
  });
}

interface Group {
  heading?: Heading;
  body: Flow[];
}

const hasProse = (group: Group) =>
  group.body.some((flow) => flow.type === 'block' && flow.block.type !== 'break');

function groupByHeading(flows: Flow[], contentsTitles: Map<string, string>): Group[] {
  const groups: Group[] = [{ body: [] }];
  for (const flow of flows) {
    if (flow.type !== 'heading') {
      groups.at(-1)!.body.push(flow);
      continue;
    }
    const text = headingText(flow, contentsTitles);
    groups.push({ heading: { ...flow, text, meaning: interpretHeading(text) }, body: [] });
  }
  return groups;
}

/** Some catalogue titles are in sentence case; the book's own title page knows better. */
export function titleAsPrinted(title: string, flows: Flow[]): string {
  for (const flow of flows) {
    if (flow.type !== 'heading') continue;
    const text = plainText(flow.inlines).replace(/\s+/g, ' ').trim();
    if (text.toLowerCase() === title.toLowerCase())
      return isDisplayCaps(text) ? titleCase(text) : text;
  }
  return title;
}

/** Prefers the wording of the contents list where the heading itself is set in capitals. */
function headingText(flow: HeadingFlow, contentsTitles: Map<string, string>): string {
  const text = plainText(flow.inlines).replace(/\s+/g, ' ').trim();
  if (!isDisplayCaps(text)) {
    // "EXTRACTS. (Supplied by a Sub-Sub-Librarian)"
    return (
      text
        .replace(/^\p{Lu}{4,}(?=[^\p{L}]+\p{Lu}?\p{Ll})/u, (word) =>
          /^(CHAPTER|BOOK|PART)$/.test(word) ? word : titleCase(word),
        )
        // "concerning HIMSELF"
        .replace(/(?<=\p{Ll} )\p{Lu}{5,}(?=\W*$)/u, titleCase)
    );
  }
  const { title } = interpretHeading(text);
  for (const anchor of flow.anchors) {
    const listed = contentsTitles.get(anchor);
    if (!listed || !title) continue;
    const listedTitle = interpretHeading(listed).title ?? listed;
    if (key(listedTitle) === key(title) && !isDisplayCaps(listedTitle))
      return text.replace(title, () => listedTitle);
  }
  return title && isDisplayCaps(title) ? text.replace(title, () => titleCase(title)) : text;
}

/**
 * Lone figures between paragraphs are page numbers that escaped the transcriber. Numbered divisions
 * count up from 1; a figure that follows no predecessor is not one.
 */
function withoutStrayNumbers(
  groups: Group[],
  drop: (reason: DropReason, flows: Flow[]) => void,
): Group[] {
  const kept: Group[] = [];
  let expected = 1;
  for (const group of groups) {
    const { meaning } = group.heading ?? {};
    if (meaning?.type === 'number' && !meaning.title && /^\d+$/.test(meaning.label!)) {
      const number = Number(meaning.label);
      if (number !== 1 && number !== expected && kept.length > 0) {
        drop('page number', [group.heading!]);
        kept.at(-1)!.body.push(...group.body);
        continue;
      }
      expected = number + 1;
    }
    kept.push(group);
  }
  return kept;
}

// ---- Leaving out what is not the book ----------------------------------------------------------

function selectGroups(
  groups: Group[],
  options: StructureOptions,
  drop: (reason: DropReason, flows: Flow[]) => void,
): Group[] {
  const unwanted = new Set((options.dropSections ?? []).map(key));
  const kept: Group[] = [];
  const front: Group = { body: [] };
  let started = false;
  const firstLabelled = groups.findIndex(({ heading }) => heading?.meaning.label !== undefined);

  const dropGroup = (reason: DropReason, group: Group) =>
    drop(reason, [...(group.heading ? [group.heading] : []), ...group.body]);

  for (const [index, group] of groups.entries()) {
    const { heading } = group;
    const ending = group.body.findIndex((flow) => ENDING.test(flowText(flow).trim()));
    if (ending >= 0) drop('publisher matter', group.body.splice(ending));
    if (heading && isListOfScenes(group, heading)) {
      group.body = group.body.map((flow) =>
        flow.type === 'contents'
          ? { type: 'block', block: { type: 'paragraph', inlines: [{ text: flow.text }] } }
          : flow,
      );
    }
    const listed = group.body.filter((flow) => flow.type === 'contents');
    drop('contents', listed);
    group.body = group.body.filter((flow) => flow.type !== 'contents');

    if (!heading) {
      front.body.push(...group.body);
      continue;
    }
    const { type } = heading.meaning;
    if (unwanted.has(key(heading.text))) {
      dropGroup('publisher matter', group);
    } else if (type === 'transcription') {
      dropGroup('transcriber note', group);
    } else if (type === 'contents') {
      // Whatever reads as prose under an itemised list is no longer the list.
      const isEntry = (flow: Flow) =>
        listed.length === 0 || flowText(flow).split(/\s+/).length < 25;
      drop('contents', [heading, ...group.body.filter(isEntry)]);
      front.body.push(...group.body.filter((flow) => !isEntry(flow)));
    } else if (type === 'ending') {
      // What follows "The End" without a heading of its own is the publisher's.
      dropGroup('publisher matter', group);
    } else if (listed.length > 0 && !hasProse(group)) {
      dropGroup('contents', group); // "Book I" as a heading within the contents list.
    } else if (
      (!started && isTitleHeading(heading, options, index)) ||
      (index < firstLabelled && isRepeatedTitle(heading, options))
    ) {
      drop('title page', [heading]);
      front.body.push(...group.body);
    } else {
      started = true;
      kept.push(group);
    }
  }
  return [...frontMatter(front.body, options, kept.length === 0, drop), ...kept];
}

/** A few links among other text, under a heading that is not "Contents", are part of that text. */
function isListOfScenes(group: Group, { meaning }: Heading): boolean {
  const listed = group.body.filter((flow) => flow.type === 'contents').length;
  const isNamed = meaning.type === 'named' && !meaning.kind;
  return (
    isNamed &&
    listed > 0 &&
    listed <= 12 &&
    hasProse(group) &&
    /\b(scenes?|play|acts?)\b/i.test(meaning.title ?? '')
  );
}

/** The half-title that some books print again after their preliminary matter. */
function isRepeatedTitle(heading: Heading, { title, author }: StructureOptions): boolean {
  const found = key(heading.text.replace(/^by\b/i, ''));
  return found === key(author) || (found.length > 3 && key(title).endsWith(found));
}

function isTitleHeading(
  heading: Heading,
  { title, author }: StructureOptions,
  index: number,
): boolean {
  const { text } = heading;
  if (heading.meaning.type !== 'named') return false;
  const found = key(text);
  const mainTitle = key(title.split(/[:;]/)[0]!);
  const surname = key(author.split(/\s+/).at(-1) ?? '');
  return (
    found === '' ||
    key(title).includes(found) ||
    (mainTitle !== '' && found.startsWith(mainTitle)) ||
    /^(by\b|written by\b|or,|a (novel|romance|tale|story)\b|in \w+ (volumes|parts))/i.test(text) ||
    (surname !== '' && found.endsWith(surname) && found.length < surname.length + 24) ||
    (index < 5 && /\b(edition|illustrat|translated|press|publish)/i.test(text)) ||
    (index === 1 && heading.level === 1)
  );
}

const IMPRINT =
  /copyright|all rights reserved|\bprinted\b|\bpublish|\bedition\b|illustrat(ed|ions)|\bpress\b|\bLondon\b|\bNew York\b|\bBoston\b|\b1[5-9]\d\d\b|&.*\bco\b/i;

/**
 * Before the first heading: a title page, perhaps a dedication or epigraph, occasionally a note
 * from the author. The title page is recreated by the typesetter; the rest is kept.
 */
function frontMatter(
  flows: Flow[],
  options: StructureOptions,
  isWholeBook: boolean,
  drop: (reason: DropReason, flows: Flow[]) => void,
): Group[] {
  if (isWholeBook) {
    // A short story: no headings but its title.
    const meaning: HeadingMeaning = { type: 'chapter', title: options.title };
    return [
      {
        heading: {
          type: 'heading',
          level: 1,
          inlines: [],
          anchors: [],
          text: options.title,
          meaning,
        },
        body: flows,
      },
    ];
  }
  const groups: Group[] = [];
  const append = (kind: SectionKind, flow: Flow) => {
    const last = groups.at(-1);
    if (last?.heading?.meaning.kind === kind) last.body.push(flow);
    else {
      const meaning: HeadingMeaning = { type: 'named', kind };
      groups.push({
        heading: { type: 'heading', level: 1, inlines: [], anchors: [], text: '', meaning },
        body: [flow],
      });
    }
  };
  let dedicating = false;
  for (const flow of flows) {
    if (flow.type !== 'block' || flow.block.type === 'break') {
      if (flow.type === 'gap' && flow.rule) dedicating = false;
      continue;
    }
    const text = blockText(flow.block).trim();
    const words = text.split(/\s+/).length;
    const isShort = words < 60;
    if (/^(to|dedicated to|inscribed to)\b/i.test(text) && isShort && flow.block.type !== 'verse') {
      dedicating = true;
      append('dedication', flow);
    } else if (
      groups.at(-1)?.heading?.meaning.kind === 'epigraph' &&
      key(text) === key(options.author)
    ) {
      append('epigraph', {
        type: 'block',
        block: { type: 'attribution', inlines: [{ text }] },
      });
    } else if (isShort && (IMPRINT.test(text) || isNameOrTitle(text, options))) {
      dedicating = false;
      drop('title page', [flow]);
    } else if (dedicating && words < 25) append('dedication', flow);
    else if (
      flow.block.type === 'verse' ||
      flow.block.type === 'attribution' ||
      (flow.block.type === 'quote' && flow.block.variant !== 'inscription')
    ) {
      append('epigraph', flow);
    } else if (words >= 25) append('preface', flow);
    else drop('title page', [flow]);
  }
  return groups;
}

function isNameOrTitle(text: string, { title, author }: StructureOptions): boolean {
  const found = key(text.replace(/^by\b/i, ''));
  return found === '' || key(author).includes(found) || key(title).includes(found);
}

// ---- Ranking headings --------------------------------------------------------------------------

type Rank = 'part' | 'chapter' | 'title' | 'sub';

function rankHeadings(groups: Group[]): Rank[] {
  const headings = groups.map((group) => group.heading!);
  const levelOf = (type: HeadingMeaning['type']) => {
    const levels = headings
      .filter(({ meaning }) => meaning.type === type)
      .map(({ level }) => level);
    return levels.length > 0 ? mostCommon(levels) : undefined;
  };
  const isPlain = ({ meaning }: Heading) => meaning.type === 'named' && meaning.kind === undefined;
  const plain = headings.filter(isPlain);

  const chapterLevel = levelOf('chapter');
  const numberLevel = levelOf('number');
  let level = chapterLevel ?? numberLevel;
  let numbersAreChapters = chapterLevel === undefined && numberLevel !== undefined;

  if (numbersAreChapters) {
    // Story collections number the divisions of each story: the stories are the chapters then.
    const restarts = headings.filter(
      (h) => h.meaning.type === 'number' && h.meaning.first && h.level === numberLevel,
    );
    const above = plain.filter((h) => h.level < numberLevel!);
    if (above.length > 1 && restarts.length <= above.length) {
      level = mostCommon(above.map((h) => h.level));
      numbersAreChapters = false;
    }
  }
  const partsAreChapters =
    level === undefined && plain.length === 0 && headings.some((h) => h.meaning.type === 'part');
  if (level === undefined) level = plain.length > 0 ? mostCommon(plain.map((h) => h.level)) : 2;

  const isLabelled = (heading: Heading) =>
    heading.meaning.type === 'chapter' ||
    (numbersAreChapters && heading.meaning.type === 'number' && heading.level === numberLevel);
  const hasLabelledChapters = headings.some(isLabelled);

  const ranks: Rank[] = [];
  headings.forEach((heading, i) => {
    const previous = headings[i - 1];
    const followsBareLabel =
      previous !== undefined &&
      !hasProse(groups[i - 1]!) &&
      previous.meaning.title === undefined &&
      (ranks[i - 1] === 'part' || ranks[i - 1] === 'chapter') &&
      heading.level >= previous.level;

    const rank = (): Rank => {
      const { type, kind } = heading.meaning;
      if (type === 'part') return partsAreChapters ? 'chapter' : 'part';
      if (isLabelled(heading)) return 'chapter';
      if (type === 'number')
        return heading.level <= level! && !numbersAreChapters && chapterLevel === undefined
          ? 'chapter'
          : 'sub';
      if (kind) return heading.level <= Math.max(level!, 2) || i === 0 ? 'chapter' : 'sub';
      if (followsBareLabel) return 'title';
      if (heading.level > level!) return 'sub';
      if (heading.level < level! && hasLabelledChapters && !hasProse(groups[i]!)) {
        const next = headings.slice(i + 1).find((h) => isLabelled(h) || h.level <= heading.level);
        if (next && isLabelled(next)) return 'part';
      }
      return 'chapter';
    };
    ranks.push(rank());
  });
  return ranks;
}

export function mostCommon(values: number[]): number {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
}

// ---- Assembling --------------------------------------------------------------------------------

type Draft = Section & { flows: Flow[] };

function assemble(
  groups: Group[],
  ranks: Rank[],
  options: StructureOptions,
  drop: (reason: DropReason, flows: Flow[]) => void,
): Section[] {
  const kinds = new Map(
    Object.entries(options.sectionKinds ?? {}).map(([name, kind]) => [key(name), kind]),
  );
  const drafts: Draft[] = [];
  const isNumbered = (i: number) => groups[i]!.heading!.meaning.label !== undefined;
  const isStory = (rank: Rank, i: number) =>
    (rank === 'part' || rank === 'chapter') && isNumbered(i);
  const firstStory = ranks.findIndex(isStory);
  const lastStory = ranks.findLastIndex(isStory);

  groups.forEach((group, i) => {
    const { meaning, text, inlines } = group.heading!;
    const current = drafts.at(-1);
    const rank = ranks[i]!;

    if (rank === 'title' && current) {
      if (meaning.title) current.title = initialCapital(meaning.title);
    } else if (rank === 'sub' && current) {
      if (key(text) === key(current.title ?? '')) drop('title page', [group.heading!]);
      else
        current.flows.push({
          type: 'block',
          block: { type: 'heading', level: 2, inlines: subheading(inlines, text) },
        });
    } else {
      // A "Note" after the last chapter is not a preface.
      const named =
        meaning.kind === 'preface' && lastStory >= 0 && i > lastStory ? 'appendix' : meaning.kind;
      const title = meaning.title ?? (meaning.label ? takeUnmarkedTitle(group) : undefined);
      const kind: SectionKind =
        kinds.get(key(text)) ??
        (rank === 'part'
          ? 'part'
          : (named ?? (i < firstStory && meaning.type === 'named' ? 'preface' : 'chapter')));
      drafts.push({
        id: '',
        kind,
        ...(meaning.label && { label: meaning.label }),
        ...(title && { title: initialCapital(title) }),
        blocks: [],
        flows: [],
      });
    }
    drafts.at(-1)!.flows.push(...group.body);
  });

  const sections = drafts.map(({ flows, ...section }) => ({
    ...section,
    blocks: joinBlocks(flows),
  }));
  const begun = sections.findIndex(({ blocks, label }) => blocks.length > 0 || label);
  return sections.filter(({ blocks, label, title }, i) => {
    if (i < begun && title) {
      // A heading with nothing under it before the book begins is a line of its title page.
      options.onDrop('title page', title);
      return false;
    }
    return blocks.length > 0 || label || title;
  });
}

/** Where no part has chapters, as in a play of three acts, the parts are what a reader calls chapters. */
function promoteParts(sections: Section[]): void {
  const parts = sections.filter(({ kind }) => kind === 'part');
  if (sections.some(({ kind }) => kind === 'chapter') || parts.some((part) => !part.blocks.length))
    return;
  for (const part of parts) part.kind = 'chapter';
}

const initialCapital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Takes a title set as an ordinary paragraph under "BOOK III" out of the text. */
function takeUnmarkedTitle(group: Group): string | undefined {
  const [first, second] = group.body.filter((flow) => flow.type === 'block');
  if (first?.block.type !== 'paragraph' || !second) return undefined;
  const text = plainText(first.block.inlines);
  if (text.split(' ').length > 8 || !/^\p{Lu}.*[\p{L}\p{N}]$/u.test(text)) return undefined;
  group.body = group.body.filter((flow) => flow !== first);
  return text;
}

/** Keeps the italics of a subheading unless its wording was normalised. */
function subheading(inlines: Inline[], text: string): Inline[] {
  const own = inlines.map(({ break: lineBreak, ...run }) =>
    lineBreak ? { ...run, text: `${run.text} ` } : run,
  );
  return plainText(own).trim() === text ? own : [{ text }];
}

/** Turns gaps into scene breaks where they part two paragraphs, and discards the rest. */
function joinBlocks(flows: Flow[]): Block[] {
  const blocks: Block[] = [];
  let gap: 'none' | 'space' | 'rule' = 'none';
  for (const flow of flows) {
    if (flow.type === 'gap') {
      gap = flow.rule ? 'rule' : gap === 'none' ? 'space' : gap;
      continue;
    }
    if (flow.type !== 'block') continue;
    let { block } = flow;
    const previous = blocks.at(-1);
    if (block.type === 'break') {
      if (previous && previous.type !== 'break') blocks.push(block);
      gap = 'none';
      continue;
    }
    const partsProse = previous?.type === 'paragraph' && block.type === 'paragraph';
    if (
      previous &&
      previous.type !== 'break' &&
      (gap === 'rule' || (gap === 'space' && partsProse))
    ) {
      blocks.push({ type: 'break' });
    }
    gap = 'none';

    if (block.type === 'paragraph') block = placeParagraph(block, blocks.at(-1));
    if (
      block.type === 'attribution' &&
      previous?.type === 'quote' &&
      previous.variant === 'letter' &&
      previous === blocks.at(-1)
    ) {
      previous.blocks.push(block);
    } else blocks.push(block);
  }
  while (blocks.at(-1)?.type === 'break') blocks.pop();
  return blocks;
}

type Paragraph = Extract<Block, { type: 'paragraph' }>;

function placeParagraph(paragraph: Paragraph, previous: Block | undefined): Block {
  const attribution = attributionOf(paragraph.inlines, previous);
  if (attribution) return attribution;
  const { continuation: flush, ...block } = paragraph;
  const follows = previous?.type === 'quote' || previous?.type === 'verse';
  const resumes = /^[\p{Ll}]/u.test(plainText(block.inlines));
  return follows && (flush || resumes) ? { ...block, continuation: true } : block;
}

function numberSections(sections: Section[]): void {
  const counts = new Map<string, number>();
  for (const section of sections) {
    const count = (counts.get(section.kind) ?? 0) + 1;
    counts.set(section.kind, count);
    section.id = `${section.kind}-${count}`;
  }
}

// ---- Typography --------------------------------------------------------------------------------

function finishSection(section: Section): Section {
  return {
    ...section,
    ...(section.title && { title: typographicText(section.title) }),
    blocks: section.blocks.map(finishBlock),
  };
}

function finishBlock(block: Block): Block {
  switch (block.type) {
    case 'break':
      return block;
    case 'quote':
      return { ...block, blocks: block.blocks.map(finishBlock) };
    case 'verse': {
      const lines = typographicLines(block.lines.map((line) => line.inlines));
      return { ...block, lines: block.lines.map((line, i) => ({ ...line, inlines: lines[i]! })) };
    }
    case 'paragraph':
    case 'heading':
    case 'attribution':
      return { ...block, inlines: typographicInlines(block.inlines) };
    default:
      return block;
  }
}
