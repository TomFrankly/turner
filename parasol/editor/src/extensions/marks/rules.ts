/**
 * Markdown marks as you type: `**bold**`, `__bold__`, `*italic*`, `_italic_`, `***both***`,
 * `~~strike~~` and `` `code` ``.
 *
 * Inline code fires on its closing backtick. The others fire on the space (or `.,;:!?)`) typed
 * after the closing marker and keep it, so a marker inside a URL, an email address or a word never
 * turns into formatting: `https://x.com/*a*`, `*me*@x.com`, `snake_case_name`. Only the markers
 * are deleted, so the text keeps the marks it had (`***both***`, `**_x_**`). Each rule is its own
 * undo step, labelled; Backspace right after one takes it back (history extension).
 */
import { InputRule } from 'prosemirror-inputrules';
import type { Mark } from 'prosemirror-model';
import { TextSelection, type EditorState } from 'prosemirror-state';
import { ruleRefused, wholeMatch } from '../../core/input-rules';
import { atomic } from '../history';

/** What may follow the closing marker to make it fire; the character stays after the text. */
const AFTER = String.raw`[\s.,;:!?)]`;

/** Looks like part of a URL or an email address: `://`, `www.`, `@`, or a domain with a path. */
export const looksLikeAddress = (text: string) => /:\/\/|www\.|@/i.test(text) || /^[\w-]+(\.[\w-]+)+\//.test(text);

const LABELS: Record<string, string> = { strong: 'Bold', em: 'Italic', strikethrough: 'Strikethrough', code: 'Code' };

type Rule = { pattern: RegExp; marks: string[]; open: number };

/**
 * A rule for `marker` text `marker`, then a space. The text has no marker character and no space
 * just inside the markers (`* a *` stays). `_` markers may not start inside a word.
 */
function spaced(marker: string, marks: string[]): Rule {
	const c = marker[0];
	const esc = c === '*' ? '\\*' : c;
	const before = c === '_' ? String.raw`(?<![\w_])` : `(?<!${esc})`;
	const m = esc.repeat(marker.length);
	const inner = String.raw`([^${esc}\s](?:[^${esc}\n]*[^${esc}\s])?)`;
	return { pattern: new RegExp(`${before}${m}${inner}${m}${AFTER}$`), marks, open: marker.length };
}

const RULES: Rule[] = [
	spaced('***', ['strong', 'em']),
	spaced('___', ['strong', 'em']),
	spaced('**', ['strong']),
	spaced('__', ['strong']),
	spaced('*', ['em']),
	spaced('_', ['em']),
	spaced('~~', ['strikethrough']),
	{ pattern: /`([^`\n]+)`$/, marks: ['code'], open: 1 },
];

function apply(state: EditorState, match: RegExpMatchArray, start: number, end: number, rule: Rule) {
	const text = match[1];
	const $start = state.doc.resolve(start);
	// Inside code, the characters are just characters; a link's text keeps its markers too.
	if (!text || ruleRefused(state, start, end, 'inline')) return null;
	const { link } = state.schema.marks;
	if (link && state.doc.rangeHasMark(start, end, link)) return null;
	const spacedRule = rule.marks[0] !== 'code';
	if (spacedRule) {
		// The word the opening marker is in, back to the last space: part of an address stays as typed.
		const before = $start.parent.textBetween(0, $start.parentOffset, undefined, '￼');
		if (looksLikeAddress(text) || looksLikeAddress(before.split(/\s/).pop() ?? '')) return null;
	}
	const types = rule.marks.map((m) => state.schema.marks[m]);
	if (types.some((t) => !t)) return null;
	const after = spacedRule ? match[0].slice(-1) : '';
	// What was just typed may not be in the document yet (a key) or may be (an IME composition
	// ending): with all of it in, the closing marker and the typed character end the match.
	const whole = wholeMatch(state, match, start, end);
	if (!whole) return null;
	const { tr } = whole;
	tr.delete(whole.end - after.length - rule.open, whole.end).delete(start, start + rule.open);
	const textEnd = start + text.length;
	for (const type of types) tr.addMark(start, textEnd, type.create()).removeStoredMark(type);
	if (after) {
		// The typed character goes after the text, in the marks around it (not the new ones).
		const $at = tr.doc.resolve(start);
		const outer: readonly Mark[] = ($at.parentOffset ? $at.marks() : []).filter((m) => !types.includes(m.type));
		tr.insert(textEnd, state.schema.text(after, outer));
	}
	tr.setSelection(TextSelection.create(tr.doc, textEnd + after.length));
	return atomic(tr, rule.marks.map((m) => LABELS[m]).join(' and '));
}

export const markRules = (): InputRule[] => RULES.map((rule) => new InputRule(rule.pattern, (state, match, start, end) => apply(state, match, start, end, rule)));
