/**
 * The format bar and the `/` and `@` menus, as state the host draws (ui/PageEditor). The rows
 * come from every extension's `slashItems` and `barItems`, then the host's (`setHostSlashItems`,
 * `setHostBarItems`).
 */
import type { Extension } from '../../core/extension';
import { buildMenuPlugin, type MenuState, type SlashState } from './menus';

export { BAR_DELAY, showFormatBar, suppressFormatBar } from './bar-timing';
export { barState, buildMenuPlugin, sameBar, markActive, menuKey, runMention, runSlash, slashMatches, slashState, type BarState, type Box, type MenuState, type SlashState, type UrlMenuState } from './menus';

declare module '../../core/options' {
	interface EditorOptions {
		/** The menus' state after every change (the host draws them). */
		onmenus: (state: MenuState) => void;
		/** Keys while the `/` menu is open. */
		onslashkey: (event: KeyboardEvent, slash: SlashState) => boolean;
	}
}

export const menus: Extension = {
	name: 'menus',
	requires: ['link', 'mention'],
	// 500: before the grip, box select and the keymap, so an open `/` menu takes the arrows, Enter and Escape first.
	plugins: ({ options }) => [{ plugin: buildMenuPlugin((s) => options.onmenus?.(s), (e, s) => options.onslashkey?.(e, s) ?? false), priority: 500 }],
};
