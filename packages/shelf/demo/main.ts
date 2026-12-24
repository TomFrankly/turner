import type { ShelfBook } from '@turner/core';
import { arrange, type ArrangeOptions, parseLibrary, syntheticLibrary } from '@turner/library';
import type { Quality } from '@turner/scene';
import { Vector3 } from 'three';
import sample from '../../../books/library.json';
import { type Mood, ShelfStage } from '../src/index.ts';

/** Try ?count=2000&display=mixed&mood=evening, or ?setting=plain&quality=low. */
const query = new URLSearchParams(location.search);
const form = document.querySelector('form')!;
const caption = document.querySelector<HTMLElement>('#caption')!;
const canvas = document.querySelector('canvas')!;
const fields = form.elements as unknown as Record<string, HTMLSelectElement>;
fields.count!.value = '66';
for (const [name, value] of query) if (fields[name]) fields[name].value = value;

const known = parseLibrary(sample).books;

/** The sample collection first, then invented books to make up the number. */
function collection(): ShelfBook[] {
  const count = Number(fields.count!.value);
  return [...known, ...syntheticLibrary(Math.max(0, count - known.length))].slice(0, count);
}

function options(): ArrangeOptions {
  return {
    display: fields.display!.value as NonNullable<ArrangeOptions['display']>,
    sort: fields.sort!.value as NonNullable<ArrangeOptions['sort']>,
  };
}

let books = collection();
const stage = new ShelfStage({
  canvas,
  books,
  arrangement: arrange(books, options()),
  mood: fields.mood!.value as Mood,
  setting: fields.setting!.value as 'room' | 'plain',
  quality: (query.get('quality') as Quality | null) ?? 'medium',
  adaptive: !query.has('fixed'),
});
const { shelf, browser, camera } = stage;
Object.assign(window, { stage });

form.addEventListener('change', (event) => {
  const { name } = event.target as HTMLSelectElement;
  if (name === 'mood') {
    shelf.setMood(fields.mood!.value as Mood);
  } else if (name === 'setting') {
    location.search = new URLSearchParams(new FormData(form) as never).toString();
  } else {
    books = collection();
    shelf.setArrangement(arrange(books, options()), books);
    if (name === 'count') browser.home();
  }
  canvas.focus();
});

let anchor: Vector3 | null = null;
shelf.addEventListener('hover', ({ book, anchor: at }) => {
  caption.style.opacity = book ? '1' : '0';
  anchor = book ? at.clone() : null;
  if (book) caption.textContent = book.author ? `${book.title}, ${book.author}` : book.title;
});

window.addEventListener('resize', () => stage.resize());

let last = performance.now();
if (!query.has('manual')) {
  stage.renderer.setAnimationLoop((now: number) => {
    stage.render(Math.max(0, (now - last) / 1000));
    last = now;
    if (!anchor) return;
    const { x, y } = anchor.clone().project(camera);
    const left = ((x + 1) / 2) * innerWidth;
    caption.style.transform = `translate(${left}px, ${((1 - y) / 2) * innerHeight}px) translate(-50%, -100%)`;
  });
}
await stage.ready;
document.body.dataset.ready = '';
