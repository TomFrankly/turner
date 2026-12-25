/**
 * Moves the pointer over books in a real browser and checks that nothing changes but the books it is over: no
 * light, shadow, grain or lettering elsewhere. Without a GPU this takes a few minutes.
 */
import { join } from 'node:path';
import { chromium } from 'playwright';
import type { Vector3 } from 'three';
import { createServer } from 'vite';
import type { ShelfStage } from '../src/index.ts';

declare const window: { stage?: ShelfStage };

const CASES = [
  'setting=plain&quality=medium&count=66',
  'setting=plain&quality=high&count=66&mood=evening&display=cover',
  'setting=room&quality=medium&count=66&mood=evening',
];
/** Steps of an 8-bit channel that rounding and dither may account for. */
const TOLERANCE = 2;

const server = await createServer({
  root: join(import.meta.dirname, '../demo'),
  server: { port: 0, hmr: false },
  logLevel: 'warn',
});
await server.listen();
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
let failed = false;
try {
  for (const query of CASES) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 260 },
      deviceScaleFactor: 2,
      // Dust and leaves would move of their own accord.
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    // The compiler that runs this script leaves calls to it in functions sent to the page.
    await page.addInitScript('globalThis.__name = (value) => value');
    await page.goto(`${server.resolvedUrls!.local[0]!}?manual&fixed&${query}`);
    await page.waitForFunction(() => window.stage, null, { timeout: 60_000 });
    const { elsewhere, afterwards, moved } = await page.evaluate(hoverOverBooks);
    const steady = elsewhere <= TOLERANCE && afterwards <= TOLERANCE && moved > TOLERANCE;
    failed ||= !steady;
    console.log(
      `${steady ? 'steady' : 'NOT STEADY'}  ${query}: ${elsewhere} away from the books, ` +
        `${afterwards} once all were back, ${moved} at the books`,
    );
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (failed) process.exitCode = 1;

/** Largest changes of a channel from one frame to the next. Runs in the page. */
async function hoverOverBooks() {
  const stage = window.stage!;
  const { shelf, renderer, camera } = stage;
  const gl = renderer.getContext();
  const [width, height] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
  const pause = () => new Promise((resolve) => setTimeout(resolve, 4));
  const settle = async () => {
    for (let i = 0; i < 25; i++) {
      stage.render(0.1);
      await pause();
    }
  };
  /** The canvas keeps its picture only until the script yields. */
  const picture = () => {
    stage.resize();
    stage.render(1 / 60);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  };
  /** Around a book: left, bottom, right, top, in device pixels. */
  const surroundings = (bookId: string, { x, y, z }: Vector3) => {
    const { size } = shelf.arrangement.books.find((each) => each.bookId === bookId)!;
    const point = camera.position.clone().set(x, y, z).project(camera);
    const across = ((point.x + 1) / 2) * width;
    const foot = ((point.y + 1) / 2) * height;
    const top =
      ((camera.position
        .clone()
        .set(x, y + size.height, z)
        .project(camera).y +
        1) /
        2) *
      height;
    // Takes in its shadow as well.
    const reach = (top - foot) * 0.9;
    return [across - reach, foot - 40, across + reach, top + 40] as const;
  };
  const compare = (a: Uint8Array, b: Uint8Array, areas: (readonly number[])[]) => {
    const most = { inside: 0, outside: 0 };
    for (let i = 0; i < a.length; i++) {
      const difference = Math.abs(a[i]! - b[i]!);
      if (difference <= most.outside) continue;
      const x = (i >> 2) % width;
      const y = Math.floor((i >> 2) / width);
      const near = areas.some((r) => x > r[0]! && y > r[1]! && x < r[2]! && y < r[3]!);
      const where = near ? 'inside' : 'outside';
      most[where] = Math.max(most[where], difference);
    }
    return most;
  };

  let ready = false;
  void stage.ready.then(() => (ready = true));
  while (!ready) {
    stage.render(1 / 60);
    await pause();
  }
  const inView = shelf.arrangement.books
    .map(({ bookId }) => ({ bookId, area: surroundings(bookId, shelf.poseOf(bookId)!.position) }))
    .filter(({ area: [l, b, r, t] }) => l > 0 && b > 0 && r < width && t < height);
  const hovered = [0, 5, 10].map((i) => inView[(i * 7) % inView.length]!);
  // Covers are painted when they are first asked for, which may show on the edges of the books themselves.
  for (const { bookId } of hovered) {
    shelf.hover(bookId);
    await settle();
  }
  shelf.hover(null);
  await settle();
  const start = picture();
  let previous = start;
  let elsewhere = 0;
  let moved = 0;
  const areas: (readonly number[])[] = [];
  for (let frame = 0; frame < 9; frame++) {
    if (frame % 3 === 0) {
      const { bookId, area } = hovered[frame / 3]!;
      areas.push(area);
      shelf.hover(bookId);
    }
    const next = picture();
    const { inside, outside } = compare(previous, next, areas);
    elsewhere = Math.max(elsewhere, outside);
    moved = Math.max(moved, inside);
    previous = next;
    await pause();
  }
  shelf.hover(null);
  await settle();
  return { elsewhere, moved, afterwards: compare(start, picture(), []).outside };
}
