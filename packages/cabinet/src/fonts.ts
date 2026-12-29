import { type JacketFont, NOTEBOOK_FONTS } from '@turner/cover';

/** Typefaces of notebooks, cards and tabs, for `loadFonts`. */
export const CABINET_FONTS: readonly JacketFont[] = [
  ...new Set<JacketFont>([...NOTEBOOK_FONTS, 'Jacket Text', 'Jacket Sans']),
];
