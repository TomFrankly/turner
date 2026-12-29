const SVG = 'http://www.w3.org/2000/svg';

/**
 * Drawn on a grid of 20 with strokes of one weight, for the glyphs of fonts for these differ between devices.
 * What is too small for that weight comes second, in a finer one that looks the same.
 */
const DRAWINGS = {
  bullet: ['M8 5h9.5M8 10h9.5M8 15h9.5M3.5 5h.01M3.5 10h.01M3.5 15h.01'],
  number: [
    'M9 5h8.5M9 10h8.5M9 15h8.5',
    'M2.4 3.7 4.2 2.5v6M2.2 13c.2-2 3.6-1.9 3.5.2-.1 1.5-2.9 2.4-3.5 4.3h3.7',
  ],
  todo: [
    'M5.5 3h9A2.5 2.5 0 0 1 17 5.5v9a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 3 14.5v-9A2.5 2.5 0 0 1 5.5 3ZM6.8 10.3l2.2 2.2 4.3-4.8',
  ],
  undo: ['M7 3.5 3 7.5l4 4M3 7.5h9.2a4.4 4.4 0 0 1 0 8.8H8.5'],
  redo: ['M13 3.5l4 4-4 4M17 7.5H7.8a4.4 4.4 0 0 0 0 8.8h3.7'],
};

export type IconName = keyof typeof DRAWINGS;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of DRAWINGS[name]) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
