import { expect, it } from 'vitest';
import { commentedBlocks, hasText, isWritten, replacements } from '../src/anchors.ts';
import type { NotionBlock } from '../src/index.ts';
import {
  fromMarkdown,
  LAYERS,
  replaceIn,
  toMarkdown,
  withoutComments,
  type Text,
} from './notion-markdown.ts';

const url = (name: string) => `discussion://page/b-1/${name}`;
const t = (
  content: string,
  look: Text['annotations'] & { on?: string; link?: string } = {},
): Text => {
  const { on, link, ...annotations } = look;
  return {
    type: 'text',
    text: { content, ...(link && { link: { url: link } }) },
    plain_text: content,
    annotations,
    ...(on && { comments: [url(on)] }),
  };
};
const user = (on?: string): Text => ({
  type: 'mention',
  mention: { type: 'user', user: { id: 'u' } },
  plain_text: '@Ada',
  ...(on && { comments: [url(on)] }),
});
const asBlock = (items: Text[], type = 'paragraph'): NotionBlock =>
  ({ id: 'b-1', type, [type]: { rich_text: withoutComments(items) } }) as NotionBlock;
const words = (items: readonly Text[]) => items.map((item) => item.plain_text).join('');
const commentsIn = (items: readonly Text[]) => {
  const out: Record<string, string> = {};
  for (const item of items)
    for (const name of item.comments ?? [])
      out[name.split('/').at(-1)!] = `${out[name.split('/').at(-1)!] ?? ''}${item.plain_text}`;
  return out;
};

/** What the block has in the end, or `undefined` if the text cannot be changed in Markdown. */
function edit(
  before: Text[],
  after: Text[],
  { page = (line: string) => line, layers = LAYERS } = {},
) {
  const markdown = page(toMarkdown(before, layers));
  const target = withoutComments(after) as unknown as Record<string, unknown>[];
  const changes = replacements(markdown, asBlock(before), target);
  if (!changes) return undefined;
  const marked = page('\u0000').split('\u0000');
  const result = replaceIn(markdown, changes);
  expect(result.startsWith(marked[0]!) && result.endsWith(marked[1]!)).toBe(true);
  const items = fromMarkdown(result.slice(marked[0]!.length, result.length - marked[1]!.length));
  expect(hasText(asBlock(items), target)).toBe(true);
  return { changes, items, comments: commentsIn(items), result };
}

it('names the blocks with comments on words', () => {
  const markdown = `One <span discussion-urls="${url('a')}">two</span>\n\n<span color="red">x</span>`;
  expect([...commentedBlocks(markdown)]).toEqual(['b1']);
  expect([...commentedBlocks('<span discussion-urls="comment-7">x</span>')]).toEqual([true]);
  expect(commentedBlocks('\\<span discussion-urls=\\"no').size).toBe(0);
});

it('changes the words that differ, and leaves the rest alone', () => {
  const rest = [t(' that '), t('nobody', { on: 'a' }), t(' saw')];
  const done = edit([t('One word, '), user(), ...rest], [t('One phrase, '), user(), ...rest])!;
  expect(done.changes).toEqual([{ old_str: 'word', new_str: 'phrase' }]);
  expect(done.comments).toEqual({ a: 'nobody' });
});

it('takes in what is around, if the words are on the page more than once', () => {
  const page = (line: string) => `the word\n\n- ${line}\n\nand the word again word`;
  const done = edit(
    [t('Say the word to '), t('them', { on: 'a' })],
    [t('Say the name to '), t('them', { on: 'a' })],
    { page },
  )!;
  expect(done.changes).toHaveLength(1);
  expect(done.comments).toEqual({ a: 'them' });
});

it('keeps a comment on words that are corrected, and lets it go with words that are deleted', () => {
  const [before, after] = [t('See '), t(' now')];
  const teh = edit([before, t('teh cat', { on: 'a' }), after], [before, t('the cat'), after])!;
  expect(teh.comments).toEqual({ a: 'the cat' });
  const all = edit([before, t('teh', { on: 'a' }), after], [before, t('the'), after])!;
  expect(all.comments).toEqual({ a: 'the' });
  const two = [t('b', { on: 'b' })];
  const gone = edit([before, t('it', { on: 'a' }), after, ...two], [t('See now'), ...two])!;
  expect(gone.comments).toEqual({ b: 'b' });
});

it('puts new text beside a comment, not under it', () => {
  const on = t('word', { on: 'a' });
  expect(edit([on], [on, t(' more')])!.comments).toEqual({ a: 'word' });
  expect(edit([on], [t('more '), on])!.comments).toEqual({ a: 'word' });
  expect(edit([on, t(' end')], [on, t(' and an end')])!.comments).toEqual({ a: 'word' });
  expect(edit([on], [t('a word or so')])!.comments).toEqual({ a: 'word' });
});

