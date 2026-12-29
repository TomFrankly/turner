export { composeCover, composeJacket, loadJacketSpec, type CoverOptions } from './jacket.ts';
export {
  designCover,
  fontsOf,
  GOLD,
  type ArtPlacement,
  type Binding,
  type CoverDesign,
  type CoverPalette,
  type DesignOptions,
  type Emblem,
  type FrontDesign,
  type SpineLayout,
} from './design.ts';
export {
  loadBookImages,
  loadCoverImage,
  studyImage,
  type CoverImage,
  type LoadOptions,
} from './image.ts';
export { paintBack, paintFront, paintSpine, paintSteps, type PaintOptions } from './paint.ts';
export { BANDS, BARE_SPINE } from './spines.ts';
export { studyPixels, type ImageStudy } from './study.ts';
export { finish, inSlices, type Steps } from './steps.ts';
export { loadFonts, type JacketFont } from './fonts.ts';
export { paletteFromPixels, paletteFromTitle } from './palette.ts';
export type {
  JacketArt,
  JacketBack,
  JacketPainting,
  JacketPalette,
  JacketSize,
  JacketSpec,
  Point,
} from './spec.ts';
export {
  designNotebook,
  NOTEBOOK_FONTS,
  paintNotebook,
  type NotebookDesign,
  type PaintNotebookOptions,
} from './notebook.ts';
export {
  coilOf,
  holeAt,
  isNotebook,
  NOTEBOOK_PAGE,
  notebookBox,
  notebookDimensions,
  notebookThickness,
  type Coil,
  type NotebookBox,
  type NotebookDimensions,
} from './notebook-size.ts';
export type { Writing, Written } from './written.ts';
