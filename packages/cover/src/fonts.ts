const FACES = {
  /** Imbue at its largest optical size: hairlines too fine for anything but display. */
  'Jacket Display': new URL('../fonts/Imbue-Display.woff2', import.meta.url),
  'Jacket Subhead': new URL('../fonts/Imbue-Subhead.woff2', import.meta.url),
  'Jacket Text': new URL('../fonts/Newsreader-Text.woff2', import.meta.url),
  'Jacket Text Italic': new URL('../fonts/Newsreader-TextItalic.woff2', import.meta.url),
  'Jacket Roman': new URL('../fonts/Cormorant-SemiBold.woff2', import.meta.url),
  'Jacket Soft': new URL('../fonts/Fraunces-Display.woff2', import.meta.url),
  'Jacket Sans': new URL('../fonts/Jost-Medium.woff2', import.meta.url),
  'Jacket Gothic': new URL('../fonts/LeagueGothic-Regular.woff2', import.meta.url),
  'Jacket Typewriter': new URL('../fonts/CourierPrime-Regular.woff2', import.meta.url),
} as const;

export type JacketFont = keyof typeof FACES;

const ALL = Object.keys(FACES) as JacketFont[];
const loading = new Map<JacketFont, Promise<void>>();

/** Loads bundled typefaces, each of them once, in a window or a worker. */
export async function loadFonts(families: readonly JacketFont[] = ALL): Promise<void> {
  await Promise.all(families.map(loadFace));
}

function loadFace(family: JacketFont): Promise<void> {
  let request = loading.get(family);
  if (!request) {
    request = addFace(family).catch((error: unknown) => {
      loading.delete(family);
      throw error;
    });
    loading.set(family, request);
  }
  return request;
}

async function addFace(family: JacketFont): Promise<void> {
  const set =
    typeof document === 'undefined' ? (self as unknown as WorkerGlobalScope).fonts : document.fonts;
  set.add(await new FontFace(family, `url("${FACES[family].href}")`).load());
}
