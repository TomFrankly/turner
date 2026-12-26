import type { Inline } from '@turner/core';
import { mergeInlines } from './inline.ts';

const NBSP = '\u00a0';

/**
 * Words whose initial apostrophe marks an elision whatever surrounds them. A word qualifies only if
 * the form without its apostrophe would be implausible as the first word of a quotation.
 */
const ELISIONS = new Set(
  (
    'tis twas twere twill twould tisn twasn twon twouldn tain em cos coz cause bout neath gainst twixt tween ' +
    'mongst mid nuff nother n scuse spose fraid cept pon tother kerchief twarn frisco balmed ud uz kase nough bove f'
  ).split(' '),
);

/** Dropped aitches and similar dialect; also ordinary words, so context decides. */
const DIALECT = new Set(
  (
    'e er im is ad as ave aven avin at a ere ear eard ead eart ell elp ome ouse orse ope oped ' +
    'old ole ow owever oo ooman igh ard and ands ind imself isself itself erself ung urt ' +
    'undred alf arf ook art all appen un til till round way long low board ll d s m re ve t ' +
    'arry enry owl owls owlin owling owled ittin itting eaven eavens ampstead ullo ello alloa'
  ).split(' '),
);

const OPENERS = new Set(['(', '[', '{', '“', '‘', '¡', '¿', '«']);
const isSpace = (c: string) => c === '' || /\s/.test(c);
const isWord = (c: string) => /[\p{L}\p{N}]/u.test(c);
const isDash = (c: string) => c === '—' || c === '–' || c === '-' || c === '―';

/** Characters of a paragraph together with the run each belongs to, so edits never cross styles. */
interface Cells {
  text: string[];
  run: number[];
}

function replace(
  cells: Cells,
  pattern: RegExp,
  edit: (match: RegExpExecArray) => string | null,
): void {
  const source = cells.text.join('');
  // Most patterns are in few paragraphs, and a paragraph may be a megabyte long.
  if (source.search(pattern) < 0) return;
  const text: string[] = [];
  const run: number[] = [];
  let from = 0;
  for (const match of source.matchAll(pattern)) {
    const replacement = edit(match);
    if (replacement === null) continue;
    const start = match.index;
    for (let i = from; i < start; i++) {
      text.push(cells.text[i]!);
      run.push(cells.run[i]!);
    }
    // Replaced text takes its style from the character it displaces at the same offset.
    const units = replacement.split('');
    units.forEach((unit, i) => {
      text.push(unit);
      run.push(cells.run[start + Math.min(i, match[0].length - 1)]!);
    });
    from = start + match[0].length;
  }
  for (let i = from; i < cells.text.length; i++) {
    text.push(cells.text[i]!);
    run.push(cells.run[i]!);
  }
  cells.text = text;
  cells.run = run;
}

function dashesAndDots(cells: Cells): void {
  // Four or more hyphens stand for a name or word withheld: "Mrs. ----". Two em dashes set solid.
  replace(cells, /-{4,}/g, () => '——');
  replace(cells, /(\S)( ?)-{2,3}( ?)(?=(\S?))/g, (m) => {
    const [, before, left, right] = m as unknown as [string, string, string, string];
    // " -- " between words is a typewriter dash; elsewhere its space is meant ("April --, 187--").
    if (left && right) return `${before}—`;
    return `${before}${left}—${right}`;
  });
  replace(cells, /-{2,3}/g, () => '—');
  replace(cells, /(?<![\d-])(\d{1,4})-(\d{1,4})(?![\d-])/g, (m) => `${m[1]}–${m[2]}`);
  replace(cells, /\.(?:[ \u00a0]\.){3}(?!\.)/g, () => '.…');
  replace(cells, /\.(?:[ \u00a0]\.){2}(?!\.)/g, () => '…');
  replace(cells, /(?<!\.)\.{4}(?!\.)/g, () => '.…');
  replace(cells, /(?<!\.)\.{3}(?!\.)/g, () => '…');
}