it('writes characters that Markdown has a use for', () => {
  const on = t('word', { on: 'a' });
  const text = '1. *a* <b> [c](d) $e$ `f` ~~g~~ {h} x|y ^z & \\ :smile: _i_ #';
  expect(edit([t('Old '), on], [t(`${text} `), on])!.comments).toEqual({ a: 'word' });
  for (const start of ['# ', '- ', '12. ', '+ ', '> ', '---'])
    expect(edit([t('Old '), on], [t(`${start}Old `), on])!.result).toMatch(/^(\\|12\\)/);
});

it('changes looks', () => {
  const on = t('word', { on: 'a' });
  const both = edit(
    [t('One two three '), on],
    [t('One '), t('two', { bold: true }), t(' three '), on],
  )!;
  expect(both.changes).toEqual([{ old_str: 'two', new_str: '<b>two</b>' }]);
  const part = [t('One '), t('two three', { bold: true }), t(' '), on];
  expect(edit(part, [t('One two '), t('three', { bold: true }), t(' '), on])!.comments).toEqual({
    a: 'word',
  });
  const under = edit(
    [t('a long word', { on: 'a' })],
    [t('a '), t('long', { italic: true }), t(' word')],
  )!;
  expect(under.comments).toEqual({ a: 'a long word' });
});

it('knows when it cannot', () => {
  const on = t('word', { on: 'a' });
  // A new line, a mention that is not from here, nothing left.
  expect(edit([t('One '), on], [t('One\ntwo '), on])).toBeUndefined();
  expect(edit([t('One '), on], [user(), t(' '), on])).toBeUndefined();
  expect(edit([t('One '), on], [])).toBeUndefined();
  // Markdown that is not of this text.
  const target = [t('Two word')] as unknown as Record<string, unknown>[];
  const other = `Three <span discussion-urls="${url('a')}">word</span>`;
  expect(replacements(other, asBlock([t('One word')]), target)).toBeUndefined();
  expect(isWritten(other, 'b-1', target)).toBe(false);
  expect(isWritten(other, 'b-1', [t('Three word')] as never)).toBe(true);
});

it('brings any text to any other, and keeps every comment on words that stay', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const pick = <T>(all: readonly T[]) => all[random(all.length)]!;
  const parts = [
    'one',
    'two',
    ' ',
    ' ',
    ', ',
    '*',
    '"',
    '(a)',
    '\\',
    '<b>',
    'é',
    '🦊',
    '[x]',
    '_',
    '2 * 3',
    ': ',
  ];
  const looks = [
    {},
    {},
    {},
    { bold: true },
    { italic: true },
    { code: true },
    { color: 'red' },
    { bold: true, strikethrough: true },
    { underline: true, color: 'blue_background' },
    { link: 'https://example.com/a_b' },
  ];
  let refused = 0;
  const lost: unknown[] = [];
  const rounds = Number(process.env.ROUNDS ?? 3000);
  for (let round = 0; round < rounds; round++) {
    const piece = (): Text => {
      if (random(12) === 0) return user();
      const look = pick(looks);
      const some = Array.from({ length: 1 + random(4) }, () => pick(parts)).join('');
      return t('code' in look ? some.replaceAll(/[^\w ]/g, 'c') : some, look);
    };
    const before = Array.from({ length: 2 + random(5) }, piece);
    before[0] = t(`w${words([before[0]!])}`);
    const names = ['a', 'b'].slice(0, 1 + random(2));
    names.forEach((name, i) => {
      const at = Math.min(before.length - 1, i * 2 + random(2));
      before.splice(
        at,
        0,
        t(pick([`commented ${name}`, `x${name}`, `"quoted${name}"`]), { ...pick(looks), on: name }),
      );
    });
    const isOld = new Set<string>();
    const after = before
      .flatMap((item) => {
        if (item.comments && random(4) > 0) {
          isOld.add(item.comments[0]!.split('/').at(-1)!);
          return [item];
        }
        const change = random(6);
        if (change === 0) return [];
        if (change === 1) return [item, piece()];
        if (change === 2 && item.text)
          return [{ ...item, annotations: { ...item.annotations, bold: !item.annotations?.bold } }];
        return [item];
      })
      .filter((item) => !item.mention || before.includes(item));
    if (words(after).trim() === '' || /^\s/.test(words(after))) continue;
    const layers = random(2)
      ? LAYERS
      : [...LAYERS.slice(1, 6), 'comments' as const, ...LAYERS.slice(6)];
    const page = pick([
      (line: string) => line,
      (line: string) => `one\n\n1. ${line} {color="red"}\n\ntwo one`,
      (line: string) => `<li color="red">${line}</li>\n`,
    ]);
    const done = edit(before, after, { layers, page });
    if (!done) refused++;
    else
      for (const name of isOld) if (!done.comments[name]) lost.push([before, after, done.changes]);
  }
  expect(refused / rounds).toBeLessThan(0.01);
  expect(lost).toEqual([]);
}, 60_000);
