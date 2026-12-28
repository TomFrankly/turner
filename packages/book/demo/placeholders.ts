import type { BookDimensions, CoverArt, PageRasterizer, ShelfBook } from '@turner/core';
import { designNotebook, loadFonts, NOTEBOOK_FONTS, paintNotebook } from '@turner/cover';
import type { NotebookArt } from '../src/index.ts';

const LOREM =
  `Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt
ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris
nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit
esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in
culpa qui officia deserunt mollit anim id est laborum.`.split(/\s+/);

function canvas(width: number, height: number) {
  const element = document.createElement('canvas');
  element.width = Math.round(width);
  element.height = Math.round(height);
  return { element, context: element.getContext('2d')! };
}

/** Pages of filler text with folios and running heads, enough to judge legibility and mirroring. */
export function placeholderPages(pageCount: number, aspect: number): PageRasterizer {
  return {
    pageCount,
    aspect,
    async rasterize(page, width) {
      const { element, context: c } = canvas(width, width * aspect);
      const unit = width / 100;
      c.fillStyle = '#f3ead9';
      c.fillRect(0, 0, element.width, element.height);
      c.fillStyle = '#241d18';
      const recto = page % 2 === 0;
      const left = (recto ? 13 : 11) * unit;
      const right = width - (recto ? 11 : 13) * unit;
      c.font = `${2.6 * unit}px Georgia, serif`;
      c.textAlign = 'center';
      c.fillText(recto ? 'PLACEHOLDER' : 'AN AUTHOR', width / 2, 10 * unit);
      c.textAlign = recto ? 'right' : 'left';
      c.fillText(String(page + 1), recto ? right : left, 10 * unit);
      c.textAlign = 'left';
      c.font = `${3.3 * unit}px Georgia, serif`;
      let word = page * 7;
      for (let y = 17 * unit; y < element.height - 12 * unit; y += 4.7 * unit) {
        const line: string[] = [];
        let used = 0;
        for (;;) {
          const next = LOREM[word % LOREM.length]!;
          const size = c.measureText(next).width;
          if (used + size + line.length * unit > right - left) break;
          line.push(next);
          used += size;
          word++;
        }
        const gap = (right - left - used) / (line.length - 1);
        let x = left;
        for (const text of line) {
          c.fillText(text, x, y);
          x += c.measureText(text).width + gap;
        }
      }
      return element;
    },
  };
}

/** Flat colours and lettering in place of jacket artwork. */
export function placeholderCover(): CoverArt {
  const panel = (
    width: number,
    draw: (c: CanvasRenderingContext2D, w: number, h: number) => void,
  ) => {
    const { element, context } = canvas(width, 1536);
    const gradient = context.createLinearGradient(0, 0, 0, 1536);
    gradient.addColorStop(0, '#24443f');
    gradient.addColorStop(1, '#132724');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, 1536);
    context.fillStyle = '#e6d3a3';
    context.strokeStyle = '#e6d3a3';
    context.textAlign = 'center';
    draw(context, width, 1536);
    return element;
  };
  return {
    front: panel(1016, (c, w, h) => {
      c.lineWidth = 5;
      c.strokeRect(60, 60, w - 120, h - 120);
      c.font = '120px Georgia, serif';
      c.fillText('Placeholder', w / 2, h * 0.32);
      c.font = 'italic 64px Georgia, serif';
      c.fillText('A Novel', w / 2, h * 0.4);
      c.beginPath();
      c.arc(w / 2, h * 0.58, 150, 0, Math.PI * 2);
      c.stroke();
      c.font = '64px Georgia, serif';
      c.fillText('AN AUTHOR', w / 2, h * 0.86);
    }),
    back: panel(1016, (c, w, h) => {
      c.font = 'italic 52px Georgia, serif';
      c.fillText('“Back panel, right way up.”', w / 2, h * 0.3);
    }),
    spine: panel(224, (c, w, h) => {
      c.translate(w / 2, h * 0.42);
      c.rotate(Math.PI / 2);
      c.font = '92px Georgia, serif';
      c.fillText('Placeholder', 0, 30);
    }),
    clothColor: '#4a2420',
    endpaperColor: '#c9b48c',
  };
}

const NOTES: readonly (Partial<ShelfBook> & { title: string })[] = [
  { title: 'Meeting notes: Harbour festival', date: '2024-05-14', icon: { emoji: '⛵' } },
  { title: 'What the bees were doing in April', date: '2024-04-28', icon: { emoji: '🐝' } },
  { title: 'Sourdough', category: 'Recipes', date: '2023-11-02', icon: { emoji: '🍞' } },
  { title: 'Reading list for the long winter', date: '2023-12-01' },
];

/** The cover of a notebook with an invented note in it. */
export async function placeholderNotebook(
  dimensions: BookDimensions,
  index: number,
): Promise<NotebookArt> {
  await loadFonts(NOTEBOOK_FONTS);
  const note = { id: `note ${index}`, author: '', ...NOTES[index % NOTES.length]! };
  const design = designNotebook(note);
  const width = 1024;
  const height = Math.round(
    (width * (dimensions.pageHeight + 2 * dimensions.boardSquare)) /
      (dimensions.pageWidth + dimensions.boardSquare),
  );
  const { element, context } = canvas(width, height);
  paintNotebook(context, { x: 0, y: 0, width, height }, design, dimensions);
  return { front: element, plastic: design.plastic, inside: design.inside, coil: design.coil };
}
