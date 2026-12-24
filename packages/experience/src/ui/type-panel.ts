import { stepOf, TYPE_OPTIONS, type TypeChoices, type TypeOption } from '@turner/reading';
import { element } from './dom.ts';
import { Panel } from './panel.ts';
import { ScaleRow } from './scale-row.ts';

/** Size, spacing and the like, for readers who want the page set otherwise. */
export class TypePanel extends Panel {
  readonly #rows: ScaleRow[];
  readonly #status = element('p', { class: 'status', role: 'status' });

  constructor(onchoose: (key: TypeOption['key'], by: 1 | -1) => void) {
    super('type', 'Type');
    this.#rows = TYPE_OPTIONS.map(
      (option) => new ScaleRow(option, (by) => onchoose(option.key, by)),
    );
    this.element.append(...this.#rows.map((row) => row.element), this.#status);
  }

  setChoices(choices: TypeChoices): void {
    TYPE_OPTIONS.forEach((option, i) => this.#rows[i]!.show(stepOf(choices, option)));
  }

  /** What is being done about the last choice; empty when it is done. */
  setStatus(text: string): void {
    this.#status.textContent = text;
  }
}
