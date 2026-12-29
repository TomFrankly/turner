/**
 * Saved JSON brought up to today's shapes before it's read:
 *  - a block or inline node kept as "unsupported" by an earlier read is unwrapped, so a node this
 *    schema now has (an extension added since) is read as itself;
 *  - an older mention (`{ name }`, no `id`) becomes a `variable` when the schema has one;
 *    without one it's left for read.ts to keep;
 *  - nested lists (`bullet_list`/`ordered_list`/`task_list` of `list_item`/`task_item`, and
 *    Tiptap's camelCase names) become flat rows with a depth; an item's extra paragraphs become
 *    sibling rows, and its other blocks (a picture, code) stay, after its row;
 *  - a table cell holding text (older cells, `inline*`) gets it in a paragraph,
 *    as this schema's cells hold paragraphs.
 *
 * The list flattening is done on JSON because this schema has no nested list nodes to parse
 * into. Pure: no DOM.
 */
import type { Schema } from 'prosemirror-model';

export type Json = { type?: string; attrs?: Record<string, unknown>; content?: Json[]; marks?: unknown[]; text?: string; [k: string]: unknown };

/** The node types that keep what this schema can't read (extensions/unsupported). */
export const UNSUPPORTED_BLOCK = 'unsupported_block';
export const UNSUPPORTED_INLINE = 'unsupported_inline';

/** The attribute that holds the saved attributes this schema doesn't have, by name (core/schema.ts puts it on every node and mark). */
export const UNREAD = 'unread';

const LIST_KIND: Record<string, 'bullet' | 'ordered' | 'todo'> = { bullet_list: 'bullet', bulletList: 'bullet', ordered_list: 'ordered', orderedList: 'ordered', task_list: 'todo', taskList: 'todo' };
const ITEMS = new Set(['list_item', 'listItem', 'task_item', 'taskItem']);

const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** An older mention: a variable's name, no id. */
export const isNameMention = (j: Json): boolean => j.type === 'mention' && typeof j.attrs?.name === 'string' && !j.attrs?.id;

/** `list` with `fn` of each thing in it; the same list when that's what every one was. */
export function mapped<T>(list: T[], fn: (item: T) => T): T[] {
	let out: T[] | null = null;
	for (let i = 0; i < list.length; i++) {
		const next = fn(list[i]);
		if (out) out.push(next);
		else if (next !== list[i]) (out = list.slice(0, i)).push(next);
	}
	return out ?? list;
}

/** The JSON with every migration applied. The input is left as it was, and given back when there's nothing to change. */
export function migrateJSON(json: Json, schema: Schema): Json {
	if (!isJson(json)) return json;
	if ((json.type === UNSUPPORTED_BLOCK || json.type === UNSUPPORTED_INLINE) && isJson(json.attrs?.json)) return migrateJSON(json.attrs.json as Json, schema);
	if (isNameMention(json) && schema.nodes.variable) return { type: 'variable', attrs: { name: json.attrs!.name }, ...(json.marks ? { marks: json.marks } : {}) };
	if (!Array.isArray(json.content)) return json;
	const content = json.content.some((child) => flattens(child, schema))
		? json.content.flatMap((child) => (flattens(child, schema) ? flattenList(child, 0, LIST_KIND[child.type!] ?? 'bullet') : [child]).map((c) => migrateJSON(c, schema)))
		: mapped(json.content, (child) => migrateJSON(child, schema));
	if (CELLS.has(json.type ?? '') && schema.nodes[json.type!]?.contentMatch.defaultType?.name === 'paragraph') return { ...json, content: inParagraphs(content, schema) };
	return content === json.content ? json : { ...json, content };
}

/** A nested list or an item of one, which becomes flat rows: as many blocks as it has items. */
export const flattens = (json: unknown, schema: Schema): json is Json =>
	!!schema.nodes.flat_list_item && isJson(json) && !!json.type && !schema.nodes[json.type] && (!!LIST_KIND[json.type] || ITEMS.has(json.type));

const CELLS = new Set(['table_cell', 'table_header']);

/** A cell's content with each run of inline nodes in a paragraph; its blocks as they are. */
function inParagraphs(content: Json[], schema: Schema): Json[] {
	const out: Json[] = [];
	let run: Json[] | null = null;
	for (const child of content) {
		// A type the schema lacks counts as inline here: a text cell can only have held inline nodes.
		const type = schema.nodes[child.type ?? ''];
		const inline = child.type === 'text' || (type ? type.isInline : child.type !== UNSUPPORTED_BLOCK);
		if (!inline) {
			run = null;
			out.push(child);
		} else if (run) run.push(child);
		else out.push({ type: 'paragraph', content: (run = [child]) });
	}
	return out;
}

/** A nested list's items as flat rows from `depth` down. */
function flattenList(list: Json, depth: number, kind: 'bullet' | 'ordered' | 'todo'): Json[] {
	if (ITEMS.has(list.type ?? '')) return flattenItem(list, depth, kind);
	const out: Json[] = [];
	for (const item of list.content ?? []) if (isJson(item)) out.push(...(ITEMS.has(item.type ?? '') ? flattenItem(item, depth, kind) : [item]));
	// The number the list starts from goes on its first row.
	const start = list.attrs?.start ?? list.attrs?.order;
	if (kind === 'ordered' && typeof start === 'number' && start !== 1 && out[0]?.type === 'flat_list_item') out[0] = { ...out[0], attrs: { ...out[0].attrs, start } };
	return out;
}

function flattenItem(item: Json, depth: number, kind: 'bullet' | 'ordered' | 'todo'): Json[] {
	const isTask = item.type === 'task_item' || item.type === 'taskItem';
	const rowKind = isTask ? 'todo' : kind;
	const row = (content: Json[] | undefined, checked: boolean): Json => ({ type: 'flat_list_item', attrs: { kind: rowKind, depth, checked }, ...(content?.length ? { content } : {}) });
	const out: Json[] = [];
	let primary = false;
	for (const child of item.content ?? []) {
		if (!isJson(child)) continue;
		if (LIST_KIND[child.type ?? '']) out.push(...flattenList(child, depth + 1, LIST_KIND[child.type!]));
		else if (isTextblockJson(child)) {
			out.push(row(child.content, !primary && isTask && !!item.attrs?.checked));
			primary = true;
		} else out.push(child); // a picture or a code block in an item stays, as its own block
	}
	if (!primary) out.unshift(row(undefined, isTask && !!item.attrs?.checked));
	return out;
}

/** A paragraph or heading: text that can become a row's text. */
const isTextblockJson = (j: Json) => j.type === 'paragraph' || j.type === 'heading';
