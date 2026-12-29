/**
 * Code blocks' app-wide defaults: whether lines wrap, whether they're numbered, whether a tall block
 * starts collapsed, whether Tab indents and by how many spaces. A block's own `wrap` and
 * `lineNumbers` are null until someone changes that block, so changing a default changes every
 * block nobody touched. The app sets them with the `codeBlocks` option (PageEditor's
 * `codeBlocks` prop) and changes them at runtime with `setCodeDefaults`, with no undo step.
 */
import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

export type CodeBlockDefaults = {
	/** Long lines wrap; off, they scroll sideways. */
	wrap: boolean;
	/** Lines are numbered in a gutter. */
	lineNumbers: boolean;
	/** A block taller than COLLAPSED_HEIGHT starts collapsed (it scrolls inside); Expand shows it all. */
	collapsed: boolean;
	/** Tab and Shift+Tab indent and outdent lines; off, Tab moves focus on as in a paragraph. */
	tabIndent: boolean;
	/** The spaces Tab inserts, and that pasted tabs become. */
	tabSize: number;
};

/** Today's look: lines wrap, no numbers, nothing collapsed; Tab indents by 2 spaces. */
export const CODE_DEFAULTS: Readonly<CodeBlockDefaults> = Object.freeze({ wrap: true, lineNumbers: false, collapsed: false, tabIndent: true, tabSize: 2 });

/** A collapsed block stops at this height (px) and scrolls inside. */
export const COLLAPSED_HEIGHT = 380;

declare module '../../core/options' {
	interface EditorOptions {
		/** Code blocks' defaults over CODE_DEFAULTS (extensions/code/defaults.ts). */
		codeBlocks?: Partial<CodeBlockDefaults>;
	}
}

export const codeDefaultsKey = new PluginKey<CodeBlockDefaults>('codeDefaults');

const clean = (d: Partial<CodeBlockDefaults> | undefined): Partial<CodeBlockDefaults> => {
	const out: Partial<CodeBlockDefaults> = {};
	for (const [k, v] of Object.entries(d ?? {})) if (v !== undefined && v !== null) (out as Record<string, unknown>)[k] = v;
	if (out.tabSize !== undefined) out.tabSize = Math.max(1, Math.min(8, Math.round(Number(out.tabSize)) || CODE_DEFAULTS.tabSize));
	return out;
};

export function codeDefaultsPlugin(initial?: Partial<CodeBlockDefaults>): Plugin<CodeBlockDefaults> {
	return new Plugin<CodeBlockDefaults>({
		key: codeDefaultsKey,
		state: {
			init: () => ({ ...CODE_DEFAULTS, ...clean(initial) }),
			apply: (tr, value) => {
				const change = tr.getMeta(codeDefaultsKey) as Partial<CodeBlockDefaults> | undefined;
				return change ? { ...value, ...clean(change) } : value;
			},
		},
	});
}

/** The defaults in this state (CODE_DEFAULTS in an editor without the code extension). */
export const codeDefaultsOf = (state: EditorState): CodeBlockDefaults => codeDefaultsKey.getState(state) ?? CODE_DEFAULTS;

/** Changes the defaults (the ones given; the rest stay). Blocks nobody set follow at once. */
export function setCodeDefaults(view: EditorView, change: Partial<CodeBlockDefaults>): void {
	const now = codeDefaultsOf(view.state);
	const next = { ...now, ...clean(change) };
	if ((Object.keys(next) as (keyof CodeBlockDefaults)[]).every((k) => next[k] === now[k])) return;
	view.dispatch(view.state.tr.setMeta(codeDefaultsKey, change).setMeta('addToHistory', false));
}

/** What a block shows: its own setting, else the default. */
export function codeBlockLook(attrs: { wrap?: unknown; lineNumbers?: unknown }, defaults: CodeBlockDefaults): { wrap: boolean; lineNumbers: boolean } {
	return {
		wrap: typeof attrs.wrap === 'boolean' ? attrs.wrap : defaults.wrap,
		lineNumbers: typeof attrs.lineNumbers === 'boolean' ? attrs.lineNumbers : defaults.lineNumbers,
	};
}

/** Tabs as the indent unit's spaces (pasted code), except where a tab means something (a Makefile's recipes). */
export function tabsToSpaces(text: string, tabSize: number, language = ''): string {
	if (/^(makefile|make|mk|go|tsv)$/i.test(language.trim())) return text;
	return text.replace(/\t/g, ' '.repeat(tabSize));
}
