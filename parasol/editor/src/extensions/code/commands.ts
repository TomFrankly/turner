/**
 * Code blocks' keys: Enter is a new line, Shift+Enter or ⌘Enter leaves the block (taking the text
 * after the caret along), Backspace at the start makes it a paragraph; and ``` makes one.
 * Tab and Shift+Tab indent and outdent lines, unless the app's defaults turn Tab indentation off.
 */
import { InputRule } from 'prosemirror-inputrules';
import { ruleRefused } from '../../core/input-rules';
import { TextSelection, type Command } from 'prosemirror-state';
import { keptBlockAttrs, setBlockKeeping, turnBlocks } from '../../model/blocks';
import { depthOf, keepDepth } from '../../model/depth';
import { outdentWhenLeavingFlatList } from '../list';
import { codeDefaultsOf } from './defaults';

const inCode = (state: Parameters<Command>[0]) => state.selection.$from.parent.type.name === 'code_block';

// Enter in a code block is a new line, not a new block.
export const newlineInCodeBlock: Command = (state, dispatch) => {
	if (!state.selection.empty || !inCode(state)) return false;
	if (dispatch) dispatch(state.tr.insertText('\n').scrollIntoView());
	return true;
};

// Shift+Enter leaves a code block, into a new paragraph under it that takes the text after the caret.
export const exitCodeBlock: Command = (state, dispatch) => {
	const { $from, empty } = state.selection;
	if (!empty || !inCode(state)) return false;
	if (dispatch) {
		const rest = $from.parent.content.cut($from.parentOffset);
		const tr = state.tr.delete($from.pos, $from.end());
		const after = tr.mapping.map($from.after());
		const { paragraph } = state.schema.nodes;
		tr.insert(after, paragraph.create(keepDepth(paragraph, depthOf($from.parent)), rest.size ? rest : null));
		tr.setSelection(TextSelection.create(tr.doc, after + 1));
		dispatch(tr.scrollIntoView());
	}
	return true;
};

// Backspace at the start of a code block makes it a paragraph again, with its text (Notion).
export const unsetCode: Command = (state, dispatch) => {
	const { $from, empty } = state.selection;
	if (!empty || $from.parentOffset !== 0 || !inCode(state)) return false;
	return setBlockKeeping(state.schema.nodes.paragraph)(state, dispatch);
};

// ``` → code block
export const codeRule = () =>
	new InputRule(/^```$/, (state, _match, start, end) => {
		const type = state.schema.nodes.code_block;
		const $start = state.doc.resolve(start);
		if (ruleRefused(state, start, end) || !$start.node(-1).canReplaceWith($start.index(-1), $start.indexAfter(-1), type)) return null;
		// The block's colour stays, as Turn into keeps it.
		const tr = state.tr.delete(start, end);
		turnBlocks(tr, start, start, type, keptBlockAttrs($start.parent));
		outdentWhenLeavingFlatList(tr, state.doc, start);
		return tr;
	});

/** The selection's code block, when the whole selection is inside one: its node and where its text starts. */
function codeBlockOf(state: Parameters<Command>[0]) {
	const { $from, $to } = state.selection;
	if (!inCode(state) || !$from.sameParent($to)) return null;
	return { block: $from.parent, start: $from.start() };
}

/** Where each line the selection touches starts (offsets into the block's text). A selection ending at a line's start leaves that line out. */
function touchedLines(text: string, from: number, to: number): number[] {
	const end = to > from && (to === 0 || text[to - 1] === '\n') ? to - 1 : to;
	const starts = [text.lastIndexOf('\n', from - 1) + 1];
	for (let i = text.indexOf('\n', starts[0]); i >= 0 && i < end; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
	return starts;
}

/**
 * Tab in a code block: the indent unit (the defaults' tab size, in spaces) at the caret, or at the
 * start of every selected line, the selection staying on the same text.
 */
export const indentCode: Command = (state, dispatch) => {
	const defaults = codeDefaultsOf(state);
	const at = defaults.tabIndent ? codeBlockOf(state) : null;
	if (!at) return false;
	if (dispatch) {
		const unit = ' '.repeat(defaults.tabSize);
		const { from, to, empty } = state.selection;
		const tr = state.tr;
		if (empty) tr.insertText(unit, from, to);
		else for (const line of touchedLines(at.block.textContent, from - at.start, to - at.start).reverse()) tr.insertText(unit, at.start + line);
		dispatch(tr.scrollIntoView());
	}
	return true;
};

/**
 * Shift+Tab in a code block: one tab, or up to one indent unit of spaces, off the start of every
 * selected line. With none to take it changes nothing, but still keeps the key, so focus stays.
 */
export const outdentCode: Command = (state, dispatch) => {
	const defaults = codeDefaultsOf(state);
	const at = defaults.tabIndent ? codeBlockOf(state) : null;
	if (!at) return false;
	if (dispatch) {
		const text = at.block.textContent;
		const { from, to } = state.selection;
		const tr = state.tr;
		for (const line of touchedLines(text, from - at.start, to - at.start).reverse()) {
			const lead = /^(\t| +)/.exec(text.slice(line))?.[1] ?? '';
			const cut = lead === '\t' ? 1 : Math.min(lead.length, defaults.tabSize);
			if (cut) tr.delete(at.start + line, at.start + line + cut);
		}
		if (tr.docChanged) dispatch(tr.scrollIntoView());
	}
	return true;
};
