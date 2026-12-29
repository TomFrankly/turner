import type { InlineStyle, SaveState, TextKind } from '@turner/core';
import { button } from './controls.ts';
import { element } from './dom.ts';
import { icon } from './icons.ts';

export interface WritingBarHandlers {
  style(style: InlineStyle): void;
  kind(kind: TextKind): void;
  undo(): void;
  redo(): void;
  done(): void;
}

/** What `Writer` says of the text at the caret. */
export interface AtCaret {
  readonly kind: string;
  readonly styles: readonly InlineStyle[];
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

const COMMAND = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '') ? '⌘' : 'Ctrl+';

const STYLES: [InlineStyle, () => string | Node, string][] = [
  ['bold', () => 'B', `Bold (${COMMAND}B)`],
  ['italic', () => 'I', `Italic (${COMMAND}I)`],
];
const KINDS: [TextKind, () => string | Node, string][] = [
  ['heading2', () => 'H', 'Heading'],
  ['bullet', () => icon('bullet'), 'List'],
  ['number', () => icon('number'), 'Numbered list'],
  ['todo', () => icon('todo'), 'To-do'],
];

/** Text that is what it is by where it stands. */
const FIXED = new Set<string>(['title', 'caption', 'cell']);

/** At the top of the page, where no keyboard covers it. */
export class WritingBar {
  readonly element = element('div', {
    class: 'writing-bar',
    role: 'toolbar',
    'aria-label': 'Writing',
  });
  readonly #styles: Map<InlineStyle, HTMLButtonElement>;
  readonly #kinds: Map<TextKind, HTMLButtonElement>;
  readonly #undo = tool(icon('undo'), `Undo (${COMMAND}Z)`);
  readonly #redo = tool(icon('redo'), `Redo (${COMMAND}Shift+Z)`);
  readonly #state = element('span', { class: 'state', role: 'status' });

  constructor(handlers: WritingBarHandlers) {
    const make = <T extends string>(
      tools: [T, () => string | Node, string][],
      use: (name: T) => void,
    ) =>
      new Map(
        tools.map(([name, sign, label]) => {
          const made = tool(sign(), label);
          made.dataset.tool = name;
          made.addEventListener('click', () => use(name));
          return [name, made] as const;
        }),
      );
    this.#styles = make(STYLES, handlers.style);
    this.#kinds = make(KINDS, handlers.kind);
    this.#undo.addEventListener('click', handlers.undo);
    this.#redo.addEventListener('click', handlers.redo);
    const done = button('Done', 'Finish writing (Esc)');
    done.className = 'done';
    done.addEventListener('click', handlers.done);
    this.element.append(
      element(
        'div',
        { class: 'tools' },
        done,
        ...this.#styles.values(),
        ...this.#kinds.values(),
        this.#undo,
        this.#redo,
      ),
      this.#state,
    );
    // The page keeps the focus, and a phone its keyboard.
    for (const press of ['pointerdown', 'mousedown'])
      this.element.addEventListener(press, (event) => event.preventDefault());
  }

  show({ kind, styles, canUndo, canRedo }: AtCaret): void {
    for (const [style, tool] of this.#styles)
      tool.setAttribute('aria-pressed', String(styles.includes(style)));
    for (const [name, tool] of this.#kinds)
      tool.setAttribute('aria-pressed', String(name === kind));
    const isFixed = FIXED.has(kind);
    for (const tool of this.#kinds.values()) tool.setAttribute('aria-disabled', String(isFixed));
    this.#undo.setAttribute('aria-disabled', String(!canUndo));
    this.#redo.setAttribute('aria-disabled', String(!canRedo));
  }

  setState(state: SaveState): void {
    this.#state.dataset.state = state.kind;
    this.#state.textContent = wordsFor(state);
  }
}

function wordsFor(state: SaveState): string {
  if (state.kind === 'failed') return state.message;
  return state.kind === 'saving' ? 'Saving…' : 'Saved';
}

function tool(sign: string | Node, label: string): HTMLButtonElement {
  const made = button('', label);
  made.append(sign);
  made.setAttribute('aria-label', label);
  return made;
}
