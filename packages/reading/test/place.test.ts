import type { JacketArt } from '@turner/book';
import type { PageCarets } from '@turner/typeset/carets';
import { Group, PerspectiveCamera, type WebGLRenderer } from 'three';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Layout, LayoutSummary } from '../src/index.ts';
import { memory } from '../src/memory.ts';
import { ReadingSession } from '../src/session.ts';

const PAGES = 60;
const panel = { width: 10, height: 10 };
const cover = {
  front: panel,
  spine: panel,
  back: panel,
  clothColor: '#234',
  endpaperColor: '#eee',
} as unknown as JacketArt;

beforeAll(() => {
  const context = {
    drawImage() {},
    getImageData: () => ({ data: new Uint8ClampedArray(64) }),
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});
afterAll(() => vi.unstubAllGlobals());

const summary: LayoutSummary = {
  pageCount: PAGES,
  folios: Array.from({ length: PAGES }, (_, i) => String(i + 1)),
  toc: [],
  trim: { width: 396, height: 612 } as LayoutSummary['trim'],
};
const layout: Layout = {
  ready: Promise.resolve(summary),
  opening: Promise.resolve(null),
  rasterizer: (pageCount, aspect) => ({
    pageCount,
    aspect,
    rasterize: () => new Promise(() => {}),
  }),
  edit: () => new Promise(() => {}),
  prepareEdit: async () => {},
  read: async (pages) => pages.map(() => ''),
  links: async (pages) => pages.map(() => []),
  close() {},
};

function phone(): HTMLElement {
  const size = { clientWidth: 390, clientHeight: 844 };
  const bounds = { left: 0, top: 0, width: 390, height: 844 };
  return Object.assign(new EventTarget(), size, {
    style: {},
    getBoundingClientRect: () => bounds,
  }) as unknown as HTMLElement;
}

it('says which page is showing when the frame has room for only one', async () => {
  const session = new ReadingSession({
    text: { id: 'sample', title: 'Sample', author: '', book: {} } as never,
    cover,
    layout,
    layouts: {} as never,
    stage: 'desk',
    host: {
      renderer: {} as WebGLRenderer,
      camera: new PerspectiveCamera(),
      element: phone(),
      anchor: new Group(),
    },
  });
  await layout.ready;
  await Promise.resolve();
  expect(session.singlePage).toBe(true);
  const places: (number | null)[] = [];
  session.addEventListener('place', ({ page }) => places.push(page));

  for (const page of [29, 30, 11, 12, 11]) {
    session.goToPage(page);
    expect(session.page).toBe(page);
  }
  expect(places).toEqual([29, 30, 11, 12, 11]);
  session.dispose();
});

it('finds a blank page again, and in another setting the words after it', () => {
  const starts = { sections: ['a', 'b'], section: [0, 0, 1, 1], offset: [0, 90, 0, 0] };
  memory.keepPlace('blank', { pageIndex: 2, pageCount: 4, anchor: { section: 'b', offset: 0 } });
  expect(memory.recallPlace('blank', 4, starts)).toBe(2);
  const larger = { sections: ['a', 'b'], section: [0, 0, 0, 1], offset: [0, 50, 90, 0] };
  expect(memory.recallPlace('blank', 5, larger)).toBe(3);
});

it('is open at the page that was left, for a reader who comes back', async () => {
  memory.keepPlace('left', { pageIndex: 41, pageCount: PAGES });
  const session = new ReadingSession({
    text: { id: 'left', title: 'Sample', author: '', book: {} } as never,
    cover,
    layout,
    layouts: {} as never,
    stage: 'desk',
    open: true,
    host: {
      renderer: {} as WebGLRenderer,
      camera: new PerspectiveCamera(),
      element: phone(),
      anchor: new Group(),
    },
  });
  const phases: string[] = [];
  session.addEventListener('phase', ({ phase }) => phases.push(phase));
  expect(session.book.state.phase).toBe('open');
  expect(session.legible).toBe(false);
  await layout.ready;
  await Promise.resolve();
  session.step(1 / 60);
  expect(session.book.state.phase).toBe('open');
  expect(session.page).toBe(41);
  expect(phases).toEqual([]);
  session.dispose();
});

it('knows the places for a caret on every page, though an edit tells only of the pages changed', async () => {
  const carets = (left: number): PageCarets => ({ left, lines: [], boxes: [] }) as never;
  const edits = [
    {
      summary: { ...summary, pageCount: 3 },
      changed: [0, 1, 2].map((n) => ({ page: n, carets: carets(n) })),
    },
    { summary: { ...summary, pageCount: 3 }, changed: [{ page: 1, carets: carets(10) }] },
    { summary: { ...summary, pageCount: 2 }, changed: [] },
  ];
  const session = new ReadingSession({
    text: { id: 'notes', title: 'Notes', author: '', book: {} } as never,
    cover,
    layout: { ...layout, edit: async () => edits.shift()! },
    layouts: {} as never,
    stage: 'desk',
    host: {
      renderer: {} as WebGLRenderer,
      camera: new PerspectiveCamera(),
      element: phone(),
      anchor: new Group(),
    },
  });
  const seen: number[][] = [];
  while (edits.length > 0) {
    await session.setText({} as never);
    seen.push(session.carets.map(({ left }) => left));
  }
  expect(seen).toEqual([
    [0, 1, 2],
    [0, 10, 2],
    [0, 10],
  ]);
  session.dispose();
});
