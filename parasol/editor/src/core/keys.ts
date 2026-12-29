/**
 * Merges every extension's keys into one keymap. For each key the commands from all extensions
 * chain in priority order (highest first; ties keep the preset's order), and ProseMirror's base
 * keymap runs after all of them. So Enter is one chain built from the media, paragraph, list,
 * heading, quote and code extensions, as the old keymap.ts wrote by hand.
 *
 * New in the restructure. `normalize` copies prosemirror-keymap's `normalizeKeyName`
 * (so `Shift-Mod-z` and `Mod-Shift-z` are one key), which it doesn't export.
 */
import { baseKeymap, chainCommands } from 'prosemirror-commands';
import type { Command } from 'prosemirror-state';
import type { CommandSpec, EditorContext, Extension, KeyBinding } from './extension';

const mac = typeof navigator !== 'undefined' && /Mac|iP(hone|[oa]d)/.test(navigator.platform);

/** A key's one spelling: `Mod` read for this platform, modifiers in prosemirror-keymap's order. */
export function normalize(name: string): string {
	const parts = name.split(/-(?!$)/);
	let result = parts[parts.length - 1];
	if (result === 'Space') result = ' ';
	let alt = false, ctrl = false, shift = false, meta = false;
	for (const mod of parts.slice(0, -1)) {
		if (/^(cmd|meta|m)$/i.test(mod)) meta = true;
		else if (/^a(lt)?$/i.test(mod)) alt = true;
		else if (/^(c|ctrl|control)$/i.test(mod)) ctrl = true;
		else if (/^s(hift)?$/i.test(mod)) shift = true;
		else if (/^mod$/i.test(mod)) (mac ? (meta = true) : (ctrl = true));
		else throw new Error('Unrecognized modifier name: ' + mod);
	}
	if (alt) result = 'Alt-' + result;
	if (ctrl) result = 'Ctrl-' + result;
	if (meta) result = 'Meta-' + result;
	if (shift) result = 'Shift-' + result;
	return result;
}

/** A binding for a letter key and its capital (Caps Lock on), as the old keymap's `both` did. */
export function both(key: string, binding: KeyBinding): Record<string, KeyBinding> {
	return { [key]: binding, [key.replace(/.$/, (c) => c.toUpperCase())]: binding };
}

export type MergedKey = { key: string; chain: Array<{ from: string; priority: number; run: Command | string }> };

/** Every key's chain, in the order it runs (without the base keymap). For the keymap and for tests. */
export function keyChains(extensions: readonly Extension[], ctx: EditorContext): MergedKey[] {
	const byKey = new Map<string, MergedKey['chain']>();
	for (const e of extensions) {
		for (const [name, value] of Object.entries(e.keys?.(ctx) ?? {})) {
			const key = normalize(name);
			const list = byKey.get(key) ?? [];
			for (const b of Array.isArray(value) ? value : [value]) list.push({ from: e.name, priority: b.priority ?? 0, run: b.run });
			byKey.set(key, list);
		}
	}
	// Array sort is stable: equal priorities keep the order the extensions are listed in.
	return [...byKey].map(([key, chain]) => ({ key, chain: chain.sort((a, b) => b.priority - a.priority) }));
}

function resolve(run: Command | string, commands: ReadonlyMap<string, CommandSpec>): Command {
	if (typeof run !== 'string') return run;
	const spec = commands.get(run);
	if (!spec) throw new Error(`[editor] a key is bound to the command "${run}", which no extension adds`);
	return spec.run;
}

/** The merged keymap's bindings: each key's chain, then the base keymap's command for it. */
export function mergeKeys(extensions: readonly Extension[], ctx: EditorContext): Record<string, Command> {
	const out: Record<string, Command> = {};
	const chains = new Map(keyChains(extensions, ctx).map((m) => [m.key, m.chain.map((b) => resolve(b.run, ctx.commands))]));
	// Last: the base keymap (-100, the fallback band), after every extension's binding for the key.
	for (const [name, cmd] of Object.entries(baseKeymap)) {
		const key = normalize(name);
		chains.set(key, [...(chains.get(key) ?? []), cmd]);
	}
	for (const [key, cmds] of chains) out[key] = cmds.length === 1 ? cmds[0] : chainCommands(...cmds);
	return out;
}
