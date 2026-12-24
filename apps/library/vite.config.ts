import { defineConfig } from 'vite';
import { appConfig, books, packModels } from '../../scripts/vite-books.ts';

export default defineConfig(async () => ({
  ...(await appConfig(import.meta.dirname, 5325)),
  plugins: [books({ catalogue: true }), packModels()],
}));
