/**
 * Looks for work that would make a book stop in mid-air: takes one down three times, from a cold start, and reports
 * every task on the page's thread above a limit. Fails if there is any, or if a program is linked too late or much is
 * uploaded at once, which costs time on the graphics card that cannot be seen from here. Nothing is really drawn, so that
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
  /** A stall is the use of a program that has not been linked yet. */
  what: 'program' | 'stall' | 'upload';
  pixels: number;
  during: 'shelf' | 'waiting' | 'flight' | 'reading';
  name?: string;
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

/**
 * Runs in the page before anything else. Drivers take their time to link a program, which holds up whoever uses it
 * too soon; how long is made up here.
 */
const WATCH = `
  window.deeds = [];
  const gl = WebGL2RenderingContext.prototype;
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'clear',
    'clearBufferfv', 'blitFramebuffer', 'generateMipmap', 'copyTexSubImage2D']) gl[name] = () => {};
  const during = () => {
    const library = window.__turner;
    if (!library?.book) return 'shelf';
    if (!library.session) return 'waiting';
    return library.session.travelling ? 'flight' : 'reading';
  };
  const watch = (name, look) => {
    const real = gl[name];
    gl[name] = function (...args) {
      const answer = look(...args);
      return answer === undefined ? real.apply(this, args) : answer;
    };
  };
  const note = (what, pixels, name) =>
    window.deeds.push({ at: performance.now(), what, pixels, during: during(), name });
  const LINKING = 300;
  const DONE = 0x91b1;
  const names = new Map();
  watch('shaderSource', (shader, text) => void names.set(shader, /SHADER_NAME (\\S+)/.exec(text)?.[1] ?? '?'));
  watch('attachShader', (program, shader) => void names.set(program, names.get(shader)));
  const linking = new Map();
  watch('getExtension', (name) => name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: DONE } : undefined);
  watch('linkProgram', (program) => {
    linking.set(program, performance.now() + LINKING);
    note('program', 0, names.get(program));
  });
  const use = (program) => {
    if (linking.get(program) > performance.now()) note('stall', 0, names.get(program));
    linking.delete(program);
  };
  watch('getProgramParameter', (program, what) => {
    if (what === DONE) return !(linking.get(program) > performance.now());
    use(program);
  });
  for (const name of ['useProgram', 'getProgramInfoLog', 'getUniformLocation', 'getAttribLocation']) watch(name, use);
  const send = (pixels) => void note('upload', pixels);
  watch('texSubImage2D', (...args) => send(args.length > 7 ? args[4] * args[5] : args[6].width * args[6].height));
  watch('texImage2D', (...args) => args.length > 6 ? args[8] && send(args[3] * args[4]) : send(args[5].width * args[5].height));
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
    const stalls = deeds.filter(({ what }) => what === 'stall');
    // Before the book is on its way there is time for them, as long as nobody waits for them on the spot.
    const late = programs.filter(({ during }) => !values['at-once'] || during !== 'waiting');
    const uploads = deeds.filter(({ pixels }) => pixels > PIXELS);
    console.log(
      `${take} take: open after ${seconds.toFixed(1)} s, longest task ` +
        `${Math.max(...tasks.map(({ ms }) => ms)).toFixed(1)} ms, ` +
        `${programs.length} programs linked, ${late.length} of them late, ${stalls.length} waited for, ` +
        `${uploads.length} large uploads`,
    );
    for (const { at, ms } of long) console.log(`  ${ms.toFixed(1)} ms at ${at.toFixed(0)} ms`);
    for (const { at, pixels } of uploads) console.log(`  ${pixels} pixels at ${at.toFixed(0)} ms`);
    failed ||= [long, late, stalls, uploads].some(({ length }) => length > 0);

    await page.evaluate(() => window.__turner!.putBack());
    await page.waitForFunction(() => !window.__turner!.book);
  }
} finally {
  await browser.close();
  await server.close();
}
process.exitCode = failed ? 1 : 0;
