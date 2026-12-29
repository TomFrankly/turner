/**
 * What an extension is: a plain object that adds nodes, marks, keys, input rules, plugins, node
 * views, named commands, menu items, paste handlers, UI and Markdown rules to an editor. Core
 * (create.ts) builds one editor from a list of them; ARCHITECTURE.md says how.
 *
 * New in the restructure; the shape is ARCHITECTURE.md's, with the slots a docs
 * editor needs (slash and bar items with groups, icons and keys, UI, Markdown rules) added.
 */
import type { InputRule } from 'prosemirror-inputrules';
import type { AttributeSpec, MarkSpec, Node, NodeSpec, Schema } from 'prosemirror-model';
import type { MarkdownRules } from './markdown';
import type { Command, EditorState, Plugin, Transaction } from 'prosemirror-state';
import type { EditorProps, NodeViewConstructor } from 'prosemirror-view';
import type { EditorOptions } from './options';
import type { Services } from './services';

/** A command for one key. `run` is a command, or the name of one in the registry (commands.ts). */
export type KeyBinding = { run: Command | string; priority?: number };

/** A named command: what a menu, a command bar, a shortcuts list and a test call it by. */
export type CommandSpec = {
	run: Command;
	/** What a menu or a command bar shows. */
	label?: string;
	/** The keys it's bound to, as data (`['Mod-b']`); `keys()` binds them. */
	keys?: string[];
	/**
	 * Its changes are one undo step of their own, named this (core/steps.ts); default the
	 * label. false: not a step (Undo and Redo, which move through the steps).
	 */
	step?: string | false;
};

/** A plugin, or a plugin with its place: higher runs first (the bands are in ARCHITECTURE.md). */
export type PluginEntry = Plugin | { plugin: Plugin; priority: number };

/** An input rule, or one with its place among the others (higher runs first). */
export type RuleEntry = InputRule | { rule: InputRule; priority: number };

/** A paste or drop handler. Each becomes its own plugin, in priority order (higher sees it first). */
export type PasteHandler = { name: string; priority: number } & Pick<EditorProps, 'transformPastedHTML' | 'handlePaste' | 'handleDrop'>;

/** One row of the `/` menu. `run` is a command, or a picker the host opens. */
export type SlashItem = {
	id: string;
	label: string;
	hint: string;
	words: string;
	run: Command | 'pick-image' | 'pick-video';
	/** The heading it sits under ("Basic", "Media"). */
	group?: string;
	/** A Lucide icon name (`lucide:heading-1`). */
	icon?: string;
	/** Its keys, shown on the row. */
	keys?: string[];
	/**
	 * Short names people type out of habit (`h1`, `#`, `ul`, `-`, `---`): typed whole, the row comes
	 * first; typed in part, it comes after the rows whose name starts with the query.
	 */
	aliases?: string[];
	/** Offered only on a line with no other text than the `/query` (a block that takes the line's place). */
	emptyLine?: boolean;
	/** Offered only where this says it can go (the caret's block, the `/query` still in it): a table not in a table. */
	fits?: (state: EditorState) => boolean;
};

/** One button of the selection (format) bar. */
export type BarItem = {
	id: string;
	label: string;
	/** The mark it toggles, so the bar can show it pressed; or a command of its own. */
	mark?: string;
	run?: Command;
	/** A Lucide icon name (`lucide:bold`). */
	icon?: string;
	/** Its keys, as data (`['Mod-b']`); the bar's tooltip shows the first. */
	keys?: string[];
	isActive?: (state: EditorState) => boolean;
};

/**
 * One tool of the keyboard toolbar (a phone's bar on its on-screen keyboard), after the page's
 * own: an app's Record, a block of its own. `run` is a command, given the view as ever, so it can
 * open the app's own UI too.
 */
export type KeyboardItem = {
	id: string;
	label: string;
	/** A Lucide icon name (`lucide:<name>`), one the kit's base icons have: the bar is icons. */
	icon: string;
	run: Command;
	/** Shown pressed while true. */
	isActive?: (state: EditorState) => boolean;
	/** Offered only where this says it applies (a code block takes none of it). */
	fits?: (state: EditorState) => boolean;
};

/** A Svelte component an extension mounts beside the editor (a find bar, a table menu). Typed loosely so core needs no Svelte. */
export type UIComponent = (...args: never[]) => unknown;

/** Markdown rules per extension (core/markdown.ts has the shape; markdown/ reads and writes with them). */
export type { MarkdownRules } from './markdown';

/** What every hook below gets: the schema, the editor's options and services, and the command registry. */
export type EditorContext = {
	schema: Schema;
	options: EditorOptions;
	services: Services;
	commands: ReadonlyMap<string, CommandSpec>;
};

export interface Extension {
	name: string;
	/** Other extensions it needs (`paragraph`). */
	requires?: string[];
	/**
	 * Extensions (by name) this one stands in for: they are left out of the editor and its schema
	 * wherever they come in the list (core/replaces.ts). A collaborative binding replaces `history`
	 * with its own per-user undo. An extension that replaces nothing changes nothing.
	 */
	replaces?: string[];
	/**
	 * The document the editor opens with, in place of the one it was given (`EditorOptions.doc`):
	 * for an extension that owns the document, a collaborative one read from its shared copy.
	 * Called once per editor, after `plugins`, with this editor's context (so its schema). The first
	 * extension that returns a document wins; null or undefined leaves the given one.
	 */
	doc?(ctx: EditorContext): Node | null | undefined;
	/**
	 * This change came from somewhere else, not from this person's own editing here: a
	 * collaborator's change or a shared undo arriving through a collaborative binding. Rules that
	 * hold this person's editing to part of the page (a shown section, extensions/section) let it
	 * through and catch up with it, so the editor never drifts from the shared document.
	 */
	remote?(tr: Transaction): boolean;
	/** Added to the schema in the preset's order. */
	nodes?: Record<string, NodeSpec>;
	marks?: Record<string, MarkSpec>;
	/** Attributes added to every block node (group `block`) in the schema, whichever extension adds it: a block id. */
	blockAttrs?: Record<string, AttributeSpec>;
	keys?(ctx: EditorContext): Record<string, KeyBinding | KeyBinding[]>;
	inputRules?(ctx: EditorContext): RuleEntry[];
	plugins?(ctx: EditorContext): PluginEntry[];
	nodeViews?(ctx: EditorContext): Record<string, NodeViewConstructor>;
	commands?(ctx: EditorContext): Record<string, CommandSpec>;
	slashItems?(ctx: EditorContext): SlashItem[];
	barItems?(ctx: EditorContext): BarItem[];
	/** Tools for the keyboard toolbar on a touch screen, after the page's own (KeyboardToolbar, or a host's). */
	keyboardItems?(ctx: EditorContext): KeyboardItem[];
	paste?(ctx: EditorContext): PasteHandler[];
	/** Svelte components ui/PageEditor renders beside the editor; each gets `{ view }`. */
	ui?: UIComponent[];
	markdown?: MarkdownRules;
}
