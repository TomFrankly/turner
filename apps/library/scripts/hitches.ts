/**
 * Looks for work that would make a book stop in mid-air: takes one down three times, from a cold start, and reports
 * every task on the page's thread above a limit. Fails if there is any, or if a program is linked or much is uploaded
 * at once, which costs time on the graphics card that cannot be seen from here. Nothing is really drawn, so that
 * the result does not depend on software rendering. Run `npm run build` first; quiet machines give better answers.
 *
 *     npm run hitches -w @turner/library-app -- [--throttle 4] [--limit 32] [--way light] [--at-once]
 *
 * `--at-once` takes the first book without waiting until everything has been prepared.
 */
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { LibraryExperience } from '@turner/experience';
import { chromium } from 'playwright';
import { preview } from 'vite';

const { values } = parseArgs({
  options: {
    throttle: { type: 'string', default: '1' },
    limit: { type: 'string', default: '32' },
    way: { type: 'string', default: 'light' },
    'at-once': { type: 'boolean', default: false },
  },
});
const limit = Number(values.limit);
/** Most pixels in one upload. */
const PIXELS = 500_000;

interface Deed {
  at: number;
  what: 'program' | 'upload';
  pixels: number;
}
declare const window: { __turner?: LibraryExperience; deeds: Deed[] };
interface TraceEvent {
  name: string;
  ph: string;
  pid: number;
  tid: number;
  ts: number;
  dur?: number;
  tdur?: number;
}

/** Runs in the page before anything else. */
const WATCH = `
  window.deeds = [];
  const gl = WebGL2RenderingContext.prototype;
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'clear',
    'clearBufferfv', 'blitFramebuffer', 'generateMipmap', 'copyTexSubImage2D']) gl[name] = () => {};
  const note = (name, what, pixels) => {
    const real = gl[name];
    gl[name] = function (...args) {
      window.deeds.push({ at: performance.now(), what, pixels: pixels(args) });
      return real.apply(this, args);
    };
  };
  note('linkProgram', 'program', () => 0);
  note('texSubImage2D', 'upload', (args) => args.length > 7 ? args[4] * args[5] : args[6].width * args[6].height);
`;

const root = join(import.meta.dirname, '..');
const server = await preview({
  root,
  configFile: join(root, 'vite.config.ts'),
  preview: { port: 0 },
  logLevel: 'warn',
});
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 240, height: 160 } });
  page.setDefaultTimeout(180_000);
  await page.addInitScript(WATCH);
  const cdp = await page.context().newCDPSession(page);
  await page.goto(`${server.resolvedUrls!.local[0]!}?debug&quality=low&way=${values.way}`);
  await page.waitForFunction(() => window.__turner);
  if (!values['at-once']) await page.waitForFunction(() => window.__turner!.statistics!.prepared);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(values.throttle) });

  for (const take of ['First', 'Second', 'Third']) {
    const events: TraceEvent[] = [];
    const collect = ({ value }: { value: object[] }) => events.push(...(value as TraceEvent[]));
    cdp.on('Tracing.dataCollected', collect);
    await cdp.send('Tracing.start', {
      traceConfig: { includedCategories: ['toplevel', 'devtools.timeline', 'blink.user_timing'] },
    });
    const { seconds, deeds } = await page.evaluate(async () => {
      const library = window.__turner!;
      window.deeds.length = 0;
      const start = performance.now();
      performance.mark('taken');
      library.open('age-of-innocence');
      while (library.session?.book.state.phase !== 'open')
        await new Promise((resolve) => setTimeout(resolve, 20));
      performance.mark('opened');
      const deeds = window.deeds.map((deed) => ({ ...deed, at: deed.at - start }));
      return { seconds: (performance.now() - start) / 1000, deeds };
    });
    const complete = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.end');
    await complete;
    cdp.off('Tracing.dataCollected', collect);

    const [from, to] = ['taken', 'opened'].map((mark) => events.find(({ name }) => name === mark)!);
    // Time that the thread was at work: it also waits for a processor, or for software in place of a GPU.
    const tasks = events
      .filter(({ name, ph, pid, tid, ts }) => {
        const here = pid === from!.pid && tid === from!.tid && ts >= from!.ts && ts <= to!.ts;
        return here && ph === 'X' && name.endsWith('RunTask');
      })
      .map(({ ts, tdur, dur }) => ({ at: (ts - from!.ts) / 1000, ms: (tdur ?? dur ?? 0) / 1000 }));
    const long = tasks.filter(({ ms }) => ms > limit);
    const programs = deeds.filter(({ what }) => what === 'program');
    const uploads = deeds.filter(({ pixels }) => pixels > PIXELS);
    console.log(
      `${take} take: open after ${seconds.toFixed(1)} s, longest task ` +
        `${Math.max(...tasks.map(({ ms }) => ms)).toFixed(1)} ms, ` +
        `${programs.length} programs linked, ${uploads.length} large uploads`,
    );
    for (const { at, ms } of long) console.log(`  ${ms.toFixed(1)} ms at ${at.toFixed(0)} ms`);
    for (const { at, pixels } of uploads) console.log(`  ${pixels} pixels at ${at.toFixed(0)} ms`);
    failed ||= long.length > 0 || programs.length > 0 || uploads.length > 0;

    await page.evaluate(() => window.__turner!.putBack());
    await page.waitForFunction(() => !window.__turner!.book);
  }
} finally {
  await browser.close();
  await server.close();
}
process.exitCode = failed ? 1 : 0;
