import { file } from '@turner/library';
import type { Quality } from '@turner/scene';
import { type CabinetSceneOptions, CabinetStage, type FolderView } from '../src/index.ts';
import { invent } from './notes.ts';

/** Try ?tags=12&notes=2000&mood=evening, or ?setting=plain&quality=low. */
const query = new URLSearchParams(location.search);
const form = document.querySelector('form')!;
const caption = document.querySelector<HTMLElement>('#caption')!;
const fields = form.elements as unknown as Record<string, HTMLSelectElement>;
const make = form.elements.namedItem('make') as HTMLInputElement;
const label = document.querySelector<HTMLInputElement>('#label')!;
fields.tags!.value = '8';
fields.notes!.value = '240';
for (const [name, value] of query) {
  const field = fields[name];
  if (!(field instanceof HTMLSelectElement)) continue;
  field.value = value;
  if (field.value !== value) field.add(new Option(`${value} ${name}`, value, true, true));
}
if (query.has('make')) make.checked = query.get('make') !== '0';
/** Oldest first; put in or changed here only until the page is left. */
let { notes, tags } = invented();

function invented() {
  return invent(Number(fields.notes!.value), Number(fields.tags!.value));
}

function contents() {
  return { filing: file(notes, tags), books: notes.map(({ book }) => book) };
}

/** One after the other at each click on the icon of a card. */
const ICONS = ['🌻', '🧭', '🎻', '🫖'];
/** Chosen for the card that is being written on. */
let icon: string | undefined;
let stage = open();

function open(): CabinetStage {
  const made = new CabinetStage({
    canvas: document.querySelector('canvas')!,
    ...contents(),
    mood: fields.mood!.value as NonNullable<CabinetSceneOptions['mood']>,
    setting: fields.setting!.value as 'room' | 'plain',
    quality: (query.get('quality') as Quality | null) ?? 'medium',
    adaptive: !query.has('fixed'),
    folderView: fields.view!.value as FolderView,
    canMakeNotes: make.checked,
    canMakeDrawers: make.checked,
    canRename: make.checked,
    canSetIcons: make.checked,
    hasMenus: make.checked,
  });
  Object.assign(window, { stage: made });
  made.cabinet.addEventListener('hover', ({ what, label }) => {
    caption.style.opacity = what ? '1' : '0';
    if (what) caption.textContent = label;
  });
  made.browser.addEventListener('newnote', ({ drawerId }) => {
    const book = {
      id: `new-${notes.length}`,
      title: `Zebra crossings, ${notes.length}`,
      author: '',
      date: new Date().toISOString().slice(0, 10),
      wordCount: 0,
    };
    notes = [...notes, { book, tagIds: [drawerId] }];
    made.browser.adopt(book);
    refill();
  });
  made.browser.addEventListener('label', ({ drawerId }) => {
    label.value = made.cabinet.filing.drawers.find(({ id }) => id === drawerId)?.title ?? '';
    label.focus({ preventScroll: true });
    label.select();
    icon = undefined;
    draw(drawerId);
  });
  // There is only one thing to do here.
  made.browser.addEventListener('menu', ({ drawerId }) => made.browser.write(drawerId));
  made.browser.addEventListener('icon', ({ drawerId }) => {
    const emoji = ICONS[(ICONS.indexOf(icon ?? '') + 1) % ICONS.length]!;
    icon = emoji;
    if (drawerId !== null) {
      tags = tags.map((tag) => (tag.id === drawerId ? { ...tag, icon: { emoji } } : tag));
      refill();
    }
    draw(drawerId);
  });
  made.browser.addEventListener('caret', ({ anchor, offset }) => {
    label.focus({ preventScroll: true });
    label.setSelectionRange(
      Math.min(anchor, offset),
      Math.max(anchor, offset),
      offset < anchor ? 'backward' : 'forward',
    );
  });
  made.browser.addEventListener('dismiss', () => {
    if (made.browser.place.level === 'label') made.browser.back();
  });
  made.browser.addEventListener('placechange', ({ place }) => {
    if (place.level !== 'label') made.cabinet.setLabelDraft(null);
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

function refill(): void {
  const { filing, books } = contents();
  stage.cabinet.setFiling(filing, books);
}

function draw(drawerId: string | null): void {
  const { value, selectionStart, selectionEnd } = label;
  const selection: [number, number] = [selectionStart ?? 0, selectionEnd ?? 0];
  stage.cabinet.setLabelDraft({
    drawerId,
    text: value,
    selection,
    ...(icon && { icon: { emoji: icon } }),
  });
}

document.addEventListener('selectionchange', () => {
  const { place } = stage.browser;
  if (place.level === 'label') draw(place.drawerId);
});
label.addEventListener('input', () => {
  const { place } = stage.browser;
  if (place.level === 'label') draw(place.drawerId);
});
label.addEventListener('keydown', (event) => {
  const { browser, cabinet } = stage;
  const { place } = browser;
  if (event.isComposing || place.level !== 'label') return;
  if (event.key === 'Escape') browser.back();
  const title = label.value.trim();
  if (event.key !== 'Enter' || !title) return;
  const { drawerId } = place;
  const id = drawerId ?? `tag-new-${tags.length}`;
  tags =
    drawerId === null
      ? [...tags, { id, title, ...(icon && { icon: { emoji: icon } }) }]
      : tags.map((tag) => (tag.id === id ? { ...tag, title } : tag));
  refill();
  cabinet.setLabelDraft(null);
  browser.go({ level: 'drawer', drawerId: id });
  stage.renderer.domElement.focus();
});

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
  else if (name === 'view') stage.cabinet.folderView = value as FolderView;
  else if (name === 'make') {
    const { cabinet } = stage;
    cabinet.canMakeNotes = cabinet.canMakeDrawers = cabinet.canRename = make.checked;
    cabinet.canSetIcons = cabinet.hasMenus = make.checked;
  } else {
    ({ notes, tags } = invented());
    refill();
  }
});
document.addEventListener('pointermove', ({ clientX, clientY }) => {
  caption.style.transform = `translate(${clientX}px, ${clientY - 14}px) translate(-50%, -100%)`;
});
addEventListener('resize', () => stage.resize());
