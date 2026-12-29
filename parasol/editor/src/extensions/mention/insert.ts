/**
 * Inserting a mention, and the space after it: the space goes when punctuation is typed straight
 * after the mention.
 */
import { closeHistory } from 'prosemirror-history';
import { Plugin, PluginKey, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import type { MentionHit } from './core';
import { keptHref } from '../../markdown/syntax';

// ── Inserting ──────────────────────────────────────────────────────────────────────────────────

const smartSpaceKey = new PluginKey<{ pos: number } | null>('mentionSmartSpace');
/** Keystrokes that sit against the mention, with no space before them. */
const PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', ')', ']', '}', '"', "'", '’', '”', '…']);

/** After what was just put in, a space so typing carries on (it goes again if punctuation follows); not when a space or punctuation already follows. */
function spaceAfter(tr: Transaction): Transaction {
	const at = tr.selection.from;
	const next = tr.doc.textBetween(at, Math.min(at + 1, tr.selection.$from.end()));
	if (!next || !(next === ' ' || PUNCTUATION.has(next))) {
		// The space is plain text, never part of a link before it.
		tr.insertText(' ', at);
		const link = tr.doc.type.schema.marks.link;
		if (link) tr.removeMark(at, at + 1, link);
		tr.setSelection(TextSelection.create(tr.doc, at + 1)).setMeta(smartSpaceKey, { pos: at });
	}
	return tr.scrollIntoView();
}

/** Puts a mention at the selection, then a space so typing carries on; not when a space or punctuation already follows. */
export function insertMention(hit: Pick<MentionHit, 'id' | 'label'>): Command {
	return (state, dispatch) => {
		const type = state.schema.nodes.mention;
		if (!type) return false;
		if (dispatch) {
			const marks = state.storedMarks ?? state.selection.$from.marks();
			dispatch(spaceAfter(state.tr.replaceSelectionWith(type.create({ id: hit.id, label: hit.label }, null, marks), false)));
		}
		return true;
	};
}

/**
 * Puts an ordinary link at the selection, the thing's name linked to its address (`[Title](href)`
 * in Markdown: a published page can carry it, where a mention chip means nothing), then the space
 * a mention gets. False when the address isn't one a link may hold, or there are no links.
 */
export function insertMentionLink(hit: { label: string; href: string }): Command {
	return (state, dispatch) => {
		const link = state.schema.marks.link;
		const href = keptHref(hit.href);
		const text = hit.label.replace(/\s+/g, ' ').trim() || href;
		if (!link || !href || !text) return false;
		if (dispatch) {
			const marks = link.create({ href }).addToSet((state.storedMarks ?? state.selection.$from.marks()).filter((m) => m.type !== link));
			const tr = state.tr.replaceSelectionWith(state.schema.text(text, marks), false);
			dispatch(spaceAfter(tr));
		}
		return true;
	};
}

/** The space after a new mention goes when punctuation is typed straight after it. */
export const mentionSmartSpace = () =>
	new Plugin<{ pos: number } | null>({
		key: smartSpaceKey,
		state: {
			init: () => null,
			apply(tr: Transaction, value, old) {
				const meta = tr.getMeta(smartSpaceKey) as { pos: number } | 'clear' | undefined;
				if (meta === 'clear') return null;
				if (meta) return tr.doc.textBetween(meta.pos, meta.pos + 1) === ' ' ? meta : null;
				if (!value) return null;
				const mapped = tr.mapping.mapResult(value.pos, -1);
				const pos = mapped.pos;
				if (tr.doc.textBetween(pos, pos + 1) === ' ' && (!(tr.selectionSet || tr.docChanged) || (tr.selection.empty && tr.selection.from === pos + 1))) return { pos };
				// A change that put the text around it again (a collaborator's edit elsewhere in a shared
				// page: its sync puts the whole page again, and the caret back where it was) keeps it
				// while the caret's line is unchanged and the caret at the same place in it.
				const was = old.selection.$from;
				const now = tr.selection.$from;
				if (mapped.deleted && tr.selection.empty && old.selection.empty && was.pos === value.pos + 1 && now.parentOffset === was.parentOffset && now.parent.eq(was.parent)) return { pos: now.pos - 1 };
				return null;
			},
		},
		props: {
			handleTextInput(view, from, to, text) {
				const pending = smartSpaceKey.getState(view.state);
				// Never mid-composition: changing the text around an IME's would break it.
				if (!pending || view.composing || from !== to || from !== pending.pos + 1 || !PUNCTUATION.has(text)) return false;
				const tr = closeHistory(view.state.tr.delete(pending.pos, pending.pos + 1).insertText(text, pending.pos));
				view.dispatch(tr.setMeta(smartSpaceKey, 'clear'));
				return true;
			},
		},
	});
