import type { Feel } from '@turner/paper';

/** Settings from 0 to 10, in words a reader would use. */
export interface Paper {
  weight: number;
  air: number;
  landing: number;
  curl: number;
  stiffness: number;
  follow: number;
  calm: number;
  unbending: number;
}

export interface Setting {
  key: keyof Paper;
  label: string;
  /** What 0 and 10 mean. */
  ends: [string, string];
}

export const SETTINGS: readonly Setting[] = [
  { key: 'weight', label: 'Weight', ends: ['starts falling at once', 'gathers way slowly'] },
  { key: 'air', label: 'Air', ends: ['drops', 'floats'] },
  { key: 'landing', label: 'Landing', ends: ['firm', 'soft'] },
  { key: 'curl', label: 'Trailing edge', ends: ['falls flat', 'edge trails'] },
  { key: 'stiffness', label: 'Stiffness', ends: ['limp', 'stiff'] },
  { key: 'follow', label: 'Follow', ends: ['trails the hand', 'glued to it'] },
  { key: 'calm', label: 'Calm in the hand', ends: ['lively', 'still'] },
  { key: 'unbending', label: 'Unbending', ends: ['springs straight', 'eases straight'] },
];

export const PAPERS: readonly { name: string; paper: Paper }[] = [
  {
    name: 'Book paper',
    paper: {
      weight: 5,
      air: 6,
      landing: 5,
      curl: 5,
      stiffness: 7.5,
      follow: 8,
      calm: 7.5,
      unbending: 5,
    },
  },
  {
    name: 'Softer paper',
    paper: {
      weight: 5,
      air: 5,
      landing: 5,
      curl: 5,
      stiffness: 5,
      follow: 5,
      calm: 7,
      unbending: 6,
    },
  },
  {
    name: 'Light novel',
    paper: {
      weight: 2,
      air: 4,
      landing: 4,
      curl: 7,
      stiffness: 2,
      follow: 7,
      calm: 5,
      unbending: 4,
    },
  },
  {
    name: 'Heavy paper',
    paper: {
      weight: 8,
      air: 4,
      landing: 6,
      curl: 2,
      stiffness: 9,
      follow: 4,
      calm: 8,
      unbending: 3,
    },
  },
  {
    name: 'Slow and floating',
    paper: {
      weight: 6,
      air: 8,
      landing: 9,
      curl: 7,
      stiffness: 4,
      follow: 4,
      calm: 9,
      unbending: 8,
    },
  },
  {
    name: 'Quick and lively',
    paper: {
      weight: 1,
      air: 1,
      landing: 1,
      curl: 3,
      stiffness: 5,
      follow: 7,
      calm: 1,
      unbending: 1,
    },
  },
];

/** Geometric from `low` at 0 through `middle` at 5 to `high` at 10. */
const between = (value: number, low: number, middle: number, high: number) =>
  value < 5 ? low * (middle / low) ** (value / 5) : middle * (high / middle) ** (value / 5 - 1);

export function feelOf(paper: Paper): Partial<Feel> {
  const follow = between(paper.follow, 18, 42, 100);
  return {
    calmResponse: follow,
    briskResponse: follow * 1.9,
    heldDamping: between(paper.calm, 6, 36.7, 257),
    rippleDamping: between(paper.calm, 20, 140, 330),
    stiffness: between(paper.stiffness, 0.35, 1, 3.5),
    inertia: between(paper.weight, 0.05, 0.22, 0.6),
    fallSpeed: between(paper.air, 9, 2.6, 1.2),
    landing: between(paper.landing, 0.05, 0.35, 1),
    trail: paper.curl / 5,
    unbending: between(paper.unbending, 0.02, 0.08, 0.32),
  };
}

const VERSION = 'Turner feel 1';

/** For example `Turner feel 1, Book paper: weight 5, air 6, …`. */
export function describe(paper: Paper): string {
  const known = PAPERS.find(({ paper: other }) =>
    SETTINGS.every(({ key }) => other[key] === paper[key]),
  );
  const values = SETTINGS.map(({ key }) => `${key} ${paper[key]}`).join(', ');
  return `${VERSION}, ${known?.name ?? 'my own'}: ${values}`;
}
