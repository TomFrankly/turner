import { isAtom, type Block, type Inline, type InlineStyle, type Mention } from '@turner/core';
import { collapseInlines, plainText, sameStyles, typographicInlines } from '@turner/prose';
import { dateInWords } from './date.ts';
import { groupLines, readGroup } from './lines.ts';
import type { NotionMention, NotionRichText } from './notion.ts';
import { texToText } from './tex.ts';

/** Stands in for text that typography must not touch. A letter, so that quotation marks beside it still curl. */
const STAND_IN = '\ua66e';
/** The same for a run that must stay by itself. */
const ATOM_STAND_IN = '\ua8fb';

/**
 * Text with a form of its own: addresses, paths, command-line flags, arrows, telephone numbers, and identifiers
 * such as "TR-12-30", where a hyphen between digits is not a range. Also rows of dots, which stand for lines left out.
 */
const LITERAL = new RegExp(
  [
    STAND_IN,
    String.raw`\.(?:[ \u00a0]?\.){4,}`,
    String.raw`(?:https?:\/\/|www\.)[^\s"'<>]+`,
    String.raw`[\w.+-]+@[\w-]+(?:\.[\w-]+)+`,
    String.raw`(?<![\w)])(?:~|\.{1,2})?\/[\w.-]+(?:\/[\w.-]*)*`,
    String.raw`(?<!\S)--?[A-Za-z][\w-]*`,
    String.raw`<?[-=]+>|<[-=]+`,
    String.raw`(?<![\w-])\d{3}-\d{4}(?![\w-])`,
    String.raw`\b[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\b`,
    String.raw`\b[A-Za-z]\w*(?:-\w+)*-\w*\d\w*(?:-\w+)*`,
  ].join('|'),
  'gu',
);

const STAND_INS = new RegExp(`[${STAND_IN}${ATOM_STAND_IN}]`, 'g');

/** Parts atoms from the text that they have been joined with. */
function apart({ atom: _atom, break: lineBreak, ...run }: Inline): Inline[] {
  const parts = run.text.split(new RegExp(`(${ATOM_STAND_IN})`)).filter((text) => text !== '');
  if (parts.length === 0) parts.push('');
  return parts.map((text, i) => ({
    ...run,
    text,
    ...(text === ATOM_STAND_IN && { atom: true as const }),
    ...(lineBreak && i === parts.length - 1 && { break: true }),
  }));
}

/** Collapses whitespace and, in English, sets typographic punctuation, but not in code, equations or addresses. */
export function polish(inlines: readonly Inline[], language: string): Inline[] {
  const kept: { text: string; mention?: Mention }[] = [];
  const keep = (text: string, mark = STAND_IN, mention?: Mention): string => {
    kept.push({ text, ...(mention && { mention }) });
    return mark;
  };
  const masked = inlines.map(({ mention, ...run }): Inline => {
    if (run.text === '') return run;
    if (run.atom) return { ...run, text: keep(run.text, ATOM_STAND_IN, mention) };
    const isAddress = run.link !== undefined && /^\S+[./]\S+$/.test(run.text);
    const literal = run.styles?.includes('code') || run.equation !== undefined || isAddress;
    return {
      ...run,
      text: literal ? keep(run.text) : run.text.replace(LITERAL, (text) => keep(text)),
    };
  });
  const collapsed = collapseInlines(masked);
  const set = /^en\b/i.test(language) ? typographicInlines(collapsed) : collapsed;
  let next = 0;
  return set.flatMap(apart).map((run) => {
    const { mention } = (run.atom && kept[next]) || {};
    const text = run.text.replace(STAND_INS, () => kept[next++]!.text);
    return { ...run, text, ...(mention && { mention }) };
  });
}

const STYLES: InlineStyle[] = [
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'code',
  'superscript',
];

function stylesOf(item: NotionRichText): InlineStyle[] {
  const annotations = item.annotations ?? {};
  const styles = STYLES.filter((style) => annotations[style as keyof typeof annotations] === true);
  // Coloured text is a matter of looks; a coloured ground is a marked passage.
  if (/_(?:background|bg)$/.test(annotations.color ?? '')) styles.push('highlight');
  return styles;
}

/** A target that means something outside Notion. Links within a page have no scheme. */
export const safeLink = (url: string | null | undefined): string | undefined =>
  url && /^(?:https?:\/\/|mailto:|tel:)/i.test(url) && !isTemporary(url) ? url : undefined;

/** Signed download addresses expire within the hour, and give access to anyone until then. */
export const isTemporary = (url: string): boolean =>
  /[?&](?:X-Amz-\w+|signature|expirationTimestamp|exp_time)=|^https?:\/\/(?:file\.notion\.|prod-files-secure|[^/]*\bsecure\.notion-static\.)/i.test(
    url,
  );

