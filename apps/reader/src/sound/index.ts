import type { Mood } from '@turner/scene';
import type { SoundMode } from './mode.ts';
import { PaperSounds, type Movement } from './paper.ts';
import { Clips, load } from './recordings.ts';
import { Room } from './room.ts';

export { nextSoundMode, readSoundMode, type SoundMode } from './mode.ts';
export type { Movement } from './paper.ts';

/** Time constants of the fades around silence, s. */
const FADE_OUT = 0.04;
const FADE_IN = 0.25;

/** The book, and if wanted the room it lies in, through the reader's speakers. */
export class Sounds {
  #mode: SoundMode;
  #mood: Mood;
  #live: { context: AudioContext; master: GainNode; paper: PaperSounds } | undefined;
  #room: Room | undefined;
  #resting: ReturnType<typeof setTimeout> | undefined;

  constructor(mode: SoundMode, mood: Mood) {
    this.#mode = mode;
    this.#mood = mood;
    // Ready before the first click, which opens the cover.
    if (mode !== 'off') load('book').catch(() => {});
  }

  get mode(): SoundMode {
    return this.#mode;
  }

  set mode(mode: SoundMode) {
    this.#mode = mode;
    if (mode === 'off') this.suspend();
    else this.unlock();
    this.#furnish();
  }

  setMood(mood: Mood): void {
    this.#mood = mood;
    this.#room?.setMood(mood);
  }

  /** Browsers only let sound begin in response to a gesture; call this from one. */
  unlock(): void {
    if (this.#mode === 'off' || typeof AudioContext === 'undefined') return;
    if (!this.#live) this.#build();
    const { context, master } = this.#live!;
    if (this.#resting === undefined && context.state === 'running') return;
    clearTimeout(this.#resting);
    this.#resting = undefined;
    void context
      .resume()
      .then(() => {
        if (this.#resting === undefined)
          master.gain.setTargetAtTime(1, context.currentTime, FADE_IN);
      })
      .catch(() => {});
  }

  /** Fades out, then lets the audio hardware go. */
  suspend(): void {
    if (!this.#live || this.#resting !== undefined) return;
    const { context, master } = this.#live;
    master.gain.setTargetAtTime(0, context.currentTime, FADE_OUT);
    this.#resting = setTimeout(() => void context.suspend(), FADE_OUT * 8000);
  }

  hear(movement: Movement): void {
    if (this.#awake) this.#live!.paper.hear(movement);
  }

  /** Call once a frame, after what moved in it has been heard. */
  frame(): void {
    if (this.#awake) this.#live!.paper.frame();
  }

  /**
   * Not whether the context is running: it takes a moment to start, and the click that starts it also
   * opens the cover. What is asked of it meanwhile sounds as soon as it runs.
   */
  get #awake(): boolean {
    return this.#live !== undefined && this.#resting === undefined;
  }

  #build(): void {
    const context = new AudioContext();
    const master = new GainNode(context, { gain: 1 });
    master.connect(context.destination);
    const paper = new PaperSounds(context, master);
    load('book').then(
      (buffer) => (paper.clips = new Clips(context, 'book', buffer)),
      () => {},
    );
    this.#live = { context, master, paper };
    this.#furnish();
  }

  #furnish(): void {
    if (this.#mode === 'room' && this.#live && !this.#room) {
      this.#room = new Room(this.#live.context, this.#live.master, this.#mood, load);
      void this.#room.open();
    } else if (this.#mode !== 'room' && this.#room) {
      this.#room.close();
      this.#room = undefined;
    }
  }
}
