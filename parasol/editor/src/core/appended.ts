/**
 * Fix-up passes (normalize, block ids) append a transaction after a change. Any change clears
 * prosemirror-inputrules' "a rule just ran" state, which would stop Backspace from taking the rule
 * back (history.undoRule). `keepRuleState` carries that state onto the appended transaction.
 */
import type { EditorState, Transaction } from 'prosemirror-state';

export function keepRuleState(trs: readonly Transaction[], tr: Transaction, state: EditorState): Transaction {
	for (const plugin of state.plugins) {
		if (!(plugin.spec as { isInputRules?: boolean }).isInputRules) continue;
		const last = trs[trs.length - 1];
		const ran = last.getMeta(plugin);
		if (ran) tr.setMeta(plugin, ran);
	}
	return tr;
}
