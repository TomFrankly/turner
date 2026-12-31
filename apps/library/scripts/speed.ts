/**
 * Times everything that a reader waits for, in the built app: loading it, opening a drawer and a folder, opening a book,
 * turning to pages that have not been drawn, changing the type, and writing. As in a Notion block, workers are blocked.
 * Run `npm run build` first, on a quiet machine; each run takes about a minute.
 *
 *     npm run speed -w @turner/library-app -- [--throttle 4] [--only write,open] [--phone] [--rounds 7] [--json file]
 *         [--from dist]
 *
 * `--from` takes another directory that has been built into, for comparing two versions on the same machine.
 *
 * Nothing is really drawn by the graphics card, as in `hitches.ts`: `ms` is the time until the picture is complete on a
 * card that takes no time, and `cpu` that of the page's thread within it. Pages are painted in software, as they are
 * with `willReadFrequently`, so that this part carries over to other machines but for their speed.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Block, Book } from '@turner/core';
import type { LibraryExperience } from '@turner/experience';
import { type CDPSession, chromium, type Page } from 'playwright';
import { preview } from 'vite';

const { values } = parseArgs({
  options: {
    throttle: { type: 'string', default: '1' },
    only: { type: 'string', default: 'load,file,open,write' },
    phone: { type: 'boolean', default: false },
    rounds: { type: 'string', default: '7' },
    json: { type: 'string' },
    from: { type: 'string', default: 'dist' },
  },
});
const parts = values.only.split(',');
const rounds = Number(values.rounds);

declare const window: {
  __turner?: LibraryExperience;
  seen: {
    uploads: number;
    pixels: number;
    draws: number;
    longest: number;
    edits: number;
    last: number;
  };
  settled(): boolean;
  timed(condition: string): Promise<number>;
  reached: Promise<number>;
  /** When the last thing that was timed began. */
  began: number;
};

/** Runs in the page before anything else. */
const WATCH = `
  window.Worker = class { constructor() { throw new Error('Workers are blocked'); } };
  const seen = (window.seen = { uploads: 0, pixels: 0, draws: 0, longest: 0, edits: 0, last: 0 });
  new PerformanceObserver((list) => {
    for (const { duration } of list.getEntries()) seen.longest = Math.max(seen.longest, duration);
  }).observe({ type: 'longtask' });
  const gl = WebGL2RenderingContext.prototype;
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'])
    gl[name] = () => void seen.draws++;
  for (const name of ['clear', 'clearBufferfv', 'blitFramebuffer', 'generateMipmap', 'copyTexSubImage2D']) gl[name] = () => {};
  for (const name of ['texSubImage2D', 'texImage2D']) {
    const real = gl[name];
    gl[name] = function (...args) {
      const size = name === 'texSubImage2D'
        ? args.length > 7 ? args[4] * args[5] : args[6].width * args[6].height
        : args.length > 6 ? (args[8] ? args[3] * args[4] : 0) : args[5].width * args[5].height;
      if (size) { seen.uploads++; seen.pixels += size; seen.last = performance.now(); }
      return real.apply(this, args);
    };
  }
  /** Every edit has been set and its pages in view drawn. */
  let watched, setting = 0;
  window.watchEdits = (session) => {
    if (watched === session) return;
    watched = session;
    const real = session.setText.bind(session);
    session.setText = async (...args) => {
      setting++;
      try { return await real(...args); } finally { setting--; seen.edits++; }
    };
  };
  window.settled = () => {
    const { session } = window.__turner;
    if (!session || setting > 0) return false;
    const { state, textures } = session.book;
    const { stale, running, uploads } = textures;
    return ![state.leftPage, state.rightPage].some((page) => page !== null &&
      (stale.has(page * 2 + 1) || running.has(page * 2 + 1) || uploads.some(({ key }) => key === page * 2 + 1)));
  };
  /** How long it takes from the next event to the end of the first frame in which a condition holds. */
  window.timed = (condition) => new Promise((resolve) => {
    const holds = new Function('return ' + condition);
    const events = ['keydown', 'pointerup', 'begin'];
    const begin = () => {
      const start = (window.began = performance.now());
      for (const type of events) removeEventListener(type, begin, true);
      const look = () => (holds() ? resolve(performance.now() - start) : requestAnimationFrame(look));
      requestAnimationFrame(look);
    };
    for (const type of events) addEventListener(type, begin, true);
  });
`;

