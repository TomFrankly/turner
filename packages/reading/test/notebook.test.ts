import { CM_PER_POINT } from '@turner/core';
import { coilOf, notebookDimensions } from '@turner/cover/notebook-size';
import { resolveStyle } from '@turner/typeset/style';
import { expect, it } from 'vitest';
import { bookDimensions, styleOf } from '../src/dimensions.ts';

const note = { binding: (leafCount = 24) => notebookDimensions(leafCount) };

it('keeps the text of a notebook clear of the holes, whatever margins are asked for', () => {
  const { inset, hole } = coilOf(note.binding());
  for (const inner of [10, 40, 80]) {
    const { margins } = resolveStyle(styleOf(note, { margins: { inner } }));
    expect(margins.inner * CM_PER_POINT).toBeGreaterThan(inset + hole.width / 2 + 0.4);
  }
});

it('has a notebook remain one when larger type makes it thicker', () => {
  const thicker = bookDimensions(note, 120, false);
  expect(thicker).toMatchObject({ binding: 'coil', leafCount: 60 });
});
