import { describe, expect, it } from 'vitest';
import { markdownToBook, notionToBook, type NotionBlock, type NotionPage } from '../src/index.ts';
import { block, bookText, outline, p, prose, run, text } from './helpers.ts';

const h1 = (words: string, children: NotionBlock[] = []) => text('heading_1', words, children);
const h2 = (words: string, children: NotionBlock[] = []) => text('heading_2', words, children);
const bullet = (words: string, children: NotionBlock[] = []) =>
  text('bulleted_list_item', words, children);

const page: NotionPage = {
  id: '00000000-0000-4000-8000-000000000001',
  url: 'https://example.com/p/1',
  created_time: '2026-02-20T09:00:00.000Z',
  created_by: { id: 'u1', type: 'person', name: 'Wren Oduya' },
  properties: {
    Name: { type: 'title', title: [run('Harbour lights: weekly')] } as object,
    Date: { type: 'date', date: { start: '2026-02-24', end: null } } as object,
  },
};

describe('a meeting brief', () => {
  const blocks = [
    text('callout', 'Decide on the lamp supplier today.', [], {
      icon: { type: 'emoji', emoji: '🎯' },
    }),
    h2('Attendees'),
    bullet('Wren Oduya'),
    bullet('Marlowe Finch'),
    h2('Agenda'),
    text('numbered_list_item', 'Lamp supplier'),
    text('numbered_list_item', 'Winter rota', [bullet('Who covers the solstice?')]),
    h2('Background'),
    p('Two of the "old" lamps failed in January.'),
    text('heading_3', 'Costs'),
    p('Repairs came to 400 a lamp.'),
    h2('Actions'),
    text('to_do', 'Ask for quotes', [], { checked: true }),
    text('to_do', 'Draft the rota', [], { checked: false }),
  ];

  it('is one section with subheads, not a chapter for each heading', () => {
    expect(outline(notionToBook({ page, blocks }))).toEqual([
      'chapter: -',
      'callout',
      'h1 Attendees',
      'list',
      'h1 Agenda',
      'list',
      'h1 Background',
      'paragraph',
      'h2 Costs',
      'paragraph',
      'h1 Actions',
      'list',
    ]);
  });

  it('takes its title page from the page', () => {
    expect(notionToBook({ page, blocks }).meta).toEqual({
      title: 'Harbour lights: weekly',
      subtitle: 'February 24, 2026',
      author: 'Wren Oduya',
      language: 'en',
      year: 2026,
      source: { name: 'Notion', id: page.id, url: page.url },
    });
    const meta = notionToBook(
      { page, blocks },
      { author: 'The harbour board', language: 'en-GB' },
    ).meta;
    expect(meta).toMatchObject({ author: 'The harbour board', language: 'en-GB' });
  });

  it('can be made to have chapters', () => {
    const book = notionToBook({ page, blocks }, {}, { chapters: 'always' });
    expect(book.sections.map((s) => s.title)).toEqual([
      undefined,
      'Attendees',
      'Agenda',
      'Background',
      'Actions',
    ]);
    expect(new Set(book.sections.map((s) => s.id)).size).toBe(5);
  });
});

describe('a long essay', () => {
  const part = (seed: number) => [
    p(prose(300, seed)),
    text('heading_3', 'Aside'),
    p(prose(200, seed + 9)),
  ];

  it('has chapters at its main headings, and what precedes them in a section of its own', () => {
    const book = notionToBook({
      blocks: [
        p('By way of a start.'),
        h1('Tides'),
        ...part(1),
        h1('Boats'),
        ...part(2),
        h1('Lamps'),
        ...part(3),
      ],
    });
    expect(outline(book)).toEqual([
      'chapter: -',
      'paragraph',
      ...['Tides', 'Boats', 'Lamps'].flatMap((t) => [
        `chapter: ${t}`,
        'paragraph',
        'h1 Aside',
        'paragraph',
      ]),
    ]);
  });

  it('uses second-level headings when there are no others', () => {
    const book = notionToBook({ blocks: [h2('Tides'), ...part(1), h2('Boats'), ...part(2)] });
    expect(book.sections.map((s) => s.title)).toEqual(['Tides', 'Boats']);
  });

  it('takes a heading that repeats the title for the title', () => {
    const blocks = [h1('Harbour Lights, weekly'), h2('Tides'), ...part(1), h2('Boats'), ...part(2)];
    expect(notionToBook({ page, blocks }).sections.map((s) => s.title)).toEqual(['Tides', 'Boats']);
    expect(notionToBook({ blocks }).meta.title).toBe('Harbour Lights, weekly');
  });

  it('makes a part of a lone main heading above chapters', () => {
    const blocks = [h1('The north shore'), h2('Tides'), ...part(1), h2('Boats'), ...part(2)];
    const book = notionToBook({ page, blocks });
    expect(book.sections.map((s) => [s.kind, s.title])).toEqual([
      ['part', 'The north shore'],
      ['chapter', 'Tides'],
      ['chapter', 'Boats'],
    ]);
  });

  it('finds chapters inside columns, synced blocks and toggle headings', () => {
    const book = notionToBook({
      blocks: [
        block('column_list', {}, [
          block('column', {}, [h1('Tides'), ...part(1)]),
          block('column', {}, [h1('Boats', part(2))]),
        ]),
        block('synced_block', { synced_from: null }, [h1('Lamps'), ...part(3)]),
      ],
    });
    expect(book.sections.map((s) => s.title)).toEqual(['Tides', 'Boats', 'Lamps']);
  });

  it('makes chapters of the pages within a page, if their text is there', () => {
    const child = (title: string, seed: number) =>
      block('child_page', { title }, [h1('Inner'), ...part(seed)]);
    const book = notionToBook({ blocks: [child('First', 1), child('Second', 2)] });
    expect(book.sections.map((s) => s.title)).toEqual(['First', 'Second']);
    expect(outline(book)).toContain('h1 Inner');
  });
});

it('makes one list of a checklist', () => {
  const book = markdownToBook('# Before sailing\n\n- [ ] Fuel\n- [x] Charts\n- [ ] Lamps\n');
  expect(book.meta.title).toBe('Before sailing');
  expect(book.sections).toHaveLength(1);
  expect(book.sections[0]!.blocks).toMatchObject([
    {
      type: 'list',
      marker: 'todo',
      items: [{ checked: false }, { checked: true }, { checked: false }],
    },
  ]);
});

it('makes a book of one line', () => {
  const book = notionToBook({ blocks: [p('Buy rope.')] });
  expect(book.sections).toEqual([
    {
      id: 'section-1',
      kind: 'chapter',
      blocks: [{ type: 'paragraph', inlines: [{ text: 'Buy rope.' }] }],
    },
  ]);
  expect(bookText(markdownToBook('Buy rope.'))).toBe(bookText(book));
});

it('makes a book of nothing', () => {
  const empty = [{ id: 'section-1', kind: 'chapter', blocks: [] }];
  expect(notionToBook({ blocks: [] })).toEqual({
    meta: { title: 'Untitled', author: '', language: 'en' },
    sections: empty,
  });
  expect(notionToBook({ page, blocks: [p([]), block('divider')] }).sections).toEqual(empty);
  expect(markdownToBook('').sections).toEqual(empty);
});
