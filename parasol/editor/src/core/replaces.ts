/**
 * An extension may stand in for others (`replaces: ['history']`): those are left out of the list
 * before the schema, the keys, the plugins and the commands are built from it. A list where nothing
 * replaces anything comes back as it is (the same array), so the schema cache and every editor
 * without a stand-in are unchanged.
 *
 * New for the collaborative page (Flybase spike): a Yjs binding brings its own per-user undo and
 * leaves out the editor's history.
 */
import type { Extension } from './extension';

/** The list without the extensions another one in it replaces. */
export function withoutReplaced(extensions: readonly Extension[]): readonly Extension[] {
	let gone: Set<string> | null = null;
	for (const e of extensions) for (const name of e.replaces ?? []) (gone ??= new Set()).add(name);
	if (!gone) return extensions;
	const out = extensions.filter((e) => !gone!.has(e.name));
	return out;
}
