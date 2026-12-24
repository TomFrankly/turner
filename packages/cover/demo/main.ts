import { composeJacket, loadJacketSpec, type JacketSpec } from '../src/index.ts';

const coverUrl = new URL('../../../assets/covers/age-of-innocence/cover.json', import.meta.url);

/** The titled specs have no painting, and show how the pattern and the type adapt. */
const specs: JacketSpec[] = [
  await loadJacketSpec(coverUrl.href),
  { title: 'Middlemarch', author: 'George Eliot' },
  { title: 'The Picture of Dorian Gray', author: 'Oscar Wilde', size: { spine: 2 } },
  { title: 'Pride and Prejudice', author: 'Jane Austen' },
  { title: 'Twenty Thousand Leagues Under the Seas', author: 'Jules Verne', size: { spine: 3.6 } },
  { title: 'Emma', author: 'Jane Austen' },
  { title: 'Moby-Dick', author: 'Herman Melville', size: { spine: 4 } },
];

const book = document.querySelector<HTMLElement>('#book')!;
const flat = document.querySelector<HTMLElement>('#flat')!;
const nav = document.querySelector<HTMLElement>('#books')!;
const MOCKUP_HEIGHT = 500;

async function show(index: number) {
  const art = await composeJacket(specs[index]!);
  const scale = MOCKUP_HEIGHT / art.front.height;
  book.style.setProperty('--height', `${MOCKUP_HEIGHT}px`);
  book.style.setProperty('--width', `${art.front.width * scale}px`);
  book.style.setProperty('--spine', `${art.spine.width * scale}px`);
  book.replaceChildren(
    toCanvas(art.back, 'back'),
    toCanvas(art.spine, 'spine'),
    toCanvas(art.front, 'front'),
  );
  flat.replaceChildren(toCanvas(art.back), toCanvas(art.spine), toCanvas(art.front));
  [...nav.children].forEach((button, i) => button.setAttribute('aria-pressed', `${i === index}`));
}

function toCanvas(source: OffscreenCanvas, className = ''): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement('canvas'), {
    width: source.width,
    height: source.height,
    className,
  });
  canvas.getContext('2d')!.drawImage(source, 0, 0);
  return canvas;
}

specs.forEach((spec, index) => {
  const button = document.createElement('button');
  button.textContent = spec.title;
  button.onclick = () => void show(index);
  nav.append(button);
});
document.addEventListener('pointermove', (event) => {
  book.style.setProperty('--turn', `${40 - (event.clientX / innerWidth) * 80}deg`);
});
await show(Number(new URLSearchParams(location.search).get('book') ?? 0));
document.body.dataset.ready = 'true';
