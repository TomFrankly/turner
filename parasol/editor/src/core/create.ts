/**
 * Makes an editor from a list of extensions: the schema, the command registry, one input-rules
 * plugin and one merged keymap, every other plugin in priority order, the node views, and the
 * view itself. `buildEditor` gives the pieces without a view (for tests and `editorPlugins`).
 *
 * New in the restructure; the view's attributes and `dispatchTransaction` are the
 * old editor.ts `createEditor`'s.
 */
import { inputRules } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { Node, Schema } from 'prosemirror-model';
import { EditorState, type Plugin } from 'prosemirror-state';
import { EditorView, type NodeViewConstructor } from 'prosemirror-view';
import { readyDoc } from '../model/ids';
import type { CommandSpec, EditorContext, Extension, RuleEntry } from './extension';
import { blockGapsPlugin } from './gaps';
import { hideSelection } from './hidden-selection';
import { mergeKeys } from './keys';
import type { EditorOptions } from './options';
import { drawByBlock } from './page-update';
import { orderPlugins, type PlacedPlugin } from './plugins';
import { RELOAD, runtimePlugin } from './runtime';
import { buildSchema } from './schema';
import { withoutReplaced } from './replaces';
import { resolveServices } from './services';
import { asStep } from './steps';

export type BuiltEditor = { ctx: EditorContext; plugins: PlacedPlugin[]; nodeViews: Record<string, NodeViewConstructor>; extensions: readonly Extension[] };

/**
 * The editor's named commands from every extension; a later extension's command of the same name
 * replaces an earlier one. Each runs as one undo step named for it (core/steps.ts), however
 * it's run: a key, a menu, `editor.commands`.
 */
function collectCommands(extensions: readonly Extension[], ctx: EditorContext): Map<string, CommandSpec> {
	const commands = new Map<string, CommandSpec>();
	for (const e of extensions)
		for (const [name, spec] of Object.entries(e.commands?.(ctx) ?? {})) {
			const step = spec.step ?? spec.label ?? name;
			commands.set(name, step === false ? spec : { ...spec, run: asStep(step, spec.run) });
		}
	return commands;
}

const ruleOf = (r: RuleEntry) => ('rule' in r ? r.rule : r);
const rulePriority = (r: RuleEntry) => ('rule' in r ? r.priority : 0);

/** Everything but the view. `options` may be partial (only what the extensions read). */
export function buildEditor(given: readonly Extension[], options: Partial<EditorOptions>, schema: Schema = buildSchema(given)): BuiltEditor {
	// Extensions another one stands in for (`replaces`, core/replaces.ts) are left out.
	const extensions = withoutReplaced(given);
	const commands = new Map<string, CommandSpec>();
	const ctx: EditorContext = { schema, options: options as EditorOptions, services: resolveServices(options.services), commands };
	for (const [name, spec] of collectCommands(extensions, ctx)) commands.set(name, spec);

	const rules = extensions.flatMap((e) => e.inputRules?.(ctx) ?? []);
	const sortedRules = rules.map((r, i) => ({ r, i })).sort((a, b) => rulePriority(b.r) - rulePriority(a.r) || a.i - b.i).map(({ r }) => ruleOf(r));
	const core: PlacedPlugin[] = [
		// Carries the context, menu items and UI (no props, so its place changes nothing); first so it's easy to find.
		{ plugin: runtimePlugin({ ctx, extensions, slashItems: extensions.flatMap((e) => e.slashItems?.(ctx) ?? []), barItems: extensions.flatMap((e) => e.barItems?.(ctx) ?? []), keyboardItems: extensions.flatMap((e) => e.keyboardItems?.(ctx) ?? []), ui: extensions.flatMap((e) => e.ui ?? []) }), priority: Infinity, from: 'core:runtime' },
		// 150: after the paste handlers and the mention space (200), before the keymap: a typed `# ` is a rule's before it's a key's.
		{ plugin: inputRules({ rules: sortedRules }), priority: 150, from: 'core:input-rules' },
		// 100: the one merged keymap, then the base keymap inside it (keys.ts).
		{ plugin: keymap(mergeKeys(extensions, ctx)), priority: 100, from: 'core:keymap' },
		// 2000: a view that draws classes only (no props), first of the views to update, so the gaps
		// a change moves blocks by are in place before any later view measures (the grip, the column handles).
		{ plugin: blockGapsPlugin(), priority: 2000, from: 'core:gaps' },
		// Decorations only, so its place changes nothing.
		{ plugin: hideSelection((state) => !state.selection.visible), priority: 30, from: 'core:hidden-selection' },
	];
	const nodeViews: Record<string, NodeViewConstructor> = {};
	for (const e of extensions) Object.assign(nodeViews, e.nodeViews?.(ctx));
	return { ctx, plugins: orderPlugins(extensions, ctx, core), nodeViews, extensions };
}

/** The editor: a view over `o.doc` in `mount`, made of `extensions`. */
export function mountEditor(mount: HTMLElement, extensions: readonly Extension[], o: EditorOptions): EditorView {
	const built = buildEditor(extensions, o, o.doc.type.schema);
	const { plugins, nodeViews } = built;
	// An extension that owns the document (a collaborative one) gives the one to open with.
	const doc = openingDoc(built) ?? readyDoc(o.doc);
	const view: EditorView = new EditorView(mount, {
		state: EditorState.create({ doc, plugins: plugins.map((p) => p.plugin) }),
		// data-focus-park: a text editor shows focus with its caret and selection, as text fields' insides do.
		attributes: { class: 'pm-doc', 'data-focus-park': '', spellcheck: 'true', 'aria-label': o.label ?? 'Page', role: 'textbox', 'aria-multiline': 'true' },
		nodeViews,
		dispatchTransaction(tr) {
			const before = view.state;
			const next = before.apply(tr);
			view.updateState(next);
			drawByBlock(view);
			o.ontransaction?.(tr, before, next);
			if (tr.docChanged && !tr.getMeta(RELOAD)) o.onchange(next.doc);
		},
	});
	drawByBlock(view);
	return view;
}

/** The document an extension gives the editor to open with (`Extension.doc`), if one does. */
function openingDoc(built: BuiltEditor): Node | null {
	for (const e of built.extensions) {
		const doc = e.doc?.(built.ctx);
		if (doc) return doc;
	}
	return null;
}

/** Shows another document (another piece, or an edit made elsewhere) without calling `onchange`, with a fresh undo history. */
export function loadDoc(view: EditorView, doc: Node): void {
	view.updateState(EditorState.create({ doc: readyDoc(doc), plugins: view.state.plugins }));
	drawByBlock(view);
}

/** The plugins alone, in order. */
export const pluginsOf = (built: BuiltEditor): Plugin[] => built.plugins.map((p) => p.plugin);
