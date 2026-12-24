import { stepOf, TYPE_OPTIONS, type TypeChoices, type TypeOption } from '@turner/reading';
import { element } from './dom.ts';

/** Size, spacing and the like, for readers who want the page set otherwise. */
export class TypePanel {
  readonly element = element('section', {
    class: 'type',
    id: 'type',
    'aria-label': 'Type',
    inert: true,
  });
  readonly #rows: Row[];
  readonly #status = element('p', { class: 'status', role: 'status' });
  #returnFocus: HTMLElement | null = null;

  constructor(readonly onchoose: (key: TypeOption['key'], by: 1 | -1) => void) {
    this.element.append(element('h2', {}, 'Type'));
    this.#rows = TYPE_OPTIONS.map((option) => new Row(option, (by) => onchoose(option.key, by)));
    this.element.append(...this.#rows.map((row) => row.element), this.#status);
  }

  setChoices(choices: TypeChoices): void {
    for (const row of this.#rows) row.show(choices);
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

  constructor(option: TypeOption, choose: (by: 1 | -1) => void) {
    this.#option = option;
    const name = `type-${option.key}`;
    const button = (by: 1 | -1) => {
      const node = element(
        'button',
        {
          type: 'button',
          'aria-label': `${option.label}: ${nameOf(option, by)}`,
        },
        option.round ? (by < 0 ? '‹' : '›') : by < 0 ? '−' : '+',
      );
      // Disabling a button outright would drop the focus of whoever is pressing it.
      node.addEventListener('click', () => {
        if (node.getAttribute('aria-disabled') !== 'true') choose(by);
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

  show(choices: TypeChoices): void {
    const { steps, round } = this.#option;
    const step = stepOf(choices, this.#option);
    this.#value.textContent = steps[step]!.name;
    this.#less.setAttribute('aria-disabled', String(!round && step === 0));
    this.#more.setAttribute('aria-disabled', String(!round && step === steps.length - 1));
  }
}

function nameOf({ round }: TypeOption, by: 1 | -1): string {
  if (round) return by < 0 ? 'previous' : 'next';
  return by < 0 ? 'less' : 'more';
}
