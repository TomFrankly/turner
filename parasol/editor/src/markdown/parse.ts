/**
 * What pasting asks of Markdown: does this text look like Markdown, is it only a web address, and
 * its blocks (read.ts, by the schema's extensions' rules). The paste extension and apps reading
 * Markdown files use these; their names and arguments have not changed.
 *
 * `looksLikeMarkdown` knows table and toggle patterns too. No DOM or Svelte.
 */
export { inlineMarkdown, markdownToNodes } from './read';

/** A toggle's `<details>` line, anywhere in the text. */
const DETAILS_LINE = /^ {0,3}<details(?:\s+open(?:=(?:""|''|"open"|'open'))?)?\s*>[ \t]*(?:<summary>(.*)<\/summary>[ \t]*)?$/im;

/** True when text holds Markdown formatting. */
export function looksLikeMarkdown(text: string): boolean {
	const patterns = [
		/^#{1,3}\s+.+$/m, // Headings
		/^[-*]\s+.+$/m, // Unordered lists
		/^\d+\.\s+.+$/m, // Ordered lists
		/^>\s*.+$/m, // Blockquotes
		/^```/m, // Code blocks
		/^[-*_]{3,}$/m, // Dividers
		/\*\*[^*]+\*\*/, // Bold
		/\*[^*]+\*/, // Italic
		/__[^_]+__/, // Bold (alt)
		/_[^_]+_/, // Italic (alt)
		/~~[^~]+~~/, // Strikethrough
		/`[^`]+`/, // Inline code
		/\[[^\]]+\]\([^)]+\)/, // Links
		/^[^\S\n]*(?:\|[^\S\n]*)?:?-{3,}:?[^\S\n]*\|/m, // A table's delimiter row (within a line: across line ends a long blank run froze the page)
		DETAILS_LINE, // A toggle
	];
	return patterns.some((pattern) => pattern.test(text));
}

/** A clipboard string that is only a URL, with nothing else around it. */
export function standaloneUrl(text: string): string | null {
	const trimmed = text.trim();
	if (!trimmed || /\s/.test(trimmed)) return null;
	if (!/^(https?:\/\/|www\.)/i.test(trimmed)) return null;
	try {
		const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
		const url = new URL(href);
		if (!url.hostname.includes('.')) return null;
		return href;
	} catch {
		return null;
	}
}
