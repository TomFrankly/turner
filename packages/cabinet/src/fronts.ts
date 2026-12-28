import { paintNotebook } from '@turner/cover';
import { Sheet } from '@turner/shelf/parts';
import type { Texture, WebGLRenderer } from 'three';
import type { Note, PictureBox, Pictures } from './notes.ts';

interface Front {
  note: Note;
  cell: number;
  /** Origin and size in the sheet. */
  rect: Float32Array;
  painted: boolean;
  used: number;
  /** Pictures that it was waiting for have come. */
  pictures: Pictures | null;
}

/** Time to give to painting in a frame, ms. */
const BUDGET = 4;

/** The fronts of the notebooks that are looked at. Those that were not for longest give up their place. */
export class Fronts {
  private readonly sheet: Sheet;
  private readonly fronts = new Map<string, Front>();
  private readonly free: number[];
  private clock = 0;
  private turn = 0;

  constructor(
    cell: { width: number; height: number },
    cells: number,
    private readonly pictures: PictureBox,
  ) {
    this.sheet = new Sheet(cell.width, cell.height, cells);
    this.free = Array.from({ length: this.sheet.capacity }, (_, i) => i).reverse();
  }

  get texture(): Texture {
    return this.sheet.texture;
  }

  get bytes(): number {
    return this.sheet.bytes;
  }

  get capacity(): number {
    return this.sheet.capacity;
  }

  /** Has these painted, the first of them first. */
  want(notes: readonly Note[]): void {
    this.clock++;
    for (const note of notes.slice(0, this.capacity)) {
      const { id } = note.book;
      let front = this.fronts.get(id);
      if (front && front.note !== note) {
        front.note = note;
        front.painted = false;
      }
      if (!front) {
        const cell = this.free.pop() ?? this.evict();
        if (cell === undefined) return;
        front = { note, cell, rect: new Float32Array(4), painted: false, used: 0, pictures: null };
        this.sheet.rect(cell, front.rect, 0);
        this.fronts.set(id, front);
      }
      front.used = this.clock;
    }
  }

  /** Where the front of a note is in the sheet, once it is painted. */
  find(bookId: string): Float32Array | null {
    const front = this.fronts.get(bookId);
    return front?.painted ? front.rect : null;
  }

  /** Paints for a few milliseconds. Returns true if anything was added. */
  paint(renderer: WebGLRenderer, hurried: boolean): boolean {
    // Others who draw are given two frames of three.
    if (hurried && this.turn++ % 3) return false;
    const start = performance.now();
    let painted = false;
    for (const front of this.fronts.values()) {
      if (front.painted) continue;
      const { note, cell } = front;
      if (!front.pictures) {
        const pictures = this.pictures.of(note.book);
        front.pictures = {};
        if (pictures)
          void pictures.then((found) => {
            if (!found.front && !found.icon) return;
            front.pictures = found;
            front.painted = false;
          });
      }
      const { front: finished, icon } = front.pictures;
      this.sheet.paint(renderer, cell, (ctx, area) => {
        if (finished) ctx.drawImage(finished, 0, 0, area.width, area.height);
        else paintNotebook(ctx, area, note.design, note.dimensions, { icon, holes: true });
        // Has the browser draw now what it would otherwise put off until the upload.
        ctx.getImageData(0, 0, 1, 1);
      });
      front.painted = painted = true;
      if (performance.now() - start > BUDGET) break;
    }
    if (painted) this.sheet.flush(renderer);
    return painted;
  }

  dispose(): void {
    this.sheet.dispose();
  }

  private evict(): number | undefined {
    let oldest: [string, Front] | null = null;
    for (const each of this.fronts)
      if (each[1].used < (oldest?.[1].used ?? this.clock)) oldest = each;
    if (!oldest) return undefined;
    this.fronts.delete(oldest[0]);
    return oldest[1].cell;
  }
}