/** An address as one would print it: "example.com/reports/2026". */
export function tidyUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (!parsed.host) return url.replace(/^(?:mailto|tel):/, '');
  const host = parsed.host.replace(/^www\./, '');
  let path = parsed.pathname.replace(/\/$/, '');
  try {
    path = decodeURI(path);
  } catch {
    // Not UTF-8; print it as it is.
  }
  if (host.length + path.length > 60) {
    const last = path.slice(path.lastIndexOf('/') + 1);
    path = last.length <= 40 ? `/…/${last}` : '/…';
  }
  return host + path;
}

export interface Reading {
  language: string;
  /** Stands for every mention that is not of a person or a date, so as not to tell the title of another page. */
  linkedPage?: string;
  /** Marks mentions as atoms. */
  atoms?: boolean;
}

/** The words of one item, for display. */
export function wordsOf(item: NotionRichText, { language, linkedPage }: Reading): string {
  const plain = item.plain_text ?? item.text?.content ?? '';
  const mention = item.mention;
  if (item.type !== 'mention' && !mention) return plain;
  if (linkedPage !== undefined && mention?.type !== 'user' && mention?.type !== 'date') {
    return linkedPage;
  }
  return mention ? mentionText(mention, plain, language) : plain;
}

function mentionText(mention: NotionMention, plain: string, language: string): string {
  if (mention.type === 'date' && mention.date) return dateInWords(mention.date, language);
  if (mention.type === 'user') return (plain || mention.user?.name || '').replace(/^@/, '');
  if (mention.type === 'link_preview') return tidyUrl(mention.link_preview?.url ?? plain);
  if (mention.type === 'link_mention') {
    return mention.link_mention?.title || tidyUrl(mention.link_mention?.href ?? plain);
  }
  if (mention.type === 'custom_emoji' && !plain) return `:${mention.custom_emoji?.name ?? ''}:`;
  return plain;
}

function mentionIn(mention: NotionMention | undefined): Mention | undefined {
  if (mention?.type === 'page' && mention.page?.id) return { type: 'page', id: mention.page.id };
  const { start, end, time_zone: timeZone } = (mention?.type === 'date' && mention.date) || {};
  return start
    ? { type: 'date', start, ...(end && { end }), ...(timeZone && { timeZone }) }
    : undefined;
}

/** Rich text as runs, before `polish`. */
export function rawInlines(items: readonly NotionRichText[], reading: Reading): Inline[] {
  const runs = items.flatMap((item): Inline[] => {
    const plain = item.plain_text ?? item.text?.content ?? '';
    const styles = stylesOf(item);
    const isMention = item.type === 'mention' || Boolean(item.mention);
    const isHidden = isMention && reading.linkedPage !== undefined;
    const link = isHidden ? undefined : safeLink(item.href ?? item.text?.link?.url);
    const run = (text: string): Inline => ({
      text,
      ...(styles.length > 0 && { styles }),
      ...(link && { link }),
    });
    if (item.type === 'equation' || item.equation) {
      const equation = item.equation?.expression ?? plain;
      return equation ? [{ ...run(texToText(equation)), equation }] : [];
    }
    const text = wordsOf(item, reading);
    if (isMention && reading.atoms) {
      const mention = mentionIn(item.mention);
      return text.trim() ? [{ ...run(text), atom: true, ...(mention && { mention }) }] : [];
    }
    const lines = text.split(/\r\n|[\n\r\v\u2028]/);
    return lines.map((line, i) => ({
      ...run(line),
      ...(i < lines.length - 1 && { break: true }),
    }));
  });
  // Long text comes in pieces, whose ends mean nothing.
  const joined: Inline[] = [];
  for (const run of runs) {
    const last = joined.at(-1);
    if (last && !last.break && isSameRun(last, run)) {
      joined[joined.length - 1] = { ...run, text: last.text + run.text };
    } else joined.push(run);
  }
  return joined;
}

const isSameRun = (a: Inline, b: Inline): boolean =>
  sameStyles(a, b) && a.link === b.link && !isAtom(a) && !isAtom(b);

/** Rich text on one line, as in a heading or a table cell, unless its breaks are kept. */
export function inlinesOf(items: readonly NotionRichText[], reading: Reading): Inline[] {
  return polish(rawInlines(items, reading), reading.language);
}

/** Rich text as paragraphs, and what else its lines say it is: see `lines.ts`. */
export function passagesOf(items: readonly NotionRichText[], reading: Reading): Block[] {
  return groupLines(rawInlines(items, reading)).flatMap((group) =>
    readGroup(group, (runs) => polish(runs, reading.language)),
  );
}

export const withStyle = (inlines: readonly Inline[], style: InlineStyle): Inline[] =>
  inlines.map((run) =>
    run.styles?.includes(style) ? run : { ...run, styles: [...(run.styles ?? []), style] },
  );

/** Headings, labels and titles are single lines. */
export const oneLine = (inlines: readonly Inline[]): string =>
  plainText(inlines).replace(/\s*\n\s*/g, ' ');
