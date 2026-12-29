import { defineConfig } from 'vite';
import { appConfig } from '../../../scripts/vite-books.ts';

// `npx vite packages/editing/demo`
export default defineConfig(() => appConfig(import.meta.dirname, 5444));
