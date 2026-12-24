import type { ShelfBook } from '@turner/core';
import { arrange, type ArrangeOptions, parseLibrary, syntheticLibrary } from '@turner/library';
import type { Quality } from '@turner/scene';
import type { Vector3 } from 'three';
import sample from '../../../books/library.json';
import { type Mood, ShelfStage } from '../src/index.ts';

/** Try ?count=2000&display=mixed&mood=evening, or ?setting=plain&quality=low. */
const query = new URLSearchParams(location.search);
const form = document.querySelector('form')!;
const caption = document.querySelector<HTMLElement>('#caption')!;
const fields = form.elements as unknown as Record<string, HTMLSelectElement>;
fields.count!.value = '66';
for (const [name, value] of query) if (fields[name]) fields[name].value = value;

const known = parseLibrary(sample).books;

/** Days of a notebook: pages of a few words each, some with a picture made up on the spot. */
function notes(count: number): ShelfBook[] {
  const topics = ['Weekly review', 'Garden', 'Reading notes', 'Workshop', 'Recipes', 'Ideas'];
  const emoji = ['🌿', '📎', '🍲', '🧭', '🪴', '💡'];
  return Array.from({ length: count }, (_, i) => {
    const topic = topics[i % topics.length]!;
    const day = new Date(Date.UTC(2024, 0, 3 + i * 3)).toISOString().slice(0, 10);
    return {
      id: `note-${i}`,
      title: i % 6 === 5 ? `${topic} no. ${i}` : topic,
      author: '',
      date: day,
      category: topic,
      wordCount: 90 + ((i * 7919) % 9000),
      ...(i % 3 === 0 && { icon: { emoji: emoji[i % emoji.length]! } }),
      ...(i % 4 === 1 && { coverUrl: picture(i) }),
    };
  });
}

/** A landscape of three hills. */
function picture(seed: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 600;
  const ctx = canvas.getContext('2d')!;
  const hue = (seed * 67) % 360;
  ctx.fillStyle = `hsl(${hue + 200} 35% 84%)`;
  ctx.fillRect(0, 0, 1200, 600);
  ctx.fillStyle = `hsl(${hue + 170} 70% 72%)`;
  ctx.beginPath();
  ctx.arc(200 + ((seed * 97) % 800), 150, 60, 0, 7);
  ctx.fill();
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = `hsl(${hue + i * 14} ${30 + i * 8}% ${62 - i * 17}%)`;
    ctx.beginPath();
    ctx.moveTo(0, 330 + i * 90);
    const peak = 300 + ((seed * 131 + i * 270) % 600);
    ctx.quadraticCurveTo(peak, 120 + i * 130, 1200, 380 + i * 70);
    ctx.lineTo(1200, 600);
    ctx.lineTo(0, 600);
    ctx.fill();
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** The sample collection first, then invented books to make up the number. */
function collection(): ShelfBook[] {
  if (fields.count!.value === 'notes') return notes(120);
  const count = Number(fields.count!.value);
  return [...known, ...syntheticLibrary(Math.max(0, count - known.length))].slice(0, count);
}

function options(): ArrangeOptions {
  return {
    display: fields.display!.value as NonNullable<ArrangeOptions['display']>,
    sort: fields.sort!.value as NonNullable<ArrangeOptions['sort']>,
    group: fields.group!.value as NonNullable<ArrangeOptions['group']>,
  };
}

let anchor: Vector3 | null = null;
let books = collection();
let stage = open();

function open(): ShelfStage {
  const stage = new ShelfStage({
    canvas: document.querySelector('canvas')!,
    books,
    arrangement: arrange(books, options()),
    mood: fields.mood!.value as Mood,
    setting: fields.setting!.value as 'room' | 'plain',
    quality: (query.get('quality') as Quality | null) ?? 'medium',
    adaptive: !query.has('fixed'),
  });
  Object.assign(window, { stage });
  stage.shelf.addEventListener('hover', ({ book, anchor: at }) => {
    caption.style.opacity = book ? '1' : '0';
    anchor = book ? at.clone() : null;
    if (book) caption.textContent = book.author ? `${book.title}, ${book.author}` : book.title;
  });
  let last = performance.now();
  if (!query.has('manual')) {
    stage.renderer.setAnimationLoop((now: number) => {
      stage.render(Math.max(0, (now - last) / 1000));
      last = now;
      if (!anchor) return;
      const { x, y } = anchor.clone().project(stage.camera);
      const left = ((x + 1) / 2) * innerWidth;
      caption.style.transform = `translate(${left}px, ${((1 - y) / 2) * innerHeight}px) translate(-50%, -100%)`;
    });
  }
  return stage;
}

/** A setting is chosen when a stage is made, and a canvas keeps its context, so both are replaced. */
function reopen(): void {
  const { renderer } = stage;
  const canvas = renderer.domElement;
  renderer.setAnimationLoop(null);
  stage.dispose();
  renderer.forceContextLoss();
  canvas.replaceWith(canvas.cloneNode());
  stage = open();
}

form.addEventListener('change', (event) => {
  const { name } = event.target as HTMLSelectElement;
  if (name === 'mood') {
    stage.shelf.setMood(fields.mood!.value as Mood);
  } else if (name === 'setting') {
    reopen();
  } else {
    books = collection();
    stage.shelf.setArrangement(arrange(books, options()), books);
    if (name === 'count') stage.browser.home();
  }
  document.querySelector('canvas')!.focus();
});

window.addEventListener('resize', () => stage.resize());

await stage.ready;
document.body.dataset.ready = '';
