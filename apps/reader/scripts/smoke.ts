/**
 * Opens the built app in a real browser and reads a little: the cover, one dragged page, no errors.
 * Run `npm run build` first. Software rendering makes this take a minute or so on a machine without a GPU.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';

const root = join(import.meta.dirname, '..');
const pictures = join(root, 'test-results');
const patience = { timeout: 120_000 };

interface Handle {
  state: { phase: string; spread: number; settled: boolean };
}
declare const window: { __turner?: Handle };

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
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  const url = server.resolvedUrls!.local[0]!;
  await page.goto(`${url}?debug&quality=low`);
  await page.waitForFunction(() => window.__turner, null, patience);
  await page.screenshot({ path: join(pictures, 'closed.png'), ...patience });

  await page.mouse.click(310, 300);
  await page.waitForFunction(() => window.__turner!.state.phase === 'open', null, patience);
  // Let the camera arrive before aiming at a page.
  await page.waitForTimeout(6000);
  await page.screenshot({ path: join(pictures, 'open.png'), ...patience });
  const before = await page.evaluate(() => window.__turner!.state.spread);

  await page.mouse.move(520, 280);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++)
    await page.mouse.move(520 - i * 32, 280 - 30 * Math.sin((i / 12) * Math.PI));
  await page.screenshot({ path: join(pictures, 'turning.png'), ...patience });
  await page.mouse.up();
  await page.waitForFunction(
    (from) => window.__turner!.state.settled && window.__turner!.state.spread === from + 1,
    before,
    patience,
  );
  await page.screenshot({ path: join(pictures, 'turned.png'), ...patience });

  if (errors.length > 0) throw new Error(`The console reported:\n${errors.join('\n')}`);
  console.log(`Opened the book and turned a page. Pictures in ${pictures}`);
} finally {
  await browser.close();
  await server.close();
}
