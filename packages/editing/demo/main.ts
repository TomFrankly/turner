import type { BookEdit, InlineStyle, TextKind } from '@turner/core';
import { designNotebook, notebookDimensions, paintNotebook } from '@turner/cover';
import { bookDimensions, ReadingSession, type ReadingText } from '@turner/reading';
import { PerspectiveCamera, WebGLRenderer } from 'three';
import { Writer } from '../src/index.ts';
import { notebook } from './text.ts';

/** Try ?paragraphs=0 for an empty notebook, ?rows=30 for a long table and long code, or ?page=1024 for smaller pictures of the pages. */
const query = new URLSearchParams(location.search);
const canvas = document.querySelector('canvas')!;
const button = document.querySelector<HTMLButtonElement>('#write')!;
const renderer = new WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setClearColor('#3b3530');
renderer.setSize(innerWidth, innerHeight, false);

const rows = query.get('rows');
const book = notebook(
  Number(query.get('paragraphs') ?? 6),
  rows === null ? undefined : Number(rows),
);
const text: ReadingText = {
  id: 'demo-notebook',
  title: book.meta.title,
  author: '',
  book,
  writable: true,
  binding: (leafCount) => notebookDimensions(leafCount ?? 24),
};
const title = { id: text.id, title: text.title, author: '', color: '#3f6d63' };
const cover = () => {
  const design = designNotebook(title);
  const dimensions = bookDimensions(text);
  const front = document.createElement('canvas');
  front.width = 700;
  front.height = Math.round(
    (700 * (dimensions.pageHeight + 2 * dimensions.boardSquare)) /
      (dimensions.pageWidth + dimensions.boardSquare),
  );
  const area = { x: 0, y: 0, width: front.width, height: front.height };
  paintNotebook(front.getContext('2d')!, area, design, dimensions);
  return { ...design, front };
};
const pictures = Number(query.get('page') ?? 1792);
const session = new ReadingSession({
  text,
  cover: cover(),
  coverFor: async () => cover(),
  host: { renderer, camera: new PerspectiveCamera(30, 1, 1, 1000), element: canvas },
  stage: 'air',
  open: true,
  textures: { fineWidth: pictures },
});

const edits: BookEdit[] = [];
const saver = { save: (more: readonly BookEdit[]) => void edits.push(...more), flush: () => {} };
let writer: Writer | null = null;
let present = book;

function show(): void {
  button.setAttribute('aria-pressed', String(writer !== null));
  for (const other of document.querySelectorAll<HTMLButtonElement>('[data-style], [data-kind]')) {
    const { style, kind } = other.dataset;
    other.disabled = !writer;
    const on = style ? writer?.styles.includes(style as InlineStyle) : writer?.kind === kind;
    other.setAttribute('aria-pressed', String(on ?? false));
  }
}

async function stop(): Promise<void> {
  const closing = writer;
  writer = null;
  show();
  if (!closing) return;
  present = closing.book;
  await closing.close();
}

button.addEventListener('click', () => {
  if (writer) return void stop();
  const notes = () => [
    { id: 'seeds', title: 'Seed order', icon: { emoji: '\u{1F331}' } },
    { id: 'orchard', title: 'The orchard' },
    { id: 'tools', title: 'Tools to mend' },
  ];
  writer = new Writer(session, present, { saver, notes, onExit: () => void stop() });
  writer.addEventListener('change', show);
  writer.begin();
  show();
});
document.querySelector('nav')!.addEventListener('pointerdown', (event) => {
  // The field keeps the focus, and phones their keyboard.
  if (writer) event.preventDefault();
});
document.querySelector('nav')!.addEventListener('click', ({ target }) => {
  const { style, kind } = (target as Element).closest('button')?.dataset ?? {};
  if (style) writer?.toggleStyle(style as InlineStyle);
  if (kind) writer?.toggleKind(kind as TextKind);
});
window.addEventListener('keydown', ({ key }) => {
  if (key === 'ArrowRight') session.advance(1);
  if (key === 'ArrowLeft') session.advance(-1);
});
window.addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight, false);
  session.resize();
});

let last = performance.now();
renderer.setAnimationLoop((now: number) => {
  const presentable = session.step(Math.min(0.1, (now - last) / 1000));
  last = now;
  if (!presentable || session.still) return;
  if (session.needsHost) renderer.clear();
  session.render();
});
show();
Object.assign(window, {
  demo: {
    session,
    edits,
    get writer() {
      return writer;
    },
  },
});
