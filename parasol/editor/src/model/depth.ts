/**
 * A block's depth as a node attribute: any block whose type has a `depth` attribute can
 * nest, its children being the deeper blocks right after it in the same container (the document
 * or a quote). List rows have always had one; the nest extension gives one to every block
 * (`blockAttrs`), so paragraphs, headings, quotes, pictures and page blocks nest as Notion's do.
 * As in Notion, nothing is put under a plain heading (`childless`, below); a toggle heading takes children.
 * A block without one (every non-list block in a schema without the nest extension) sits at depth 0
 * and never moves a level; an unsupported block stays at the depth it was saved with. Pure: ProseMirror only.
 */
import type { Node, NodeType } from 'prosemirror-model';

/** True when blocks of this type carry a depth. */
export const typeNests = (type: NodeType): boolean => !!type.spec.attrs && 'depth' in type.spec.attrs;

/** True when this block carries a depth, so it can nest and be nested under. */
export const nests = (node: Node | null | undefined): boolean => !!node && typeNests(node.type);

/**
 * True when this block's type says `childless` in its spec: nothing is put under it (a plain
 * heading, as in Notion, where only a toggle heading takes children). Tab and a drag never put a
 * block under it; blocks already there stay.
 */
export const isChildless = (node: Node | null | undefined): boolean => !!node?.type.spec.childless;

/** The block's depth: a whole number ≥ 0 (0 for a block that can't nest). */
export function depthOf(node: Node): number {
	const raw = Number(node.attrs.depth ?? 0);
	return Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
}

/** How deep a block says it is to the one after it: a block kept as it was read (extensions/unsupported) still nests as it did. */
export function depthAbove(node: Node): number {
	if (nests(node)) return depthOf(node);
	const raw = Number((node.attrs.json as { attrs?: { depth?: unknown } } | undefined)?.attrs?.depth ?? 0);
	return Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
}

/** The block at another depth (never below 0); the same node when it can't nest or nothing changes. */
export function withDepth(node: Node, depth: number): Node {
	const next = Math.max(0, depth);
	if (!nests(node) || depthOf(node) === next) return node;
	return node.type.create({ ...node.attrs, depth: next }, node.content, node.marks);
}

/** Attributes for `type` that keep `depth` (Turn into, a split): only when the type nests. */
export const keepDepth = (type: NodeType, depth: number, attrs: Record<string, unknown> | null = null): Record<string, unknown> | null =>
	typeNests(type) && depth > 0 ? { ...(attrs ?? {}), depth } : attrs;
