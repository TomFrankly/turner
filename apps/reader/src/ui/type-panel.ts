import { TYPE_OPTIONS, type TypeChoices, type TypeOption } from '@turner/reading';
import { element } from './dom.ts';

/** Size, spacing and the like, for readers who want the page set otherwise. */
export class TypePanel {
  readonly element = element('section', {
    class: 'type',
    id: 'type',
    'aria-label': 'Type',
    inert: true,
  });
  readonly #rows = new Map<keyof TypeChoices, Row>();
  readonly #status = element('p', { class: 'status', role: 'status' });
  #returnFocus: HTMLElement | null = null;

  constructor(readonly onchoose: (key: keyof TypeChoices, step: number) => void) {
    this.element.append(element('h2', {}, 'Type'));
    for (const option of TYPE_OPTIONS) {
      const row = new Row(option, (step) => onchoose(option.key, step));
      this.#rows.set(option.key, row);
      this.element.append(row.element);
    }
    this.element.append(this.#status);
  }

  setChoices(choices: TypeChoices): void {
    for (const [key, row] of this.#rows) row.set(choices[key]);
  }

  /** What is being done about the last choice; empty when it is done. */
  setStatus(text: string): void {
    this.#status.textContent = text;
  }

  get open(): boolean {
    return 'open' in this.element.dataset;
  }

  set open(open: boolean) {
    if (open === this.open) return;
    this.element.toggleAttribute('data-open', open);
    this.element.inert = !open;
    if (open) {
      this.#returnFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.element.querySelector<HTMLElement>('button:not([aria-disabled="true"])')?.focus();
    } else {
      this.#returnFocus?.focus({ preventScroll: true });
    }
  }
}

/** One scale, with a step down and a step up. */
class Row {
  readonly element: HTMLElement;
  readonly #value = element('output', { class: 'value' });
  readonly #less: HTMLButtonElement;
  readonly #more: HTMLButtonElement;
  readonly #option: TypeOption;
  #step = 0;

  constructor(option: TypeOption, choose: (step: number) => void) {
    this.#option = option;
    const name = `type-${option.key}`;
    const button = (by: 1 | -1) => {
      const node = element(
        'button',
        {
          type: 'button',
          'aria-label': `${by < 0 ? 'Less' : 'More'}: ${option.label.toLowerCase()}`,
        },
        by < 0 ? '−' : '+',
      );
      // Disabling a button outright would drop the focus of whoever is pressing it.
      node.addEventListener('click', () => {
        if (node.getAttribute('aria-disabled') !== 'true') choose(this.#step + by);
      });
      return node;
    };
    this.#less = button(-1);
    this.#more = button(1);
    this.element = element(
      'div',
      { class: 'row', role: 'group', 'aria-labelledby': name },
      element('span', { id: name, class: 'name' }, option.label),
      this.#less,
      this.#value,
      this.#more,
    );
  }

  set(step: number): void {
    const { steps } = this.#option;
    this.#step = step;
    this.#value.textContent = steps[step] ?? '';
    this.#less.setAttribute('aria-disabled', String(step === 0));
    this.#more.setAttribute('aria-disabled', String(step === steps.length - 1));
  }
}
