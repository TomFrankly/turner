/**
 * What `createEditor` takes. Core's own fields are here; an extension that needs one of its own
 * (the placeholder's text, the menus' callbacks) adds it with
 * `declare module '../../core/options' { interface EditorOptions { … } }`, so this file never
 * names a feature. The fields are those of the old editor.ts `EditorOptions`.
 */
import type { Node } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import type { Extension } from './extension';
import type { Services } from './services';

export interface EditorOptions {
	doc: Node;
	/** What a screen reader calls the editor. */
	label?: string;
	/** Every change to the document (not to the selection). */
	onchange: (doc: Node) => void;
	/** Every transaction applied, with the states either side (the undo list, ui/history.svelte.ts). */
	ontransaction?: (tr: Transaction, before: EditorState, after: EditorState) => void;
	/**
	 * What the editor is made of; the page preset by default. Also typed as `unknown[]` because the
	 * test harness (testing/editor.ts) passes its list untyped; `extensionsOf` checks each one.
	 */
	extensions?: Extension[] | unknown[];
	/** This editor's uploads, media paths and mentions, over the global defaults (services.ts). */
	services?: Partial<Services>;
}

/** The options' extensions, checked: each must at least have a name. Null when none were given. */
export function extensionsOf(o: Pick<EditorOptions, 'extensions'>): readonly Extension[] | null {
	if (!o.extensions) return null;
	for (const e of o.extensions) if (!e || typeof (e as Extension).name !== 'string') throw new Error('[editor] `extensions` holds something that is not an extension');
	return o.extensions as readonly Extension[];
}
