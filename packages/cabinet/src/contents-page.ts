import { type Context2D, type Rect, Sheet } from '@turner/shelf/parts';
import {
  Color,
  DynamicDrawUsage,
  Group,
  type InstancedMesh,
  MathUtils,
  Matrix4,
  type MeshStandardMaterial,
  type Ray,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { papers } from './cards.ts';
import { type Entry, LETTERS, PITCH, type Row, writeList } from './contents-list.ts';
import { HAND } from './fonts.ts';

const INK = '#23304f';
const FAINT = '#7d7a86';
const DATES = '#7b5146';
const RULES = '#a9bdd6';
const PAPER = '#f7f1e3';
/** What a line that is pointed at is multiplied by. */
const MARKED = new Color('#f9e3a0');
const PLAIN = new Color(1, 1, 1);
/** Of the letters, from the edges of the sheet, cm. */
const MARGIN = { left: 1.5, right: 1.3 };
/** Size of its largest letters, cm. */
const TITLE = 1.46;
/** Lines that the heading takes up. */
const HEAD = 2;
/** Cells of the sheet: bare paper, the heading, and then the lines that are in view, in turn. */
const BARE = 0;
const LINES = 1 + HEAD;
/** Time to give to writing in a frame, ms. */
const BUDGET = 5;

const matrix = new Matrix4();
const color = new Color();
const at = new Vector3();
const inverse = new Matrix4();

/**
 * A sheet of ruled paper with the contents of a folder on it, of which as much is written as is in view. Its frame
 * has the origin in the middle of the sheet, x to the right, y up the page and z out of it.
 */
export class ContentsPage extends Group {
  readonly material: MeshStandardMaterial;
  private readonly sheet: Sheet;
  private readonly mesh: InstancedMesh;
  private readonly rows: Row[];
  /** Which line is in each cell. */
  private readonly written: number[];
  private readonly unwritten = new Set<number>([BARE, 1, 2]);
  private readonly marks: number[];
  private readonly window: number;
  private scrolled = 0;
  private marked: number | null = null;
  private stale = true;

  /**
   * @param paper what cards are made of @param resolution in pixels a cm
   */
  constructor(
    readonly size: { width: number; height: number },
    private readonly heading: { title: string; label: string },
    private readonly entries: readonly Entry[],
    paper: MeshStandardMaterial,
    private readonly resolution: number,
  ) {
    super();
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    const PIXELS = 100;
    context.font = `500 ${PIXELS}px ${HAND}`;
    const measure = (text: string) => (context.measureText(text).width / PIXELS) * LETTERS;
    this.rows = writeList(entries, size.width - MARGIN.left - MARGIN.right, measure);
    this.marks = entries.map(() => 0);
    this.window = size.height - HEAD * PITCH;
    const lines = Math.min(this.rows.length, Math.ceil(this.window / PITCH) + 1);
    this.written = Array.from({ length: lines }, () => -1);
    this.sheet = new Sheet(
      Math.round(size.width * resolution),
      Math.round(PITCH * resolution),
      LINES + lines,
    );
    this.material = paper.clone();
    this.material.onBeforeCompile = paper.onBeforeCompile;
    this.material.customProgramCacheKey = paper.customProgramCacheKey;
    this.material.map = this.sheet.texture;
    this.mesh = papers({ width: 1, height: 1 }, this.sheet, this.material, LINES + lines);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < LINES + lines; i++) this.mesh.setColorAt(i, PLAIN);
    this.lay(BARE, size.height / 2, size.height, 0);
    for (let i = 0; i < HEAD; i++) this.lay(1 + i, size.height / 2 - i * PITCH, PITCH, 0.012);
    this.add(this.mesh);
  }

  get bytes(): number {
    return this.sheet.bytes;
  }

  /** How far the list can be scrolled, cm. */
  get overflow(): number {
    const foot = this.rows.length * PITCH > this.window ? PITCH * 0.6 : 0;
    return Math.max(0, this.rows.length * PITCH + foot - this.window);
  }

  get scroll(): number {
    return this.scrolled;
  }

  set scroll(to: number) {
    const scroll = MathUtils.clamp(to, 0, this.overflow);
    if (scroll === this.scrolled) return;
    this.scrolled = scroll;
    this.stale = true;
  }

  /** Marks a line. */
  mark(entry: number | null): void {
    if (entry === this.marked) return;
    this.marked = entry;
    this.stale = true;
  }

  /** Where to scroll to, so that an entry is in view with its neighbours, and as little as possible moves. */
  reveal(entry: number, from: number): number {
    const first = this.rows.findIndex((row) => row.entry === entry);
    const last = this.rows.findLastIndex((row) => row.entry === entry);
    const least = (last + 2) * PITCH - this.window;
    const most = (first - 1) * PITCH;
    return MathUtils.clamp(Math.min(most, Math.max(least, from)), 0, this.overflow);
  }

  /** Numbers of the entries that are in view. */
  get inView(): number[] {
    const from = Math.floor(this.scrolled / PITCH);
    const to = Math.ceil((this.scrolled + this.window) / PITCH);
    return [...new Set(this.rows.slice(from, to).map(({ entry }) => entry))];
  }

  /** The middle of an entry's line, in this frame, and no further than the sheet goes. */
  lineOf(entry: number, out: Vector3): Vector3 {
    const row = this.rows.findIndex((each) => each.entry === entry);
    const down = MathUtils.clamp((row + 0.5) * PITCH - this.scrolled, 0, this.window);
    return out.set(0, this.size.height / 2 - HEAD * PITCH - down, 0);
  }

  /** What a ray in world space meets: the number of an entry, null beside them, or undefined beside the sheet. */
  pick(ray: Ray): { entry: number | null; distance: number } | undefined {
    const { width, height } = this.size;
    inverse.copy(this.matrixWorld).invert();
    const origin = at.copy(ray.origin).applyMatrix4(inverse);
    const to = ray.direction.clone().transformDirection(inverse);
    const distance = -origin.z / to.z;
    if (!(distance > 0) || to.z > 0) return undefined;
    const point = origin.addScaledVector(to, distance);
    if (Math.abs(point.x) > width / 2 || Math.abs(point.y) > height / 2) return undefined;
    const down = height / 2 - HEAD * PITCH - point.y;
    const row = down < 0 ? undefined : this.rows[Math.floor((down + this.scrolled) / PITCH)];
    return { entry: row?.entry ?? null, distance };
  }

  /** Writes the lines that have come into view. Returns true if anything looks different. */
  update(dt: number, renderer: WebGLRenderer): boolean {
    let changed = this.stale;
    this.marks.forEach((mark, i) => {
      const goal = i === this.marked ? 1 : 0;
      if (mark === goal) return;
      this.marks[i] =
        Math.abs(mark - goal) < 0.02 ? goal : mark + (goal - mark) * (1 - Math.exp(-dt * 24));
      changed = true;
    });
    if (changed) this.arrange();
    this.stale = false;
    if (!this.unwritten.size) return changed;
    const start = performance.now();
    for (const cell of this.unwritten) {
      this.unwritten.delete(cell);
      this.sheet.paint(renderer, cell, (ctx, area) => this.paint(ctx, area, cell));
      if (performance.now() - start > BUDGET) break;
    }
    this.sheet.flush(renderer);
    return true;
  }

  dispose(): void {
    this.sheet.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
    this.mesh.dispose();
    this.removeFromParent();
  }

  /** Puts a strip of paper on the sheet, of which `share` is left from `skip` on, both as parts of its height. */
  private lay(cell: number, top: number, height: number, z: number, skip = 0, share = 1): void {
    const { width } = this.size;
    const visible = height * share;
    matrix
      .makeScale(width, Math.max(1e-4, visible), 1)
      .setPosition(0, top - height * skip - visible / 2, z);
    this.mesh.setMatrixAt(cell, matrix);
    const cells = this.mesh.geometry.getAttribute('cell');
    this.sheet.rect(cell, cells.array as Float32Array, cell * 4);
    const [y, h] = [cells.getY(cell), cells.getW(cell)];
    cells.setY(cell, y + h * skip);
    cells.setW(cell, h * share);
    cells.needsUpdate = this.mesh.instanceMatrix.needsUpdate = true;
  }

  private arrange(): void {
    const head = this.size.height / 2 - HEAD * PITCH;
    const count = this.written.length;
    const first = Math.floor(this.scrolled / PITCH);
    for (let row = first; row < first + count; row++) {
      const slot = row % count;
      const cell = LINES + slot;
      const top = head - row * PITCH + this.scrolled;
      const skip = MathUtils.clamp((top - head) / PITCH, 0, 1);
      const share = MathUtils.clamp((top + this.size.height / 2) / PITCH, 0, 1) - skip;
      const line = this.rows[row];
      this.lay(cell, top, PITCH, 0.012, skip, line ? Math.max(0, share) : 0);
      if (!line) continue;
      const mark = this.marks[line.entry]!;
      this.mesh.setColorAt(cell, color.copy(PLAIN).lerp(MARKED, mark));
      if (this.written[slot] === row) continue;
      this.written[slot] = row;
      this.unwritten.add(cell);
    }
    this.mesh.instanceColor!.needsUpdate = true;
  }

  private paint(ctx: Context2D, { width, height }: Rect, cell: number): void {
    const u = this.resolution;
    const right = width - MARGIN.right * u;
    const left = MARGIN.left * u;
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, width, height);
    ctx.textBaseline = 'alphabetic';
    if (cell === BARE) return;
    if (cell < LINES) {
      const { title, label } = this.heading;
      ctx.translate(0, -(cell - 1) * height);
      const base = height * (HEAD - 0.62);
      ctx.fillStyle = DATES;
      ctx.textAlign = 'right';
      ctx.font = `500 ${LETTERS * u}px ${HAND}`;
      ctx.fillText(label, right, base);
      const room = right - left - (label ? ctx.measureText(label).width + u : 0);
      ctx.fillStyle = INK;
      ctx.textAlign = 'left';
      ctx.font = `700 ${TITLE * u}px ${HAND}`;
      const its = ctx.measureText(title).width;
      if (its > room) ctx.font = `700 ${Math.max(0.92, (TITLE * room) / its) * u}px ${HAND}`;
      ctx.fillText(title, left, base, room);
      ctx.fillStyle = RULES;
      ctx.fillRect(0, HEAD * height - 2.5, width, 2.5);
      return;
    }
    const row = this.rows[this.written[cell - LINES]!]!;
    const rule = Math.max(1, 0.045 * u);
    ctx.fillStyle = RULES;
    ctx.fillRect(0, height - rule, width, rule);
    const base = height * 0.74;
    ctx.font = `500 ${LETTERS * u}px ${HAND}`;
    ctx.fillStyle = this.entries[row.entry]!.blank ? FAINT : INK;
    ctx.fillText(row.text, left + row.indent * u, base);
    if (!row.date) return;
    ctx.fillStyle = DATES;
    ctx.textAlign = 'right';
    ctx.fillText(row.date, right, base);
  }
}
