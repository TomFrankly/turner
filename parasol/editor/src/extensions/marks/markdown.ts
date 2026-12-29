/**
 * Bold, italic, underline, strikethrough and code in Markdown: `**bold**`, `*italic*`,
 * `<u>underline</u>`, `~~strike~~`, `` `code` ``. Reading takes `__bold__` and `_italic_` too, and
 * emphasis nests (`***both***`, `**a *b***`).
 */
import type { MarkdownInlineRule, MarkdownRules } from '../../core/markdown';
import { codeClose, isSpace, isWord } from '../../markdown/syntax';

const codeSpan: MarkdownInlineRule = {
	name: 'code',
	start: '`',
	parse(s, i, md) {
		let n = 0;
		while (s[i + n] === '`') n++;
		const end = codeClose(s, i, n);
		if (end < 0) return { text: s.slice(i, i + n), length: n };
		let code = s.slice(i + n, end);
		if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
		return { nodes: code ? [md.schema.text(code, md.schema.marks.code.create().addToSet(md.marks))] : [], length: end + n - i };
	},
};

const underline: MarkdownInlineRule = {
	name: 'underline',
	start: '<',
	parse(s, i, md) {
		if (!/^<u>/i.test(s.slice(i))) return null;
		const close = s.toLowerCase().indexOf('</u>', i + 3);
		return close > i + 3 ? { nodes: md.wrap(s.slice(i + 3, close), md.schema.marks.underline.create()), length: close + 4 - i } : null;
	},
};

const strike: MarkdownInlineRule = {
	name: 'strikethrough',
	start: '~',
	parse(s, i, md) {
		if (s[i + 1] !== '~' || s[i + 2] === '~' || isSpace(s[i + 2])) return null;
		const end = md.closer(s, i, '~~');
		return end > 0 ? { nodes: md.wrap(s.slice(i + 2, end), md.schema.marks.strikethrough.create()), length: end + 2 - i } : null;
	},
};

const emphasis: MarkdownInlineRule = {
	name: 'emphasis',
	start: '*_',
	parse(s, i, md) {
		const c = s[i];
		const { strong, em } = md.schema.marks;
		let run = 0;
		while (s[i + run] === c) run++;
		if (!isSpace(s[i + run]) && !(c === '_' && isWord(s[i - 1]))) {
			// `***both***`: bold inside italic.
			const end3 = run >= 3 ? md.closer(s, i, c.repeat(3)) : -1;
			if (end3 > i + 3 && !isSpace(s[end3 - 1])) return { nodes: md.wrap(`${c}${c}${s.slice(i + 3, end3)}${c}${c}`, em.create()), length: end3 + 3 - i };
			const end2 = run >= 2 ? md.closer(s, i, c + c) : -1;
			if (end2 > 0) return { nodes: md.wrap(s.slice(i + 2, end2), strong.create()), length: end2 + 2 - i };
			const end1 = md.closer(s, i, c);
			if (end1 > 0) return { nodes: md.wrap(s.slice(i + 1, end1), em.create()), length: end1 + 1 - i };
		}
		// A run that opens nothing is text, all of it.
		return { text: s.slice(i, i + run), length: run };
	},
};

export const marksMarkdown: MarkdownRules = {
	inline: [codeSpan, underline, strike, emphasis],
	marks: {
		strikethrough: { open: '~~', close: '~~', rank: 10, flanked: true },
		strong: { open: '**', close: '**', rank: 20, flanked: true },
		em: { open: '*', close: '*', rank: 30, flanked: true },
		underline: { open: '<u>', close: '</u>', rank: 40, flanked: true },
		code: { open: '', close: '', rank: 50, span: true },
	},
};
