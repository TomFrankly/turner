import {
  type MenuState,
  runSlash,
  safeHref,
  type SlashItem,
  slashMatches,
  type SlashState,
} from '@parasolui/editor';
import type { InlineStyle } from '@turner/core';
import type { Editor } from './editor.ts';
import { dress } from './look.ts';

/** Where something is in the window, px. */
export interface Anchor {
  x: number;
  top: number;
  bottom: number;
}

export interface MenuHost {
  /** Where a position of the editor's document is seen, or null while its page is not. */
  anchorOf(position: number): Anchor | null;
}

const STYLES: [InlineStyle, string, string][] = [
  ['bold', 'B', 'Bold'],
  ['italic', 'I', 'Italic'],
  ['underline', 'U', 'Underline'],
  ['strikethrough', 'S', 'Strikethrough'],
  ['code', '<>', 'Code'],
];

/** Room between the menus and the line they belong to, and the edges of the window, px. */
const GAP = 8;
const EDGE = 8;

const TOUCH = matchMedia('(pointer: coarse)');

let menus = 0;

/** The list of kinds after a slash, and the bar for the look and the address of selected words, beside the caret. */
export class Menus {
  readonly #editor: Editor;
  readonly #host: MenuHost;
  readonly #element = element('div', 'turner-writing-menu');
  readonly #id = `turner-writing-menu-${++menus}`;
  #state: MenuState = { bar: null, slash: null };
  #items: SlashItem[] = [];
  #chosen = 0;
  #query: string | undefined;
  /** What is in the element now. */
  #shown: 'slash' | 'bar' | 'link' | null = null;
  #asking = false;
  /** What the element was last made of: made again under a finger, a button would not be pressed. */
  #content = '';

  constructor(parent: Node, editor: Editor, host: MenuHost) {
    this.#editor = editor;
    this.#host = host;
    const menu = this.#element;
    menu.id = this.#id;
    // The kit closes its menus at a press anywhere else.
    menu.dataset.parasolMenu = '';
    menu.hidden = true;
    for (const press of ['pointerdown', 'mousedown'])
      menu.addEventListener(press, (event) => {
        // The page keeps the focus, and a phone its keyboard.
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
        event.stopPropagation();
      });
    for (const key of ['keydown', 'keyup', 'keypress'])
      menu.addEventListener(key, (event) => event.stopPropagation());
    parent.appendChild(menu);
    dress(menu);
  }

  dispose(): void {
    this.#element.remove();
  }

  update(state: MenuState): void {
    this.#state = state;
    const { slash } = state;
    const query = slash?.kind === 'block' ? slash.query : undefined;
    if (query !== this.#query) this.#chosen = 0;
    this.#query = query;
    this.#items =
      slash?.kind === 'block' ? slashMatches(this.#editor.view.state, slash.query, slash) : [];
    this.show();
  }

  /** While the list is open, it has the keys that choose from it, also when these are quicker than the page. */
  key(event: KeyboardEvent): boolean {
    const { slash } = this.#state;
    if (!this.open || !slash || event.ctrlKey || event.metaKey || event.altKey) return false;
    const count = this.#items.length;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        this.#chosen = (this.#chosen + (event.key === 'ArrowDown' ? 1 : count - 1)) % count;
        this.#mark();
        return true;
      case 'Enter':
      case 'Tab':
        this.#pick(this.#items[this.#chosen]!, slash);
        return true;
    }
    return false;
  }

  /** Whether Escape is to close the list rather than the writing. */
  get open(): boolean {
    return this.#items.length > 0 && !this.#asking;
  }

  askForLink(): void {
    this.#asking = true;
    this.#content = '';
    this.show();
    const field = this.#element.querySelector('input');
    field?.focus({ preventScroll: true });
    field?.select();
  }

  /** Puts what is open beside its line, or hides it while that is on no page in view. */
  show(): void {
    const { slash, bar } = this.#state;
    const { from, to, empty } = this.#editor.view.state.selection;
    const wanted = this.#asking ? 'link' : this.#items.length > 0 ? 'slash' : bar ? 'bar' : null;
    const [begin, end] = wanted === 'slash' ? [slash!.from, slash!.to] : [from, to];
    const start = wanted && this.#host.anchorOf(begin);
    const finish = wanted && this.#host.anchorOf(end);
    const at = start ?? finish;
    const menu = this.#element;
    if (!at || !wanted) {
      menu.hidden = true;
      if (!wanted) this.#shown = null;
      this.#describe();
      return;
    }
    if (wanted === 'slash') this.#drawList(slash!);
    else if (wanted === 'link') this.#drawLink();
    else this.#drawBar(empty);
    this.#shown = wanted;
    menu.hidden = false;
    this.#place({ ...at, bottom: (finish ?? at).bottom }, wanted === 'slash');
    this.#describe();
  }

  #place(at: Anchor, below: boolean): void {
    const menu = this.#element;
    const seen = window.visualViewport;
    const [left, top] = [seen?.offsetLeft ?? 0, seen?.offsetTop ?? 0];
    const right = left + (seen?.width ?? window.innerWidth);
    const bottom = top + (seen?.height ?? window.innerHeight);
    menu.style.maxHeight = '';
    menu.style.maxWidth = `${right - left - 2 * EDGE}px`;
    const { width, height } = menu.getBoundingClientRect();
    const [above, under] = [at.top - GAP - EDGE - top, bottom - EDGE - at.bottom - GAP];
    const goesUnder = below ? under >= height || under >= above : above < height && under > above;
    const room = goesUnder ? under : above;
    menu.style.maxHeight = `${Math.max(80, room)}px`;
    const tall = Math.min(height, Math.max(80, room));
    const x = Math.max(left + EDGE, Math.min(at.x - 12, right - EDGE - width));
    const y = goesUnder ? at.bottom + GAP : at.top - GAP - tall;
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(Math.max(top + EDGE, y))}px`;
  }

  #isNew(content: string): boolean {
    const isNew = content !== this.#content;
    this.#content = content;
    return isNew;
  }

  #drawList(slash: SlashState): void {
    if (!this.#isNew(`list ${this.#items.map(({ id }) => id)}`)) return this.#mark();
    const rows = this.#items.map((item, i) => {
      const row = element('div', 'row');
      row.id = `${this.#id}-${i}`;
      row.setAttribute('role', 'option');
      const hint = element('kbd', '');
      hint.textContent = item.hint;
      row.append(item.label, hint);
      row.addEventListener('click', () => this.#pick(item, this.#state.slash ?? slash));
      row.addEventListener('pointermove', () => {
        if (this.#chosen === i) return;
        this.#chosen = i;
        this.#mark();
      });
      return row;
    });
    this.#element.className = 'turner-writing-menu list';
    this.#element.setAttribute('role', 'listbox');
    this.#element.setAttribute('aria-label', 'Turn into');
    this.#element.replaceChildren(...rows);
    this.#mark();
  }

