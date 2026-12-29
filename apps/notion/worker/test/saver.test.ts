import {
  pendingBatches,
  readBatches,
  type BookEdit,
  type EditLedger,
  type SaveState,
} from '@turner/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Outbox, pagesWithEdits } from '../block/src/outbox.ts';
import { NotSaved, PageSaver, type PageDesk } from '../block/src/page-saver.ts';

class MemoryStore {
  items = new Map<string, string>();
  limit = Infinity;
  get length() {
    return this.items.size;
  }
  key = (i: number) => [...this.items.keys()][i] ?? null;
  getItem = (key: string) => this.items.get(key) ?? null;
  removeItem = (key: string) => void this.items.delete(key);
  setItem(key: string, value: string) {
    if (value.length > this.limit) throw new Error('QuotaExceededError');
    this.items.set(key, value);
  }
}

/** The page as Notion has it, and a Worker that takes from it. */
class Page implements PageDesk {
  text: string | undefined = '';
  done: EditLedger = { done: {}, made: {} };
  applied: string[] = [];
  version = 0;
  failure: Error | undefined;
  writes = 0;

  read = async () => ({ edits: this.text, book: `book-${this.version}` });
  ledger = async () => structuredClone(this.done);
  write = async (text: string) => {
    if (this.failure) throw this.failure;
    this.writes++;
    this.text = text;
  };
  work() {
    const { batches, others } = readBatches(this.text!);
    for (const { client, seq, edits } of pendingBatches(batches, this.done)) {
      this.applied.push(...edits.map(({ id }) => id));
      this.done.done[client] = seq;
    }
    this.version++;
    this.text = others.join('\n');
  }
}

const edit = (id: string, words = ''): BookEdit => ({
  type: 'text',
  id,
  base: [],
  inlines: [{ text: words }],
});
let page: Page;
let store: MemoryStore;
beforeEach(() => {
  vi.useFakeTimers();
  page = new Page();
  store = new MemoryStore();
});
afterEach(() => vi.useRealTimers());
const rest = () => vi.advanceTimersByTimeAsync(0);
const open = () => {
  const outbox = new Outbox('some-page', store);
  return { outbox, saver: new PageSaver(outbox, page) };
};
/** The same page in another tab, or at another visit, which has a name of its own. */
async function elsewhere() {
  vi.resetModules();
  const other = await import('../block/src/outbox.ts');
  const outbox = new other.Outbox('some-page', store);
  return { outbox, saver: new PageSaver(outbox, page) };
}

it('keeps edits until the book has them', async () => {
  const { outbox, saver } = open();
  const states: SaveState['kind'][] = [];
  saver.subscribe(({ kind }) => states.push(kind));
  saver.save([edit('a')]);
  expect(outbox.all()).toHaveLength(1);
  expect(store.length).toBe(1);
  await rest();
  expect(states).toEqual(['saving', 'saved']);
  expect(outbox.all()).toHaveLength(1);
  page.work();
  saver.check();
  await rest();
  expect(outbox.all()).toEqual([]);
  expect(store.length).toBe(0);
  expect(page.applied).toEqual(['a']);
});

it('puts back what someone else has written over', async () => {
  const { saver } = open();
  saver.save([edit('a')]);
  await rest();
  page.text = 'A stranger’s note';
  saver.check();
  await rest();
  expect(page.text.startsWith('A stranger’s note\n{')).toBe(true);
  page.work();
  saver.save([edit('b')]);
  await rest();
  page.work();
  expect(page.applied).toEqual(['a', 'b']);
  expect(page.text).toBe('A stranger’s note');
});

it('shares the page with other tabs', async () => {
  const [one, two] = [open(), await elsewhere()];
  one.saver.save([edit('a')]);
  two.saver.save([edit('b')]);
  await rest();
  one.saver.check();
  two.saver.check();
  await rest();
  page.work();
  expect(page.applied.toSorted()).toEqual(['a', 'b']);
  one.saver.check();
  await rest();
  expect(store.length).toBe(0);
});

it('sends at the next visit what did not get away', async () => {
  page.failure = new NotSaved('No connection', false);
  const first = open();
  first.saver.save([edit('a')]);
  await rest();
  expect(first.saver.state).toEqual({ kind: 'failed', message: 'No connection', final: false });
  page.failure = undefined;
  expect(pagesWithEdits(['somepage', 'other'], store)).toEqual(['somepage']);
  const next = await elsewhere();
  expect(next.outbox.all()).toHaveLength(1);
  next.saver.check();
  await rest();
  page.work();
  expect(page.applied).toEqual(['a']);
});

it('tries again by itself, unless that is of no use', async () => {
  page.failure = new NotSaved('Busy', false);
  const { saver } = open();
  saver.save([edit('a')]);
  await rest();
  page.failure = undefined;
  await vi.advanceTimersByTimeAsync(2_000);
  expect(saver.state).toEqual({ kind: 'saved' });

  page.failure = new NotSaved('You may not', true);
  saver.save([edit('b')]);
  await rest();
  expect(saver.state).toMatchObject({ kind: 'failed', final: true });
  page.failure = undefined;
  await vi.advanceTimersByTimeAsync(600_000);
  expect(page.writes).toBe(1);
});

it('sends at once when the page is about to go', async () => {
  const { saver } = open();
  saver.save([edit('a')]);
  await rest();
  saver.save([edit('b')]);
  saver.flush();
  expect(page.text).toContain('"id":"b"');
  await rest();
  page.work();
  expect(page.applied).toEqual(['a', 'b']);
});

it('says so if the browser keeps nothing', async () => {
  store.limit = 10;
  const { saver } = open();
  saver.save([edit('a')]);
  await rest();
  expect(saver.state).toMatchObject({ kind: 'failed', final: false });
  page.work();
  saver.check();
  await rest();
  expect(saver.state).toEqual({ kind: 'saved' });
});

it('sends in turns what does not fit', async () => {
  const { saver } = open();
  const long = 'x'.repeat(100_000);
  saver.save([edit('a', long)]);
  saver.save([edit('b', long)]);
  await rest();
  expect(saver.state).toEqual({ kind: 'saving' });
  page.work();
  saver.check();
  await rest();
  expect(saver.state).toEqual({ kind: 'saved' });
  page.work();
  expect(page.applied).toEqual(['a', 'b']);

  page.applied = [];
  saver.save(Array.from({ length: 5 }, (_, i) => edit(`${i}`, long.slice(0, 40_000))));
  for (let i = 0; i < 4; i++) {
    saver.check();
    await rest();
    page.work();
  }
  expect(page.applied).toEqual(['0', '1', '2', '3', '4']);
});
