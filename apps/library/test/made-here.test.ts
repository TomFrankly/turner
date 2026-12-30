import { TITLE_ID } from '@turner/core';
import { UNFILED_DRAWER } from '@turner/library';
import { expect, it } from 'vitest';
import { MadeHere } from '../src/made-here.ts';

it('keeps a new note in its drawer, with what is written in it', async () => {
  const cabinet = new MadeHere([], [{ id: 'c', title: 'Cooking' }]);
  const { id } = await cabinet.createNote({ title: 'Pie', tagIds: ['c'], color: '#c0392b' });
  expect(cabinet.filing.drawers[0]).toMatchObject({ id: 'c', count: 1 });
  expect(cabinet.books[0]).toMatchObject({ id, title: 'Pie', color: '#c0392b' });

  const [line] = cabinet.textOf(id)!.sections[0]!.blocks;
  const saver = cabinet.saverFor(id)!;
  saver.save([{ type: 'text', id: line!.id!, base: [], inlines: [{ text: 'Butter first.' }] }]);
  saver.save([
    {
      type: 'text',
      id: line!.id!,
      base: [{ text: 'Butter first.' }],
      inlines: [{ text: 'Flour.' }],
    },
  ]);
  expect(cabinet.textOf(id)!.sections[0]!.blocks).toMatchObject([
    { inlines: [{ text: 'Flour.' }] },
  ]);
  expect(cabinet.saverFor('some other note')).toBeUndefined();
});

it('calls a note by its new title everywhere, and by its last if that is wiped out', async () => {
  const cabinet = new MadeHere([], []);
  const { id } = await cabinet.createNote({ title: 'Pie', tagIds: [] });
  const saver = cabinet.saverFor(id)!;
  const [pie, tart] = [[{ text: 'Pie' }], [{ text: 'Tart' }]];
  expect(cabinet.textOf(id)).toMatchObject({ meta: { title: 'Pie' }, writing: { title: pie } });
  saver.save([{ type: 'title', id: TITLE_ID, base: pie, inlines: tart }]);
  expect(cabinet.textOf(id)!.meta.title).toBe('Tart');
  expect(cabinet.books[0]!.title).toBe('Tart');
  saver.save([{ type: 'title', id: TITLE_ID, base: tart, inlines: [] }]);
  expect(cabinet.textOf(id)!.meta.title).toBe('Tart');
  expect(cabinet.books[0]!.title).toBe('Tart');
});

it('adds and changes drawers, and files a note without a tag under none', async () => {
  const cabinet = new MadeHere([], []);
  const { id } = await cabinet.createTag({ title: 'Garden', icon: '🌱' });
  expect(cabinet.filing.drawers).toMatchObject([{ title: 'Garden', icon: { emoji: '🌱' } }]);
  await cabinet.renameTag(id, 'Allotment');
  await cabinet.setTagIcon(id, '🥕');
  await cabinet.createNote({ title: 'Loose', tagIds: [] });
  expect(cabinet.filing.drawers).toMatchObject([
    { id, title: 'Allotment', count: 0, icon: { emoji: '🥕' } },
    { id: UNFILED_DRAWER, count: 1 },
  ]);
  await expect(cabinet.renameTag('gone', 'x')).rejects.toThrow('not there');
});
