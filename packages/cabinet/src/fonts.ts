import { type JacketFont, NOTEBOOK_FONTS } from '@turner/cover';

/** Typefaces of notebooks, cards and tabs, for `loadFonts`. */
export const CABINET_FONTS: readonly JacketFont[] = [
  ...new Set<JacketFont>([...NOTEBOOK_FONTS, 'Jacket Text', 'Jacket Sans']),
];

const NAME = 'Cabinet Hand';
/**
 * The hand in which lists are written, as a CSS font family. What it lacks, such as Chinese, is taken from whatever
 * else the reader has that is written with a brush or pen, or else from any typeface.
 */
export const HAND = `"${NAME}", "Kaiti SC", KaiTi, "Klee One", "YuKyokasho", cursive`;

let loading: Promise<void> | undefined;

/** Loads the hand of lists, once. */
export function loadHand(): Promise<void> {
  loading ??= new FontFace(
    NAME,
    `url("${new URL('../fonts/Caveat.woff2', import.meta.url).href}")`,
    { weight: '500 700' },
  )
    .load()
    .then(
      (face) => void document.fonts.add(face),
      (error: unknown) => {
        loading = undefined;
        throw error;
      },
    );
  return loading;
}
