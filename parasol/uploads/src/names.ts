/**
 * Characters a file's name never keeps: control characters, line separators, the marks that don't
 * show or that turn text round (so an `.exe` reads as a `.pdf`), and half of a character cut in
 * two, which no header can carry. The joiners that letters and emoji are made with stay.
 */
const HIDDEN = /[\p{Cc}\p{Cs}\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu;

/** A name with only characters that show. */
export const plainName = (name: string): string => name.replace(HIDDEN, '');
