/**
 * The Markdown rules of a schema: every extension's `markdown` (core/markdown.ts), gathered once
 * per schema and kept on it. Block rules in priority order, inline rules by the character they
 * start at, and the node and mark writers by name.
 *
 * A later extension's writer for a node or mark replaces an earlier one's, and an inline rule of a
 * higher priority reads first, so an app can give a node its own Markdown with an extension of its
 * own after the kit's: a mention written and read as `[[Target]]` in place of `[@Name](mention:id)`.
 */
import type { Node, Schema } from 'prosemirror-model';
import type { MarkdownBlockRule, MarkdownInlineRule, MarkdownMarkWriter, MarkdownNodeWriter, MarkdownRules, MarkdownWriter } from '../core/markdown';
import { extensionsOf } from '../core/schema';

export type Rules = {
	blocks: MarkdownBlockRule[];
	/** Per start character, in priority order. */
	inline: Map<string, MarkdownInlineRule[]>;
	write: Map<string, MarkdownNodeWriter>;
	marks: Map<string, MarkdownMarkWriter>;
	column: Map<string, (node: Node, md: MarkdownWriter) => number>;
	tight: NonNullable<MarkdownRules['tight']>[];
	settle: NonNullable<MarkdownRules['settle']>[];
	prepare: NonNullable<MarkdownRules['prepare']>[];
};

/** Highest priority first; equal ones keep their order (stable sort). */
const byPriority = <T extends { priority?: number }>(list: T[]) => list.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

const local = new WeakSet<(blocks: Node[]) => Node[]>();
/** Marks a `settle` that starts over at every block that isn't nested, so a part of a page can be settled by itself (open.ts). */
export const settlesInPart = (settle: (blocks: Node[]) => Node[]) => (local.add(settle), settle);
export const isSettledInPart = (rules: Rules) => rules.settle.every((settle) => local.has(settle));

/** The rules of these extensions' `markdown`, merged. */
export function mergeRules(all: readonly (MarkdownRules | undefined)[]): Rules {
	const rules: Rules = { blocks: [], inline: new Map(), write: new Map(), marks: new Map(), column: new Map(), tight: [], settle: [], prepare: [] };
	const inline: MarkdownInlineRule[] = [];
	for (const md of all) {
		if (!md) continue;
		rules.blocks.push(...(md.blocks ?? []));
		inline.push(...(md.inline ?? []));
		// A later extension's writer for the same node wins, and gets the earlier one for the
		// nodes it leaves to it.
		for (const [name, w] of Object.entries(md.write ?? {})) {
			const before = rules.write.get(name);
			rules.write.set(name, before ? (node, m) => w(node, m, before) : w);
		}
		for (const [name, w] of Object.entries(md.marks ?? {})) rules.marks.set(name, w);
		for (const [name, c] of Object.entries(md.column ?? {})) rules.column.set(name, c);
		if (md.tight) rules.tight.push(md.tight);
		if (md.settle) rules.settle.push(md.settle);
		if (md.prepare) rules.prepare.push(md.prepare);
	}
	byPriority(rules.blocks);
	for (const rule of byPriority(inline))
		for (const c of rule.start) {
			const list = rules.inline.get(c) ?? [];
			list.push(rule);
			rules.inline.set(c, list);
		}
	return rules;
}

/** The Markdown rules of the extensions a schema was built from (cached on the schema). */
export function rulesOf(schema: Schema): Rules {
	return (schema.cached.markdownRules ??= mergeRules(extensionsOf(schema).map((e) => e.markdown))) as Rules;
}

/** True when `node` follows the block before it with no blank line. */
export const isTight = (rules: Rules, node: Node, md: MarkdownWriter) => md.index > 0 && rules.tight.some((t) => t(node, md));
