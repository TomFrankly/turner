import { FEEL } from '@turner/paper';
import {
  bookDimensions,
  jacketSize,
  LayoutService,
  loadManifest,
  ReadingSession,
} from '@turner/reading';
import { Sounds } from '@turner/reading/sound';
import { composeJacket, loadJacketSpec } from '@turner/cover';
import { Study } from '@turner/scene';
import { describe, feelOf, PAPERS, SETTINGS, type Paper } from './papers.ts';

// The book of the reading app on its desk, with the behaviour of the paper in reach.

const find = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const canvas = find<HTMLCanvasElement>('canvas');
const status = find<HTMLElement>('#status');
const panel = find<HTMLFormElement>('#panel');
const text = find<HTMLTextAreaElement>('#text');
const copy = find<HTMLButtonElement>('#copy');
const sound = find<HTMLInputElement>('#sound');

const sounds = new Sounds('pages', 'afternoon');
let paper: Paper = { ...PAPERS[0]!.paper };
let previous: Paper = { ...PAPERS[4]!.paper };

const presets = PAPERS.map(({ name, paper: preset }, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = `${index + 1}  ${name}`;
  button.addEventListener('click', () => choose(preset));
  find('#presets').append(button);
  return button;
});

const sliders = SETTINGS.map(({ key, label, ends }) => {
  const row = document.createElement('label');
  row.className = 'slider';
  const title = document.createElement('span');
  title.textContent = label;
  const value = document.createElement('output');
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min: '0', max: '10', step: '0.5' });
  input.addEventListener('input', () => {
    paper = { ...paper, [key]: Number(input.value) };
    show();
  });
  const scale = document.createElement('small');
  for (const end of ends) {
    const word = document.createElement('span');
    word.textContent = end;
    scale.append(word);
  }
  row.append(title, value, input, scale);
  find('#sliders').append(row);
  return { key, input, value };
});

function choose(next: Paper): void {
  if (describe(next) === describe(paper)) return;
  previous = paper;
  paper = { ...next };
  show();
}

function show(): void {
  Object.assign(FEEL, feelOf(paper));
  for (const { key, input, value } of sliders) {
    input.value = String(paper[key]);
    value.textContent = String(paper[key]);
  }
  presets.forEach((button, index) => {
    const same = describe(paper) === describe(PAPERS[index]!.paper);
    button.setAttribute('aria-pressed', String(same));
  });
  text.value = describe(paper);
}
show();

panel.addEventListener('submit', (event) => event.preventDefault());
const fold = find<HTMLButtonElement>('#fold');
fold.addEventListener('click', () => {
  const settings = find<HTMLElement>('#settings');
  settings.hidden = !settings.hidden;
  fold.textContent = settings.hidden ? 'Show' : 'Hide';
  fold.setAttribute('aria-expanded', String(!settings.hidden));
  find('main').classList.toggle('whole', settings.hidden);
  window.dispatchEvent(new Event('resize'));
});
copy.addEventListener('click', async () => {
  // A sandboxed frame may not have the clipboard; the text is then selected, ready to be copied by hand.
  let done = false;
  try {
    await navigator.clipboard.writeText(text.value);
    done = true;
  } catch {
    text.select();
    done = document.execCommand('copy');
  }
  copy.textContent = done ? 'Copied' : 'Press Ctrl or ⌘ and C';
  setTimeout(() => (copy.textContent = 'Copy settings'), 2500);
});
sound.addEventListener('change', () => (sounds.mode = sound.checked ? 'pages' : 'off'));

begin().catch((error: unknown) => {
  console.error(error);
  status.textContent = `The book could not be opened: ${error instanceof Error ? error.message : String(error)}`;
});

async function begin(): Promise<void> {
  const manifest = await loadManifest('library/age-of-innocence.json');
  if (!manifest?.cover) throw new Error('its files are missing');
  const layouts = new LayoutService();
  const size = jacketSize(bookDimensions(manifest));
  const jacket = loadJacketSpec(manifest.cover).then((spec) =>
    composeJacket({ ...spec, size: { ...size, ...spec.size, spine: size.spine } }),
  );
  const study = new Study({ canvas, quality: 'medium' });
  const [cover] = await Promise.all([jacket, study.ready]);
  study.setMood('afternoon', { immediate: true });
  const session = new ReadingSession({
    text: manifest,
    cover,
    layouts,
    stage: 'desk',
    host: {
      renderer: study.renderer,
      camera: study.camera,
      element: canvas,
      anchor: study.bookAnchor,
      views: study,
    },
    startAt: (folios) => folios.indexOf('37'),
  });
  session.addEventListener('motion', ({ motion }) => {
    if (motion.phase === 'move') study.disturbAir(motion.position, motion.velocity);
  });
  sounds.listenTo(session);
  sounds.prepare();
  for (const gesture of ['pointerup', 'keydown'] as const)
    window.addEventListener(gesture, () => sounds.unlock(), { capture: true });

  window.addEventListener('resize', () => {
    study.resize();
    session.resize();
  });
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const slider = event.target instanceof HTMLInputElement && event.target.type === 'range';
    const chosen = PAPERS[Number(event.key) - 1];
    if (chosen && event.key !== ' ') choose(chosen.paper);
    else if (event.key === '0') choose(previous);
    else if (event.key === 'ArrowRight' && !slider) session.advance(1);
    else if (event.key === 'ArrowLeft' && !slider) session.advance(-1);
  });

  for (const button of panel.querySelectorAll<HTMLButtonElement>('#jumps button'))
    button.addEventListener('click', () => {
      const goal = session.page + Number(button.dataset.pages);
      session.goToPage(Math.max(0, Math.min(session.pageCount - 1, goal)));
    });

  let last = performance.now();
  requestAnimationFrame(function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (!session.step(dt)) return;
    if (session.needsHost) study.render(dt);
    session.render();
    sounds.frame();
  });
  await session.ready;
  session.openWhenReady();
  status.textContent = '';
  Object.assign(window, { lab: { session, study, FEEL } });
}
