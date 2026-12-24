/** How the book is heard: as from close by, from a chair, or through a drawn curtain. */
export type Softness = 'light' | 'medium' | 'soft';

/** Change this to make every sound of the book brighter or softer. */
export const SOFTNESS: Softness = 'medium';

export interface Tone {
  /** Everything above about 2.5 kHz, where paper turns harsh, is lowered by this many dB. */
  shelf: number;
  /** Upper edge, Hz. */
  top: number;
  /** Gain around 400 Hz, where a thick sheet has its body, dB. */
  body: number;
  level: number;
}

export const TONES: Record<Softness, Tone> = {
  light: { shelf: 3, top: 14000, body: 0, level: 0.75 },
  medium: { shelf: -4, top: 8500, body: 1.5, level: 0.7 },
  soft: { shelf: -9, top: 5000, body: 3, level: 0.62 },
};

/** A chain of filters in front of `output` that gives what is connected to it that tone. */
export function shape(context: BaseAudioContext, output: AudioNode, tone: Tone): AudioNode {
  const input = new GainNode(context, { gain: tone.level });
  input
    .connect(
      new BiquadFilterNode(context, { type: 'highshelf', frequency: 2500, gain: tone.shelf }),
    )
    .connect(
      new BiquadFilterNode(context, { type: 'peaking', frequency: 400, Q: 0.6, gain: tone.body }),
    )
    .connect(new BiquadFilterNode(context, { type: 'lowpass', frequency: tone.top, Q: 0 }))
    .connect(output);
  return input;
}
