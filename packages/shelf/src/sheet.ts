import { finish, type Steps } from '@turner/cover';
import {
  Box2,
  CanvasTexture,
  type ColorSpace,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  Vector2,
  type WebGLRenderer,
} from 'three';

export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MAX_SIDE = 4096;
/** Pixels at the edge of a cell left to its neighbour's bleed. */
const GUTTER = 0.75;
/** Cells of more pixels than this are uploaded in a step of their own. */
const UPLOAD_ALONE = 100_000;

/**
 * One large texture divided into equal cells, each painted on a small canvas and copied into place.
 * Nothing is kept in main memory, and a repaint uploads only its own cell.
 */
export class Sheet {
  readonly texture: DataTexture;
  readonly columns: number;
  readonly rows: number;
  readonly capacity: number;
  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private readonly context: Context2D;
  private readonly source: CanvasTexture;
  private readonly region: Box2;
  private readonly at = new Vector2();
  private dirty = false;
  private painting = false;

  constructor(
    readonly cellWidth: number,
    readonly cellHeight: number,
    cells: number,
    anisotropy = 8,
  ) {
    const perRow = Math.floor(MAX_SIDE / cellWidth);
    const perColumn = Math.floor(MAX_SIDE / cellHeight);
    const square = Math.sqrt((cells * cellHeight) / cellWidth);
    this.columns = Math.min(perRow, Math.ceil(Math.max(1, square, cells / perColumn)));
    this.rows = Math.min(perColumn, Math.ceil(cells / this.columns));
    this.capacity = this.columns * this.rows;

    const texture = new DataTexture(
      null,
      this.columns * cellWidth,
      this.rows * cellHeight,
      RGBAFormat,
      UnsignedByteType,
    );
    // Allocated on the GPU only; cells are copied in as they are painted.
    texture.source.dataReady = false;
    texture.colorSpace = SRGBColorSpace as ColorSpace;
    texture.generateMipmaps = true;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
    this.texture = texture;

    this.canvas =
      typeof OffscreenCanvas === 'undefined'
        ? Object.assign(document.createElement('canvas'), { width: cellWidth, height: cellHeight })
        : new OffscreenCanvas(cellWidth, cellHeight);
    // A canvas in main memory: text is drawn once and read straight back for the upload.
    const context = this.canvas.getContext('2d', { willReadFrequently: true }) as Context2D | null;
    if (!context) throw new Error('2D canvas is unavailable');
    this.context = context;
    this.source = new CanvasTexture(this.canvas as HTMLCanvasElement);
    this.region = new Box2(new Vector2(0, 0), new Vector2(cellWidth, cellHeight));
  }

  /** GPU memory including mipmaps. */
  get bytes(): number {
    return (this.columns * this.cellWidth * this.rows * this.cellHeight * 4 * 4) / 3;
  }

  /** Paints a cell. Call `flush` once after a batch. */
  paint(
    renderer: WebGLRenderer,
    cell: number,
    draw: (context: Context2D, area: Rect) => void,
  ): void {
    finish(
      this.paintSteps(renderer, cell, function* (context, area) {
        draw(context, area);
      }),
    );
  }

  /**
   * The same in short steps. Cells share a canvas, so that one has to be finished, or given up, before the next is
   * begun.
   */
  *paintSteps(
    renderer: WebGLRenderer,
    cell: number,
    draw: (context: Context2D, area: Rect) => Steps,
  ): Steps {
    const { context, cellWidth: width, cellHeight: height } = this;
    // Clears what a painting that was given up has left behind: colours, clips and transformations.
    if (this.painting) this.canvas.width = width;
    this.painting = true;
    context.save();
    context.clearRect(0, 0, width, height);
    // Browsers put drawing off until its result is needed. Reading a pixel at every step has it done there and then,
    // where it would otherwise all fall due at the upload.
    for (const _ of draw(context, { x: 0, y: 0, width, height })) {
      context.getImageData(0, 0, 1, 1);
      yield;
    }
    context.restore();
    this.painting = false;
    if (width * height > UPLOAD_ALONE) yield;
    this.at.set((cell % this.columns) * width, Math.floor(cell / this.columns) * height);
    this.texture.mipmapsAutoUpdate = false;
    renderer.copyTextureToTexture(this.source, this.texture, this.region, this.at);
    this.dirty = true;
  }

  /** Brings the mipmaps up to date. */
  flush(renderer: WebGLRenderer): void {
    if (!this.dirty) return;
    this.dirty = false;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    // `copyTextureToTexture` can rebuild them too, but only once for every copy.
    const { __webglTexture: texture } = renderer.properties.get(this.texture) as {
      __webglTexture: WebGLTexture;
    };
    renderer.state.bindTexture(gl.TEXTURE_2D, texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    renderer.state.unbindTexture();
  }

  /** Texture coordinates of a cell: origin and size, the origin being the head of the artwork. */
  rect(cell: number, out: Float32Array, offset: number): void {
    const column = cell % this.columns;
    const row = Math.floor(cell / this.columns);
    const { cellWidth: w, cellHeight: h } = this;
    out[offset] = (column * w + GUTTER) / (this.columns * w);
    out[offset + 1] = (row * h + GUTTER) / (this.rows * h);
    out[offset + 2] = (w - 2 * GUTTER) / (this.columns * w);
    out[offset + 3] = (h - 2 * GUTTER) / (this.rows * h);
  }

  dispose(): void {
    this.texture.dispose();
    this.source.dispose();
  }
}
