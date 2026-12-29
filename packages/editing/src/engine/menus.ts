import {
  type MenuState,
  runSlash,
  safeHref,
  slashMatches,
  type SlashState,
} from '@parasolui/editor';
import type { BookIcon, InlineStyle } from '@turner/core';
import type { Editor } from './editor.ts';
import { dress } from './look.ts';
import { dateMention, dateRows, type Known, loadNaturalDates, noteRows } from './mention.ts';

/** Where something is in the window, px. */
export interface Anchor {
  x: number;
  top: number;
  bottom: number;
}

export interface MenuHost {
  /** Where a position of the editor's document is seen, or null while its page is not. */
  anchorOf(position: number): Anchor | null;
  /** The notes that can be mentioned. */
  notes(): readonly Known[];
}

interface Row {
  id: string;
  label: string;
  hint?: string;
  icon?: Known['icon'];
  /** The first of another sort. */
  apart?: boolean;
  pick(slash: SlashState): void;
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
  #rows: Row[] = [];
  #chosen = 0;
  #query: string | undefined;
  /** What is in the element now. */
  #shown: 'slash' | 'bar' | 'link' | 'date' | null = null;
  #learned = false;
  #asking: 'link' | 'date' | null = null;
  /** What the date that is asked for replaces. */
  #dated: { from: number; to: number } | null = null;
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
    const query = slash ? slash.kind + slash.query : undefined;
    if (query !== this.#query) this.#chosen = 0;
    this.#query = query;
    this.#rows = !slash ? [] : slash.kind === 'block' ? this.#kinds(slash) : this.#mentions(slash);
    this.show();
  }

  #kinds({ query, from, to }: SlashState): Row[] {
    const { view } = this.#editor;
    return slashMatches(view.state, query, { from, to }).map((item) => ({
      id: item.id,
      label: item.label,
      hint: item.hint,
      pick: (slash) => void runSlash(view, slash, item),
    }));
  }

  #mentions({ query, trigger }: SlashState): Row[] {
    const editor = this.#editor;
    if (!editor.takesMentions) return [];
    const rows: Row[] = [];
    if (trigger === '@') {
      this.#learnDates();
      for (const { start, ...row } of dateRows(query))
        rows.push({
          ...row,
          pick: (at) => editor.mention(at, dateMention(start, editor.language)),
        });
      if (/^(pick|date|calendar|$)/.test(query))
        rows.push({ id: 'pick', label: 'Pick a date', pick: (at) => this.#askForDate(at) });
    }
    const dates = rows.length;
    for (const { id, title, icon } of noteRows(this.#host.notes(), query))
      rows.push({
        id: `note:${id}`,
        label: title.trim(),
        icon,
        apart: dates > 0 && rows.length === dates,
        pick: (at) => editor.mention(at, { text: title.trim(), mention: { type: 'page', id } }),
      });
    return rows;
  }

  /** Fetches what reads phrases, and looks again at the one there is. Without it, plain dates still do. */
  #learnDates(): void {
    if (this.#learned) return;
    this.#learned = true;
    loadNaturalDates().then(
      () => this.#element.isConnected && !this.#asking && this.update(this.#state),
      () => (this.#learned = false),
    );
  }

  /** While the list is open, it has the keys that choose from it, also when these are quicker than the page. */
  key(event: KeyboardEvent): boolean {
    const { slash } = this.#state;
    if (!this.open || !slash || event.ctrlKey || event.metaKey || event.altKey) return false;
    const count = this.#rows.length;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        this.#chosen = (this.#chosen + (event.key === 'ArrowDown' ? 1 : count - 1)) % count;
        this.#mark();
        return true;
      case 'Enter':
      case 'Tab':
        this.#rows[this.#chosen]!.pick(slash);
        return true;
    }
    return false;
  }

  /** Whether Escape is to close the list rather than the writing. */
  get open(): boolean {
    return this.#rows.length > 0 && !this.#asking;
  }

  askForLink(): void {
    this.#ask('link');
  }

  #askForDate({ from, to }: SlashState): void {
    this.#dated = { from, to };
    this.#ask('date');
    try {
      this.#element.querySelector('input')?.showPicker();
    } catch {
      // The browser wants another press for it. The field can be typed in meanwhile.
    }
  }

  #ask(what: 'link' | 'date'): void {
    this.#asking = what;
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
    const wanted = this.#asking ?? (this.#rows.length > 0 ? 'slash' : bar ? 'bar' : null);
    const words = wanted === 'slash' ? slash! : wanted === 'date' ? this.#dated! : { from, to };
    const [begin, end] = [words.from, words.to];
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
    else if (wanted === 'date') this.#drawDate();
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
    if (!this.#isNew(`list ${this.#rows.map(({ id, label }) => id + label)}`)) return this.#mark();
    const rows = this.#rows.map(({ label, hint, icon, apart, pick }, i) => {
      const row = element('div', apart ? 'row apart' : 'row');
      row.id = `${this.#id}-${i}`;
      row.setAttribute('role', 'option');
      const name = element('span', 'name');
      if (icon) name.append(iconOf(icon), ' ');
      name.append(label);
      row.append(name);
      if (hint) {
        const aside = element('kbd', '');
        aside.textContent = hint;
        row.append(aside);
      }
      row.addEventListener('click', () => pick(this.#state.slash ?? slash));
      row.addEventListener('pointermove', () => {
        if (this.#chosen === i) return;
        this.#chosen = i;
        this.#mark();
      });
      return row;
    });
    this.#element.className = 'turner-writing-menu list';
    this.#element.setAttribute('role', 'listbox');
    this.#element.setAttribute('aria-label', slash.kind === 'mention' ? 'Mention' : 'Turn into');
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
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const typed = field.value.trim();
      const address = safeHref(typed) ?? '';
      if (typed && !/^(https?|mailto):/i.test(address)) {
        field.setAttribute('aria-invalid', 'true');
        return;
      }
      this.#editor.setLink(address);
      this.#answered();
    });
    const set = button('Set', 'Set the link', () => form.requestSubmit());
    this.#listenTo(field);
    form.append(field, set);
    this.#element.className = 'turner-writing-menu bar';
    this.#element.setAttribute('role', 'dialog');
    this.#element.setAttribute('aria-label', 'Link');
    this.#element.replaceChildren(form);
  }

  #drawDate(): void {
    if (!this.#isNew('date')) return;
    const form = element('form', 'date');
    const field = element('input', '');
    field.type = 'date';
    field.required = true;
    field.value = dateRows('today')[0]!.start;
    field.setAttribute('aria-label', 'Date to mention');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(field.value)) return;
      const place = this.#dated!;
      this.#answered();
      this.#editor.mention(place, dateMention(field.value, this.#editor.language));
    });
    this.#listenTo(field);
    form.append(
      field,
      button('Set', 'Mention the date', () => form.requestSubmit()),
    );
    this.#element.className = 'turner-writing-menu bar';
    this.#element.setAttribute('role', 'dialog');
    this.#element.setAttribute('aria-label', 'Date');
    this.#element.replaceChildren(form);
  }

  #answered(): void {
    this.#asking = null;
    this.#editor.focus();
    this.show();
  }

  #listenTo(field: HTMLInputElement): void {
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      this.#answered();
    });
    field.addEventListener('blur', () => {
      if (!this.#asking) return;
      this.#asking = null;
      this.show();
    });
  }
}

function iconOf(icon: BookIcon): Node | string {
  if ('emoji' in icon) return icon.emoji;
  const picture = element('img', '');
  picture.alt = '';
  picture.src = icon.url;
  return picture;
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
