import type { Section, SectionKind } from '@turner/core';

const CARDINALS =
  'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty';
const ORDINALS =
  'first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|last';
const WORD = `(?:${CARDINALS}|${ORDINALS})(?:[- ](?:${CARDINALS}|${ORDINALS}))?`;
const ROMAN = '(?=[IVXLCDM])M{0,3}(?:CM|CD|D?C{0,4})(?:XC|XL|L?X{0,4})(?:IX|IV|V?I{0,4})';
const NUMERAL = `(?:${ROMAN}|\\d{1,3}|${WORD})`;
const PARTS = 'book|part|volume|act';
const CHAPTERS =
  'chapter|letter|canto|stave|scene|adventure|lecture|essay|night|sonnet|psalm|ode|elegy|fable|tale';

const LABEL = new RegExp(
  `^(?:(?:${PARTS}|${CHAPTERS}) (?:the )?${NUMERAL}|(?:${ORDINALS}) (?:${PARTS}|${CHAPTERS})|${ROMAN}|\\d{1,3})\\.?$`,
  'i',
);
const PART = new RegExp(
  `^(?:(?:${PARTS}) (?:the )?${NUMERAL}|(?:${ORDINALS}) (?:${PARTS}))\\.?$`,
  'i',
);
const COUNTED = new RegExp(`^(\\p{Lu}\\p{Ll}+) (${ROMAN}|\\d{1,3})$`, 'u');

/** Whether a heading only counts: "XIV", "Letter 2", "Second Act". */
export const isLabel = (text: string): boolean => LABEL.test(text);
/** Whether it counts something that books have chapters in. */
export const isPartLabel = (text: string): boolean => PART.test(text);

/** What a book heading says. A number and a title stand on lines of their own. */
export function readHeading(text: string): { label?: string; title?: string } {
  const at = text.indexOf('\n');
  const first = (at < 0 ? text : text.slice(0, at)).trim();
  if (!isLabel(first)) return { title: text.replace(/\s*\n\s*/g, ' ') };
  const title =
    at < 0
      ? ''
      : text
          .slice(at)
          .trim()
          .replace(/\s*\n\s*/g, ' ');
  return { label: first, ...(title && { title }) };
}

const BACK = /^(?:appendix|appendices|glossary|afterword|postface|notes?|endnotes|bibliography)\b/i;
const DISPLAY = /^(?:dedication|epigraph)$/i;

/**
 * Tells front and back matter from chapters.
 * @param isBook whether the chapters are numbered or stand in parts. Otherwise only an opening dedication or epigraph
 * can be told.
 */
export function nameKinds(sections: Section[], isBook: boolean): Section[] {
  const isNumbered = ({ kind, label }: Section) => kind === 'part' || label !== undefined;
  const first = isBook ? sections.findIndex(isNumbered) : Math.min(1, sections.length - 1);
  const last = sections.findLastIndex(isNumbered);
  return sections.flatMap((section, i): Section[] => {
    const { title = '', blocks } = section;
    if (i < first && DISPLAY.test(title)) {
      const kind = title.toLowerCase() as SectionKind;
      const { title: _, ...untitled } = section;
      // Below a rule, the front matter goes on without a heading.
      const rule = blocks.findIndex((block) => block.type === 'divider');
      if (rule < 0) return [{ ...untitled, kind }];
      return [
        { ...untitled, kind, blocks: blocks.slice(0, rule) },
        {
          id: `${section.id}-b`,
          kind: 'preface',
          blocks: blocks.slice(rule).filter((block) => block.type !== 'divider'),
        },
      ];
    }
    if (!isBook) return [section];
    if (i < first) return [{ ...section, kind: 'preface' }];
    if (i > last && BACK.test(title)) return [{ ...section, kind: 'appendix' }];
    return [section];
  });
}

/**
 * What the book calls its chapters, if all of them are "Chapter I", "Chapter II" and so on without a title. Their labels
 * are only the numbers then.
 */
export function takeDivision(sections: Section[]): string | undefined {
  const counted = sections.filter(({ kind, label }) => kind === 'chapter' && label !== undefined);
  const parts = counted.map(({ label, title }) => (title ? null : COUNTED.exec(label!)));
  const word = parts[0]?.[1];
  if (counted.length < 2 || !word || parts.some((part) => part?.[1] !== word)) return undefined;
  counted.forEach((section, i) => (section.label = parts[i]![2]!));
  return word;
}
