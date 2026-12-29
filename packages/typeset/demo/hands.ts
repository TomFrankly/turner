/**
 * A page of notes in every handwriting: `?page=3&width=560`, and any of the reading choices. Fonts in
 * `fonts/personal`, which git ignores, are shown too, and so is any that is chosen on the page.
 */
import {
  createTypesetter,
  readingStyle,
  readPersonalFont,
  typefaces,
  withPersonalFonts,
  type PersonalFont,
  type ReadingChoices,
} from '../src/index.ts';
import { notes } from '../test/notes.ts';
import { loadFont } from './fonts.ts';

const own = import.meta.glob<string>('../fonts/personal/*.{ttf,otf}', {
  query: '?url',
  import: 'default',
  eager: true,
});

const {
  page = '2',
  width = '560',
  size,
  ...others
} = Object.fromEntries(new URLSearchParams(location.search));
const choices: ReadingChoices = { paper: 'ruled', ...others };
if (size) choices.size = Number(size);

async function show(choice: ReadingChoices, label: string, personal?: PersonalFont): Promise<void> {
  const typesetter = await createTypesetter({
    loadFont: withPersonalFonts(loadFont, personal ? [personal] : []),
    book: notes,
    style: readingStyle({ ...choices, ...choice }, personal),
  });
  const layout = typesetter.layout(notes);
  const figure = document.createElement('figure');
  const caption = document.createElement('figcaption');
  caption.textContent = label;
  const canvas = document.createElement('canvas');
  canvas.width = Number(width);
  canvas.height = Math.round((canvas.width * layout.trim.height) / layout.trim.width);
  canvas.style.width = `${canvas.width / devicePixelRatio}px`;
  typesetter.drawPage(canvas.getContext('2d')!, layout, Number(page), canvas.width);
  figure.append(caption, canvas);
  document.body.append(figure);
}

async function showOwn(data: ArrayBuffer, file: string): Promise<void> {
  const font = readPersonalFont(data, file);
  const lacks = font.missing ? `, without ${font.missing}` : '';
  await show({ typeface: 'personal' }, `${font.name}: your own${lacks}`, font);
}

for (const { id, name, description } of typefaces.filter(({ hand }) => hand)) {
  await show({ typeface: id }, `${name}: ${description}`);
}
for (const [path, url] of Object.entries(own)) {
  await showOwn(await (await fetch(url)).arrayBuffer(), path.split('/').pop()!);
}

const input = document.querySelector('input')!;
input.onchange = async () => {
  const [file] = input.files ?? [];
  if (!file) return;
  try {
    await showOwn(await file.arrayBuffer(), file.name);
    document.querySelector('output')!.textContent = '';
  } catch (error) {
    document.querySelector('output')!.textContent = (error as Error).message;
  }
};
document.title = 'Ready';
