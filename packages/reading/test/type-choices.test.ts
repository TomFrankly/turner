import { beforeEach, expect, it } from 'vitest';
import { keepTypeChoices, readTypeChoices, type TypeDefaults } from '../src/type-choices.ts';
import { memory } from '../src/memory.ts';

const handwritten: TypeDefaults = { typeface: 'caveat', paper: 'ruled', spacing: 'open' };
beforeEach(() => ['type', 'type:notes'].forEach((name) => memory.keep(name, {})));

it('has notes in a hand and novels in print, at the size that suits the reader', () => {
  keepTypeChoices({ typeface: 'literata', spacing: 'close', size: 2 });
  keepTypeChoices({ typeface: 'caveat', paper: 'ruled', size: 4 }, 'notes');
  expect(readTypeChoices('notes')).toEqual({ typeface: 'caveat', paper: 'ruled', size: 4 });
  expect(readTypeChoices()).toEqual({ typeface: 'literata', spacing: 'close', size: 4 });
});

it('gives readers the host’s defaults until they choose, for notes alone', () => {
  keepTypeChoices({ typeface: 'literata' });
  expect(readTypeChoices('notes', handwritten)).toEqual(handwritten);
  // Another size is no choice of a typeface.
  keepTypeChoices({ ...handwritten, size: 3 }, 'notes', handwritten);
  expect(readTypeChoices('notes', { typeface: 'mynerve' })).toEqual({
    typeface: 'mynerve',
    size: 3,
  });
  expect(readTypeChoices().typeface).toBe('literata');
});

it('keeps a choice of the book’s own typeface against other defaults', () => {
  const chosen = { ...handwritten, typeface: 'garamond', spacing: 'normal' } as const;
  keepTypeChoices(chosen, 'notes', handwritten);
  expect(readTypeChoices('notes', handwritten)).toEqual(chosen);
});

it('remembers a typeface of the reader’s own before that has been loaded', () => {
  keepTypeChoices({ typeface: 'personal' }, 'notes', handwritten);
  expect(readTypeChoices('notes', handwritten).typeface).toBe('personal');
});
