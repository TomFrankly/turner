import {
  defaultReadingSize,
  readingSizes,
  readingStyle,
  typefaces,
  type ReadingChoices,
} from '@turner/typeset/reading';
import { memory } from './memory.ts';

/** How a reader likes their type. What is left out is as the book was designed. */
export type TypeChoices = ReadingChoices;

export interface TypeOption {
  key: Exclude<keyof TypeChoices, 'hyphenation'>;
  label: string;
  /** From least to most, or in no particular order. */
  steps: readonly { value: string | number; name: string }[];
  /** Position of the book as designed. */
  standard: number;
  /** The steps go round, being alternatives rather than a scale. */
  round: boolean;
}

const steps = (names: Record<string, string>) =>
  Object.entries(names).map(([value, name]) => ({ value, name }));

export const TYPE_OPTIONS: readonly TypeOption[] = [
  {
    key: 'size',
    label: 'Size',
    steps: readingSizes.map((size, value) => ({ value, name: `${Math.round(size * 100)}%` })),
    standard: defaultReadingSize,
    round: false,
  },
  {
    key: 'spacing',
    label: 'Lines',
    steps: steps({ close: 'Close', normal: 'Standard', open: 'Open' }),
    standard: 1,
    round: false,
  },
  {
    key: 'margins',
    label: 'Margins',
    steps: steps({ narrow: 'Narrow', normal: 'Standard', wide: 'Wide' }),
    standard: 1,
    round: false,
  },
  {
    key: 'weight',
    label: 'Weight',
    steps: steps({ normal: 'Standard', medium: 'Medium', heavy: 'Heavy' }),
    standard: 0,
    round: false,
  },
  {
    key: 'typeface',
    label: 'Face',
    steps: typefaces.map(({ id, name }) => ({ value: id, name })),
    standard: 0,
    round: true,
  },
  {
    key: 'align',
    label: 'Edges',
    steps: steps({ auto: 'Standard', justified: 'Straight', ragged: 'Ragged' }),
    standard: 0,
    round: true,
  },
];

/** Position of a choice among its option's steps. */
export function stepOf(choices: TypeChoices, { key, steps, standard }: TypeOption): number {
  const at = steps.findIndex(({ value }) => value === choices[key]);
  return at < 0 ? standard : at;
}

/** Whether these choices leave a book as it was designed. */
export function isStandard(choices: TypeChoices): boolean {
  return (
    choices.hyphenation !== false &&
    TYPE_OPTIONS.every((option) => stepOf(choices, option) === option.standard)
  );
}

/** Moves one choice by so many steps, or as far as its scale goes. */
export function changeType(choices: TypeChoices, key: TypeOption['key'], by: number): TypeChoices {
  const option = TYPE_OPTIONS.find((candidate) => candidate.key === key)!;
  const { length } = option.steps;
  const to = stepOf(choices, option) + by;
  const step = option.round ? (to + length) % length : Math.max(0, Math.min(length - 1, to));
  return { ...choices, [key]: option.steps[step]!.value };
}

/** The reader's choices, which hold for every book. */
export function readTypeChoices(): TypeChoices {
  const kept = memory.recall<unknown>('type');
  if (typeof kept !== 'object' || kept === null) return {};
  const choices: TypeChoices = {};
  // Only what makes sense today, whatever was written by another version.
  for (const option of TYPE_OPTIONS) {
    const step = stepOf(kept as TypeChoices, option);
    if (step !== option.standard)
      Object.assign(choices, { [option.key]: option.steps[step]!.value });
  }
  if ('hyphenation' in kept && kept.hyphenation === false) choices.hyphenation = false;
  return choices;
}

export function keepTypeChoices(choices: TypeChoices): void {
  memory.keep('type', choices);
}

export { readingStyle };
