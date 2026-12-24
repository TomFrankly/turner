import { describe, expect, it } from 'vitest';
import { typographicInlines, typographicLines, typographicText } from '../src/index.ts';

const NB = '\u00a0';

describe('quotation marks', () => {
  it.each([
    [`"Well," he said, "I won't."`, `“Well,” he said, “I won’t.”`],
    [`("not the thing")`, `(“not the thing”)`],
    // Dashes: a mark after one closes an open quotation and otherwise opens one.
    [`"I thought--" she began.`, `“I thought—” she began.`],
    [`"Oh--"--and he left.`, `“Oh—”—and he left.`],
    [`He turned--"Yes," he said.`, `He turned—“Yes,” he said.`],
    // Nesting.
    [`"She said: 'To see Regina'--cousin!"`, `“She said: ‘To see Regina’—cousin!”`],
    [`labelled: 'Use unknown.'"`, `labelled: ‘Use unknown.’”`],
    [`"'Never,' he said, 'never.'"`, `“‘Never,’ he said, ‘never.’”`],
    [`"'Tis true," he said.`, `“’Tis true,” he said.`],
    [`"He told me, 'I can't go.'"`, `“He told me, ‘I can’t go.’”`],
    // A quotation which the next paragraph continues.
    [`"We sail next week. Be good to Granny.`, `“We sail next week. Be good to Granny.`],
    // Mismatched spacing, and old plain-text conventions.
    [`" Well , " he said`, `“ Well , ” he said`],
    ["``Yes,'' he said, `perhaps'.", '“Yes,” he said, ‘perhaps’.'],
  ])('%s', (straight, curly) => expect(typographicText(straight)).toBe(curly));

  it('recognises a paragraph that opens a nested quotation and leaves it open', () => {
    expect(typographicText(`"'My dear niece,--I write in haste.`)).toBe(
      `“‘My dear niece,—I write in haste.`,
    );
  });

  it('pairs marks across changes of style', () => {
    const runs = typographicInlines([
      { text: '"' },
      { text: "M'ama ... non m'ama ...", styles: ['italic'] },
      { text: '" the prima donna sang, and "' },
      { text: "M'ama", styles: ['italic'] },
      { text: '!"--"' },
      { text: 'Yes', styles: ['italic'] },
      { text: '."' },
    ]);
    expect(runs.map((run) => run.text)).toEqual([
      '“',
      `M’ama${NB}… non m’ama${NB}…`,
      '” the prima donna sang, and “',
      'M’ama',
      '!”—“',
      'Yes',
      '.”',
    ]);
  });

  it('carries a quotation over the lines of a stanza', () => {
    const lines = [
      [{ text: '"How cheerfully he seems to grin,' }],
      [{ text: 'With smiling jaws!"' }],
    ];
    const texts = typographicLines(lines).map((line) => line[0]!.text);
    expect(texts).toEqual(['“How cheerfully he seems to grin,', 'With smiling jaws!”']);
  });
});

describe('apostrophes', () => {
  it.each([
    [`You can't root 'em out of it.`, `You can’t root ’em out of it.`],
    [`In the '70s and in '49, 'twas so.`, `In the ’70s and in ’49, ’twas so.`],
    [`the Joneses' house and James's`, `the Joneses’ house and James’s`],
    [`'It was the boys' hats,' he said.`, `‘It was the boys’ hats,’ he said.`],
    [`"'E's got 'is 'at on," said Bill.`, `“’E’s got ’is ’at on,” said Bill.`],
    [`'And so on,' he said.`, `‘And so on,’ he said.`],
    [`rock 'n' roll, o'clock, ne'er-do-well`, `rock ’n’ roll, o’clock, ne’er-do-well`],
    [`the 'Pink 'un' protruding`, `the ‘Pink ’un’ protruding`],
  ])('%s', (straight, curly) => expect(typographicText(straight)).toBe(curly));

  it('distinguishes feet and inches', () => {
    expect(typographicText(`He stood 5'10" tall.`)).toBe(`He stood 5′10″ tall.`);
  });
});

describe('dashes, dots and spaces', () => {
  it.each([
    [`that--well, if`, `that—well, if`],
    [`that -- well, if`, `that—well, if`],
    [`to Mrs. ---- of`, `to Mrs.${NB}—— of`],
    [`April --, 187--`, `April${NB}—, 187—`],
    [`wait ... there`, `wait${NB}… there`],
    [`wait. . . there`, `wait… there`],
    [`Poor Medora.... Well`, `Poor Medora.… Well`],
    [`pages 12-15, 1862-1937`, `pages 12–15, 1862–1937`],
    [`555-1234-99`, `555-1234-99`],
    [`Mr. Archer and Dr. Carver`, `Mr.${NB}Archer and Dr.${NB}Carver`],
    [`J. P. Morgan met M. Rivière`, `J.${NB}P.${NB}Morgan met M.${NB}Rivière`],
    [`So am I. He knew it. St. Paul`, `So am I. He knew it. St.${NB}Paul`],
  ])('%s', (typed, set) => expect(typographicText(typed)).toBe(set));
});

it('leaves text that is already typographic alone', () => {
  const text = `“‘’Tis,’ she said—‘the boys’ own…’”`;
  expect(typographicText(text)).toBe(text);
});
