import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Bell } from '../block/src/bell.ts';

const address = 'https://example.com/editsWaiting';
let calls: { at: number; url: string; init: RequestInit }[] = [];
const times = () => calls.map(({ at }) => at);

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  calls = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    calls.push({ at: Date.now(), url, init });
    return Promise.reject(new TypeError('Failed to fetch'));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('says which page after a rest, in a request that needs no permission', async () => {
  const bell = new Bell(address);
  bell.ring('a');
  await vi.advanceTimersByTimeAsync(1500);
  bell.ring('a');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(times()).toEqual([3500]);
  expect(calls[0]!.url).toBe(address);
  expect(calls[0]!.init).toMatchObject({
    method: 'POST',
    mode: 'no-cors',
    keepalive: true,
    credentials: 'omit',
    body: 'a',
  });
  expect(calls[0]!.init.headers).toBeUndefined();
});

it('keeps to its share of the calls that Notion takes', async () => {
  const bell = new Bell(address);
  for (let second = 0; second < 3600; second++) {
    bell.ring('a');
    await vi.advanceTimersByTimeAsync(1000);
  }
  expect(calls.length).toBeGreaterThan(100);
  expect(calls.length).toBeLessThan(130);
  const gaps = times()
    .slice(1)
    .map((at, i) => at - times()[i]!);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(10_000);
});

it('calls for each page in turn, and at once for a reader who leaves', async () => {
  const bell = new Bell(address);
  bell.ring('a');
  bell.ring('b');
  await vi.advanceTimersByTimeAsync(30_000);
  expect(calls.map(({ init }) => init.body)).toEqual(['a', 'b']);
  bell.ring('c', true);
  expect(calls.at(-1)).toMatchObject({ at: 30_000, init: { body: 'c' } });
});

it('goes on calling for the other pages after one reader has left', async () => {
  const bell = new Bell(address);
  bell.ring('a');
  bell.ring('b', true);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(calls.map(({ init }) => init.body)).toEqual(['b', 'a']);
});

it('does nothing without an address', async () => {
  const bell = new Bell('');
  bell.ring('a');
  bell.ring('a', true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(calls).toEqual([]);
});
