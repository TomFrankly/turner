/**
 * What an editor was built with, reachable from its state: its context (schema, options,
 * services, commands) and the menu items and UI its extensions and the host add. Kept in a
 * plugin's state (a plugin with no props, so it changes no behaviour), so any command or helper
 * that has the state finds them, and `loadDoc` carries them on with the plugins.
 *
 * Host items: `setHostSlashItems`, `setHostBarItems` and `setHostKeyboardItems` add an app's own
 * rows to every editor's `/` menu, format bar and keyboard toolbar.
 *
 * New in the restructure.
 */
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state';
import type { BarItem, CommandSpec, EditorContext, Extension, KeyboardItem, SlashItem, UIComponent } from './extension';
import { resolveServices, type Services } from './services';

export type Runtime = {
	ctx: EditorContext;
	extensions: readonly Extension[];
	slashItems: SlashItem[];
	barItems: BarItem[];
	keyboardItems?: KeyboardItem[];
	ui: UIComponent[];
};

const runtimeKey = new PluginKey<Runtime>('editor-runtime');

/** The plugin that carries an editor's runtime. */
export function runtimePlugin(rt: Runtime): Plugin {
	return new Plugin<Runtime>({ key: runtimeKey, state: { init: () => rt, apply: (_tr, value) => value } });
}

export const runtimeOf = (state: EditorState): Runtime | undefined => runtimeKey.getState(state);

/** The editor's services; the global defaults for a state built without `createEditor`. */
export const servicesOf = (state: EditorState): Services => runtimeOf(state)?.ctx.services ?? resolveServices();

/** Set on the change that brings in an edit made elsewhere (`reloadDoc`): the page as the app has it now, not something to save. */
export const RELOAD = 'reload';

/** Whether a change came from somewhere else (a collaborator, a shared undo, a newer page from the app): `reloadDoc`'s, or an extension's `remote` says so. */
export const isRemote = (state: EditorState, tr: Transaction): boolean => !!tr.getMeta(RELOAD) || !!runtimeOf(state)?.extensions.some((e) => e.remote?.(tr));

/** The editor's named commands. */
export const commandsOf = (state: EditorState): ReadonlyMap<string, CommandSpec> => runtimeOf(state)?.ctx.commands ?? new Map();

let hostSlash: SlashItem[] = [];
let hostBar: BarItem[] = [];
let hostKeyboard: KeyboardItem[] = [];

/** Adds an app's own rows to every editor's `/` menu, after the extensions' rows. */
export const setHostSlashItems = (items: SlashItem[]): void => void (hostSlash = items);
/** Adds an app's own buttons to every editor's format bar, after the extensions' buttons. */
export const setHostBarItems = (items: BarItem[]): void => void (hostBar = items);
/** Adds an app's own tools to every editor's keyboard toolbar, after the extensions' tools. */
export const setHostKeyboardItems = (items: KeyboardItem[]): void => void (hostKeyboard = items);

export const slashItemsOf = (state: EditorState): SlashItem[] => [...(runtimeOf(state)?.slashItems ?? []), ...hostSlash];
export const barItemsOf = (state: EditorState): BarItem[] => [...(runtimeOf(state)?.barItems ?? []), ...hostBar];
/** The keyboard toolbar's extra tools that apply where the caret is: the extensions', then the host's. */
export const keyboardItemsOf = (state: EditorState): KeyboardItem[] => [...(runtimeOf(state)?.keyboardItems ?? []), ...hostKeyboard].filter((item) => !item.fits || item.fits(state));
export const uiOf = (state: EditorState): UIComponent[] => runtimeOf(state)?.ui ?? [];
