import { describe, expect, it } from 'vitest';
import type { Block } from '@turner/core';
import {
  estimateLength,
  notionToBook,
  texToText,
  type NotionBlock,
  type NoteOptions,
} from '../src/index.ts';
import { block, blockText, bookText, p, prose, run, text } from './helpers.ts';

function convert(blocks: NotionBlock[], options: NoteOptions = {}) {
  const dropped: [string, string][] = [];
  const book = notionToBook(
    { blocks },
    {},
    { onDrop: (reason, words) => dropped.push([reason, words]), ...options },
  );
  return { blocks: book.sections.flatMap((s) => s.blocks), dropped, book };
}
const only = (b: NotionBlock, options?: NoteOptions): Block => {
  const { blocks } = convert([b], options);
  expect(blocks).toHaveLength(1);
  return blocks[0]!;
};
const inlines = (items: Parameters<typeof p>[0]) => {
  const b = only(p(items));
  return b.type === 'paragraph' ? b.inlines : [];
};
const external = (url: string, caption = '') => ({
  type: 'external',
  external: { url },
  caption: caption ? [run(caption)] : [],
});

describe('rich text', () => {
  it('keeps styles, links and marked passages, and leaves out colour', () => {
    expect(
      inlines([
        run('Bold', { bold: true }),
        run(' red ', { color: 'red' }),
        run('marked', { color: 'yellow_background', italic: true }),
        run(' link', {}, 'https://example.com/a'),
        run(' other', {}, 'https://example.com/b'),
        run(' none', {}, 'javascript:alert(1)'),
      ]),
    ).toEqual([
      { text: 'Bold', styles: ['bold'] },
      { text: ' red ' },
      { text: 'marked', styles: ['italic', 'highlight'] },
      { text: ' link', link: 'https://example.com/a' },
      { text: ' other', link: 'https://example.com/b' },
      { text: ' none' },
    ]);
  });

  it('sets punctuation in prose but not in code, addresses, flags or identifiers', () => {
    const words = (items: Parameters<typeof p>[0]) =>
      blockText({ type: 'paragraph', inlines: inlines(items) });
    expect(words('"Ten -- or 3-4," she said...')).toBe('“Ten—or 3–4,” she said…');
    expect(
      words([run('"'), run("let x = '--y'  +  1-2", { code: true }), run('" isn\'t prose')]),
    ).toBe("“let x = '--y'  +  1-2” isn’t prose");
    for (const same of [
      'https://example.com/1-2--3?q=...',
      'ops-1-2@example.com',
      'run it with --force and -n',
      'a --> b <-- c',
      '/var/log/2-3/x',
      'ticket AB-12-34',
      'call 555-0142',
      '2026-02-24',
    ]) {
      expect(words(same)).toBe(same);
    }
  });

  it('leaves the quotation marks of other languages alone', () => {
    const book = notionToBook({ blocks: [p('Er sagte: "Gut" -- 3-4 Tage')] }, { language: 'de' });
    expect(bookText(book)).toContain('"Gut" -- 3-4');
  });

  it('writes mentions as words', () => {
    const mention = (value: object, plain: string, href: string | null = null) => ({
      ...run(plain, {}, href),
      type: 'mention',
      mention: value,
    });
    expect(
      inlines([
        mention({ type: 'user', user: { id: 'u' } }, '@Wren Oduya'),
        run(' on '),
        mention({ type: 'date', date: { start: '2026-02-24', end: null } }, '2026-02-24'),
        run(', '),
        mention(
          { type: 'date', date: { start: '2026-02-24T23:30:00.000-08:00' } },
          '2026-02-24T23:30',
        ),
        run(': '),
        mention({ type: 'page', page: { id: 'x' } }, 'Rota', 'https://example.com/p/rota'),
      ]),
    ).toEqual([
      { text: 'Wren Oduya on February 24, 2026, February 24, 2026 at 11:30 PM: ' },
      { text: 'Rota', link: 'https://example.com/p/rota' },
    ]);
  });

  it('keeps line breaks, and starts a paragraph after a blank line', () => {
    const { blocks } = convert([p('one\ntwo\n\nthree')]);
    expect(blocks).toEqual([
      { type: 'paragraph', inlines: [{ text: 'one', break: true }, { text: 'two' }] },
      { type: 'paragraph', inlines: [{ text: 'three' }] },
    ]);
  });

  it('keeps the source of equations beside a readable form', () => {
    const eq = { ...run('E = mc^2'), type: 'equation', equation: { expression: 'E = mc^2' } };
    expect(inlines([run('So '), eq, eq, run('.')])).toEqual([
      { text: 'So ' },
      { text: 'E = mc²', equation: 'E = mc^2' },
      { text: 'E = mc²', equation: 'E = mc^2' },
      { text: '.' },
    ]);
  });
});

