import { expect, it, vi } from 'vitest';
import type { PageImage } from '@turner/core';
import { LruCache } from '../src/lru-cache.ts';
import { PageTextures, type PatchingRasterizer } from '../src/page-textures.ts';

it('evicts the least recently used entry that is not pinned', () => {
  const evicted: string[] = [];
  const cache = new LruCache<string, number>(
    3,
    (_, key) => evicted.push(key),
    (key) => key === 'a',
  );
  for (const [i, key] of ['a', 'b', 'c'].entries()) cache.set(key, i);
  cache.get('b');
  cache.set('d', 3);
  cache.set('e', 4);
  expect(evicted).toEqual(['c', 'b']);
  expect(cache.has('a')).toBe(true);
  cache.clear();
  expect(evicted).toEqual(['c', 'b', 'a', 'd', 'e']);
});

it('draws pages in order of urgency, once each, and prefers the sharper version', async () => {
  const drawn: string[] = [];
  const textures = new PageTextures(
    {
      pageCount: 10,
      aspect: 1.5,
      rasterize: async (page, width) => {
        drawn.push(`${page}@${width}`);
        return { width, height: width * 1.5 } as unknown as PageImage;
      },
    },
    { draftWidth: 10, fineWidth: 100, draftCapacity: 4, fineCapacity: 2 },
  );
  const wishes = [
    { page: 4, tier: 'draft' },
    { page: 3, tier: 'draft' },
    { page: 4, tier: 'fine' },
    { page: 12, tier: 'fine' },
    { page: -1, tier: 'fine' },
  ] as const;
  textures.want(wishes);
  textures.want(wishes);
  await vi.waitFor(() => expect(drawn.length).toBe(3));
  expect(drawn).toEqual(['4@10', '3@10', '4@100']);
  await vi.waitFor(() => {
    textures.pump(null);
    expect(textures.complete).toBe(true);
  });
  expect((textures.best(4)!.image as { width: number }).width).toBe(100);
  expect((textures.best(3)!.image as { width: number }).width).toBe(10);
  expect(textures.best(7)).toBeUndefined();
});

it('keeps a changed page in use until its new picture is ready, and draws no more of it than changed', async () => {
  const calls: string[] = [];
  const image = (width: number, height: number) => ({ width, height }) as unknown as PageImage;
  const textures = new PageTextures(
    {
      pageCount: 4,
      aspect: 1.5,
      rasterize: async (page: number, width: number) => {
        calls.push(`${page}`);
        return image(width, width * 1.5);
      },
      patch: async (page: number, width: number, from: number, to: number) => {
        calls.push(`${page}:${from}-${to}`);
        return { image: image(width, 10), y: 0 };
      },
    } as PatchingRasterizer,
    { draftWidth: 10, fineWidth: 100, draftCapacity: 4, fineCapacity: 4 },
  );
  const settle = () =>
    vi.waitFor(() => {
      textures.pump(null);
      expect(textures.complete).toBe(true);
    });
  textures.want([{ page: 1, tier: 'fine' }]);
  await settle();
  const old = textures.best(1);
  // Changes made while the first is being drawn go together, and pages never asked for are left alone.
  textures.redraw(1, 0.4, 0.5);
  textures.redraw(1, 0.1, 0.2);
  textures.redraw(1, 0.2, 0.3);
  textures.redraw(3);
  expect(textures.best(1)).toBe(old);
  // Without a renderer to copy the part with, all of the page is drawn anew.
  await settle();
  expect(calls).toEqual(['1', '1:0.4-0.5', '1']);
  expect(textures.best(1)).not.toBe(old);
});
