import './style.css';
import { composeJacket, loadJacketSpec, type JacketSpec } from '@octavo/cover';
import { Study } from '@octavo/scene';
import { LayoutService } from './layout/client.ts';
import { BookNotFoundError, loadManifest, type BookManifest } from './manifest.ts';
import { bookDimensions } from './dimensions.ts';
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

  const layout = new LayoutService();
  const manifest = await loadManifest(location.search, document.baseURI);
  document.title = `${manifest.title} · ${manifest.author}`;
  frontispiece.setTitle(manifest.title, manifest.author);
  frontispiece.progress(0.2);

  // All three start at once; the desk does not wait for the text.
  const laidOut = layout.open({
    bookId: manifest.id,
    bookUrl: manifest.book,
    style: manifest.style ?? {},
  });
  laidOut.catch(() => {}); // Reported below, once the desk is up.
  const spec = await loadJacketSpec(manifest.cover);
  const jacket = composeJacket(fitToBoards(spec, manifest)); // Begins fetching before the study claims the main thread.
  jacket.catch(() => {});
  watchForContextLoss();
  const study = new Study({ canvas, quality: chooseQuality() });
  frontispiece.progress(0.45);

  const [cover] = await Promise.all([jacket, study.ready]);
  frontispiece.progress(0.8);
  const reader = new Reader({ canvas, root, manifest, layout, cover, study });
  // Shaders compile on the first frame; draw it behind the title page.
  reader.step(0);
  reader.start();
  frontispiece.dismiss();

  if (new URLSearchParams(location.search).has('debug')) {
    const { exposeForTests } = await import('./debug.ts');
    exposeForTests(reader);
  }
  reader.setLayout(await laidOut);
}

/** Cuts a jacket to the size of the boards, its spine as wide as this many pages are thick. */
function fitToBoards(spec: JacketSpec, manifest: BookManifest): JacketSpec {
  const { pageWidth, pageHeight, leafCount, leafThickness, boardThickness, boardSquare } =
    bookDimensions(manifest);
  return {
    ...spec,
    size: {
      width: pageWidth + boardSquare,
      height: pageHeight + 2 * boardSquare,
      spine: leafCount * leafThickness + 2 * boardThickness,
      ...spec.size,
    },
  };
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
