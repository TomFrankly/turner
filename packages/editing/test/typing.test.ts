import type { Block, Book } from '@turner/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { documentOf } from '../src/document.ts';
import {
  browser,
  FakeEditor,
  FakeHandles,
  FakeMenus,
  LINES,
  noise,
  type Slowness,
  Typist,
} from './typist.ts';

const engine = vi.hoisted(() => ({ load: (): Promise<unknown> => Promise.reject(new Error()) }));
vi.mock('../src/load-engine.ts', () => ({ loadEngine: () => engine.load() }));

const parts = { Editor: FakeEditor, Handles: FakeHandles, Menus: FakeMenus };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const paragraph = (id: string, text: string): Block => ({
  type: 'paragraph',
  id,
  editable: true,
  inlines: text ? [{ text }] : [],
});
const note: Book = {
  meta: { title: 'Garden', author: '', language: 'en' },
  writing: { title: [{ text: 'Garden' }] },
  sections: [
    {
      id: 's',
      kind: 'chapter',
      blocks: Array.from({ length: 9 }, (_, i) => paragraph(`p${i}`, `Bed ${i} by the wall`)),
    },
  ],
};

/** What stands in a book, whatever ids it has. */
const linesOf = (book: Book): string[] =>
  documentOf(book).blocks.map((block) => {
    if (block.kind === 'solid') return 'solid';
    const text = block.text.toInlines().map((run) => {
      const { text, ...styles } = run;
      return Object.keys(styles).length ? `<${Object.keys(styles).join()}>${text}</>` : text;
    });
    return `${'  '.repeat(block.depth)}${block.kind}: ${text.join('')}`;
  });

type Step = { typed: string } | { does: (typist: Typist, page: number) => void } | { wait: number };

/** With the caret after everything at the end of each step, wherever it was before. */
function script(random: () => number, length: number): { steps: Step[]; words: string[] } {
  const steps: Step[] = [];
  const words: string[] = [];
  const word = () => {
    const made = `w${String(words.length).padStart(3, '0')}q`;
    words.push(made);
    return made;
  };
  const type = (typed: string) => steps.push({ typed });
  const kinds: (() => void)[] = [
    () => type(`${word()} ${word()} `),
    () => type(`${word()} ${word()} `),
    () => type(`${word()} ab\b\b`),
    () => type(`\n${word()} `),
    () => type(`\n${word()} `),
    () => type(`x\n${word()}y\b `),
    () => type(`z\n\b${word()} `),
    () => type(`\n\n- ${word()} **${word()}** and\n${word()}\n\n`),
    () => type(`\n/head\n${word()}\n`),
    () => steps.push({ does: ({ session }, page) => session.turnTo(page) }),
    () => steps.push({ does: ({ session, writer }) => session.exchange(writer) }),
    () => {
      steps.push({
        does: (typist) => {
          typist.key('Escape');
          typist.writer.begin();
          typist.end();
        },
      });
    },
    () => {
      steps.push({
        does: (typist) => {
          typist.press(0, random(), random() * 0.5);
          typist.end();
        },
      });
    },
    () => {
      steps.push({
        does: (typist) => {
          for (const key of ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'Home']) typist.key(key);
          typist.end();
        },
      });
    },
    () => steps.push({ wait: random() * 2500 }),
  ];
  while (steps.length < length) kinds[Math.floor(random() * kinds.length)]!();
  return { steps, words };
}

interface Run extends Slowness {
  engine: number;
  /** Time between two keys, ms. */
  pace: number;
  leave: 'back' | 'escape' | 'hide';
}

