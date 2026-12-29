import type { NotebookArt } from '@turner/book';
import type { ShelfBook } from '@turner/core';
import {
  designNotebook,
  type NotebookDimensions,
  paintNotebook,
  type Writing,
  type Written,
} from '@turner/cover';
import type { ReadingSession } from '@turner/reading';
import { Vector3 } from 'three';
import type { TitleDraft, TitleField } from './ui/title-field.ts';
import type { WritingDesk } from './writing-desk.ts';

/** Half a period of the caret, ms. */
const BLINK = 530;
/** Kept free between the line that is written and a keyboard, px. */
const CLEARANCE = 72;
/** Travel in pixels after which a press selects. */
const DRAG = 3;

export interface NewNoteOptions {
  field: TitleField;
  /** The blank notebook, as it has been taken out of the cabinet. */
  book: ShelfBook;
  dimensions: NotebookDimensions;
  canvas: HTMLCanvasElement;
  /** Puts the note where the others come from. */
  create(title: string, color: string | undefined): Promise<ShelfBook>;
  /** There is a note of that name now, though perhaps the reader has not waited for it. */
  onMade(book: ShelfBook): void;
  /** The reader has thought better of it. */
  onCancel(): void;
}

/** A notebook on whose cover the reader writes a title, until there is a note of that name. */
export class NewNote {
  readonly #options: NewNoteOptions;
  readonly #abort = new AbortController();
  #cover: NotebookArt | undefined;
  #session: ReadingSession | undefined;
  #desk: WritingDesk | undefined;
  #draft: TitleDraft;
  #written: Written | undefined;
  /** What has become of it. */
  #filed: ShelfBook | undefined;
  #blink: ReturnType<typeof setInterval> | undefined;
  #lit = true;
  /** Where in the title a drag over it began. */
  #pressed: { id: number; anchor: number; x: number; y: number } | undefined;

  constructor(options: NewNoteOptions) {
    this.#options = options;
    const { field, book } = options;
    this.#draft = { text: '', selection: [0, 0], color: book.color, focused: true };
    this.#listen();
    field.begin({
      label: 'Title of the new note',
      ...(book.color && { color: book.color }),
      change: (draft) => this.#change(draft),
      done: (title, color) => void this.#create(title, color),
      cancel: options.onCancel,
    });
  }

  /** Whether there is something that would be lost. */
  get hasWords(): boolean {
    return this.#draft.text.trim() !== '';
  }

  /** Whether the title can still be changed. */
  get isBlank(): boolean {
    return !this.#abort.signal.aborted;
  }

  /** The artwork of the notebook as it was taken, to be written on. */
  set cover(cover: NotebookArt) {
    this.#cover = cover;
    this.#paint();
  }

