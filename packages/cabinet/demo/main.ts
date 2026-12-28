import { file } from '@turner/library';
import type { Quality } from '@turner/scene';
import { type CabinetSceneOptions, CabinetStage } from '../src/index.ts';
import { invent } from './notes.ts';

/** Try ?tags=12&notes=2000&mood=evening, or ?setting=plain&quality=low. */
const query = new URLSearchParams(location.search);
const form = document.querySelector('form')!;
const caption = document.querySelector<HTMLElement>('#caption')!;
const fields = form.elements as unknown as Record<string, HTMLSelectElement>;
fields.tags!.value = '8';
fields.notes!.value = '240';
for (const [name, value] of query) if (fields[name]) fields[name].value = value;

function contents() {
  const { notes, tags } = invent(Number(fields.notes!.value), Number(fields.tags!.value));
  return { filing: file(notes, tags), books: notes.map(({ book }) => book) };
}

let stage = open();

function open(): CabinetStage {
  const made = new CabinetStage({
    canvas: document.querySelector('canvas')!,
    ...contents(),
    mood: fields.mood!.value as NonNullable<CabinetSceneOptions['mood']>,
    setting: fields.setting!.value as 'room' | 'plain',
    quality: (query.get('quality') as Quality | null) ?? 'medium',
    adaptive: !query.has('fixed'),
  });
  Object.assign(window, { stage: made });
  made.cabinet.addEventListener('hover', ({ target, label }) => {
    caption.style.opacity = target ? '1' : '0';
    if (target) caption.textContent = label;
  });
  let last = performance.now();
  if (!query.has('manual')) {
    made.renderer.setAnimationLoop((now: number) => {
      made.render(Math.max(0, (now - last) / 1000));
      last = now;
    });
  }
  return made;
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

form.addEventListener('change', ({ target }) => {
  const { name, value } = target as HTMLSelectElement;
  if (name === 'mood') stage.cabinet.setMood(value as 'afternoon' | 'evening');
  else if (name === 'setting') reopen();
  else {
    const { filing, books } = contents();
    stage.cabinet.setFiling(filing, books);
  }
});
document.addEventListener('pointermove', ({ clientX, clientY }) => {
  caption.style.transform = `translate(${clientX}px, ${clientY - 14}px) translate(-50%, -100%)`;
});
addEventListener('resize', () => stage.resize());
