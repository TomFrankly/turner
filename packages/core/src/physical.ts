/**
 * The physical book, shared by the paper simulation, the 3D book and the scene.
 *
 * World units are centimetres; mass is grams; time is seconds.
 *
 * Book-local axes: the origin lies on the desk directly beneath the spine, midway along its length.
 *   +x  toward the right-hand (recto) fore-edge
 *   +y  up, away from the desk
 *   +z  toward the reader (the foot of the page)
 *
 * Leaf `i` is a sheet with `pages[2i]` on its recto and `pages[2i + 1]` on its verso.
 * `leavesTurned = s` means leaves [0, s) lie on the left. The visible spread is then
 * page `2s - 1` (left) and page `2s` (right).
 */

export const CM_PER_POINT = 2.54 / 72;

export interface BookDimensions {
  /** Trimmed page width, spine to fore-edge. */
  pageWidth: number;
  /** Trimmed page height, head to foot. */
  pageHeight: number;
  leafCount: number;
  /** Thickness of one leaf. */
  leafThickness: number;
  boardThickness: number;
  /** Overhang of the boards beyond the trimmed pages. */
  boardSquare: number;
}

/** Any drawable that can be uploaded as a texture. */
export type PageImage = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;

/**
 * Supplies page artwork to the 3D book. Images are the full trimmed page, drawn upright on an
 * opaque paper-coloured ground, `widthPx` wide.
 */
export interface PageRasterizer {
  readonly pageCount: number;
  /** height / width */
  readonly aspect: number;
  rasterize(pageIndex: number, widthPx: number): Promise<PageImage>;
}

/** Artwork for the outside of a book. Images are upright as seen when facing that panel. */
export interface CoverArt {
  front: PageImage | HTMLImageElement;
  back: PageImage | HTMLImageElement;
  spine: PageImage | HTMLImageElement;
  /** CSS colour of the cloth that shows on the turn-ins and wherever the artwork does not reach. */
  clothColor: string;
  /** CSS colour of the endpapers. */
  endpaperColor: string;
}