const WORDS =
  'the tide clock on harbour office wall gains fifty minutes every week because its lunar train was mended with a wheel that has two teeth too many and nobody who climbed up to wind it ever thought of counting them until a surveyor came in spring to measure the quay'.split(
    ' ',
  );

/** A note of so many words that can be written in. */
function noteOf(words: number): Book {
  let state = 7;
  const next = (n: number): number => (state = (state * 48271) % 2147483647) % n;
  const blocks: Block[] = [];
  for (let left = words; left > 0;) {
    const length = 20 + next(70);
    left -= length;
    const text = Array.from({ length }, () => WORDS[next(WORDS.length)]).join(' ');
    blocks.push({
      type: 'paragraph',
      id: `b${blocks.length}`,
      editable: true,
      inlines: [{ text }],
    });
  }
  return {
    meta: { title: 'A Long Note', author: '', language: 'en' },
    sections: [{ id: 'note', kind: 'chapter', title: 'A Long Note', blocks }],
  };
}

interface Row {
  what: string;
  ms: number;
  cpu: number;
  longest: number;
  uploads: number;
  megapixels: number;
}
const rows: Row[] = [];
const median = (numbers: number[]): number =>
  numbers.sort((a, b) => a - b)[numbers.length >> 1] ?? NaN;

const root = join(import.meta.dirname, '..');
const server = await preview({
  root,
  configFile: join(root, 'vite.config.ts'),
  build: { outDir: values.from },
  preview: { port: 0 },
  logLevel: 'warn',
});
const browser = await chromium.launch({
  args: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-precise-memory-info',
  ],
});
const address = server.resolvedUrls!.local[0]!;
const quality = values.phone ? 'low' : 'medium';

async function open(shelves: string, query = ''): Promise<{ page: Page; cdp: CDPSession }> {
  const page = await browser.newPage({
    viewport: values.phone ? { width: 390, height: 660 } : { width: 1200, height: 800 },
    deviceScaleFactor: values.phone ? 3 : 1,
    reducedMotion: 'no-preference',
  });
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (error) => console.error(String(error)));
  await page.addInitScript(WATCH);
  await page.route('**/cabinet/*.json', async (route) => {
    const name = route.request().url().split('/').at(-1);
    if (name === 'bread-from-the-beginning.json') await route.fulfill({ json: noteOf(11_000) });
    else if (name === 'almond-cake-that-forgives.json') await route.fulfill({ json: noteOf(700) });
    else await route.continue();
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(values.throttle) });
  await page.goto(`${address}?debug&quality=${quality}&setting=plain&shelves=${shelves}${query}`, {
    waitUntil: 'commit',
  });
  return { page, cdp };
}

const busy = async (cdp: CDPSession): Promise<number> =>
  (await cdp.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'TaskDuration')!
    .value * 1000;

