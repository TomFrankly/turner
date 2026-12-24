import { expect, it } from 'vitest';
import { estimateLength, notionToBook, type NotionBlock, type NotionPage } from '../src/index.ts';
import { block, bookText, p, run, text } from './helpers.ts';

const mention = (value: object, plain: string) => ({
  ...run(plain, {}, 'https://example.com/p/secret'),
  type: 'mention',
  mention: value,
});
const secretPage = mention({ type: 'page', page: { id: 'x' } }, 'SECRET plan');
const synced = (from: object | null | undefined, children: NotionBlock[]) =>
  block('synced_block', from === undefined ? {} : { synced_from: from }, children);

/** Every way a title or text of another page can stand in this one. */
const blocks: NotionBlock[] = [
  p([run('See '), secretPage, run(' and '), mention({ type: 'user', user: {} }, '@Wren Oduya')]),
  p([mention({ type: 'date', date: { start: '2026-02-24' } }, '2026-02-24')]),
  p([mention({ type: 'database', database: { id: 'x' } }, 'SECRET list')]),
  p([
    mention(
      { type: 'link_preview', link_preview: { url: 'https://example.com/SECRET' } },
      'SECRET',
    ),
  ]),
  p([mention({ type: 'link_mention', link_mention: { title: 'SECRET' } }, 'SECRET')]),
  p([{ ...secretPage, mention: null } as never]),
  text('heading_2', [secretPage]),
  text('toggle', [secretPage], [text('to_do', [secretPage])]),
  text('quote', [secretPage]),
  text('callout', [secretPage]),
  block('code', { rich_text: [secretPage], caption: [secretPage] }),
  block('table', {}, [block('table_row', { cells: [[secretPage]] })]),
  block('image', {
    type: 'external',
    external: { url: 'https://example.com/a.png' },
    caption: [secretPage],
  }),
  block('video', {
    type: 'file',
    file: { url: 'https://example.com/SECRET' },
    caption: [secretPage],
  }),
  block('bookmark', { url: 'https://example.com/x', caption: [secretPage] }),
  { ...synced(null, [p('Original.')]), id: 'aa' },
  synced({ type: 'block_id', block_id: 'aa' }, [p('SECRET copy')]),
  synced({ type: 'block_id', block_id: 'aa' }, []),
  synced(undefined, [p('SECRET, of unknown origin')]),
  block('column_list', {}, [
    block('column', {}, [
      block('child_page', { title: 'SECRET page' }, [p('SECRET text')]),
      block('child_database', { title: 'SECRET database' }),
      block('link_to_page', { type: 'page_id', url: 'https://example.com/SECRET' }),
    ]),
  ]),
  block(
    'meeting_notes',
    { title: [run('SECRET event')], calendar_event: { start_time: '2026-02-24' } },
    [p('Minutes.')],
  ),
  text('hologram', 'SECRET?', [p('Inside.')]),
  text('template', [secretPage]),
  { ...p([secretPage]), in_trash: true },
];
const page: NotionPage = {
  properties: {
    Name: { type: 'title', title: [run('About '), secretPage] } as object,
    Author: {
      type: 'rollup',
      rollup: { type: 'array', array: [{ type: 'title', title: [secretPage] }] },
    } as object,
    Category: { type: 'formula', formula: { type: 'string', string: 'SECRET' } } as object,
  },
};

it('leaves out what belongs to other pages, on request', () => {
  const reports: string[] = [];
  const book = notionToBook(
    { page, blocks },
    {},
    {
      ownContentOnly: true,
      onDrop: (reason, words) => reports.push(`${reason}: ${words}`),
    },
  );
  expect(JSON.stringify(book)).not.toMatch(/secret/i);
  expect(book.meta).toEqual({ title: 'About a linked page', author: '', language: 'en' });
  const words = bookText(book);
  expect(words).toContain('See a linked page and Wren Oduya');
  expect(words).toContain('February 24, 2026');
  // Once: a copy is left out even when its original is at hand.
  expect(words.match(/Original\./g)).toHaveLength(1);
  expect(words).toContain('Minutes.');
  expect(words).toContain('Inside.');
  // Reports may end up in a log.
  expect(reports.join('\n')).not.toMatch(/secret/i);
  expect(reports.filter((report) => report.startsWith('private'))).toEqual([
    'private: synced_block',
    'private: synced_block',
    'private: synced_block',
    'private: child_page',
    'private: child_database',
    'private: link_to_page',
  ]);
});

it('keeps it otherwise', () => {
  const words = bookText(notionToBook({ blocks }));
  for (const kept of ['SECRET plan', 'SECRET copy', 'SECRET page', 'SECRET text', 'SECRET event']) {
    expect(words).toContain(kept);
  }
  expect(words.match(/Original\./g)).toHaveLength(2);
});

it('does not count it either', () => {
  const [visible, all] = [true, false].map((ownContentOnly) =>
    estimateLength(blocks, { ownContentOnly }),
  );
  expect(visible!.words).toBeLessThan(all!.words);
});

it('can leave out images and keep their captions', () => {
  const image = block('image', {
    external: { url: 'https://example.com/a.png' },
    caption: [run('Boats')],
  });
  const reports: string[] = [];
  const book = notionToBook(
    { blocks: [image] },
    {},
    {
      imageSource: () => null,
      onDrop: (reason) => reports.push(reason),
    },
  );
  expect(bookText(book).trim()).toBe('Image: Boats');
  expect(reports).toEqual(['image']);
});
