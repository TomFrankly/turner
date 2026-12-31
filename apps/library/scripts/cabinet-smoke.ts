/**
 * Opens the built app at the filing cabinet: goes into a drawer and a folder, takes out a notebook and turns a page,
 * finds the way back one step at a time, loads the page anew over an open folder and over an open notebook, adds a note, writes
 * in it, and adds a drawer. Run `npm run build` first. Without a GPU this takes a few minutes.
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
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const shot = (name: string) =>
    page.screenshot({ path: join(pictures, `cabinet-${name}.png`), ...patience });

  /** Waits until the reader is told of being there: in no drawer, in a drawer, or in a folder of it. */
  const inside = (...names: string[]) =>
    page.waitForFunction(
      (wanted) =>
        [...document.querySelectorAll('.whereabouts span')]
          .map((part) => part.textContent)
          .join() === wanted,
      names.join(),
      patience,
    );
  /** Chooses from the list of what is in view, as with a screen reader. */
  const choose = async (label: string) => {
    const entry = page.locator('.spoken button', { hasText: label }).first();
    await entry.focus(patience);
    await page.keyboard.press('Enter');
  };
  const reading = (number?: number) =>
    page.waitForFunction(
      (wanted) => {
        const session = window.__turner?.session;
        const covered = !document.querySelector('.frontispiece')?.hasAttribute('data-gone');
        const at = wanted === undefined || session?.page === wanted;
        const { phase, settled } = session?.book.state ?? {};
        return !covered && session?.legible && phase === 'open' && settled && at;
      },
      number,
      patience,
    );
  const putAway = () => page.waitForFunction(() => !window.__turner!.book, null, patience);

  const address = `${server.resolvedUrls!.local[0]!}?debug&quality=low&shelves=cabinet`;
  await page.goto(address);
  await page.waitForFunction(() => window.__turner, null, patience);
  await shot('room');

  await choose('Cooking');
  await inside('Cooking');
  await choose('folder');
  await inside('Cooking', '#–C');
  await choose('Bread, from the Beginning');
  await reading();
  const before = await page.evaluate(() => window.__turner!.session!.book.state.spread);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(
    (from) => window.__turner!.session!.book.state.spread === from + 1,
    before,
    patience,
  );
  await shot('open');

  // Back again by hand, from the corner beside the lamp, which is not to take the press.
  await reading();
  const corner = await page.evaluate(() => {
    const session = window.__turner!.session!;
    return session.placeInWindow({ page: session.book.state.leftPage!, x: 0, y: 0 })!;
  });
  await page.mouse.move(corner.x - 2, corner.y + 2);
  await page.mouse.down();
  await page.mouse.move(corner.x + 60, corner.y - 5, { steps: 3 });
  await page.mouse.move(corner.x + 280, corner.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(
    (spread) => window.__turner!.session!.book.state.spread === spread,
    before,
    patience,
  );

  // One step at a time: the notebook, the folder, the drawer.
  await page.keyboard.press('Escape');
  await putAway();
  await inside('Cooking', '#–C');
  await shot('folder');
  await page.keyboard.press('Escape');
  await inside('Cooking');
  await page.locator('.whereabouts .back').click(patience);
  await inside();

  // By name, from anywhere. The drawer that it is taken from stays open.
  await page.keyboard.type('almond');
  await page.keyboard.press('Enter');
  await reading();
  await page.evaluate(() => window.__turner!.session!.goToPage(4));
  await reading(4);
  await page.goto('about:blank');
  await page.goto(address);
  await reading(4);
  await shot('back');
  await page.keyboard.press('Escape');
  await putAway();
  await inside('Cooking', '#–C');

  await page.reload();
  await page.waitForFunction(() => window.__turner, null, patience);
  await inside('Cooking', '#–C');
  if (await page.evaluate(() => window.__turner!.book)) throw new Error('A notebook came back');

  // The bookshelves are one click away, and the way back leads to the same folder.
  await page.evaluate(() => (window.__turner = undefined));
  await page.goto(address.replace('cabinet', 'classics'));
  await page.waitForFunction(() => window.__turner, null, patience);
  await page.getByRole('button', { name: 'Filing cabinet' }).click(patience);
  await inside('Cooking', '#–C');

  // A new note: its title is written on its cover, and then it can be written in.
  await page.keyboard.press('n');
  await page.keyboard.type('Quince Paste');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-writing]', patience);
  await shot('new-note');
  // Its title can be changed on its title page, and then it is called so everywhere.
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.type(' and Cheese');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.turner:not([data-writing])', patience);
  await page.waitForFunction(
    () => window.__turner!.book?.title === 'Quince Paste and Cheese',
    null,
    patience,
  );

  // A click on the page is enough to write there, where nothing is written yet too. Until then nothing is changed.
  await page.evaluate(() => {
    const { session } = window.__turner!;
    session!.goToPage(session!.folios.indexOf('1')!);
  });
  await reading();
  await page.waitForFunction(() => window.__turner!.session!.idle, null, patience);
  const words = () =>
    page.evaluate(async () =>
      (await window.__turner!.session!.read()).map(({ text }) => text).join(),
    );
  const spot = await page.evaluate(() => {
    const { session } = window.__turner!;
    return session!.placeInWindow({ page: session!.page, x: 0.4, y: 0.6 })!;
  });
  const reads = (written: string) =>
    page.waitForFunction(
      async (text) =>
        (await window.__turner!.session!.read()).some((part) => part.text.includes(text)),
      written,
      patience,
    );
  const blank = await words();
  await page.mouse.click(spot.x, spot.y);
  await page.waitForSelector('[data-writing]', patience);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.turner:not([data-writing])', patience);
  if ((await words()) !== blank) throw new Error('A click alone has changed the note');
  await page.mouse.click(spot.x, spot.y);
  await page.keyboard.type('Peel first.');
  await reads('Peel first.');
  await shot('clicked');
  // So is one on the title over the text; Enter goes on to the text.
  const title = await page.evaluate(() => {
    const session = window.__turner!.session!;
    const { width, height } = session.summary!.trim;
    const line = session.carets[session.page]!.lines.find(({ block }) => block === 'title')!;
    const y = (line.top + line.height / 2) / height;
    return session.placeInWindow({ page: session.page, x: line.xs[0]! / width, y })!;
  });
  await page.mouse.click(title.x, title.y);
  await page.keyboard.type('Red ');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await reads('Red Quince Paste');
  // Back is there all the while, and needs no other step before it.
  await page.locator('.in-hand .back').click(patience);
  await putAway();
  while ((await page.locator('.whereabouts span').count()) > 0) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
  }

  // And a new drawer.
  await choose('New drawer');
  await page.keyboard.type('Preserves');
  await shot('new-drawer');
  await page.keyboard.press('Enter');
  await inside('Preserves');

  // Its menu, from the list and with the keys: another icon, and another name.
  const menuOf = async (label: string) => {
    await page.locator('.spoken button', { hasText: label }).first().focus(patience);
    await page.keyboard.press('Shift+F10');
    await page.waitForSelector('[role="menu"]', patience);
  };
  await menuOf('Rename the drawer Preserves');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.emoji-picker', patience);
  await page.keyboard.type('honey pot');
  await shot('icon');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.emoji-picker', { state: 'detached', ...patience });
  await menuOf('Rename the drawer Preserves');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.matches('.title-field'), null, patience);
  await page.keyboard.type('Jars');
  await page.keyboard.press('Enter');
  await inside('Jars');

  if (errors.length > 0) throw new Error(`The console reported:\n${errors.join('\n')}`);
  console.log(`Read notes from the filing cabinet and found the way back. Pictures in ${pictures}`);
} finally {
  await browser.close();
  await server.close();
}
