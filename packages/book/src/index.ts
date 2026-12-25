export {
  BookObject,
  type BookEventMap,
  type BookMotion,
  type BookObjectOptions,
  type BookJump,
  type PageContact,
} from './book-object.ts';
export {
  BookInteraction,
  type BookInteractionOptions,
  type PagePlace,
} from './book-interaction.ts';
export type { BookPhase, BookState, CoverSide } from './book-model.ts';
export { Binding, discardJacket, type JacketArt, prepareJacket } from './binding.ts';
export type { PageTexturesOptions } from './page-textures.ts';
export { prepareMaterials } from './materials.ts';
export { spreadOfPage, type Side } from './leaf-ledger.ts';
/** Adjustable while the book runs; see its definition. */
export { FEEL, type Feel, PaperSheet } from '@turner/paper';
