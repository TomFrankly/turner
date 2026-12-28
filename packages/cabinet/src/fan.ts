import { FORMAT } from './layout.ts';

/** Where a notebook hangs before the reader: its middle, in a plane that faces the camera, cm. */
export interface FanPlace {
  x: number;
  /** Above the foot of the fan. */
  y: number;
  /** Toward the reader. */
  z: number;
  /** Counterclockwise, radians. */
  roll: number;
}

export interface Fan {
  columns: number;
  rows: number;
  places: FanPlace[];
  width: number;
  height: number;
}

/** What shows of a notebook behind the row before it: all but its foot, as some have their title below the middle. */
const STEP = 16.6;
const COLUMN = FORMAT.width + 1.6;
/** Rows stand one before the other. */
const LAYER = 1.6;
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
      FORMAT.height + (rows - 1) * STEP + AIR.above * 2,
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
      y: FORMAT.height / 2 + (rows - 1 - row) * STEP - 0.16 * across * across,
      z: row * LAYER + 0.1 * (i % columns),
      roll: -0.014 * across + 0.012 * wobble(i),
    };
  });
  return {
    columns,
    rows,
    places,
    width: columns * COLUMN + AIR.beside,
    height: FORMAT.height + (rows - 1) * STEP + AIR.above * 2,
  };
}

/** Between -1 and 1, different for neighbours. */
const wobble = (i: number): number => 2 * ((i * 0.6180339887 + 0.31) % 1) - 1;
