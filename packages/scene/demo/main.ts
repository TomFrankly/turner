import { Vector3 } from 'three';
import { type Mood, Study, type StudyView } from '../src/index.ts';
import type { Quality } from '../src/quality.ts';
import { createStandInBook } from './standInBook.ts';

/** Try ?view=reading&mood=evening&quality=low. */
const query = new URLSearchParams(location.search);
const canvas = document.querySelector('canvas')!;
const study = new Study({
  canvas,
  quality: (query.get('quality') as Quality | null) ?? 'high',
  adaptive: !query.has('fixed'),
});
const book = createStandInBook();
study.bookAnchor.add(book.group);

function show(view: StudyView, immediate = false): void {
  book.setOpen(view !== 'desk');
  study.setView(view, { immediate });
}
show((query.get('view') as StudyView | null) ?? 'desk', true);

let mood = (query.get('mood') as Mood | null) ?? 'afternoon';
study.setMood(mood, { immediate: true });

for (const button of document.querySelectorAll<HTMLButtonElement>('button')) {
  button.addEventListener('click', () => {
    if (button.dataset.view) {
      show(button.dataset.view as StudyView);
      // A stand-in for the breath of air that a turning page makes.
      study.disturbAir(new Vector3(6, 8, 0), new Vector3(-50, 18, 0));
    } else {
      mood = mood === 'evening' ? 'afternoon' : 'evening';
      button.textContent = mood === 'evening' ? 'Afternoon' : 'Evening';
      study.setMood(mood);
    }
  });
}

window.addEventListener('resize', () => study.resize());
Object.assign(window, { study });

let last = performance.now();
study.renderer.setAnimationLoop((now: number) => {
  study.render(Math.max(0, (now - last) / 1000));
  last = now;
});
await study.ready;
document.body.dataset.ready = '';
