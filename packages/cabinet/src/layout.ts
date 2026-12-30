/**
 * Dimensions of the cabinets and what goes into them, cm. A cabinet's frame has its origin on the floor at the middle
 * of its back, +x to the right, +y up and +z out into the room.
 */
export const CABINET = {
  width: 35.6,
  depth: 64,
  plinth: 7,
  /** From one drawer to the next. */
  pitch: 33,
  /** Thickness of the sides, and of the top with its overhang. */
  side: 2.2,
  top: 3,
  overhang: 1.4,
} as const;

/** The face of a drawer, which stands before the frame of the cabinet. */
export const FACE = { width: 32.2, height: 31.2, thickness: 2 } as const;

/** Inside of a drawer. `length` is from the inside of its face to its back. */
export const TRAY = { width: 26.2, length: 57, side: 1.3, height: 17, floor: 1.6 } as const;

/** How far a drawer rolls out. */
export const TRAVEL = 55;

/**
 * A folder: height of its back without the tab, and of its front. It is made for notebooks: one of `FORMAT` lies upright
 * on either half when it is open, beside the crease or above it, with a finger's breadth of card around it.
 */
export const FOLDER = { width: 24.4, back: 23.6, front: 18.8, tab: 2.7, tabWidth: 7.2 } as const;

/** Places along the edge of a folder at which its tab may be cut: two of them left of notebooks that stand `BESIDE`. */
export const CUTS = [-6.2, -0.7, 5.8] as const;

/** Notes are A5. */
export const FORMAT = { width: 14.8, height: 21 } as const;

export const heightOf = (rows: number): number =>
  CABINET.plinth + rows * CABINET.pitch + CABINET.top;

/** Height of the foot of a drawer's face above the floor. */
export const faceFoot = (row: number): number =>
  CABINET.plinth + row * CABINET.pitch + (CABINET.pitch - FACE.height) / 2;

export interface Slot {
  cabinet: number;
  /** 0 is the lowest. */
  row: number;
  /** Middle of the cabinet along the wall. */
  x: number;
}

export interface CabinetPlan {
  cabinets: number;
  rows: number;
  /** For each drawer that is wanted, in order, down one cabinet after the other. */
  slots: Slot[];
  /** Drawers that nobody has a use for yet. */
  blanks: Slot[];
  width: number;
  height: number;
}

/** Cabinets of this many drawers are made. */
const LOWEST = 2;
const HIGHEST = 5;
/** Air left around the cabinets in a view of all of them. */
export const MARGIN = { above: 1.14, beside: 1.1 } as const;
/** CSS pixels for a centimetre at which the cards on drawers can be read. */
const READABLE = 4.1;

export interface Viewport {
  width: number;
  height: number;
}

/** Height of view at which cards can still be read, cm. */
export const legible = ({ height }: Viewport): number => Math.max(height / READABLE, 60);

/**
 * Chooses how many drawers high the cabinets are, so that as much as possible can be read at once in a picture of the
 * given size and few drawers are left blank.
 *
 * @param spare how many are to be left blank at the least
 */
export function planCabinets(count: number, viewport: Viewport, spare = 0): CabinetPlan {
  const wanted = Math.max(1, count + spare);
  const aspect = viewport.width / viewport.height;
  let best = { rows: LOWEST, cost: Infinity };
  for (let rows = LOWEST; rows <= HIGHEST; rows++) {
    const cabinets = Math.ceil(wanted / rows);
    const tall = heightOf(rows) * MARGIN.above;
    const across = cabinets * CABINET.width * MARGIN.beside;
    const extent = Math.max(tall, Math.min(across / aspect, Math.max(tall, legible(viewport))));
    const hidden = Math.max(0, 1 - (extent * aspect) / across);
    const blank = 1 - wanted / (cabinets * rows);
    // Where cards are too small to read, or are out of the picture, it does not help that there are many.
    const small = Math.max(1, extent / legible(viewport));
    const cost = extent * small ** 2 * (1 + 0.35 * blank + 0.5 * hidden);
    if (cost < best.cost) best = { rows, cost };
  }
  const { rows } = best;
  const cabinets = Math.ceil(wanted / rows);
  const all = Array.from({ length: cabinets * rows }, (_, i): Slot => {
    const cabinet = Math.floor(i / rows);
    return {
      cabinet,
      row: rows - 1 - (i % rows),
      x: (cabinet - (cabinets - 1) / 2) * CABINET.width,
    };
  });
  return {
    cabinets,
    rows,
    slots: all.slice(0, count),
    blanks: all.slice(count),
    width: cabinets * CABINET.width,
    height: heightOf(rows),
  };
}
