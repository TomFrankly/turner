import { CABINET_FONTS } from '@turner/cabinet/fonts';
import { loadFonts } from '@turner/cover';
import { fetchWood } from '@turner/shelf/parts';
import type { Furnishing } from './library-experience.ts';

/**
 * Begins to fetch what a `LibraryExperience` with this furnishing will need whatever the books are, for a page that
 * still waits to hear of them.
 */
export function fetchAhead(furnishing: Furnishing): void {
  const isCabinet = furnishing === 'cabinet';
  const parts = [
    ...(isCabinet ? [import('./filing-cabinet.ts')] : []),
    loadFonts(isCabinet ? CABINET_FONTS : undefined),
    fetchWood(),
  ];
  // Whoever needs them asks again, and hears of a failure.
  for (const part of parts) part.catch(() => {});
}
