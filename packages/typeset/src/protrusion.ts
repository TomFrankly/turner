/**
 * How far characters hang into the margin, as a fraction of their advance width, so that the edge
 * of the column looks straight. Amounts follow the pdfTeX/microtype settings for Garamond
 * (R. Schlicht, "The microtype package"), eased slightly for the wide sidebearings of this face.
 */
const LEFT: Record<string, number> = {
  '“': 0.42,
  '‘': 0.5,
  '”': 0.4,
  '’': 0.5,
  '"': 0.4,
  "'": 0.5,
  '—': 0.1,
  '–': 0.15,
  '(': 0.05,
  '[': 0.05,
  A: 0.04,
  J: 0.05,
  T: 0.05,
  V: 0.05,
  W: 0.04,
  X: 0.04,
  Y: 0.05,
  v: 0.03,
  w: 0.03,
  y: 0.03,
};

const RIGHT: Record<string, number> = {
  '-': 0.6,
  '‐': 0.6,
  '\u00ad': 0.6,
  '–': 0.2,
  '—': 0.14,
  '.': 0.6,
  ',': 0.55,
  ':': 0.3,
  ';': 0.3,
  '!': 0.15,
  '?': 0.12,
  '…': 0.1,
  '’': 0.5,
  '”': 0.42,
  '‘': 0.4,
  '“': 0.4,
  '"': 0.4,
  "'": 0.5,
  ')': 0.05,
  ']': 0.05,
  A: 0.04,
  F: 0.05,
  K: 0.04,
  L: 0.04,
  T: 0.05,
  V: 0.05,
  W: 0.04,
  X: 0.04,
  Y: 0.05,
  k: 0.04,
  r: 0.05,
  t: 0.04,
  v: 0.03,
  w: 0.03,
  x: 0.04,
  y: 0.04,
};

export const leftProtrusion = (char: string): number => LEFT[char] ?? 0;
export const rightProtrusion = (char: string): number => RIGHT[char] ?? 0;
