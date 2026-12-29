/**
 * Builds one schema from a list of extensions: `doc` first, each extension's nodes and marks in
 * list order, `text` last. The same extensions (by identity) give the same Schema object, so the
 * preset's exported `schema` and an editor made from that preset share node types, and an
 * extension that adds no nodes or marks (a node view, a plugin) doesn't change the schema.
 * An extension's `blockAttrs` go on every node in the `block` group (a block id), but
 * not one whose spec sets `noBlockAttrs` (an unsupported block, kept exactly as it was read). A
 * node's own `unsetAttrs` (`{ heading: 0 }` on a toggle's summary) join them as attributes docJSON
 * leaves out while unset, so a new attribute doesn't change the JSON pages save.
 *
 * The node and mark specs sit in their extensions.
 */
import { Schema, type AttributeSpec, type MarkSpec, type NodeSpec } from 'prosemirror-model';
import type { Extension } from './extension';
import { UNREAD } from '../model/migrate';
import { withoutReplaced } from './replaces';

type Trie = { schema?: Schema; next: WeakMap<Extension, Trie> };
const cache: Trie = { next: new WeakMap() };

/** The schema these extensions make (cached: the same list gives the same schema). */
export function buildSchema(extensions: readonly Extension[]): Schema {
	// Markdown rules count too: markdown/ reads them from the schema (`extensionsOf`).
	// An extension another one replaces (core/replaces.ts) adds nothing.
	const parts = withoutReplaced(extensions).filter((e) => e.nodes || e.marks || e.markdown || e.blockAttrs);
	let at = cache;
	for (const e of parts) {
		let next = at.next.get(e);
		if (!next) at.next.set(e, (next = { next: new WeakMap() }));
		at = next;
	}
	return (at.schema ??= makeSchema(parts));
}

function makeSchema(parts: readonly Extension[]): Schema {
	const nodes: Record<string, NodeSpec> = { doc: { content: 'block+' } };
	const marks: Record<string, MarkSpec> = {};
	for (const e of parts) {
		for (const [name, spec] of Object.entries(e.nodes ?? {})) {
			if (name in nodes) throw new Error(`[editor] two extensions add the node "${name}" (the second is ${e.name})`);
			nodes[name] = spec;
		}
		for (const [name, spec] of Object.entries(e.marks ?? {})) {
			if (name in marks) throw new Error(`[editor] two extensions add the mark "${name}" (the second is ${e.name})`);
			marks[name] = spec;
		}
	}
	const blockAttrs: Record<string, AttributeSpec> = Object.assign({}, ...parts.map((e) => e.blockAttrs ?? {}));
	if (Object.keys(blockAttrs).length) {
		for (const [name, spec] of Object.entries(nodes)) if (isBlockSpec(spec)) nodes[name] = { ...spec, attrs: { ...spec.attrs, ...blockAttrs } };
	}
	if (!('text' in nodes)) nodes.text = { group: 'inline' };
	// What a saved node or mark says that this schema has no attribute for (a newer version of the
	// kit, an extension that's gone): kept on it and written back as it was (model/read.ts).
	for (const [name, spec] of Object.entries(nodes)) if (name !== 'text' && !spec.noBlockAttrs) nodes[name] = { ...spec, attrs: { ...spec.attrs, [UNREAD]: { default: null } } };
	for (const [name, spec] of Object.entries(marks)) marks[name] = { ...spec, attrs: { ...spec.attrs, [UNREAD]: { default: null } } };
	const schema = new Schema({ nodes, marks });
	schema.cached.extensions = parts;
	// What docJSON leaves out when unset (a block with no colour saves as before).
	const unsetAttrs = Object.assign({}, ...Object.values(nodes).map((spec) => (spec.unsetAttrs as Record<string, unknown> | undefined) ?? {}));
	schema.cached.blockAttrDefaults = { [UNREAD]: null, ...unsetAttrs, ...Object.fromEntries(Object.entries(blockAttrs).map(([k, v]) => [k, v.default])) };
	// The same for marks, which say theirs apart (a link's `title`, not a video page's).
	schema.cached.markAttrDefaults = Object.assign({ [UNREAD]: null }, ...Object.values(marks).map((spec) => (spec.unsetAttrs as Record<string, unknown> | undefined) ?? {}));
	return schema;
}

/** The extensions a schema was built from (those with nodes, marks or Markdown rules), in order. */
export const extensionsOf = (schema: Schema): readonly Extension[] => (schema.cached.extensions as Extension[] | undefined) ?? [];

/** A node in the `block` group (groups are space-separated) that doesn't opt out with `noBlockAttrs`. */
const isBlockSpec = (spec: NodeSpec) => !spec.noBlockAttrs && (spec.group ?? '').split(' ').includes('block');
