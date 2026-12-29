/**
 * The shape of an extension's Markdown rules: how its nodes and marks are read from Markdown and
 * written back. markdown/ builds one reader and one writer from the rules of every extension in a
 * schema (core/schema.ts keeps the list on `schema.cached`), so a host adds a directive by adding
 * an extension, with no fork. ARCHITECTURE.md has an example.
 *
 * Types only, no code: markdown/ fills in the reader and writer each rule gets.
 */
import type { Mark, Node, Schema } from 'prosemirror-model';

/** What a block rule gets for reading: the schema and the reader's own parts. */
export interface MarkdownReader {
	schema: Schema;
	/** Lines as blocks, with every rule (a quote's or a toggle's body). */
	blocks(lines: string[]): Node[];
	/** One line of inline Markdown as inline nodes, with `marks` on all of them. */
	inline(text: string, marks?: readonly Mark[]): Node[];
	/** The lines of one paragraph as its inline content: `\` or two spaces at a line's end is a line break. */
	text(lines: string[]): Node[];
	/** The rule that starts a block at line `at` (and so ends a paragraph above it), or null. */
	blockAt(lines: readonly string[], at: number): string | null;
	/** `[label](destination "title")` with its `[` at `at`: the label's raw Markdown, the address, the title (if any) and where it ends. A link by reference (`[text][label]`) too, with its label as `ref`. */
	link(text: string, at: number): { label: string; href: string; title?: string; end: number; ref?: string } | null;
	/** The `]` closing the `[` at `at` (nested brackets, code spans and escapes allowed), or -1. */
	bracketClose(text: string, at: number): number;
	/** Text with Markdown's backslash escapes taken out. */
	unescape(text: string): string;
}

/** What an inline rule gets: the reader, and the marks of the text around (each node it makes carries them). */
export interface MarkdownInlineReader extends MarkdownReader {
	marks: readonly Mark[];
	/** Inner Markdown read with `mark` added to the marks around (`**bold**` reads its inside with strong). */
	wrap(inner: string, mark: Mark): Node[];
	/** Where a run of `delim` (`*`, `**`, `~~`) opening at `at` closes, or -1. */
	closer(text: string, at: number, delim: string): number;
}

/** What a writer gets: the schema and the writer's own parts. */
export interface MarkdownWriter {
	schema: Schema;
	/** A block's inline content as Markdown. `br` is a line break: `\` and a new line (the default), or `<br>` where a line can't break. */
	inline(block: Node, br?: string): string;
	/** A container's blocks, a blank line apart (none between the rows of a list). */
	blocks(parent: Node): string;
	/** Keeps a line of text from reading as a block: `\# not a heading`. */
	escapeLine(line: string): string;
	/** Text with the characters that would read as Markdown escaped. */
	escape(text: string): string;
	/** A link or picture address as Markdown writes it (in `<…>` when it has spaces or brackets). */
	dest(href: string): string;
	/** The address the page gives a reference's label (`[label]: https://…`), or null. */
	reference(label: string): { href: string; title: string | null } | null;
	/** Where the block being written sits: its parent and its index there. */
	parent: Node;
	index: number;
	/** True when a new line alone reads back as a line break (`lineBreaks: 'paragraph'`), not as a space. */
	eachLine?: boolean;
}

/** Reads a block that starts at line `at`. Returns what it made (none, one or more) and how many lines it used. */
export type MarkdownBlockRule = {
	name: string;
	/** Higher is tried first; equal ones go in preset order. The bands are in ARCHITECTURE.md. */
	priority?: number;
	/** True when a block of this kind starts at line `at`. It ends a paragraph above it, and a paragraph line that reads as one is escaped. */
	starts(lines: readonly string[], at: number): boolean;
	/** How a paragraph line that `starts` this block is kept text (default: a `\` before it). */
	escape?(line: string): string;
	parse(lines: string[], at: number, md: MarkdownReader): { node: Node | Node[] | null; lines: number } | null;
};

/** Reads inline Markdown at `at`: nodes to add, or plain text to keep, and how many characters it used. */
export type MarkdownInlineRule = {
	name: string;
	/** The characters it can start at (`'['`, `'*_'`); the reader tries it only there. */
	start: string;
	/** Higher is tried first among the rules for one character. */
	priority?: number;
	parse(text: string, at: number, md: MarkdownInlineReader): { nodes?: Node[]; text?: string; length: number } | null;
};

/** How a mark is written: what opens and closes it, and where it sits among the others. */
export type MarkdownMarkWriter = {
	open: string | ((mark: Mark) => string);
	close: string | ((mark: Mark, md: MarkdownWriter) => string);
	/** Outside in: lower opens first (link 0, strikethrough 10, strong 20, em 30, underline 40, code 50). */
	rank: number;
	/** Its delimiters must touch text (`**bold**`), so spaces at its edges move outside it. */
	flanked?: boolean;
	/** Its text is written whole as a code span, with no escapes and no marks inside. */
	span?: boolean;
};

/**
 * Writes a node: a block as its lines, an inline atom (a mention) as its text. Where an earlier
 * extension writes the same node, `before` is its writer, for the nodes this one leaves to it.
 */
export type MarkdownNodeWriter = (node: Node, md: MarkdownWriter, before?: MarkdownNodeWriter) => string;

export type MarkdownRules = {
	blocks?: MarkdownBlockRule[];
	inline?: MarkdownInlineRule[];
	/** Writers for this extension's nodes, by node name. */
	write?: Record<string, MarkdownNodeWriter>;
	/** Writers for this extension's marks, by mark name. */
	marks?: Record<string, MarkdownMarkWriter>;
	/**
	 * How far past its own indent the blocks nested under one of this extension's nodes start, by
	 * node name: a list row's marker, so its children line up with its text. Two when not given.
	 */
	column?: Record<string, (node: Node, md: MarkdownWriter) => number>;
	/** True when `node` follows the block before it with no blank line (the rows of one list, footnotes). */
	tight?(node: Node, md: MarkdownWriter): boolean;
	/** Looks over a container's blocks once they're all read, for what one block can't tell by itself (which numbered row begins its list). */
	settle?(blocks: Node[]): Node[];
	/** Rearranges a document before it's written (footnotes go last). */
	prepare?(doc: Node): Node;
};