  /** @param desk if that is where it lies */
  attend(session: ReadingSession, desk: WritingDesk | undefined): void {
    this.#session = session;
    this.#desk = desk;
    session.redress();
    session.addEventListener('landed', () => this.#holdPen());
    if (this.#filed) this.#dressAsFiled(session, this.#filed);
  }

  /** Call once a frame. */
  step(): void {
    const { field } = this.#options;
    const session = this.#session;
    if (!session || !this.isBlank || !this.#written) return;
    const { covered } = field;
    let lift = 0;
    if (covered > 0 && session.placeOnFront(this.#written.nib, place)) {
      const { top, height } = this.#options.canvas.getBoundingClientRect();
      const y = top + ((1 - place.project(session.stage.camera).y) / 2) * height + session.lift;
      lift = Math.max(0, y + CLEARANCE - (window.innerHeight - covered));
    }
    if (Math.abs(lift - this.#lifted) < 1) return;
    this.#lifted = lift;
    session.lift = lift;
  }

  #lifted = 0;

  dispose(): void {
    this.#stop();
    if (this.#options.field.active) this.#options.field.end();
  }

  #stop(): void {
    this.#abort.abort();
    clearInterval(this.#blink);
    this.#desk?.write();
    if (this.#session && this.#lifted) this.#session.lift = 0;
  }

  async #create(title: string, color: string | undefined): Promise<void> {
    const { field, create, onMade } = this.#options;
    field.busy = true;
    let book: ShelfBook;
    try {
      book = await create(title, color);
    } catch {
      // Whoever creates it has told the reader why not.
      if (this.isBlank) {
        field.busy = false;
        field.focus();
      }
      return;
    }
    const isWanted = this.isBlank;
    if (isWanted) {
      this.#stop();
      this.#paint();
      this.#filed = book;
      if (this.#session) this.#dressAsFiled(this.#session, book);
    }
    onMade(book);
  }

  /** In the cabinet the cover is set as that of any other note. It becomes that while nobody can see it. */
  #dressAsFiled(session: ReadingSession, book: ShelfBook): void {
    session.addEventListener('phase', ({ phase }) => {
      if (phase !== 'open' || !this.#cover) return;
      const { plastic, inside, coil, ...rest } = designNotebook(book);
      Object.assign(this.#cover, { plastic, inside, coil });
      this.#draw({ plastic, inside, coil, ...rest });
      this.#cover = undefined;
    });
  }

  #change(draft: TitleDraft): void {
    if (!this.isBlank) return;
    if (draft.text !== this.#draft.text) this.#desk?.stroke();
    this.#draft = draft;
    this.#lit = true;
    clearInterval(this.#blink);
    if (draft.focused)
      this.#blink = setInterval(() => {
        this.#lit = !this.#lit;
        this.#paint();
      }, BLINK);
    this.#paint();
    this.#holdPen();
  }

  #paint(): void {
    if (!this.#cover) return;
    const { text, selection, color, focused } = this.#draft;
    const { book } = this.#options;
    const design = designNotebook({ ...book, ...(color && { color }) });
    const { plastic, inside, coil } = design;
    Object.assign(this.#cover, { plastic, inside, coil });
    const caret = this.isBlank && focused && this.#lit;
    const [from, to] = this.isBlank && focused ? selection : [text.length, text.length];
    this.#written = this.#draw(design, { text, selection: [from, to], caret });
  }

  #draw(design: ReturnType<typeof designNotebook>, writing?: Writing): Written | undefined {
    const canvas = this.#cover!.front as OffscreenCanvas;
    const area = { x: 0, y: 0, width: canvas.width, height: canvas.height };
    const { dimensions } = this.#options;
    const written = paintNotebook(canvas.getContext('2d')!, area, design, dimensions, { writing });
    this.#session?.redress();
    return written;
  }

  #holdPen(): void {
    const [desk, session] = [this.#desk, this.#session];
    if (!desk || !session || !this.#written || !this.isBlank || session.travelling) return;
    if (session.placeOnFront(this.#written.nib, place))
      desk.write(desk.bookAnchor.worldToLocal(place));
  }

  /** Before anyone else hears of it: a press on the cover puts the caret there, and does not open the notebook. */
  #listen(): void {
    const { canvas, field } = this.#options;
    const options = { capture: true, signal: this.#abort.signal };
    const offsetAt = ({ clientX, clientY }: PointerEvent) => {
      const point = this.#session?.pointOnFront(clientX, clientY);
      return point ? (this.#written?.offsetAt(point.x, point.y) ?? null) : null;
    };
    canvas.addEventListener(
      'pointerdown',
      (event) => {
        const anchor = event.isPrimary && event.button === 0 ? offsetAt(event) : null;
        if (anchor === null) return;
        event.stopImmediatePropagation();
        event.preventDefault();
        this.#pressed = { id: event.pointerId, anchor, x: event.clientX, y: event.clientY };
        canvas.setPointerCapture(event.pointerId);
        field.focus({ anchor, offset: anchor });
      },
      options,
    );
    canvas.addEventListener(
      'pointermove',
      (event) => {
        const pressed = this.#pressed;
        if (pressed?.id !== event.pointerId) return;
        event.stopImmediatePropagation();
        if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < DRAG) return;
        const offset = offsetAt(event);
        if (offset !== null) field.focus({ anchor: pressed.anchor, offset });
      },
      options,
    );
    for (const end of ['pointerup', 'pointercancel'] as const)
      canvas.addEventListener(
        end,
        (event) => {
          if (this.#pressed?.id !== event.pointerId) return;
          this.#pressed = undefined;
          event.stopImmediatePropagation();
          // Phones show a keyboard only for a field that gets the focus at the end of a tap.
          if (end === 'pointerup') field.focus();
        },
        options,
      );
    // The focus would go to the canvas.
    canvas.addEventListener('mousedown', (event) => event.preventDefault(), options);
    canvas.addEventListener('click', () => field.focus(), options);
  }
}

const place = new Vector3();
