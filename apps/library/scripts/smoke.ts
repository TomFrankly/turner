/**
 * Opens the built app in a real browser: finds a book by typing, takes it down, turns a page, puts it back,
 * and does so again, by the shelves and at the desk; then loads the page anew with the book open. Run `npm run build` first. Without a GPU this takes a few minutes.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { LibraryExperience } from '@turner/experience';
import { chromium } from 'playwright';
import { preview } from 'vite';

const root = join(import.meta.dirname, '..');
const pictures = join(root, 'test-results');
const patience = { timeout: 180_000 };

declare const window: { __turner?: LibraryExperience };

const server = await preview({
  root,
  configFile: join(root, 'vite.config.ts'),
  preview: { port: 0 },
  logLevel: 'warn',
});
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors: string[] = [];
try {
  await mkdir(pictures, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 400, height: 260 } });
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const shot = (name: string) =>
    page.screenshot({ path: join(pictures, `${name}.png`), ...patience });
  const atPhase = (phase: string) =>
    page.waitForFunction(
      (wanted) => window.__turner!.session?.book.state.phase === wanted,
      phase,
      patience,
    );
  const onShelf = () => page.waitForFunction(() => !window.__turner!.book, null, patience);

  await page.goto(`${server.resolvedUrls!.local[0]!}?debug&quality=low`);
  await page.waitForFunction(() => window.__turner, null, patience);
  await shot('shelf');

  let stored: number | undefined;
  for (const round of [1, 2]) {
    await page.keyboard.type('age of inn');
    await page.keyboard.press('Enter');
    await atPhase('open');
    if (!page.url().includes('#book=age-of-innocence'))
      throw new Error('The address did not follow');
    const before = await page.evaluate(() => window.__turner!.session!.book.state.spread);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(
      (from) => window.__turner!.session!.book.state.spread === from + 1,
      before,
      patience,
    );
    await shot(`open-${round}`);
    await page.keyboard.press('Escape');
    await onShelf();
    const { geometries } = (await page.evaluate(() => window.__turner!.statistics))!;
    if (stored !== undefined && geometries > stored)
      throw new Error(`Geometry left behind: ${stored}, then ${geometries}`);
    stored = geometries;
  }

  // A book without words shows its covers; the browser's Back button puts it away.
  await page.keyboard.type('moby');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__turner!.session?.sealed, null, patience);
  await shot('covers');
  await page.goBack();
  await onShelf();
  await shot('shelf-again');

  // The other way: to the desk and back, once the desk has been fetched.
  await page.goto(`${server.resolvedUrls!.local[0]!}?debug&quality=low&way=full`);
  await page.waitForFunction(() => window.__turner?.statistics?.desk, null, patience);
  await page.evaluate(() => window.__turner!.open('age-of-innocence'));
  await atPhase('open');
  if (!(await page.evaluate(() => window.__turner!.session!.stage.solid)))
    throw new Error('The book did not go to the desk');
  await shot('desk');

  // Links to books on the other shelves, one after the other, with a book in hand.
  const inHand = (id: string) =>
    page.waitForFunction((wanted) => window.__turner!.book?.id === wanted, id, patience);
  await page.evaluate(() => (location.hash = '#book=harbour-lights'));
  await inHand('harbour-lights');
  await atPhase('open');
  await page.evaluate(() => (location.hash = '#book=age-of-innocence'));
  await page.evaluate(() => (location.hash = '#book=on-keeping-a-pond'));
  await inHand('on-keeping-a-pond');
  await atPhase('open');

  // The books may change meanwhile, and the one in hand may no longer be among them.
  await page.evaluate(() => window.__turner!.setBooks([]));
  await page.keyboard.press('Escape');
  await onShelf();
  if (await page.evaluate(() => window.__turner!.open('on-keeping-a-pond')))
    throw new Error('Took down a book that is no longer there');

  // A page that is loaded again, or loses its graphics context, comes back to the open book.
  const atPage = (wanted: number) =>
    page.waitForFunction(
      (number) => {
        const { session } = window.__turner!;
        const covered = !document.querySelector('.frontispiece')!.hasAttribute('data-gone');
        return !covered && session?.legible && session.page === number;
      },
      wanted,
      patience,
    );
  const back = `${server.resolvedUrls!.local[0]!}?debug&quality=low&come-back`;
  await page.goto(back);
  await page.waitForFunction(() => window.__turner, null, patience);
  await page.evaluate(() => window.__turner!.open('age-of-innocence'));
  await atPhase('open');
  await page.evaluate(() => window.__turner!.session!.goToPage(100));
  await atPage(100);
  await page.goto(back);
  await page.waitForFunction(() => window.__turner, null, patience);
  await atPage(100);
  const inHandWhenLost = await page.evaluate(() => {
    const canvas = document.querySelector('canvas')!;
    return new Promise<boolean>((resolve) => {
      // After the library's own listener: the book may be back before anyone could ask from outside.
      canvas.addEventListener('webglcontextlost', () =>
        resolve(window.__turner!.book !== undefined),
      );
      canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext();
    });
  });
  if (inHandWhenLost) throw new Error('A book was kept in hand without a picture of it');
  await atPage(100);
  await shot('back');

  if (errors.length > 0) throw new Error(`The console reported:\n${errors.join('\n')}`);
  console.log(
    `Took down a book, read and returned it, by the shelves and at the desk. Pictures in ${pictures}`,
  );
} finally {
  await browser.close();
  await server.close();
}