async function run(steps: Step[], { engine: arrival, pace, leave, ...slow }: Run) {
  engine.load = () => wait(arrival).then(() => parts);
  const typist = new Typist(note, slow);
  const begun = performance.now();
  const { writer } = typist;
  /** Whenever everything is said to be saved, it is. */
  let typed = '';
  const check = () => {
    if (writer.pending) return;
    const there = linesOf(typist.saved).join('\n');
    for (const word of typed.match(/w\d+q/g) ?? [])
      if (!there.includes(word)) throw new Error(`"${word}" is called saved, and is not`);
  };
  writer.begin();
  typist.end();
  for (const step of steps) {
    if ('wait' in step) await wait(step.wait);
    else if ('does' in step) step.does(typist, Math.floor(slow.random() * 4));
    else
      for (const letter of step.typed) {
        typist.key(letter === '\n' ? 'Enter' : letter === '\b' ? 'Backspace' : letter);
        typed += letter;
        if (pace) await wait(pace * slow.random());
        check();
      }
  }
  const editor = FakeEditor.latest;
  // Without it for so long there is no Markdown.
  const isPlain = leave !== 'escape' && !editor;
  if (leave === 'back') writer.dispose();
  else {
    if (leave === 'escape') typist.key('Escape');
    else {
      Object.assign(document, { visibilityState: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    }
    await wait(arrival + 20_000);
    expect(writer.pending).toBe(false);
  }
  check();
  Object.assign(document, { visibilityState: 'visible' });
  writer.dispose();
  expect(typist.lost).toBe('');
  const born = FakeEditor.latest?.born ?? Infinity;
  return { lines: linesOf(typist.saved), isPlain: isPlain || born - begun > 14_000 };
}

const done = async <T>(promise: Promise<T>): Promise<T> => {
  let settled = false;
  const watched = promise.finally(() => (settled = true));
  watched.catch(() => {});
  while (!settled) await vi.advanceTimersByTimeAsync(200);
  return watched;
};

beforeEach(() => {
  vi.useFakeTimers();
  for (const [name, value] of Object.entries(browser())) vi.stubGlobal(name, value);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const RUNS = 60;
const seeds = Array.from({ length: 10 }, (_, i) => i * RUNS);

describe('somebody who types faster than the pages can be set', () => {
  it.each(seeds)(
    'has every letter saved where it was typed, runs from %i',
    async (first) => {
      let exact = 0;
      for (let seed = first; seed < first + RUNS; seed++) {
        const random = noise(seed);
        const { steps } = script(random, 6 + Math.floor(random() * 25));
        const slow: Run = {
          random,
          layout: [0, 50, 400, 3000][Math.floor(random() * 4)]!,
          aborts: [0, 0.2, 0.7, 1][Math.floor(random() * 4)]!,
          engine: random() * 4000,
          pace: [0, 20, 120][Math.floor(random() * 3)]!,
          leave: (['escape', 'hide', 'back'] as const)[Math.floor(random() * 3)]!,
        };
        const calm = { ...slow, random: () => 0, layout: 0, aborts: 0, engine: 0, pace: 1 };
        const [got, wanted] = [await done(run(steps, slow)), await done(run(steps, calm))];
        const plain = (lines: string[]) => lines.join('').match(/w\d+q|Bed \d/g);
        expect(plain(got.lines), `run ${seed}`).toEqual(plain(wanted.lines));
        if (got.isPlain) continue;
        expect(got.lines, `run ${seed}`).toEqual(wanted.lines);
        exact++;
      }
      expect(exact).toBeGreaterThan(RUNS / 3);
    },
    60_000,
  );
});

describe('writing before the editor is there', () => {
  const quick: Slowness = { random: () => 0.5, layout: 100, aborts: 0 };
  const type = (typist: Typist, text: string) => {
    for (const letter of text) typist.key(letter === '\n' ? 'Enter' : letter);
  };

  it('leaves what was typed as it is if the editor never comes', async () => {
    engine.load = () => wait(500).then(() => Promise.reject(new Error('No network')));
    const typist = new Typist(note, quick);
    typist.writer.begin();
    typist.end();
    type(typist, ' and\nthe gate');
    expect(typist.writer.pending).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(typist.writer.pending).toBe(false);
    expect(linesOf(typist.saved).slice(-2)).toEqual([
      'paragraph: Bed 8 by the wall and',
      'paragraph: the gate',
    ]);
  });

  it('hands it over in a while if the editor takes long', async () => {
    engine.load = () => wait(60_000).then(() => parts);
    const typist = new Typist(note, quick);
    typist.writer.begin();
    typist.end();
    type(typist, ' and the gate');
    await vi.advanceTimersByTimeAsync(17_000);
    expect(linesOf(typist.saved).at(-1)).toBe('paragraph: Bed 8 by the wall and the gate');
  });

  it('does what the keys say once it has come', async () => {
    engine.load = () => wait(1000).then(() => parts);
    const typist = new Typist(note, quick);
    typist.writer.begin();
    typist.end();
    type(typist, '\n/head\nTools\n- a **red** rake\n');
    typist.key('Tab');
    type(typist, 'old');
    typist.key('Escape');
    await vi.advanceTimersByTimeAsync(3000);
    expect(linesOf(typist.saved).slice(-3)).toEqual([
      'heading1: Tools',
      'bullet: a <styles>red</> rake',
      '  bullet: old',
    ]);
  });

  it('puts words where the press was, though the pages are set later', async () => {
    engine.load = () => wait(300).then(() => parts);
    const typist = new Typist(note, { ...quick, layout: 4000 });
    typist.press(0, 0, 2.5 / LINES);
    type(typist, 'First ');
    typist.press(0, 0, 3.5 / LINES);
    type(typist, 'Second ');
    await vi.advanceTimersByTimeAsync(20_000);
    const lines = linesOf(typist.saved);
    expect(lines[2]).toBe('paragraph: First Bed 1 by the wall');
    expect(lines[3]).toBe('paragraph: Second Bed 2 by the wall');
  });
});

it('sets a text that grows quickly only as often as there is time for', async () => {
  engine.load = () => Promise.resolve(parts);
  const typist = new Typist(note, { random: () => 1, layout: 500, aborts: -1 });
  await vi.advanceTimersByTimeAsync(5000);
  typist.writer.begin();
  await vi.advanceTimersByTimeAsync(5000);
  const settings = vi.spyOn(typist.session, 'setText');
  typist.end();
  typist.key('ArrowUp');
  for (let i = 0; i < 100; i++) {
    typist.key('a');
    await vi.advanceTimersByTimeAsync(10);
  }
  expect(settings.mock.calls.length).toBeLessThan(5);
  await vi.advanceTimersByTimeAsync(2000);
  expect(linesOf(typist.saved).join()).toContain('a'.repeat(100));
});
