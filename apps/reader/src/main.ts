import '@turner/experience/style.css';
import './style.css';
import { chooseQuality, Frontispiece } from '@turner/experience/reading';
import { composeCover, composeJacket, loadJacketSpec } from '@turner/cover';
import {
  bookDimensions,
  jacketSize,
  LayoutService,
  openText,
  ownHand,
  readTypeChoices,
  requireWebAssembly,
  type JacketSize,
} from '@turner/reading';
import { type Quality, Study } from '@turner/scene';
import { BookNotFoundError, findBook } from './manifest.ts';
import { Reader } from './reader.ts';

const root = document.querySelector('main')!;
const canvas = root.querySelector('canvas')!;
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
  if (type.typeface === 'personal') await ownHand.load();
  else void ownHand.load();
  const layout = openText(layouts, manifest, type);
  const spec = manifest.cover && (await loadJacketSpec(manifest.cover));
  const coverFor = (size: JacketSize) =>
    spec
      ? composeJacket({ ...spec, size: { ...size, ...spec.size, spine: size.spine } })
      : composeCover(
          { id: manifest.id, title: manifest.title, author: manifest.author },
          { size: { width: size.width, height: size.height, thickness: size.spine } },
        );
  // Begins fetching before the study claims the main thread.
  const jacket = coverFor(jacketSize(bookDimensions(manifest)));
  jacket.catch(() => {});
  watchForContextLoss();
  const study = new Study({ canvas, quality: askedQuality() ?? chooseQuality() });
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

function askedQuality(): Quality | undefined {
  const asked = new URLSearchParams(location.search).get('quality');
  return (['low', 'medium', 'high'] as const).find((quality) => quality === asked);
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
