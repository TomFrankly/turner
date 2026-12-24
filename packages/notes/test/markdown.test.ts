import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  estimateLength,
  markdownToBlocks,
  markdownToBook,
  type MarkdownOptions,
} from '../src/index.ts';
import { blockText, bookText, outline } from './helpers.ts';

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function read(markdown: string, options: MarkdownOptions = {}) {
  const dropped: [string, string][] = [];
  const book = markdownToBook(
    markdown,
    {},
    { chapters: 'never', onDrop: (reason, words) => dropped.push([reason, words]), ...options },
  );
  return { book, dropped, blocks: book.sections[0]!.blocks, words: bookText(book).trim() };
}

describe('Notion-flavoured Markdown', () => {
  const { book, dropped, words } = read(fixture('everything.v2.txt'));

  it('keeps every kind of block', () => {
    expect(book.meta.title).toBe('Tide tables');
    expect(outline(book)).toMatchSnapshot();
    expect(book.sections[0]!.blocks).toMatchSnapshot();
  });

  it('leaves no tags behind and loses no words', () => {
    // What is left is code, or text that asked to be taken literally.
    expect(words.match(/<[^>]*>/g)).toEqual([
      '<tag>',
      '<callout>',
      '</callout>',
      '<notatag>',
      '<alsonot>',
    ]);
    const phrases =
      'child paragraph|under red|letter item|green task|Inside toggle heading|callout bullet|Hidden words|quote child|' +
      'Left column|Right column|Plain three|A boat|Film caption|Synced words|Note words|Paint the buoy|Tab words|Last words.';
    for (const phrase of phrases.split('|')) expect(words).toContain(phrase);
    expect(dropped).toEqual([
      ['unsupported', 'contents of the database Readings'],
      ['transcript', 'Spoken words'],
      ['navigation', 'table_of_contents'],
      ['unsupported', 'custom_block'],
    ]);
  });
});

