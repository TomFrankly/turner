import type { ShelfSceneOptions } from '@turner/shelf';
import type { Scale } from './ui/scale-row.ts';

/** `room` is a panelled library; `plain` a bookcase against a bare wall, with little to download. */
export type Surroundings = NonNullable<ShelfSceneOptions['setting']>;

/** @param alone what the furniture without the room is called */
export const surroundings = (alone: string) =>
  ({
    key: 'setting',
    label: 'Around',
    steps: [
      { value: 'room', name: 'Whole room' },
      { value: 'plain', name: alone },
    ],
    round: true,
  }) satisfies Omit<Scale, 'steps'> & { steps: readonly { name: string; value: Surroundings }[] };

export const SURROUNDINGS: readonly Surroundings[] = ['room', 'plain'];