describe('blocks', () => {
  it('nests lists and numbers them', () => {
    const { blocks } = convert([
      text('numbered_list_item', 'five', [text('to_do', 'inner', [], { checked: true })], {
        list_start_index: 5,
      }),
      text('numbered_list_item', 'six', [p('more about six')]),
      text('numbered_list_item', 'again', [], { list_start_index: 1 }),
      text('bulleted_list_item', 'dot'),
    ]);
    expect(blocks).toMatchObject([
      {
        type: 'list',
        marker: 'number',
        start: 5,
        items: [
          {
            blocks: [
              { type: 'paragraph' },
              { type: 'list', marker: 'todo', items: [{ checked: true }] },
            ],
          },
          { blocks: [{ type: 'paragraph' }, { type: 'paragraph' }] },
        ],
      },
      { type: 'list', marker: 'number', items: [{}] },
      { type: 'list', marker: 'bullet', items: [{}] },
    ]);
  });

  it('opens toggles, with their titles below the heading before them', () => {
    const { blocks } = convert(
      [
        text('heading_1', 'Questions'),
        text('toggle', 'Why?', [
          p('Because.'),
          text('heading_1', 'Deeper'),
          text('toggle', 'And then?', [p('Nothing.')]),
        ]),
        text('toggle', 'Nothing inside'),
      ],
      { chapters: 'never' },
    );
    // The only main heading is the title of the book here.
    expect(blocks.map((b) => [b.type, 'level' in b ? b.level : 0, blockText(b)])).toEqual([
      ['heading', 1, 'Why?'],
      ['paragraph', 0, 'Because.'],
      ['heading', 2, 'Deeper'],
      ['heading', 2, 'And then?'],
      ['paragraph', 0, 'Nothing.'],
      ['paragraph', 0, 'Nothing inside'],
    ]);
  });

  it('keeps quotations with their source', () => {
    expect(only(text('quote', 'All tides turn.\n— Marlowe Finch'))).toEqual({
      type: 'quote',
      blocks: [
        { type: 'paragraph', inlines: [{ text: 'All tides turn.' }] },
        { type: 'attribution', inlines: [{ text: 'Marlowe Finch' }] },
      ],
    });
  });

  it('keeps code exactly', () => {
    const source = 'if (a) {\n\t"b" -- c;\n\n}\n';
    const code = {
      rich_text: [run(source.slice(0, 9)), run(source.slice(9))],
      caption: [run('A "test"')],
      language: 'c',
    };
    expect(only(block('code', code))).toEqual({
      type: 'code',
      text: source,
      language: 'c',
      caption: [{ text: 'A “test”' }],
    });
    expect(only(block('code', { ...code, language: 'plain text' }))).not.toHaveProperty('language');
  });

  it('makes tables, whatever the length of their rows', () => {
    const row = (...cells: string[]) => block('table_row', { cells: cells.map((c) => [run(c)]) });
    const table = block(
      'table',
      { table_width: 2, has_column_header: true, has_row_header: false },
      [row('Port', 'Tide'), row('Ness')],
    );
    expect(only(table)).toEqual({
      type: 'table',
      rows: [[[{ text: 'Port' }], [{ text: 'Tide' }]], [[{ text: 'Ness' }]]],
      headerRow: true,
    });
  });

  it('hands images over with their captions, through `imageSource`', () => {
    const image = block('image', {
      type: 'file',
      file: { url: 'https://example.com/a.png' },
      caption: [run('Boats')],
    });
    expect(only(image, { imageSource: (url) => `kept/${url.split('/').at(-1)}` })).toEqual({
      type: 'image',
      src: 'kept/a.png',
      caption: [{ text: 'Boats' }],
    });
    const measured = { src: 'a.png', width: 40, height: 30 };
    expect(only(image, { imageSource: () => measured })).toMatchObject(measured);
    const { blocks, dropped } = convert([
      block('image', { type: 'file_upload', caption: [run('Lost boats')] }),
    ]);
    expect(blocks.map(blockText)).toEqual(['Image: Lost boats']);
    expect(dropped).toEqual([['not-loaded', 'Lost boats']]);
  });

  it('makes a line of what cannot be printed, without addresses that expire', () => {
    const signed = 'https://files.example.com/x/rota.pdf?X-Amz-Signature=abc&X-Amz-Credential=def';
    const { blocks, dropped } = convert([
      block('bookmark', { url: 'https://www.example.com/a/', caption: [] }),
      block('bookmark', { url: 'https://example.com/a', caption: [run('A place')] }),
      block('embed', { url: 'https://maps.example.com/x' }),
      block('video', external('https://example.com/v.mp4', 'The harbour')),
      block('pdf', { type: 'file', file: { url: signed }, caption: [] }),
      block('embed', { url: signed }),
      block('child_page', { title: 'Rota' }),
    ]);
    expect(blocks.map(blockText)).toEqual([
      'example.com/a',
      'A place (example.com)',
      'maps.example.com/x',
      'Video: The harbour (example.com)',
      'PDF: rota.pdf',
      'Untitled',
      'Page: Rota',
    ]);
    expect(JSON.stringify(blocks)).not.toContain('X-Amz');
    expect(dropped).toEqual([]);
  });

  it('copies synced blocks whose contents are elsewhere in the page, once', () => {
    const original = {
      ...block('synced_block', { synced_from: null }, [p('Synced.')]),
      id: 'aa-1',
    };
    const copy = block('synced_block', { synced_from: { type: 'block_id', block_id: 'aa1' } });
    const loop = {
      ...block('synced_block', { synced_from: null }, [
        p('Loop.'),
        { ...copy, synced_block: { synced_from: { block_id: 'bb' } } } as NotionBlock,
      ]),
      id: 'bb',
    };
    const { blocks, dropped } = convert([original, copy, loop]);
    expect(blocks.map(blockText)).toEqual(['Synced.', 'Synced.', 'Loop.', 'Loop.']);
    expect(dropped).toEqual([['not-loaded', 'contents of synced_block']]);
  });

  it('gives the parts of meeting notes their names, and leaves out the transcript', () => {
    const part = (id: string, words: string) => ({ ...block('unsupported', {}, [p(words)]), id });
    const meeting = block(
      'meeting_notes',
      {
        title: [run('Lamp sync')],
        children: { summary_block_id: 's', notes_block_id: 'n', transcript_block_id: 't' },
        calendar_event: { start_time: '2026-02-24T10:00:00.000Z' },
      },
      [part('s', 'We chose a lamp.'), part('n', 'It is green.'), part('t', 'Um, so.')],
    );
    const { blocks, dropped } = convert([meeting]);
    expect(blocks.map(blockText)).toEqual([
      'Lamp sync',
      'February 24, 2026',
      'Summary',
      'We chose a lamp.',
      'Notes',
      'It is green.',
    ]);
    expect(dropped).toEqual([['transcript', 'Um, so.']]);
    expect(convert([meeting], { transcripts: true }).blocks.map(blockText)).toContain('Um, so.');
  });
});

