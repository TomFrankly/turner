import { LARGEST } from './notes.ts';

/** Where a notebook hangs before the reader: its middle, in a plane that faces the camera, cm. */
export interface FanPlace {
  x: number;
  /** Above the foot of the fan. */
  y: number;
  /** Toward the reader. */
  z: number;
  /** Counterclockwise, radians. */
  roll: number;
  /** How far it is drawn up when it is pointed at, until its whole front shows above the row before it. */
  lift: number;
  /** How much nearer it comes meanwhile. Only the first row may: another would land in the row before it. */
  nearer: number;
}

export interface Fan {
  columns: number;
  rows: number;
  places: FanPlace[];
  width: number;
  height: number;
  /** Places in the order in which they are filled: the first row first, and each from its ends. */
  order: number[];
}

/** What shows of a notebook behind the row before it: all but its foot, as some have their title below the middle. */
const STEP = 16.6;
/** Notebooks of a row do not touch, not even when one is drawn up and leans differently from the next. */
const COLUMN = LARGEST.width + 0.75;
/** Rows stand one before the other, with air between the coils. */
export const LAYER = LARGEST.thickness + 0.5;
/** What shows of the row behind below a notebook that is drawn up, and how far one goes up that nothing covers. */
const GAP = 0.7;
const FREE = 1;
const NEARER = 1.6;
/** Air around the fan. */
const AIR = { beside: 4, above: 3 };

/**
 * Lays notebooks out in rows that overlap, like a hand of patience, with as many columns as let them be seen
 * largest in a picture of the given shape. They are read from the top left.
 */
export function fanOut(count: number, aspect: number): Fan {
  let best = { columns: 1, cost: Infinity };
  for (let columns = 1; columns <= Math.min(count, 12); columns++) {
    const rows = Math.ceil(count / columns);
    const extent = Math.max(
      LARGEST.height + (rows - 1) * STEP + AIR.above * 2,
      (columns * COLUMN + AIR.beside) / aspect,
    );
    // A cover that is seen whole is worth a little size.
    const cost = extent * (1 + 0.02 * (rows - 1));
    if (cost < best.cost) best = { columns, cost };
  }
  const { columns } = best;
  const rows = Math.ceil(count / columns);
  const places = Array.from({ length: count }, (_, i): FanPlace => {
    const row = Math.floor(i / columns);
    const inRow = Math.min(columns, count - row * columns);
    const across = (i % columns) - (inRow - 1) / 2;
    return {
      x: across * COLUMN,
      y: LARGEST.height / 2 + (rows - 1 - row) * STEP - 0.16 * across * across,
      z: row * LAYER,
      roll: -0.014 * across + 0.006 * wobble(i),
      lift: FREE,
      nearer: row === rows - 1 ? NEARER : 0,
    };
  });
  for (const place of places) {
    const [across, up] = halves(place);
    for (const other of places) {
      if (other.z <= place.z) continue;
      const [itsAcross, itsUp] = halves(other);
      if (Math.abs(other.x - place.x) < across + itsAcross)
        place.lift = Math.max(place.lift, other.y + itsUp - (place.y - up) + GAP);
    }
  }
  const order = Array.from({ length: rows }, (_, i) => {
    const first = (rows - 1 - i) * columns;
    const last = Math.min(count, first + columns) - 1;
    return Array.from({ length: last - first + 1 }, (_, j) =>
      j % 2 ? first + (j - 1) / 2 : last - j / 2,
    );
  }).flat();
  return {
    order,
    columns,
    rows,
    places,
    width: columns * COLUMN + AIR.beside,
    height: LARGEST.height + (rows - 1) * STEP + AIR.above * 2,
  };
}

/** Half of what a notebook takes up to the side and upward as it leans. */
function halves({ roll }: FanPlace): [number, number] {
  const [cos, sin] = [Math.cos(roll) / 2, Math.abs(Math.sin(roll)) / 2];
  const { width, height } = LARGEST;
  return [width * cos + height * sin, height * cos + width * sin];
}

/** Between -1 and 1, different for neighbours. */
const wobble = (i: number): number => 2 * ((i * 0.6180339887 + 0.31) % 1) - 1;