  #mark(): void {
    [...this.#element.children].forEach((row, i) => {
      row.setAttribute('aria-selected', String(i === this.#chosen));
      if (i === this.#chosen) row.scrollIntoView({ block: 'nearest' });
    });
    this.#describe();
  }

  /** Says in the field which row is chosen, as the focus stays there. */
  #describe(): void {
    const field = this.#editor.view.dom;
    if (this.#shown === 'slash' && !this.#element.hidden) {
      field.setAttribute('aria-controls', this.#id);
      field.setAttribute('aria-activedescendant', `${this.#id}-${this.#chosen}`);
    } else {
      field.removeAttribute('aria-controls');
      field.removeAttribute('aria-activedescendant');
    }
  }

  #pick(item: SlashItem, slash: SlashState): void {
    runSlash(this.#editor.view, slash, item);
  }

  #drawBar(onlyLink: boolean): void {
    const { styles, link } = this.#editor;
    if (!this.#isNew(`bar ${onlyLink} ${styles} ${link}`)) return;
    const parts: HTMLElement[] = [];
    if (!onlyLink)
      for (const [style, sign, label] of STYLES) {
        const tool = button(sign, label, () => this.#editor.toggle(style));
        tool.dataset.style = style;
        tool.setAttribute('aria-pressed', String(styles.includes(style)));
        parts.push(tool);
      }
    else if (link) {
      const open = element('a', 'address');
      open.href = /^(https?|mailto):/i.test(link) ? link : '';
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      open.textContent = link.replace(/^(https?:\/\/|mailto:)/i, '');
      parts.push(open);
    }
    // Without a keyboard there is no other way to these.
    if (!onlyLink && TOUCH.matches)
      for (const [command, sign] of [
        ['cut', 'Cut'],
        ['copy', 'Copy'],
      ] as const)
        parts.push(
          button(sign, sign, () => this.#editor.view.dom.ownerDocument.execCommand(command)),
        );
    parts.push(button('Link', link ? 'Change the link' : 'Make a link', () => this.askForLink()));
    if (link) parts.push(button('Unlink', 'Remove the link', () => this.#editor.setLink('')));
    this.#element.className = 'turner-writing-menu bar';
    this.#element.setAttribute('role', 'toolbar');
    this.#element.setAttribute('aria-label', 'Look of the selected words');
    this.#element.replaceChildren(...parts);
  }

  #drawLink(): void {
    if (!this.#isNew('link')) return;
    const form = element('form', 'address');
    const field = element('input', '');
    field.type = 'text';
    field.inputMode = 'url';
    field.autocapitalize = 'off';
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.placeholder = 'Paste or type an address';
    field.setAttribute('aria-label', 'Address of the link');
    field.value = this.#editor.link ?? '';
    const finish = () => {
      this.#asking = false;
      this.#editor.focus();
      this.show();
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const typed = field.value.trim();
      const address = safeHref(typed) ?? '';
      if (typed && !/^(https?|mailto):/i.test(address)) {
        field.setAttribute('aria-invalid', 'true');
        return;
      }
      this.#asking = false;
      this.#editor.setLink(address);
      finish();
    });
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      finish();
    });
    field.addEventListener('blur', () => {
      if (!this.#asking) return;
      this.#asking = false;
      this.show();
    });
    form.append(field);
    const set = button('Set', 'Set the link', () => form.requestSubmit());
    form.append(set);
    this.#element.className = 'turner-writing-menu bar';
    this.#element.setAttribute('role', 'dialog');
    this.#element.setAttribute('aria-label', 'Link');
    this.#element.replaceChildren(form);
  }
}

function button(sign: string, label: string, act: () => void): HTMLButtonElement {
  const made = element('button', '');
  made.type = 'button';
  made.textContent = sign;
  made.title = label;
  made.setAttribute('aria-label', label);
  made.addEventListener('click', act);
  return made;
}

function element<K extends keyof HTMLElementTagNameMap>(
  name: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const made = document.createElement(name);
  if (className) made.className = className;
  return made;
}
