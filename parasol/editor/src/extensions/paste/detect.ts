/**
 * Whether pasted text is Markdown (or a list typed by hand) worth reading as blocks. The paste's
 * own test, wider than a document reader's: a list may be indented throughout (copied out of code,
 * a reply, a terminal), use `1)` or the bullets and boxes other apps paste (`• ◦ ▪ ‣ ⁃ ☐ ☑ ✅`),
 * and a pipe table or a `<details>` toggle counts too.
 *
 * `looksLikeMarkdown` (markdown/parse.ts), with table and `<details>` patterns and list
 * markers. Anything the document reader's own test takes counts too.
 */
import { looksLikeMarkdown as readerSaysMarkdown } from '../../markdown/parse';

/** A list row's marker and text: `- a`, `1. a`, `1) a`, `• a`, `- [x] a`, `☐ a`. */
export type ListLine = { indent: number; kind: 'bullet' | 'ordered' | 'todo'; checked: boolean; text: string };

const BULLETS = '-*+•◦▪‣⁃';
const TODO = new RegExp(`^(?:[${BULLETS}]\\s+)?(?:\\[([ xX])\\]|(☐)|(☑|✅|☒))\\s+(.*)$`);
const ORDERED = /^\d{1,9}[.)]\s+(.*)$/;
const BULLET = new RegExp(`^(?:[-*+]\\s+|[•◦▪‣⁃]\\s*)(.+)$`);

/** Leading white space, a tab as four spaces. */
export const indentOf = (line: string): number => (/^[ \t]*/.exec(line)?.[0] ?? '').replace(/\t/g, '    ').length;

/** The line as a list row, or null. */
export function listLine(line: string): ListLine | null {
	const t = line.trim();
	const indent = indentOf(line);
	const todo = TODO.exec(t);
	if (todo) return { indent, kind: 'todo', checked: !!todo[3] || /x/i.test(todo[1] ?? ''), text: todo[4] };
	const ordered = ORDERED.exec(t);
	if (ordered) return { indent, kind: 'ordered', checked: false, text: ordered[1] };
	// A rule (`---`, `* * *`) isn't a row.
	if (/^([-*_])(\s*\1){2,}$/.test(t)) return null;
	const bullet = BULLET.exec(t);
	return bullet ? { indent, kind: 'bullet', checked: false, text: bullet[1] } : null;
}

/** A pipe table's delimiter row: `| --- | :-: |`. */
export const isTableDelimiter = (line: string) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(line) || /^\s*\|\s*:?-+:?\s*\|\s*$/.test(line);
/** A `<details>` toggle's first line. */
export const DETAILS_OPEN = /^[^\S\n]*<details(\s[^>]*)?>/i;

// Spaces are matched within a line: a `\s*` that also takes line ends reads a run of blank lines
// once from each of them, and a long run froze the page.
const PATTERNS = [
	/^[^\S\n]*#{1,6}[^\S\n]+.+$/m, // Headings
	/^[^\S\n]*>.+$/m, // Quotes
	/^[^\S\n]*(```|~~~)/m, // Code fences
	/^[^\S\n]*([-*_])([^\S\n]*\1){2,}[^\S\n]*$/m, // Rules
	/\*\*[^*]+\*\*/, // Bold
	/\*[^*\s][^*]*\*/, // Italic
	/__[^_]+__/, // Bold (alt)
	/(^|\W)_[^_\s][^_]*_(\W|$)/, // Italic (alt)
	/~~[^~]+~~/, // Strikethrough
	/`[^`]+`/, // Inline code
	/\[[^\]]+\]\([^)]+\)/, // Links
	new RegExp(DETAILS_OPEN.source, 'im'), // A toggle
];

/** Whether pasted text reads as Markdown: a list (indented or not), a table, a toggle, or any Markdown mark. */
export function looksLikeMarkdown(text: string): boolean {
	if (readerSaysMarkdown(text)) return true;
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	if (lines.some((line, i) => listLine(line) !== null || (i > 0 && lines[i - 1].includes('|') && isTableDelimiter(line)))) return true;
	return PATTERNS.some((pattern) => pattern.test(text));
}
