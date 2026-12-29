/**
 * A web address typed into text becomes a link when a space follows it, as in Notion, Google Docs
 * and Slack. Backspace right after takes it back (the rule's own undo step, as every rule's). The
 * address is the one `standaloneUrl` reads from a paste (http(s):// or www., a dotted host), so a
 * typed address and a pasted one link the same; punctuation after it (`.`, `,`, `)`) stays text.
 * Not in code, and not on text that already has a link. The `autolink` option turns it off.
 */
import { InputRule } from 'prosemirror-inputrules';
import { ruleRefused, wholeMatch } from '../../core/input-rules';
import { standaloneUrl } from '../../markdown/parse';
import { safeHref } from './href';

/** The address before the typed space, at the start of the text or after a space or bracket. */
const TYPED_URL = /(?:^|[\s(])((?:https?:\/\/|www\.)\S+)\s$/i;

/** Punctuation that ends a sentence or a bracket rather than the address. */
const TRAILING = /[.,;:!?'"’”)\]]+$/;

/** The address with closing punctuation left off, unless the address opened that bracket itself. */
export function trimTrailing(raw: string): string {
	let url = raw.replace(TRAILING, '');
	// A Wikipedia address ends in its own bracket: keep a `)` the address opened.
	const rest = raw.slice(url.length);
	if (rest.startsWith(')') && url.includes('(') && !url.slice(url.lastIndexOf('(')).includes(')')) url += ')';
	return url;
}

export const autolinkRule = () =>
	new InputRule(TYPED_URL, (state, match, start, end) => {
		const link = state.schema.marks.link;
		const raw = match[1];
		const url = trimTrailing(raw);
		const href = standaloneUrl(url) && safeHref(standaloneUrl(url)!);
		if (!link || !href) return null;
		const whole = wholeMatch(state, match, start, end);
		if (!whole) return null;
		const from = whole.end - 1 - raw.length;
		const to = from + url.length;
		if (ruleRefused(state, from, to, 'inline') || state.doc.rangeHasMark(from, Math.min(to, end), link)) return null;
		const { tr } = whole;
		if (!tr.doc.resolve(from).parent.type.allowsMarkType(link)) return null;
		// The space typed after it stays plain.
		return tr.addMark(from, to, link.create({ href })).removeStoredMark(link);
	});
