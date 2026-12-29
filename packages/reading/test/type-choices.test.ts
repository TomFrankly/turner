import { beforeEach, expect, it } from 'vitest';
import { keepTypeChoices, readTypeChoices } from '../src/type-choices.ts';
import { memory } from '../src/memory.ts';

beforeEach(() => ['type', 'type:notes'].forEach((name) => memory.keep(name, {})));

it('has notes in a hand and novels in print, at the size that suits the reader', () => {
  keepTypeChoices({ typeface: 'literata', size: 2 });
  keepTypeChoices({ typeface: 'caveat', paper: 'ruled', size: 4 }, 'notes');
  expect(readTypeChoices('notes')).toEqual({ typeface: 'caveat', paper: 'ruled', size: 4 });
  expect(readTypeChoices()).toEqual({ typeface: 'literata', size: 4 });
});

it('remembers a typeface of the reader’s own before that has been loaded', () => {
  keepTypeChoices({ typeface: 'personal' }, 'notes');
  expect(readTypeChoices('notes')).toEqual({ typeface: 'personal' });
});