describe('what is not in the book', () => {
  it('is reported', () => {
    const { blocks, dropped } = convert([
      block('breadcrumb'),
      block('table_of_contents'),
      block('unsupported', { block_type: 'form' }),
      block('custom_block', { title: 'Tasks' }),
      text('template', 'New rota', [p('Name:')]),
      { ...p('Thrown away'), in_trash: true },
      { ...text('toggle', 'Shut'), has_children: true },
    ]);
    expect(blocks.map(blockText)).toEqual(['Tasks', 'Shut']);
    expect(dropped).toEqual([
      ['navigation', 'breadcrumb'],
      ['navigation', 'table_of_contents'],
      ['unsupported', 'form'],
      ['unsupported', 'custom_block'],
      ['template', 'New rota\nName:'],
      ['trashed', 'Thrown away'],
      ['not-loaded', 'contents of toggle'],
    ]);
  });

  it('is only the form of a block of unknown type', () => {
    const { blocks, dropped } = convert([text('hologram', 'Words', [p('Inside')]), block('void')]);
    expect(blocks.map(blockText)).toEqual(['Words', 'Inside']);
    expect(dropped).toEqual([
      ['unrecognised', 'hologram'],
      ['unsupported', 'void'],
    ]);
  });
});

/** Trees of every known type and some unknown ones, with a different word in every place that holds text. */
function randomTree(seed: number): { blocks: NotionBlock[]; words: string[] } {
  let state = seed;
  const next = (n: number): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
  const words: string[] = [];
  const word = (): string => {
    words.push(`w${words.length}q`);
    return words.at(-1)!;
  };
  const phrase = () => [
    run(`${word()} `, { bold: next(2) === 0 }),
    run(word(), { code: next(4) === 0 }),
  ];
  const types = (
    'paragraph heading_1 heading_2 heading_3 heading_4 bulleted_list_item numbered_list_item to_do toggle quote callout ' +
    'column_list column synced_block tab code equation table image video audio file pdf bookmark embed link_preview ' +
    'child_page child_database meeting_notes transcription divider hologram'
  ).split(' ');
  const make = (depth: number): NotionBlock => {
    const type = types[next(types.length)]!;
    const children = () =>
      depth > 3 ? [] : Array.from({ length: next(4) }, () => make(depth + 1));
    switch (type) {
      case 'divider':
      case 'column_list':
      case 'column':
      case 'synced_block':
      case 'tab':
        return block(
          type,
          {},
          type === 'divider' ? [] : type === 'tab' ? [p(phrase(), children())] : children(),
        );
      case 'code':
        return block(type, { rich_text: phrase(), caption: phrase() });
      case 'equation':
        return block(type, { expression: word() });
      case 'table':
        return block(type, {}, [block('table_row', { cells: [phrase(), phrase()] })]);
      case 'image':
      case 'video':
      case 'audio':
      case 'file':
      case 'pdf':
        return block(type, { ...external('https://example.com/x'), caption: phrase() });
      case 'bookmark':
      case 'embed':
      case 'link_preview':
        return block(type, { url: 'https://example.com/x', caption: phrase() });
      case 'child_page':
      case 'child_database':
        return block(type, { title: word() }, type === 'child_page' ? children() : []);
      case 'meeting_notes':
      case 'transcription':
        return block(type, { title: phrase(), children: {} }, children());
      default:
        return text(type, phrase(), children());
    }
  };
  return { blocks: Array.from({ length: 1 + next(8) }, () => make(0)), words };
}

