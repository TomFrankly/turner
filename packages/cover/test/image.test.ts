import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadCoverImage } from '../src/image.ts';

describe('a cover whose address has expired', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is asked for once more at another address', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return new Response(null, { status: 403 });
    });
    const renew = vi.fn(async (failed: string) => `${failed}&renewed`);
    expect(await loadCoverImage('https://example.com/a?signed', { renew })).toBeUndefined();
    expect(renew).toHaveBeenCalledExactlyOnceWith('https://example.com/a?signed');
    expect(asked).toEqual(['https://example.com/a?signed', 'https://example.com/a?signed&renewed']);
  });

  it('does without when there is no other, or none can be had', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    const failing = [
      async () => undefined,
      async (failed: string) => failed,
      () => Promise.reject(new Error('offline')),
    ];
    for (const renew of failing)
      expect(await loadCoverImage('https://example.com/a', { renew })).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(failing.length);
  });
});