describe('the older dialect', () => {
  it('is recognised by its mark-up and read line by line', () => {
    const { book, words, dropped } = read(fixture('everything.v1.txt'));
    expect(outline(book)).toMatchSnapshot();
    expect(words).not.toMatch(/<[^>]*>|\{color|\{toggle/);
    expect(words).toContain('Text under nested one');
    expect(words).toContain('if (a) {\n\tb();\n}');
    expect(dropped).toEqual([
      ['navigation', 'table_of_contents'],
      ['unsupported', 'bookmark'],
    ]);
  });

  it('can be named when nothing gives it away', () => {
    expect(read('One.\nTwo.').blocks).toHaveLength(1);
    expect(read('One.\nTwo.', { dialect: 'enhanced' }).blocks).toHaveLength(2);
  });
});

describe('ordinary Markdown', () => {
  it('reads front matter for the title page', () => {
    const front = 'title: "Harbour lights"\nauthor: Wren Oduya\ndate: 2026-02-24\nlang: en-GB';
    expect(markdownToBook(`---\n${front}\ntags: [a, b]\n---\n\nText.`).meta).toEqual({
      title: 'Harbour lights',
      author: 'Wren Oduya',
      year: 2026,
      language: 'en-GB',
    });
    expect(read('---\n\nNot front matter.\n\n---').words).toContain('Not front matter.');
  });

  it('gathers footnotes at the end', () => {
    const { blocks, words } = read('A claim.[^1] Another.\n\n[^1]: Its "source".\n\nMore.');
    expect(words.split('\n')).toEqual(['A claim.1 Another.', 'More.', '', '1 Its “source”.']);
    expect(blocks[0]).toMatchObject({
      inlines: [{}, { text: '1', styles: ['superscript'] }, {}],
    });
  });

  it('resolves links and images defined elsewhere, inside tags as well', () => {
    const { blocks } = read(
      '<callout>\nSee [the rota][r].\n</callout>\n\n![Boats][b]\n\n' +
        '[r]: https://example.com/rota\n[b]: https://example.com/b.png',
    );
    expect(blocks).toMatchObject([
      {
        type: 'callout',
        blocks: [{ inlines: [{}, { text: 'the rota', link: 'https://example.com/rota' }, {}] }],
      },
      { type: 'image', src: 'https://example.com/b.png' },
    ]);
  });

  it('takes images out of the lines they stand in', () => {
    const { blocks } = read('Before ![Boats](https://example.com/b.png) after.');
    expect(blocks.map(blockText)).toEqual(['Before after.', 'Boats']);
  });

  it('reads HTML that people put in Markdown', () => {
    const { words, dropped } = read(
      '<div align="center">\n\n# Lights\n\n<img src="https://example.com/a.png" alt="Lamp">\n\n</div>\n\n' +
        '<!-- a note -->\n<details><summary>More</summary>\n\nInside <kbd>Ctrl</kbd>\n\n</details>\n\n' +
        'H<sub>2</sub>O<br>line',
    );
    expect(words.split('\n')).toEqual(['Lamp', 'More', 'Inside Ctrl', 'H2O', 'line']);
    expect(dropped).toEqual([['unsupported', '<!-- a note -->']]);
  });

  it("reads GitHub's alerts as callouts", () => {
    expect(read('> [!WARNING]\n> Mind the *step*.').blocks).toEqual([
      {
        type: 'callout',
        blocks: [
          { type: 'paragraph', inlines: [{ text: 'Warning', styles: ['bold'] }] },
          {
            type: 'paragraph',
            inlines: [{ text: 'Mind the ' }, { text: 'step', styles: ['italic'] }, { text: '.' }],
          },
        ],
      },
    ]);
  });

  it('tells prices and variables from mathematics', () => {
    for (const same of [
      'From $5 to $10.',
      'Set $HOME and $PATH.',
      'It cost US$5, not $6.',
      'See https://example.com/$a$/b',
    ]) {
      expect(read(same).words).toBe(same);
    }
    expect(read('Let $a_1*b_2*$ be.').blocks).toMatchObject([
      { inlines: [{}, { equation: 'a_1*b_2*' }, {}] },
    ]);
    expect(read('$$x^2$$').blocks).toEqual([{ type: 'equation', tex: 'x^2', text: 'x²' }]);
  });

  it('keeps the text of tags that are not closed, and says so', () => {
    const { words, dropped } = read('<callout icon="x">\nStill here.\n\n</toggle>\n\nAnd here.');
    expect(words.split('\n')).toEqual(['Still here.', 'And here.']);
    expect(dropped.map(([reason]) => reason)).toEqual(['malformed', 'malformed']);
  });
});

/** A small generator, so that failures can be repeated. */
function random(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
}

it('loses no words and keeps them in order, however blocks are nested', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const next = random(seed);
    let count = 0;
    const word = (): string => `w${count++}q`;
    const indent = (text: string, pad: string) => text.replace(/\n(?=.)/g, `\n${pad}`);
    const make = (depth: number): string => {
      const inner = (): string =>
        depth > 3 ? '' : Array.from({ length: next(3) }, () => make(depth + 1)).join('\n\n');
      const tag = (open: string, close: string): string =>
        `<${open}>\n${word()}\n\n${inner()}\n</${close}>`;
      const kinds: (() => string)[] = [
        () => `## ${word()} **${word()}**`,
        () => `- ${word()}\n\n  ${indent(inner(), '  ')}`,
        () => `1. ${word()}\n\n   ${indent(inner(), '   ')}`,
        () => `- [ ] ${word()}\n- [x] ${word()}`,
        () => tag('callout icon="💡"', 'callout'),
        () => tag('toggle heading="h2"', 'toggle'),
        () => tag('toggle', 'toggle'),
        () => tag('quote color="blue"', 'quote'),
        () => tag('p color="blue"', 'p'),
        () => `<columns>\n${tag('column', 'column')}\n${tag('column', 'column')}\n</columns>`,
        () => `| ${word()} | ${word()} |\n| --- | --- |\n| ${word()} | <b>${word()}</b> |`,
        () => `~~~js\n${word()} <callout>\n~~~`,
        () => `<table>\n<tr>\n<td>\n${word()}\n</td>\n<td>${word()}</td>\n</tr>\n</table>`,
        () => `> ${word()}\n>\n> - ${word()}`,
        () =>
          `${word()} <u>${word()}</u> <code>${word()}</code> [${word()}](https://example.com/x)`,
      ];
      return kinds[next(kinds.length)]!();
    };
    const markdown = Array.from({ length: 1 + next(6) }, () => make(0)).join('\n\n');
    const book = markdownToBook(markdown, { title: 'Given' });
    const expected = Array.from({ length: count }, (_, i) => `w${i}q`);
    expect(bookText(book).match(/w\d+q/g) ?? [], `seed ${seed}\n${markdown}`).toEqual(expected);
  }
});

it('survives anything', () => {
  const pieces = [
    ...[
      '<',
      '>',
      '</',
      'p',
      'callout',
      'toggle',
      'table',
      'tr',
      'td',
      '"',
      '=',
      '/>',
      '$',
      '$$',
      '\\',
    ],
    ...[
      '`',
      '```',
      '~~~',
      '\n',
      '\n\n',
      '\t',
      '  ',
      '- ',
      '1. ',
      '> ',
      '# ',
      '[',
      ']',
      '(',
      ')',
      '!',
    ],
    ...[
      '[^',
      ']:',
      '*',
      '**',
      '_',
      '{color="',
      '<!--',
      '-->',
      'word',
      '&lt;',
      '---',
      '<br />',
      '|',
    ],
    ...['\ue000', '\ue0010', 'https://x.y', '<details>', '<summary>'],
  ];
  for (let seed = 1; seed <= 3000; seed++) {
    const next = random(seed);
    const markdown = Array.from({ length: next(40) }, () => pieces[next(pieces.length)]!).join('');
    expect(() => markdownToBook(markdown), JSON.stringify(markdown)).not.toThrow();
  }
});

it.each(['<p>\n', '`', '$a', '- a\n', '<b>', '[^', '| a ', '<span a="', '$$\n', '<code>'])(
  'does not hang on %j repeated',
  (hard) => {
    const started = performance.now();
    markdownToBlocks(hard.repeat(2000));
    expect(performance.now() - started).toBeLessThan(3000);
  },
);

it('estimates the length of Markdown as of any page', () => {
  expect(estimateLength(markdownToBlocks('# Title\n\nFour words of text.')).words).toBe(5);
});