function nonBreakingSpaces(cells: Cells): void {
  const glue = (pattern: RegExp) => replace(cells, pattern, (m) => m[0].slice(0, -1) + NBSP);
  // Titles and other abbreviations that lean on the word after them.
  glue(
    /(?<![\p{L}\p{N}])(?:Mr|Mrs|Ms|Messrs|Mme|Mlle|Dr|Prof|Rev|Hon|St|Ste|Capt|Col|Gen|Lt|Lieut|Maj|Sergt|Sgt|Gov|Sen|Esq|Fr)\. (?=[\p{Lu}—“‘])/gu,
  );
  glue(/(?<![\p{L}\p{N}])(?:Mr|Mrs|Dr|St) (?=\p{Lu})/gu);
  glue(/(?<![\p{L}\p{N}])(?:[Nn]o|[Vv]ol|[Cc]h|[Pp]p?|[Ff]ig)\. (?=\d)/gu);
  // Initials: "J. P. Morgan", "M. Rivière". A lone "I." is more often a pronoun ending a sentence.
  glue(/(?<![\p{L}\p{N}.’'])[A-HJ-Z]\. (?=\p{Lu}[\p{Ll}.])/gu);
  glue(/(?<![\p{L}\p{N}.’'])I\. (?=\p{Lu}\. )/gu);
  glue(/(?<=\d) (?=[ap]\. ?m\.)/gu);
  // An ellipsis or a dash set off by a space must not begin a line.
  glue(/(?<=\S) (?=[…—])/gu);
}

/** Words that usually lost their last letter rather than ended a quotation: goin', an', o'. */
const CLIPPED = /(\p{L}in|(^|\P{L})(an|o|th|wi|ol|lor|mo|fo))$/iu;

/** Position of the mark that could close a single quotation opened at `open`, if there is one. */
function closingSingle(text: string[], open: number): 'strong' | 'weak' | null {
  let weak = false;
  for (let i = open + 2; i < text.length; i++) {
    if (text[i] !== "'" && text[i] !== '’') continue;
    const before = text[i - 1]!;
    const after = text[i + 1] ?? '';
    if (isSpace(before) || isWord(after)) continue;
    if (!isWord(before)) return 'strong';
    if (CLIPPED.test(text.slice(Math.max(0, i - 5), i).join(''))) continue;
    // "boys' hats" is a possessive; "'dear me' said" is not. Only the final s is suspicious.
    if (before.toLowerCase() !== 's' || !/^\s\p{Ll}/u.test(after + (text[i + 2] ?? '')))
      return 'strong';
    weak = true;
  }
  return weak ? 'weak' : null;
}

function quotes(cells: Cells): void {
  replace(cells, /``|''(?!\w)/g, (m) => (m[0] === '``' ? '“' : '”'));
  replace(cells, /`/g, () => '‘');
  // Feet and inches: 5'10".
  replace(cells, /(\d)'(\d{1,2})"/g, (m) => `${m[1]}′${m[2]}″`);
  replace(cells, /(\d)' (?=\d)/g, (m) => `${m[1]}′ `);

  const text = cells.text;
  let doubleOpen = false;
  let singleOpen = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '“') doubleOpen = true;
    else if (c === '”') doubleOpen = singleOpen = false;
    else if (c === '‘') singleOpen = true;
    if (c !== '"' && c !== "'") continue;

    const before = text[i - 1] ?? '';
    const after = text[i + 1] ?? '';
    const atStart = isSpace(before) || OPENERS.has(before);

    if (c === '"') {
      // A quotation mark next to a quotation mark belongs with whatever lies beyond it.
      let beyond = i + 1;
      while (text[beyond] === "'") beyond++;
      const endsHere = isSpace(text[beyond] ?? '');
      let opening: boolean;
      if (isSpace(before) && isSpace(after)) opening = !doubleOpen;
      else if (atStart) opening = !(endsHere && doubleOpen);
      else if (endsHere || /[.,;:!?)\]}…]/.test(after)) opening = false;
      else if (isDash(before))
        opening = isWord(after) || OPENERS.has(after) || after === "'" ? !doubleOpen : false;
      else opening = !doubleOpen && !isDash(after);
      text[i] = opening ? '“' : '”';
      doubleOpen = opening;
      if (!opening) singleOpen = false;
      continue;
    }

    const word = /^[\p{L}]+/u.exec(text.slice(i + 1, i + 14).join(''))?.[0].toLowerCase() ?? '';
    const couldOpen = (atStart || isDash(before) || before === '"') && !isSpace(after);
    let opening = false;
    if (couldOpen) {
      const closer = closingSingle(text, i);
      if (ELISIONS.has(word)) opening = false;
      else if (/\d/.test(after) && /^\d\ds?(?!\d)/.test(text.slice(i + 1, i + 5).join(''))) {
        opening = false; // '70s, '49
      } else if (after === '"') opening = /[\p{L}\p{N}]/u.test(text[i + 2] ?? '');
      else if (singleOpen) opening = false;
      else if (closer === 'strong') opening = !(DIALECT.has(word) && !quotedPhrase(text, i));
      else if (closer === 'weak') opening = !DIALECT.has(word);
      else opening = !DIALECT.has(word) && (before === '“' || introduced(text, i));
    }
    text[i] = opening ? '‘' : '’';
    if (opening) singleOpen = true;
    else if (!isWord(after) && !isSpace(before)) singleOpen = false;
  }
}

/** Whether an unclosed quotation may start here: at a line start, or as in `he said, 'Never…`. */
function introduced(text: string[], i: number): boolean {
  const lead = text.slice(Math.max(0, i - 2), i).join('');
  return (
    lead === '' ||
    lead.endsWith('\n') ||
    (/[,:]\s$/.test(lead) && /\p{Lu}/u.test(text[i + 1] ?? ''))
  );
}

/**
 * Whether a dialect word after an apostrophe really starts a quotation ('and so on,' he said):
 * the nearest closing mark must follow punctuation, with no other dropped letters on the way.
 */
function quotedPhrase(text: string[], open: number): boolean {
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] !== "'") continue;
    const before = text[i - 1]!;
    const after = text[i + 1] ?? '';
    if (isWord(before) && isWord(after)) continue;
    return !isSpace(before) && !isWord(after);
  }
  return false;
}

function tidyQuoteSpacing(cells: Cells): void {
  // Digitised books often pad nested quotation marks; spacing them is the typesetter's business.
  replace(cells, /([“‘])[ \u00a0]+(?=[“‘])/g, (m) => m[1]!);
  replace(cells, /([’”])[ \u00a0]+(?=[’”](?:\s|$))/g, (m) => m[1]!);
}

/**
 * Typographic punctuation for one paragraph, given as lines of styled runs (a paragraph is one line,
 * a stanza several). Converts straight quotes, double hyphens and dots, and glues what must not be
 * parted at a line end. Letters and digits are never changed.
 */
export function typographicLines(lines: readonly Inline[][]): Inline[][] {
  const flat = lines.flatMap((line, lineIndex) => line.map((run) => ({ run, lineIndex })));
  const cells: Cells = { text: [], run: [] };
  flat.forEach(({ run, lineIndex }, index) => {
    if (index > 0 && flat[index - 1]!.lineIndex !== lineIndex) {
      cells.text.push('\n');
      cells.run.push(-1);
    }
    for (const unit of run.text.split('')) {
      cells.text.push(unit);
      cells.run.push(index);
    }
    if (run.break) {
      cells.text.push('\n');
      cells.run.push(-1);
    }
  });

  dashesAndDots(cells);
  quotes(cells);
  tidyQuoteSpacing(cells);
  nonBreakingSpaces(cells);

  const texts = flat.map(() => '');
  cells.text.forEach((unit, i) => {
    const run = cells.run[i]!;
    if (run >= 0) texts[run] += unit;
  });
  const out: Inline[][] = lines.map(() => []);
  flat.forEach(({ run, lineIndex }, index) =>
    out[lineIndex]!.push({ ...run, text: texts[index]! }),
  );
  return out.map(mergeInlines);
}

export function typographicInlines(inlines: readonly Inline[]): Inline[] {
  return typographicLines([[...inlines]])[0]!;
}

export function typographicText(text: string): string {
  return typographicInlines([{ text }])
    .map((run) => run.text)
    .join('');
}
