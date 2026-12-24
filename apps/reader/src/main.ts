import './style.css';
import { composeJacket, loadJacketSpec } from '@turner/cover';
import {
  bookDimensions,
  jacketSize,
  LayoutService,
  openText,
  readTypeChoices,
  requireWebAssembly,
  type JacketSize,
} from '@turner/reading';
import { Study } from '@turner/scene';
import { BookNotFoundError, findBook } from './manifest.ts';
import { Reader } from './reader.ts';
import { Frontispiece } from './ui/frontispiece.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#world')!;
const root = document.querySelector<HTMLElement>('#interface')!;
const frontispiece = new Frontispiece();
root.append(frontispiece.element);

try {
  await begin();
} catch (error) {
  console.error(error);
  if (error instanceof BookNotFoundError) {
    frontispiece.explain('No such book', error.message, {
      label: 'Go to the one on the desk',
      run: () => location.assign(location.pathname),
    });
  } else {
    frontispiece.explain(
      'The book could not be opened',
      error instanceof Error ? error.message : String(error),
      {
        label: 'Try again',
        run: () => location.reload(),
      },
    );
  }
}

async function begin(): Promise<void> {
  if (!document.createElement('canvas').getContext('webgl2')) {
    frontispiece.explain(
      'This book needs WebGL 2',
      'The desk, the light and the paper are drawn by your graphics hardware, and this browser is not offering it. ' +
        'Turning on hardware acceleration in the browser’s settings usually helps; so does a current version of ' +
        'Chrome, Edge, Firefox or Safari.',
    );
    return;
  }

  requireWebAssembly();
  const manifest = await findBook(location.search);
  document.title = `${manifest.title} · ${manifest.author}`;
  frontispiece.setTitle(manifest.title, manifest.author);
  frontispiece.progress(0.2);

  // All three start at once; the desk does not wait for the text.
  const layouts = new LayoutService();
  const type = readTypeChoices();
  const layout = openText(layouts, manifest, type);
  const spec = await loadJacketSpec(manifest.cover);
  const coverFor = (size: JacketSize) =>
    composeJacket({ ...spec, size: { ...size, ...spec.size, spine: size.spine } });
  // Begins fetching before the study claims the main thread.
  const jacket = coverFor(jacketSize(bookDimensions(manifest)));
  jacket.catch(() => {});
  watchForContextLoss();
  const study = new Study({ canvas, quality: chooseQuality() });
  frontispiece.progress(0.45);

  const [cover] = await Promise.all([jacket, study.ready]);
  frontispiece.progress(0.8);
  const inTheAir = new URLSearchParams(location.search).get('stage') === 'air';
  const reader = new Reader({
    canvas,
    root,
    study,
    text: manifest,
    cover,
    coverFor,
    layouts,
    layout,
    type,
    stage: inTheAir ? 'air' : 'desk',
  });
  // Shaders compile on the first frame; draw it behind the title page.
  reader.step(0);
  reader.start();
  frontispiece.dismiss();

  if (new URLSearchParams(location.search).has('debug')) {
    const { exposeForTests } = await import('./debug.ts');
    exposeForTests(reader);
  }
  await reader.session.ready;
}

/** A starting point; the study lowers its resolution by itself where this is still too much. */
function chooseQuality(): 'low' | 'medium' | 'high' {
  const asked = new URLSearchParams(location.search).get('quality');
  if (asked === 'low' || asked === 'medium' || asked === 'high') return asked;
  return matchMedia('(pointer: coarse)').matches ? 'low' : 'medium';
}

/**
 * A lost context takes every texture and baked map with it. The address bar already holds the reader's
 * place, so starting afresh is both the simplest cure and an invisible one.
 */
function watchForContextLoss(): void {
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    frontispiece.explain(
      'One moment',
      'The graphics hardware was called away. The book will be back where you left it.',
      {
        label: 'Fetch it now',
        run: () => location.reload(),
      },
    );
  });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
}
