/**
 * Smart typing: curly quotes, the em dash, the ellipsis and arrows as you type (`"` → “ ”,
 * `'` → ‘ ’, `--` → —, `...` → …, `->` `>>` → →, `<-` `<<` ← , `^^` ↑, `^.` ↓, `<>` ↔). None
 * fire in code, inline or block. Each is an input rule, so Backspace right after one gives back
 * what was typed, and each is its own undo step.
 *
 * The quotes, dashes and ellipsis are from prosemirror-inputrules; the arrows are the kit's own.
 * prosemirror-inputrules' list starts (`+ `, `1) `, `[x] `) belong to the list
 * extension.
 */
import { InputRule } from 'prosemirror-inputrules';
import type { Extension } from '../../core/extension';
import { ruleRefused, wholeMatch } from '../../core/input-rules';
import { atomic } from '../history';

/**
 * Typed text that becomes a character: the whole match, or only its first group when it has one
 * (the quote after a space, say). The rest of the match stays as typed.
 */
function typo(match: RegExp, out: string): InputRule {
	return new InputRule(match, (state, m, start, end) => {
		if (ruleRefused(state, start, end, 'inline')) return null;
		// What was typed may or may not be in the document yet (a key, or an IME composition ending).
		const whole = wholeMatch(state, m, start, end);
		if (!whole) return null;
		let from = start;
		let insert = out;
		if (m[1]) {
			const offset = m[0].lastIndexOf(m[1]);
			insert += m[0].slice(offset + m[1].length);
			from += offset;
		}
		return atomic(whole.tr.insertText(insert, from, whole.end), 'Smart typing');
	});
}

/** Quotes, dashes, the ellipsis and arrows, in the order they're tried. */
export const smartRules = (): InputRule[] => [
	// After a space, an opening bracket or another quote: an opening quote. Anywhere else: closing.
	typo(/(?:^|[\s{[(<'"‘“])(")$/, '“'),
	typo(/"$/, '”'),
	typo(/(?:^|[\s{[(<'"‘“])(')$/, '‘'),
	typo(/'$/, '’'),
	// `--` is an em dash, but not at the start of a line, where it's on its way to a `---` divider.
	typo(/[^-](--)$/, '—'),
	typo(/\.\.\.$/, '…'),
	typo(/->$/, '→'),
	typo(/<-$/, '←'),
	typo(/>>$/, '→'),
	typo(/<<$/, '←'),
	typo(/\^\^$/, '↑'),
	typo(/\^\.$/, '↓'),
	typo(/<>$/, '↔'),
];

export const smartInput: Extension = {
	name: 'smart-input',
	// -10: after every other rule, so a Markdown shortcut that ends the same way wins.
	inputRules: () => smartRules().map((rule) => ({ rule, priority: -10 })),
};
