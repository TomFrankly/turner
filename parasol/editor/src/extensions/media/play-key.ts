/**
 * Space on a selected clip or video page: plays it, as Space does on a focused player. A clip that
 * is playing pauses. A video page's card loads its player and starts it (embed-view.ts); a loaded
 * player has the keyboard itself, so Space there is the player's.
 */
import { NodeSelection, type Command } from 'prosemirror-state';

export const togglePlaySelected: Command = (state, dispatch, view) => {
	const sel = state.selection;
	if (!(sel instanceof NodeSelection) || !view) return false;
	const name = sel.node.type.name;
	if (name !== 'video' && name !== 'embed') return false;
	const dom = view.nodeDOM(sel.from) as HTMLElement | null;
	if (!dom) return false;
	if (dispatch) {
		const video = dom.querySelector('video');
		const button = dom.querySelector<HTMLButtonElement>('button.ref-video-poster, button.ref-embed-card');
		if (video) {
			if (video.paused) void video.play().catch(() => {});
			else video.pause();
		} else if (button) button.click();
		else dom.querySelector('iframe')?.focus();
	}
	return true;
};
