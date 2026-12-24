import { element } from './dom.ts';

/** A setting with a few named values. */
export interface Scale {
  key: string;
  label: string;
  /** From least to most, or in no particular order. */
  steps: readonly { name: string }[];
  /** The steps go round, being alternatives rather than a scale. */
  round: boolean;
}

/** One scale, with a step down and a step up. */
export class ScaleRow {
  readonly element: HTMLElement;
  readonly #value = element('output', { class: 'value' });
  readonly #less: HTMLButtonElement;
  readonly #more: HTMLButtonElement;
  readonly #scale: Scale;

  constructor(scale: Scale, choose: (by: 1 | -1) => void) {
    this.#scale = scale;
    const name = `scale-${scale.key}`;
    const button = (by: 1 | -1) => {
      const node = element(
        'button',
        { type: 'button', 'aria-label': `${scale.label}: ${nameOf(scale, by)}` },
        scale.round ? (by < 0 ? '‹' : '›') : by < 0 ? '−' : '+',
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
      element('span', { id: name, class: 'name' }, scale.label),
      this.#less,
      this.#value,
      this.#more,
    );
  }

  show(step: number): void {
    const { steps, round } = this.#scale;
    this.#value.textContent = steps[step]!.name;
    this.#less.setAttribute('aria-disabled', String(!round && step === 0));
    this.#more.setAttribute('aria-disabled', String(!round && step === steps.length - 1));
  }
}

function nameOf({ round }: Scale, by: 1 | -1): string {
  if (round) return by < 0 ? 'previous' : 'next';
  return by < 0 ? 'less' : 'more';
}
