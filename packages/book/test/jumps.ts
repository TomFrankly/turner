import type { BookJump, BookObject, PageContact } from '../src/book-object.ts';
import { leavesIn } from '../src/leaf-ledger.ts';
import { Rig } from './feel.ts';

/** A surface in leaf order: points on a grid, and unit normals on the recto side. */
interface Surface {
  name: string;
  columns: number;
  rows: number;
  points: Float32Array;
  normals: Float32Array;
}

export interface Record {
  time: number;
  /** Deepest that one surface is found on the wrong side of its neighbour, cm. */
  crossing: number;
  where: string;
  /** Of the fore-edge of each block, cm/s, by its last leaf. */
  speeds: Map<number, number>;
  /** Leaves accounted for on both stacks and in the air. */
  leaves: number;
  /** Thickness of the blocks over that of their leaves, midway along the page. */
  thickness: number[];
}

export interface Play {
  records: Record[];
  events: { time: number; jump: BookJump }[];
  contacts: { time: number; contact: PageContact }[];
  book: BookObject;
}

function surfaces(book: BookObject): Surface[] {
  const found: Surface[] = [];
  const stack = (side: 'left' | 'right'): Surface => {
    const { profile } = side === 'left' ? book.leftBlock : book.rightBlock;
    const { columns, top, x, y, nx, ny } = profile;
    const points = new Float32Array(columns * 3 * 3);
    const normals = new Float32Array(columns * 3 * 3);
    const recto = side === 'left' ? -1 : 1;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < columns; c++) {
        const o = (r * columns + c) * 3;
        points.set([x[top + c]!, y[top + c]!, (r - 1) * 10.5], o);
        normals.set([nx[top + c]! * recto, ny[top + c]! * recto, 0], o);
      }
    }
    return { name: side, columns, rows: 3, points, normals };
  };
  if (book.leftBlock.profile.thickness > 0) found.push(stack('left'));
  for (const flight of book.model.ledger.flights) {
    const block = book['blocks'].find((b) => b.flight === flight);
    const leaf = book['leaves'].find((l) => l.flight === flight);
    const sheets = block ? block.faces : leaf ? [leaf.sheet] : [];
    for (const sheet of sheets) {
      found.push({
        name: `${block ? 'block' : 'leaf'} ${flight.first}`,
        columns: sheet.columns,
        rows: sheet.rows,
        points: sheet.positions,
        normals: sheet.normals,
      });
    }
  }
  if (book.rightBlock.profile.thickness > 0) found.push(stack('right'));
  return found;
}

/** How far points of `a`, which belongs on the recto side of `b`, are behind it, cm. */
function depth(a: Surface, b: Surface): number {
  let deepest = 0;
  for (let i = 0; i < a.columns * a.rows; i++) {
    if ((i % a.columns) / (a.columns - 1) < 0.35) continue;
    const [x, y, z] = [a.points[i * 3]!, a.points[i * 3 + 1]!, a.points[i * 3 + 2]!];
    let best = Infinity;
    let nearest = 0;
    for (let k = 0; k < b.columns * b.rows; k++) {
      // Distance across the spine decides; stacks are given with three rows only.
      const d =
        (b.points[k * 3]! - x) ** 2 +
        (b.points[k * 3 + 1]! - y) ** 2 +
        0.01 * (b.points[k * 3 + 2]! - z) ** 2;
      if (d < best) {
        best = d;
        nearest = k;
      }
    }
    // Beyond the edge of the other surface there is nothing to cross, and at the spine all leaves meet.
    const across = (nearest % b.columns) / (b.columns - 1);
    if (across === 1 || across < 0.35) continue;
    const height =
      (x - b.points[nearest * 3]!) * b.normals[nearest * 3]! +
      (y - b.points[nearest * 3 + 1]!) * b.normals[nearest * 3 + 1]!;
    deepest = Math.max(deepest, -height);
  }
  return deepest;
}

/** Runs a book lying open at `spread`; `act` is called before every frame, for `acting` seconds at least. */
export function play(
  spread: number,
  duration: number,
  act: (book: BookObject, time: number, frame: number) => void,
  acting = 0,
  display = 60,
  notebook?: number,
): Play {
  const { book } = new Rig({
    display,
    mouse: 125,
    leavesTurned: spread,
    ...(notebook && { notebook }),
  });
  const result: Play = { records: [], events: [], contacts: [], book };
  let time = 0;
  book.addEventListener('jump', ({ jump }) => result.events.push({ time, jump: { ...jump } }));
  book.addEventListener('contact', ({ contact }) =>
    result.contacts.push({ time, contact: { ...contact } }),
  );
  let settled = 0;
  for (let frame = 0; time < duration && (settled < 5 || time < acting); frame++) {
    act(book, time, frame);
    book.update(1 / display);
    time += 1 / display;
    settled = book.state.settled && frame > 5 ? settled + 1 : 0;
    const { leafCount, leafThickness } = book.dimensions;
    const all = surfaces(book);
    let crossing = 0;
    let where = '';
    for (let i = 0; i + 1 < all.length; i++) {
      for (const [a, b, sign] of [
        [all[i]!, all[i + 1]!, 1],
        [all[i + 1]!, all[i]!, -1],
      ] as const) {
        const other = sign === 1 ? b : { ...b, normals: b.normals.map((n) => -n) };
        const d = depth(a, other);
        if (d > crossing) {
          crossing = d;
          where = `${a.name} in ${b.name}`;
        }
      }
    }
    const blocks = book['blocks'].filter((block) => block.flight);
    const thickness = blocks.map((block) => {
      const [recto, verso] = block.faces;
      const o = ((recto.rows >> 1) * recto.columns + (recto.columns >> 1)) * 3;
      const at = (sheet: typeof recto, k: number) => sheet.positions[o + k]!;
      const across =
        (at(recto, 0) - at(verso, 0)) * recto.normals[o]! +
        (at(recto, 1) - at(verso, 1)) * recto.normals[o + 1]!;
      return across / (leavesIn(block.flight!) * leafThickness);
    });
    let leaves = 0;
    for (const { profile } of [book.leftBlock, book.rightBlock])
      leaves += profile.thickness / leafThickness;
    for (const block of blocks) leaves += leavesIn(block.flight!);
    result.records.push({
      time,
      crossing,
      where,
      speeds: new Map(blocks.map((b) => [b.flight!.last, b.edgeVelocity.length()])),
      leaves: leaves / leafCount,
      thickness,
    });
  }
  return result;
}
