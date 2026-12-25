import { FEEL } from '@turner/paper';
import { expect, it } from 'vitest';
import { describe as describePaper, feelOf, PAPERS } from '../demo/papers.ts';

it('offers the built-in behaviour as the first paper of the feel lab', () => {
  for (const [key, value] of Object.entries(feelOf(PAPERS[0]!.paper)))
    expect(value / FEEL[key as keyof typeof FEEL], key).toBeCloseTo(1, 2);
});

it('names the settings that it copies', () => {
  expect(describePaper(PAPERS.find(({ name }) => name === 'Light novel')!.paper)).toMatch(
    /^Turner feel 1, Light novel: weight 2, air 4,/,
  );
});
