/**
 * The languages a code block's picker offers, and how a block's `language` reads. The block keeps
 * its language as written (the Markdown fence's info string, ```ts), so a page's Markdown comes
 * back as it was; picking from the list stores the entry's `value`, a name every fence reader
 * knows. '' is plain text.
 *
 * The list is the languages the kit's highlighter has a grammar for (@parasolui/ui/code-highlight).
 */

export type CodeLanguage = {
	/** What picking it stores (the fence's word). */
	value: string;
	/** What the list and the block's button say. */
	label: string;
	/** Other names a fence uses for it. */
	aliases?: string[];
};

/** The picker's list, after Plain text, by name. */
export const CODE_LANGUAGES: readonly CodeLanguage[] = [
	{ value: 'bash', label: 'Bash', aliases: ['sh', 'zsh'] },
	{ value: 'c', label: 'C', aliases: ['h'] },
	{ value: 'cpp', label: 'C++', aliases: ['c++', 'hpp'] },
	{ value: 'csharp', label: 'C#', aliases: ['cs', 'c#'] },
	{ value: 'css', label: 'CSS' },
	{ value: 'diff', label: 'Diff', aliases: ['patch'] },
	{ value: 'dockerfile', label: 'Dockerfile', aliases: ['docker'] },
	{ value: 'go', label: 'Go', aliases: ['golang'] },
	{ value: 'graphql', label: 'GraphQL', aliases: ['gql'] },
	{ value: 'html', label: 'HTML', aliases: ['htm'] },
	{ value: 'ini', label: 'INI' },
	{ value: 'java', label: 'Java' },
	{ value: 'javascript', label: 'JavaScript', aliases: ['js', 'mjs', 'cjs', 'node'] },
	{ value: 'json', label: 'JSON', aliases: ['jsonc', 'json5'] },
	{ value: 'jsx', label: 'JSX' },
	{ value: 'kotlin', label: 'Kotlin', aliases: ['kt'] },
	{ value: 'lua', label: 'Lua' },
	{ value: 'makefile', label: 'Makefile', aliases: ['make'] },
	{ value: 'markdown', label: 'Markdown', aliases: ['md'] },
	{ value: 'php', label: 'PHP' },
	{ value: 'python', label: 'Python', aliases: ['py'] },
	{ value: 'ruby', label: 'Ruby', aliases: ['rb'] },
	{ value: 'rust', label: 'Rust', aliases: ['rs'] },
	{ value: 'scss', label: 'SCSS' },
	{ value: 'sql', label: 'SQL', aliases: ['postgres'] },
	{ value: 'svelte', label: 'Svelte' },
	{ value: 'swift', label: 'Swift' },
	{ value: 'toml', label: 'TOML' },
	{ value: 'tsx', label: 'TSX' },
	{ value: 'typescript', label: 'TypeScript', aliases: ['ts', 'mts', 'cts'] },
	{ value: 'xml', label: 'XML', aliases: ['svg'] },
	{ value: 'yaml', label: 'YAML', aliases: ['yml'] },
];

/** What a block with no language is called (Notion's and Google Docs' name). */
export const PLAIN_TEXT = 'Plain text';

const PLAIN = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'plain text', 'none']);

/** The entry for a block's language, by its value or one of its aliases; undefined for plain text or a language not on the list. */
export function findCodeLanguage(language: string | null | undefined): CodeLanguage | undefined {
	const v = (language ?? '').trim().toLowerCase();
	if (PLAIN.has(v)) return undefined;
	return CODE_LANGUAGES.find((l) => l.value === v || l.aliases?.includes(v));
}

/** What the block's button says: the entry's name, a language not on the list as written, or Plain text. */
export function codeLanguageLabel(language: string | null | undefined): string {
	const v = (language ?? '').trim();
	if (PLAIN.has(v.toLowerCase())) return PLAIN_TEXT;
	return findCodeLanguage(v)?.label ?? v;
}
