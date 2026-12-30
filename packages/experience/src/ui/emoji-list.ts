import { emoji, wordsOf, type Named } from '@parasolui/ui';

export interface Emoji extends Named {
  emoji: string;
  /** As it is read out. */
  label: string;
}

/** Those of Parasol UI's icon picker, with the names it finds them by. */
export const EMOJI = emoji.groups.map(({ label, emoji }) => {
  const tags = wordsOf(label);
  const all = emoji.map((entry): Emoji => {
    const [character = '', name = '', others = ''] = entry.split('|');
    const plain = name.toLowerCase().replace(/['’]/g, '').normalize('NFD').replace(/\p{M}/gu, '');
    return {
      emoji: character,
      name: wordsOf(plain).join('-'),
      label: name.slice(0, 1).toUpperCase() + name.slice(1),
      words: [...(plain === name ? [] : wordsOf(name)), ...others.split(' ').filter(Boolean)],
      tags,
    };
  });
  return { label, emoji: all };
});

/** Some keep an emoji without the character that asks for its colours. */
export const isSameEmoji = (one: string, other: string): boolean =>
  one.replaceAll('\uFE0F', '') === other.replaceAll('\uFE0F', '');
