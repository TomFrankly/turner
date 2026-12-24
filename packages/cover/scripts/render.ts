/**
 * Renders a jacket to image files beside its spec, for use where a browser canvas is not available.
 *
 *   npx tsx packages/cover/scripts/render.ts assets/covers/age-of-innocence/cover.json
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const specPath = process.argv[2];
if (!specPath) throw new Error('Usage: render.ts <path to cover.json>');
const directory = path.dirname(path.resolve(specPath));
const specUrl = '/' + path.relative(root, path.resolve(specPath)).split(path.sep).join('/');

const server = await createServer({
  root,
  configFile: false,
  logLevel: 'error',
  appType: 'custom',
  // An unused port, with neither a watcher nor a socket: the server lives for one page load.
  server: { port: 0, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
  plugins: [
    {
      name: 'blank-page',
      configureServer({ middlewares }) {
        middlewares.use('/blank', (_, response) => response.end('<!doctype html>'));
      },
    },
  ],
});
await server.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(new URL('/blank', server.resolvedUrls!.local[0]).href);
  const images = await page.evaluate(
    async ([moduleUrl, spec]) => {
      const { composeJacket, loadJacketSpec } = (await import(
        moduleUrl!
      )) as typeof import('../src/index.ts');
      const art = await composeJacket(await loadJacketSpec(spec!));
      // No named helpers in here: tsx rewrites them in a way that the page cannot run.
      const images: Record<string, number[]> = {};
      for (const name of ['front', 'spine', 'back'] as const) {
        const blob = await art[name].convertToBlob({ type: 'image/webp', quality: 0.92 });
        images[name] = Array.from(new Uint8Array(await blob.arrayBuffer()));
      }
      return images;
    },
    ['/packages/cover/src/index.ts', specUrl],
  );
  for (const [name, bytes] of Object.entries(images)) {
    await writeFile(path.join(directory, `${name}.webp`), Uint8Array.from(bytes));
  }
} finally {
  await browser.close();
  await server.close();
}