/** Does something and waits until `until` holds in a frame. */
async function time(
  { page, cdp }: { page: Page; cdp: CDPSession },
  act: () => Promise<unknown>,
  until: string,
): Promise<Omit<Row, 'what'>> {
  await page.evaluate(() =>
    Object.assign(window.seen, { uploads: 0, pixels: 0, longest: 0, edits: 0 }),
  );
  const before = await busy(cdp);
  // Timed in the page from the event itself, so that the way there does not count.
  // Keys take another way into the page than this, and may overtake it.
  await page.evaluate((condition) => void (window.reached = window.timed(condition)), until);
  await act();
  const reached = page.evaluate(() => window.reached);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const patience = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Still waiting until ${until}`)), 60_000);
  });
  const ms = await Promise.race([reached, patience]).finally(() => clearTimeout(timer));
  const cpu = (await busy(cdp)) - before;
  const { uploads, pixels, longest } = await page.evaluate(() => window.seen);
  return { ms, cpu, longest, uploads, megapixels: pixels / 1e6 };
}

function note(what: string, all: Omit<Row, 'what'>[]): void {
  const of = (key: keyof Omit<Row, 'what'>) => median(all.map((row) => row[key]));
  const row = {
    what,
    ms: of('ms'),
    cpu: of('cpu'),
    longest: of('longest'),
    uploads: of('uploads'),
    megapixels: of('megapixels'),
  };
  rows.push(row);
  const n = (value: number, digits = 0) => value.toFixed(digits).padStart(7);
  console.log(
    `${what.padEnd(44)}${n(row.ms)} ms${n(row.cpu)} cpu${n(row.longest)} longest` +
      `${n(row.uploads)} uploads${n(row.megapixels, 1)} MP`,
  );
}

/** The book lies open and still. */
const LEGIBLE =
  'window.__turner.session?.legible && window.__turner.session.book.state.settled && window.__turner.session.book.state.phase === "open"';
/** Its pages have been set and painted, though it may still be on its way. */
const DRAWN = 'window.__turner.session?.legible';
const calm = (page: Page) =>
  page.waitForFunction(() => window.__turner?.statistics?.prepared, null, { polling: 200 });
const begin = (page: Page, act: string) =>
  page.evaluate((code) => {
    dispatchEvent(new Event('begin'));
    new Function(code)();
  }, act);
const home = async (page: Page) => {
  await page.evaluate(() => window.__turner!.putBack());
  await page.waitForFunction(() => !window.__turner!.book);
};

try {
  if (parts.includes('load')) {
    for (const shelves of ['classics', 'cabinet']) {
      const all: Omit<Row, 'what'>[] = [];
      const bytes: number[] = [];
      for (let round = 0; round < Math.min(3, rounds); round++) {
        const { page, cdp } = await open(shelves);
        await page.waitForFunction(() =>
          document.querySelector('.frontispiece')?.hasAttribute('data-gone'),
        );
        const ms = await page.evaluate(() => performance.now());
        const cpu = await busy(cdp);
        const { longest, uploads, pixels } = await page.evaluate(() => window.seen);
        bytes.push(
          await page.evaluate(() =>
            performance
              .getEntriesByType('resource')
              .reduce(
                (sum, entry) => sum + (entry as PerformanceResourceTiming).encodedBodySize,
                0,
              ),
          ),
        );
        all.push({ ms, cpu, longest, uploads, megapixels: pixels / 1e6 });
        await page.close();
      }
      note(`load: ${shelves} (${(median(bytes) / 1e6).toFixed(2)} MB)`, all);
    }
  }

  if (parts.includes('file')) {
    const choose = `[...document.querySelectorAll('.spoken button')]`;
    for (const [what, entry, from] of [
      ['a drawer', 'Cooking', []],
      ['a folder', 'folder', ['Cooking']],
      ['the next folder', 'folder', ['Cooking']],
    ] as const) {
      const all = [];
      for (let round = 0; round < Math.min(3, rounds); round++) {
        const here = await open('cabinet');
        const { page } = here;
        await calm(page);
        const click = (name: string, nth = 0) =>
          `${choose}.filter((each) => each.textContent.includes('${name}'))[${nth}].click()`;
        for (const name of from) {
          await page.evaluate(click(name));
          await page.waitForTimeout(2000);
        }
        // Everything that it takes has been painted: nothing new has come for a while.
        const row = await time(
          here,
          () => begin(page, `window.seen.last = 0; ${click(entry, what.includes('next') ? 1 : 0)}`),
          'window.seen.last > 0 && performance.now() - window.seen.last > 400',
        );
        all.push({ ...row, ms: row.ms - 400 });
        await page.close();
      }
      note(`cabinet: ${what}, until all is lettered`, all);
    }
  }

  if (parts.includes('open')) {
    for (const [shelves, short, long] of [
      ['cabinet', 'almond-cake-that-forgives', 'bread-from-the-beginning'],
      ['classics', 'alices-adventures-in-wonderland', 'pride-and-prejudice'],
    ] as const) {
      const here = await open(shelves);
      const { page } = here;
      await calm(page);
      for (const [length, id] of [
        ['short', short],
        ['long', long],
      ] as const) {
        const first = await time(here, () => begin(page, `__turner.open('${id}')`), DRAWN);
        note(`${shelves}: ${length} book, first time, to pages`, [first]);
        await page.waitForFunction(LEGIBLE);
        const lying = await page.evaluate(() => performance.now() - window.began);
        note(`${shelves}: ${length} book, first time, lying open`, [{ ...first, ms: lying }]);
        await page.waitForFunction(() => window.__turner!.session!.summary !== undefined);
        if (length === 'long') {
          const turns = [];
          for (let n = 0; n < rounds; n++) {
            const target = 5 + n * 4;
            turns.push(
              await time(
                here,
                () => begin(page, `__turner.session.goToPage(${target})`),
                `window.__turner.session.shows(${target}) && ${LEGIBLE}`,
              ),
            );
          }
          note(`${shelves}: jump to an undrawn page`, turns);
          const types = [];
          for (const size of ['large', 'medium', 'large'])
            types.push(
              await time(
                here,
                () =>
                  begin(
                    page,
                    `window.set = false; __turner.session.setType({ size: '${size}' }).then(() => (window.set = true))`,
                  ),
                'window.set',
              ),
            );
          note(`${shelves}: another size of type`, types);
        }
        const back = await time(
          here,
          () => begin(page, '__turner.putBack()'),
          '!window.__turner.book',
        );
        note(`${shelves}: putting it away`, [back]);
        const again = [];
        for (let n = 0; n < 3; n++) {
          again.push(await time(here, () => begin(page, `__turner.open('${id}')`), DRAWN));
          await home(page);
        }
        note(`${shelves}: ${length} book, again, to pages`, again);
      }
      await page.close();
    }
  }

  if (parts.includes('write')) {
    for (const [length, id] of [
      ['short', 'almond-cake-that-forgives'],
      ['long', 'bread-from-the-beginning'],
    ]) {
      const here = await open('cabinet', '&write');
      const { page } = here;
      await calm(page);
      await page.evaluate((id) => void window.__turner!.open(id!), id);
      await page.waitForFunction(LEGIBLE);
      await page.waitForSelector('.writing-bar', { state: 'attached' });
      await page.evaluate('watchEdits(__turner.session); __turner.session.goToPage(3)');
      await page.waitForFunction(LEGIBLE);
      // Nobody begins to write in the instant in which the book lies open.
      await page.waitForTimeout(2000);
      const spot = await page.evaluate(() => {
        const { session } = window.__turner!;
        return session!.placeInWindow({ page: session!.page, x: 0.4, y: 0.5 })!;
      });
      const began = await time(
        here,
        () => page.mouse.click(spot.x, spot.y),
        'window.settled() && document.activeElement.isContentEditable',
      );
      note(`write: beginning, ${length} note`, [began]);
      await page.waitForTimeout(600);
      const strokes = async (keys: string[]) => {
        const all = [];
        for (const key of keys) {
          all.push(
            await time(
              here,
              () => page.keyboard.press(key),
              'window.settled() && window.seen.edits > 0',
            ),
          );
          await page.waitForTimeout(500);
        }
        return all;
      };
      note(`write: a letter, ${length} note`, await strokes([...'harbour'].slice(0, rounds)));
      for (let n = 0; n < 12; n++) await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(600);
      note(
        `write: Enter within a page, ${length} note`,
        await strokes(Array(rounds).fill('Enter')),
      );
      note(
        `write: Backspace joins lines, ${length} note`,
        await strokes(Array(rounds).fill('Backspace')),
      );
      // As fast as somebody types.
      const burst = await time(
        here,
        () => page.keyboard.type('and so the harbour kept its own time', { delay: 60 }),
        'window.settled() && window.seen.edits > 0 && false || (window.burst ??= performance.now() + 2600) < performance.now()',
      );
      note(`write: 36 letters in 2.2 s, ${length} note`, [burst]);
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
if (values.json) writeFileSync(values.json, JSON.stringify(rows, null, 1));