it('loses no words and keeps them in order, whatever the blocks', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const { blocks, words } = randomTree(seed);
    for (const chapters of ['auto', 'always'] as const) {
      // With a title given, a leading heading stays in the text.
      const book = notionToBook({ blocks }, { title: 'Given' }, { chapters });
      expect(bookText(book).match(/w\d+q/g) ?? [], `seed ${seed}`).toEqual(words);
    }
  }
});

it('survives malformed objects', () => {
  const odd = [
    {},
    { type: 'paragraph' },
    { type: 'paragraph', paragraph: null },
    { type: 'paragraph', paragraph: { rich_text: 'text' } },
    { type: 'heading_1', heading_1: { rich_text: [null, {}, { type: 'mention', mention: null }] } },
    { type: 'table', table: {}, children: [{ type: 'table_row', table_row: { cells: null } }] },
    { type: 'image', image: {} },
    { type: 'bookmark', bookmark: { url: 'not a url' } },
    { type: 'callout', callout: { icon: null, rich_text: null } },
    { type: 'code', code: { language: null } },
    { type: 'child_page', child_page: { title: 7 } },
    { type: 'equation', equation: {} },
    { type: 'meeting_notes', meeting_notes: { children: null } },
    null,
  ] as unknown as NotionBlock[];
  expect(() => convert(odd)).not.toThrow();
  expect(() => estimateLength(odd)).not.toThrow();
  let deep = p('bottom');
  for (let i = 0; i < 5000; i++) deep = text('bulleted_list_item', 'x', [deep]);
  expect(convert([deep]).dropped.map(([reason]) => reason)).toContain('malformed');
});

it('writes TeX in plain characters', () => {
  const cases: Record<string, string> = {
    '\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}': '(-b ± √(b² - 4ac))/(2a)',
    'x_1^2 + y_{12}': 'x₁² + y₁₂',
    'e^{i\\pi} = -1': 'e^(iπ) = -1',
    '\\sum_{i=0}^{n} \\alpha_i': '∑ᵢ₌₀ⁿ αᵢ',
    '\\text{speed} \\leq 3\\,\\mathrm{m/s}': 'speed ≤ 3 m/s',
    '\\left( a \\to b \\right)': '(a → b)',
    '\\unheardof{x}': '\\unheardof x',
    'a^': 'a^',
    '{{{': '',
  };
  for (const [tex, plain] of Object.entries(cases)) expect(texToText(tex), tex).toBe(plain);
});

describe('estimateLength', () => {
  it('counts words and makes room for the rest', () => {
    const plainText = estimateLength([p(prose(1000))]);
    expect(plainText).toMatchObject({ words: 1000, images: 0, complete: true });
    // Solid text: about 2.7 pages, where a novel would have 280 words on each.
    expect(plainText.proseWords).toBeGreaterThan(700);
    expect(plainText.proseWords).toBeLessThan(800);
    const image = estimateLength([block('image', external('https://example.com/x.png'))]);
    expect(image).toMatchObject({ words: 0, images: 1 });
    expect(image.proseWords).toBeGreaterThan(80);
    expect(estimateLength([])).toEqual({ words: 0, proseWords: 0, images: 0, complete: true });
  });

  it('says when it has not seen everything', () => {
    expect(estimateLength([{ ...text('toggle', 'Shut'), has_children: true }]).complete).toBe(
      false,
    );
  });

  it('counts languages written without spaces', () => {
    expect(estimateLength([p('潮が満ちるまで二艘の舟が待っていた')]).words).toBeGreaterThan(6);
  });
});
