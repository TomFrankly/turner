import { stepOf, TYPE_OPTIONS, type TypeChoices, type TypeOption } from '@turner/reading';
import { element } from './dom.ts';
import { Panel } from './panel.ts';
import { ScaleRow } from './scale-row.ts';

/** Size, spacing and the like, for readers who want the page set otherwise. */
export class TypePanel extends Panel {
  readonly #rows: ScaleRow[];
  readonly #status = element('p', { class: 'status', role: 'status' });

  /** @param onfile a font of the reader's own has been chosen */
  constructor(
    onchoose: (key: TypeOption['key'], by: 1 | -1) => void,
    onfile: (file: File) => void,
  ) {
    super('type', 'Type');
    this.#rows = TYPE_OPTIONS.map(
      (option) => new ScaleRow(option, (by) => onchoose(option.key, by)),
    );
    const input = element('input', { type: 'file', accept: '.ttf,.otf', hidden: true });
    input.addEventListener('change', () => {
      const [file] = input.files ?? [];
      input.value = '';
      if (file) onfile(file);
    });
    const own = element(
      'button',
      { type: 'button', class: 'own', title: 'It stays in this browser' },
      'Your own handwriting, from a TTF or OTF file…',
    );
    own.addEventListener('click', () => input.click());
    this.element.append(...this.#rows.map((row) => row.element), own, input, this.#status);
  }

  setChoices(choices: TypeChoices): void {
    TYPE_OPTIONS.forEach((option, i) => this.#rows[i]!.show(stepOf(choices, option)));
  }

  /** What is being done about the last choice; empty when it is done. */
  setStatus(text: string): void {
    this.#status.textContent = text;
  }
}
