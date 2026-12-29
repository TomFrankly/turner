import { expect, it } from 'vitest';
import { createTypesetter, finish } from '../src/index.ts';
import { loadBundledFont } from '../src/node.ts';
import { fixture } from './fixture.ts';

it('gives the same layout in steps as at once, however two layouts are interleaved', async () => {
  const typesetter = await createTypesetter({ loadFont: loadBundledFont });
  const whole = JSON.stringify(typesetter.layout(fixture));
  const [one, two] = [typesetter.layoutSteps(fixture), typesetter.layoutSteps(fixture)];
  let steps = 0;
  let first = one.next();
  let second = two.next();
  for (; !first.done || !second.done; steps++) {
    if (!first.done) first = one.next();
    if (!second.done) second = two.next();
  }
  expect(steps).toBeGreaterThan(1000);
  expect(JSON.stringify(first.value)).toBe(whole);
  expect(JSON.stringify(second.value)).toBe(whole);
});

it('gives the opening of a long book as it will be in the whole', async () => {
  const typesetter = await createTypesetter({ loadFont: loadBundledFont });
  const chapters = fixture.sections.filter(({ kind }) => kind === 'chapter');
  const more = Array.from({ length: 6 }, (_, n) =>
    chapters.map((chapter) => ({ ...chapter, id: `${chapter.id}-${n}` })),
  );
  const long = { ...fixture, sections: [...fixture.sections, ...more.flat()] };
  const opening = finish(typesetter.openingSteps(long))!;
  const whole = typesetter.layout(long);
  expect(opening.pages.length).toBeGreaterThan(12);
  expect(opening.pages.length).toBeLessThan(whole.pages.length / 2);
  opening.pages.forEach((page, i) => {
    if (page.kind !== 'contents') expect(page).toEqual(whole.pages[i]);
    else expect(page.items.length).toBeGreaterThan(0);
  });
  expect(opening.toc).toEqual(whole.toc.slice(0, opening.toc.length));

  const [{ id }] = chapters as [(typeof chapters)[0]];
  const single = { ...fixture, sections: fixture.sections.filter((s) => s.id === id) };
  expect(finish(typesetter.openingSteps(single))).toBeNull();
});
