const FACES = {
  /** Imbue at its largest optical size: hairlines too fine for anything but display. */
  'Jacket Display': new URL('../fonts/Imbue-Display.woff2', import.meta.url),
  'Jacket Subhead': new URL('../fonts/Imbue-Subhead.woff2', import.meta.url),
  'Jacket Text': new URL('../fonts/Newsreader-Text.woff2', import.meta.url),
  'Jacket Text Italic': new URL('../fonts/Newsreader-TextItalic.woff2', import.meta.url),
} as const;

export type JacketFont = keyof typeof FACES;

let loading: Promise<void> | undefined;

/** Loads the bundled typefaces once, in a window or a worker. */
export function loadFonts(): Promise<void> {
  loading ??= loadFaces().catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

async function loadFaces(): Promise<void> {
  const set =
    typeof document === 'undefined' ? (self as unknown as WorkerGlobalScope).fonts : document.fonts;
  await Promise.all(
    Object.entries(FACES).map(async ([family, url]) => {
      set.add(await new FontFace(family, `url("${url.href}")`).load());
    }),
  );
}
