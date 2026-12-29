/**
 * Puts every extension's plugins (and paste handlers, each as a plugin of its own) in one order:
 * highest priority first, ties in the preset's order. Order matters in ProseMirror: the first
 * plugin whose `handleKeyDown`, `handlePaste` or `handleClick` says it handled the event wins.
 * The priorities each extension gives say why it sits where it does; the page preset's order is
 * the old editor.ts `editorPlugins` order, checked by plugins.test.ts.
 *
 * New in the restructure.
 */
import { Plugin } from 'prosemirror-state';
import type { EditorContext, Extension, PasteHandler, PluginEntry } from './extension';
import { notePaste } from './paste-trace';

export type PlacedPlugin = { plugin: Plugin; priority: number; from: string };

/** A paste handler as a plugin with only its paste props; its paste is noted in the trace (paste-trace.ts). */
export function pastePlugin(h: PasteHandler): Plugin {
	const { transformPastedHTML, handleDrop } = h;
	const paste = h.handlePaste;
	const handlePaste: PasteHandler['handlePaste'] = paste
		? function (view, event, slice) {
				const took = !!paste.call(this, view, event, slice);
				notePaste(view, h.name, took);
				return took;
			}
		: undefined;
	return new Plugin({ props: { transformPastedHTML, handlePaste, handleDrop } });
}

/** Checked by shape, not `instanceof`: a second copy of prosemirror-state makes a Plugin that isn't ours. */
const placed = (e: PluginEntry): e is { plugin: Plugin; priority: number } => 'priority' in e && 'plugin' in e;

/** The extensions' plugins and paste handlers, plus core's own (`extra`), in the order they run. */
export function orderPlugins(extensions: readonly Extension[], ctx: EditorContext, extra: PlacedPlugin[] = []): PlacedPlugin[] {
	const all: PlacedPlugin[] = [];
	for (const e of extensions) {
		for (const entry of e.plugins?.(ctx) ?? []) all.push(placed(entry) ? { ...entry, from: e.name } : { plugin: entry, priority: 0, from: e.name });
		for (const h of e.paste?.(ctx) ?? []) all.push({ plugin: pastePlugin(h), priority: h.priority, from: `${e.name}:${h.name}` });
	}
	all.push(...extra);
	return all.sort((a, b) => b.priority - a.priority);
}
