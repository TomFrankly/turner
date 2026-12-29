import type { InputRule } from 'prosemirror-inputrules';
import type {
  AttributeSpec,
  Mark,
  MarkSpec,
  MarkType,
  Node,
  NodeSpec,
  Schema,
} from 'prosemirror-model';
import type { Command, EditorState, Plugin, Transaction } from 'prosemirror-state';
import type { EditorProps, EditorView } from 'prosemirror-view';

export { history as undoHistory } from 'prosemirror-history';
export { InputRule } from 'prosemirror-inputrules';
export { Node, Schema } from 'prosemirror-model';
export type { Mark, MarkSpec, NodeSpec } from 'prosemirror-model';
export { EditorState, Plugin, TextSelection } from 'prosemirror-state';
export type { Command, EditorState, Transaction } from 'prosemirror-state';
export { ReplaceStep } from 'prosemirror-transform';
export type { EditorView } from 'prosemirror-view';

export interface SlashItem {
  id: string;
  label: string;
  /** What typed at the start of a line does the same. */
  hint: string;
  words: string;
  run: Command | 'pick-image' | 'pick-video';
  group?: string;
  icon?: string;
  aliases?: string[];
  fits?: (state: EditorState) => boolean;
}

export interface BarItem {
  id: string;
  label: string;
  mark?: string;
  run?: Command;
  keys?: string[];
}

export interface CommandSpec {
  run: Command;
  label?: string;
}

export interface EditorContext {
  schema: Schema;
}

export type RuleEntry = InputRule | { rule: InputRule; priority: number };

export type KeyBinding = { run: Command | string; priority?: number };

export interface MarkdownReader {
  schema: Schema;
  text(lines: string[]): Node[];
}

export interface MarkdownWriter {
  inline(block: Node, lineBreak?: string): string;
}

export interface MarkdownRules {
  blocks?: {
    name: string;
    priority?: number;
    starts(lines: readonly string[], at: number): boolean;
    parse(
      lines: string[],
      at: number,
      reader: MarkdownReader,
    ): { node: Node | Node[] | null; lines: number } | null;
  }[];
  write?: Record<string, (node: Node, writer: MarkdownWriter) => string>;
}

export type PasteHandler = { name: string; priority: number } & Pick<
  EditorProps,
  'transformPastedHTML' | 'handlePaste' | 'handleDrop'
>;

export interface Extension {
  name: string;
  nodes?: Record<string, NodeSpec>;
  marks?: Record<string, MarkSpec>;
  blockAttrs?: Record<string, AttributeSpec>;
  keys?(context: EditorContext): Record<string, KeyBinding | KeyBinding[]>;
  inputRules?(context: EditorContext): RuleEntry[];
  /** Higher priorities run first. */
  plugins?(context: EditorContext): (Plugin | { plugin: Plugin; priority: number })[];
  slashItems?(context: EditorContext): SlashItem[];
  paste?(context: EditorContext): PasteHandler[];
  markdown?: MarkdownRules;
}

export interface SlashState {
  kind: 'block' | 'mention';
  /** What opened the list of a mention. After brackets it is of pages alone. */
  trigger?: '@' | '[[';
  query: string;
  /** Where the `/` is, and where what was typed after it ends. */
  from: number;
  to: number;
}

export interface BarState {
  active: Record<string, boolean>;
  href: string | null;
  /** There is only a caret, in a link. */
  caretInLink: boolean;
}

export interface MenuState {
  bar: BarState | null;
  slash: SlashState | null;
}

export interface EditorOptions {
  doc: Node;
  label?: string;
  onchange(doc: Node): void;
  ontransaction?(transaction: Transaction, before: EditorState, after: EditorState): void;
  onmenus(state: MenuState): void;
  onslashkey(event: KeyboardEvent, slash: SlashState): boolean;
  onlinkfield?(view: EditorView): void;
}

export function mountEditor(
  mount: HTMLElement,
  extensions: readonly Extension[],
  options: EditorOptions,
): EditorView;
export function buildEditor(
  extensions: readonly Extension[],
  options: Partial<EditorOptions>,
): { plugins: { plugin: Plugin }[] };
export function buildSchema(extensions: readonly Extension[]): Schema;
/** Whatever `work` changes is one step for undo. */
export function inStep<T>(label: string, work: () => T): T;
export function barItemsOf(state: EditorState): BarItem[];
export function commandsOf(state: EditorState): ReadonlyMap<string, CommandSpec>;
export function ruleRefused(
  state: EditorState,
  start: number,
  end: number,
  kind?: 'block' | 'inline',
): boolean;
/** Gives every block an id of its own after each change. */
export function blockIdsPlugin(makeId?: () => string): Plugin;
/** Makes a change one step for undo. */
export function atomic(transaction: Transaction, label: string): Transaction;
export const undo: Command;
export const redo: Command;
export function linkAround(
  state: EditorState,
  position: number,
): { from: number; to: number; href: string; mark: Mark } | null;
export function safeHref(address: string): string | null | undefined;
/** Sets the link of what is selected or of the link with the caret, or removes it if the address is empty. */
export function setLink(view: EditorView, address: string): void;
export function toggle(name: 'strong' | 'em' | 'underline' | 'strikethrough' | 'code'): Command;
export function markActive(state: EditorState, type: MarkType): boolean;
export function slashMatches(
  state: EditorState,
  query: string,
  range?: { from: number; to: number } | null,
): SlashItem[];
export function runSlash(view: EditorView, slash: SlashState, item: SlashItem): unknown;
/** Days and times for what is typed after `@`. The ids are `date:` and `now`, `today`, `2026-02-24` or `2026-02-24T16:30`. */
export function dateHits(query: string, now?: Date): { id: string; label: string; hint?: string }[];
/** Once it is loaded, `dateHits` also reads phrases such as "next friday". */
export function loadNaturalDates(): Promise<void>;
export function looksLikeMarkdown(text: string): boolean;
export function textToBlocks(text: string, schema: Schema): Node[] | null;
export function nodesFromHtml(view: EditorView, html: string): Node[];
/** An address with nothing around it, or null. */
export function standaloneUrl(text: string): string | null;

export const externalHtml: PasteHandler;
export const listHtml: PasteHandler;
export const clipboard: Extension;
export const hardBreak: Extension;
export const heading: Extension;
export const history: Extension;
export const link: Extension;
export const list: Extension;
export const marks: Extension;
export const menus: Extension;
export const paragraph: Extension;
export const smartInput: Extension;
export const softKeyboard: Extension;
