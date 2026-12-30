/** What the picker of emoji uses of the kit. `src` and `assets` are the kit's own, unchanged; this file and `index.d.ts` are not. */
export { default as emoji } from './assets/emoji/emoji.json';
export { listKey } from './src/list-keys.ts';
export { comboboxProps, optionProps } from './src/listbox-combobox.ts';
export { watchPointerIntent } from './src/pointer-intent.ts';
export { searchNames, wordsOf } from './src/source-browser/find.ts';
export { openOffset, windowOfTops } from './src/virtual.ts';
