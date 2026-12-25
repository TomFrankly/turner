import { join } from 'node:path';
import { defineConfig, mergeConfig } from 'vite';
import { appConfig, books, packModels } from '../../../scripts/vite-books.ts';

// `npx vite packages/book/demo` serves both pages; `npx vite build packages/book/demo` writes the feel lab
// to `dist`, as files that run from any folder.
export default defineConfig(async () =>
  mergeConfig(await appConfig(import.meta.dirname, 5313), {
    plugins: [books(), packModels(true)],
    build: { rollupOptions: { input: join(import.meta.dirname, 'feel.html') } },
  }),
);
