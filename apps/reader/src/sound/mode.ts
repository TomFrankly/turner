/** What may be heard: nothing, the book alone, or the book and the room around it. */
export type SoundMode = 'off' | 'pages' | 'room';

export const SOUND_MODES: readonly SoundMode[] = ['off', 'pages', 'room'];

/** Makes sense of a remembered setting. Earlier versions kept `true` or `false`. */
export function readSoundMode(stored: unknown): SoundMode {
  if (stored === false) return 'off';
  return SOUND_MODES.find((mode) => mode === stored) ?? 'pages';
}

/** The setting after `mode`, going round. */
export function nextSoundMode(mode: SoundMode): SoundMode {
  return SOUND_MODES[(SOUND_MODES.indexOf(mode) + 1) % SOUND_MODES.length]!;
}
