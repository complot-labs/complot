import {
  HOLD_MS,
  type InstallState,
  type SpeechErrorCode,
  VOICE_MODEL,
} from '../../../shared/voice';
import { bridge } from '../../lib/bridge';
import { host } from '../../lib/host';
import { getSetting } from '../../lib/settings';
import { createStore } from '../../lib/store';
import { onWindowVisibility } from '../../lib/visibility';
import { CaptureFailure, type Frame, Microphone, resolveMicrophone } from './capture';
import { cueRinging, playCue } from './cues';
import { type SpeechEvent, speech } from './speech';

/**
 * One dictation at a time, for the whole window. Composers register as
 * targets; the one that starts a take gets its text. The microphone may stay
 * open between takes (the person's choice) so the first word is never lost;
 * the speech process starts only when a take does. The first take fetches
 * the model; while the person speaks, the words show in the composer they
 * will land in, in the second ink, until the take's final text replaces them.
 */

export type DictationPhase =
  | 'idle'
  /** The model is on its way: the take starts when it is here. */
  | 'fetching'
  | 'starting'
  | 'recording'
  | 'finishing'
  | 'error';

export type DictationErrorCode =
  | 'no_microphone'
  | 'mic_blocked'
  | 'engine_stopped'
  | 'model_missing'
  | 'fetch_failed'
  | 'failed';

/** Shown in the strip while recording; the take goes on. */
export type DictationNotice = 'silence' | 'too_loud' | 'mic_changed' | 'loading';

export interface DictationError {
  readonly code: DictationErrorCode;
  /** For the tooltip and the log; the words on screen come from the code. */
  readonly detail: string;
  /** Audio of the failed take is kept, so "Try again" needs no second take. */
  readonly canRetry: boolean;
}

export interface DictationState {
  readonly phase: DictationPhase;
  /** The target that owns the take (or its error). */
  readonly target: string | null;
  readonly startedAt: number;
  /** When the person stopped; elapsed time freezes there. */
  readonly stoppedAt: number | null;
  /** Recent loudness, oldest first, one value per 50 ms. */
  readonly levels: readonly number[];
  /** Words so far: what will not change, then what may. */
  readonly partial: string;
  /** Bytes of the model fetched so far, while the phase is `fetching`. */
  readonly fetch: { readonly received: number; readonly total: number } | null;
  readonly notice: DictationNotice | null;
  readonly error: DictationError | null;
}

export interface DictationTarget {
  /** The finished text, to insert at the caret. */
  onText(text: string): void;
  onPartial?(text: string): void;
}

/** Where a take's words show while they are being heard: the composer's editor. */
export interface LiveWriter {
  /** The words so far, in the second ink, where the take began. */
  show(words: string): void;
  /** The take's final text takes their place, in the normal ink. */
  commit(text: string): void;
  /** They go, and the box is as it was. */
  drop(): void;
}

const IDLE: DictationState = {
  phase: 'idle',
  target: null,
  startedAt: 0,
  stoppedAt: null,
  levels: [],
  partial: '',
  fetch: null,
  notice: null,
  error: null,
};

const LEVEL_HISTORY = 160;
/** Kept in front of a take while the microphone is ready: at least 0.5 s. */
const PREROLL_FRAMES = 12;
/** Below this loudness for 3 s is silence (about -48 dBFS). */
const SILENCE_RMS = 0.004;
const SILENCE_FRAMES = 60;
/** Clipping in 3 of the last 20 frames (1 s) is too loud. */
const CLIP_FRAMES = 3;
const CLIP_WINDOW = 20;
/** The engine gets this long, plus three times the audio, before it is called stopped. */
const FINISH_GRACE_MS = 30_000;

const SPEECH_ERRORS: Readonly<Record<SpeechErrorCode, DictationErrorCode>> = {
  model_missing: 'model_missing',
  // The model finds the language itself: these cannot happen with it.
  no_language: 'failed',
  language_unsupported: 'failed',
  engine_failed: 'engine_stopped',
  invalid: 'failed',
};

let nextTake = 1;

class DictationController {
  readonly store = createStore<DictationState>(IDLE);
  readonly #targets = new Map<string, DictationTarget>();
  /** The target a shortcut dictates into: the last one used or mounted. */
  #claimed: string | null = null;
  #mic: Microphone | null = null;
  #opening: Promise<Microphone> | null = null;
  #preroll: Int16Array<ArrayBuffer>[] = [];
  /** Audio of the current take, for a retry. Memory only. */
  #kept: Int16Array<ArrayBuffer>[] = [];
  #take: string | null = null;
  /** The speech process has the start of the current take. */
  #sent = false;
  #quietFrames = 0;
  #clipFrames: number[] = [];
  #watchdog: ReturnType<typeof setTimeout> | undefined;
  #noticeTimer: ReturnType<typeof setTimeout> | undefined;
  #pressedAt = 0;
  #tapped = false;
  #installed = false;
  readonly #live = new Map<string, LiveWriter>();
  /** The model is on this computer: a press starts the take at once. */
  #modelReady = false;
  #progress: Array<(install: InstallState) => void> = [];

  get state(): DictationState {
    return this.store.get();
  }

  // --------------------------------------------------------------- targets

  register(id: string, target: DictationTarget): () => void {
    this.#install();
    this.#targets.set(id, target);
    this.#claimed ??= id;
    this.#evaluateMic();
    return () => {
      this.#targets.delete(id);
      if (this.#claimed === id) this.#claimed = [...this.#targets.keys()].at(-1) ?? null;
      if (this.state.target === id) this.cancel();
      this.#evaluateMic();
    };
  }

  /** The shortcut dictates into it from now on. The undo gives the keys back to who had them. */
  claim(id: string): () => void {
    const before = this.#claimed;
    if (this.#targets.has(id)) this.#claimed = id;
    return () => {
      if (this.#claimed !== id) return;
      const others = [...this.#targets.keys()].filter((other) => other !== id);
      this.#claimed =
        before !== null && others.includes(before) ? before : (others.at(-1) ?? this.#claimed);
    };
  }

  /** The target's editor shows the words being heard. Returns what detaches it. */
  attachLive(id: string, writer: LiveWriter): () => void {
    this.#live.set(id, writer);
    return () => {
      if (this.#live.get(id) !== writer) return;
      writer.drop();
      this.#live.delete(id);
    };
  }

  // -------------------------------------------------------------- gestures

  /** A press of the dictation key, mouse button or microphone button. */
  press(target: string | null = this.#claimed): void {
    if (target === null || !getSetting('voice.enabled')) return;
    const mode = getSetting('voice.mode');
    const { phase } = this.state;
    const live = phase === 'starting' || phase === 'recording';
    if (mode === 'toggle' || (mode === 'auto' && this.#tapped && live)) {
      this.#tapped = false;
      if (live) this.stop();
      else void this.start(target);
      return;
    }
    if (live) return;
    this.#pressedAt = performance.now();
    this.#tapped = false;
    void this.start(target);
  }

  /** The matching release. A hold of {@link HOLD_MS} or more is push-to-talk. */
  release(): void {
    const mode = getSetting('voice.mode');
    const { phase } = this.state;
    if (mode === 'toggle' || (phase !== 'starting' && phase !== 'recording')) return;
    if (mode === 'auto' && performance.now() - this.#pressedAt < HOLD_MS) {
      this.#tapped = true;
      return;
    }
    this.stop();
  }

  toggle(target: string | null = this.#claimed): void {
    const { phase } = this.state;
    if (phase === 'starting' || phase === 'recording') this.stop();
    else if (target !== null) void this.start(target);
  }

  // ----------------------------------------------------------------- takes

  async start(target: string): Promise<void> {
    if (!this.#targets.has(target) || !getSetting('voice.enabled')) return;
    const { phase } = this.state;
    if (phase !== 'idle' && phase !== 'error') return;
    this.#claimed = target;
    const take = `t${nextTake++}`;
    this.#take = take;
    if (!this.#modelReady) {
      this.store.set({ ...IDLE, phase: 'fetching', target, startedAt: Date.now() });
      if (!(await this.#fetchModel(take))) return;
      // Pressed a while ago: the take now runs until the next press.
      this.#tapped = true;
    }
    this.#sent = false;
    this.#kept = this.#preroll;
    this.#preroll = [];
    this.#quietFrames = 0;
    this.#clipFrames = [];
    this.store.set({ ...IDLE, phase: 'starting', target, startedAt: Date.now() });

    try {
      await this.#openMic();
    } catch (error) {
      if (this.#take !== take) return;
      const code = error instanceof CaptureFailure ? error.code : 'no_microphone';
      this.#take = null;
      this.#fail(target, code, error instanceof Error ? error.message : 'No microphone', false);
      return;
    }
    if (this.#take !== take) return;
    this.store.set((s) => ({ ...s, phase: 'recording' }));

    try {
      await speech.connect();
    } catch (error) {
      if (this.#take !== take) return;
      this.#take = null;
      this.#fail(target, 'engine_stopped', messageOf(error), true);
      return;
    }
    if (this.#take !== take) return;
    this.#sendStart(take);
  }

  stop(): void {
    const { phase } = this.state;
    if (phase === 'fetching') {
      this.cancel();
      return;
    }
    if (phase === 'starting' && this.#take !== null && this.#mic === null) {
      // Stopped before the microphone opened: nothing was said.
      this.cancel();
      return;
    }
    if (phase !== 'recording' && phase !== 'starting') return;
    this.store.set((s) => ({ ...s, phase: 'finishing', stoppedAt: Date.now(), notice: null }));
    if (this.#sent && this.#take !== null) speech.send({ type: 'stop', take: this.#take });
    this.#armWatchdog();
  }

  cancel(): void {
    if (this.#take !== null && this.#sent) speech.send({ type: 'cancel', take: this.#take });
    this.#liveOf(this.state.target)?.drop();
    this.#take = null;
    this.#sent = false;
    this.#kept = [];
    clearTimeout(this.#watchdog);
    this.store.set(IDLE);
    this.#evaluateMic();
  }

  /** Sends the kept audio of a failed take again. */
  async retry(): Promise<void> {
    const { error, target } = this.state;
    if (error === null || !error.canRetry || target === null || this.#kept.length === 0) return;
    const take = `t${nextTake++}`;
    this.#take = take;
    this.#sent = false;
    this.store.set((s) => ({ ...s, phase: 'finishing', error: null, partial: '' }));
    try {
      await speech.connect();
    } catch (failure) {
      this.#fail(target, 'engine_stopped', messageOf(failure), true);
      return;
    }
    if (this.#take !== take) return;
    this.#sendStart(take);
    speech.send({ type: 'stop', take });
    this.#armWatchdog();
  }

  dismiss(): void {
    if (this.state.phase !== 'error') return;
    this.#kept = [];
    this.store.set(IDLE);
    this.#evaluateMic();
  }

  /** Waits for the model, showing how much of it came. `false` when the take is over. */
  async #fetchModel(take: string): Promise<boolean> {
    let install: InstallState;
    try {
      install = await host.call('voice.prepare');
    } catch (error) {
      if (this.#take === take) {
        this.#fail(this.state.target, 'fetch_failed', messageOf(error), false);
      }
      return false;
    }
    for (;;) {
      if (this.#take !== take) return false;
      switch (install.kind) {
        case 'installed':
          this.#modelReady = true;
          return true;
        case 'failed':
        case 'absent':
          this.#fail(
            this.state.target,
            'fetch_failed',
            install.kind === 'failed' ? install.message : 'Cancelled',
            false,
          );
          return false;
        case 'downloading': {
          const fetch = { received: install.received, total: install.total };
          this.store.set((s) => ({ ...s, fetch }));
          break;
        }
        case 'verifying':
          this.store.set((s) => ({
            ...s,
            fetch: s.fetch && { ...s.fetch, received: s.fetch.total },
          }));
          break;
      }
      install = await new Promise<InstallState>((resolve) => this.#progress.push(resolve));
    }
  }

  #liveOf(target: string | null): LiveWriter | undefined {
    return target === null ? undefined : this.#live.get(target);
  }

  #sendStart(take: string): void {
    speech.send({
      type: 'start',
      take,
      engine: { kind: 'local', modelId: VOICE_MODEL },
      // Only a model that cannot find the language itself is told this one.
      languages: [getSetting('general.language')],
      keepLoaded: getSetting('voice.keepLoaded'),
    });
    for (const chunk of this.#kept) speech.send({ type: 'audio', take, pcm: chunk.buffer });
    this.#sent = true;
    if (this.state.phase === 'finishing') speech.send({ type: 'stop', take });
  }

  #armWatchdog(): void {
    clearTimeout(this.#watchdog);
    const audioMs = this.#kept.length * 50;
    const take = this.#take;
    this.#watchdog = setTimeout(
      () => {
        if (this.#take !== take || this.state.phase !== 'finishing') return;
        // The engine hangs (a stuck graphics driver): end it; the audio is kept.
        bridge.voice.reset();
        this.#fail(this.state.target, 'engine_stopped', 'No answer in time', true);
      },
      FINISH_GRACE_MS + audioMs * 3,
    );
  }

  #fail(target: string | null, code: DictationErrorCode, detail: string, canRetry: boolean): void {
    clearTimeout(this.#watchdog);
    this.#liveOf(this.state.target)?.drop();
    this.#take = null;
    this.#sent = false;
    if (!canRetry) this.#kept = [];
    if (code === 'model_missing') this.#modelReady = false;
    this.store.set((s) => ({
      ...s,
      phase: 'error',
      target,
      notice: null,
      error: { code, detail, canRetry },
    }));
    this.#evaluateMic();
  }

  // --------------------------------------------------------- speech events

  #onSpeech(event: SpeechEvent): void {
    const take = this.#take;
    switch (event.type) {
      case 'loading':
        if (take !== null) this.#notice('loading', null);
        return;
      case 'loaded':
        if (this.state.notice === 'loading') this.store.set((s) => ({ ...s, notice: null }));
        return;
      case 'partial': {
        if (event.take !== take) return;
        const partial = [event.committed, event.tentative].filter((t) => t !== '').join(' ');
        this.store.set((s) => ({ ...s, partial }));
        const target = this.state.target;
        this.#liveOf(target)?.show(partial);
        if (target !== null) this.#targets.get(target)?.onPartial?.(partial);
        return;
      }
      case 'final': {
        if (event.take !== take) return;
        clearTimeout(this.#watchdog);
        const target = this.state.target;
        this.#take = null;
        this.#sent = false;
        this.#kept = [];
        const text = event.text.trim();
        const live = this.#liveOf(target);
        // Before the store moves on, so the strip (and its editor link) is still there.
        if (live !== undefined) live.commit(text);
        this.store.set(IDLE);
        if (live === undefined && target !== null && text !== '') {
          this.#targets.get(target)?.onText(text);
        }
        this.#evaluateMic();
        return;
      }
      case 'failed': {
        if (take === null || (event.take !== null && event.take !== take)) return;
        const code = SPEECH_ERRORS[event.code];
        this.#fail(this.state.target, code, event.message, code === 'engine_stopped');
        return;
      }
      case 'down':
        if (take !== null && event.crashed) {
          this.#fail(this.state.target, 'engine_stopped', 'The speech process stopped', true);
        } else if (take !== null && this.#sent) {
          // It left while a take was open (it should not): send the take again.
          this.#sent = false;
          void speech.connect().then(() => {
            if (this.#take === take) this.#sendStart(take);
          });
        }
        return;
      case 'bench':
        return;
    }
  }

  // ------------------------------------------------------------ microphone

  #onFrame(heard: Frame): void {
    // The microphone's own cue is not speech: what it hears while a cue rings is kept as silence.
    const frame = cueRinging()
      ? { pcm: new Int16Array(heard.pcm.length), rms: 0, clipped: 0 }
      : heard;
    const { phase } = this.state;
    const recording = phase === 'recording' || phase === 'starting';
    if (!recording || this.#take === null) {
      this.#preroll.push(frame.pcm);
      if (this.#preroll.length > PREROLL_FRAMES) this.#preroll.shift();
      return;
    }
    this.#kept.push(frame.pcm);
    if (this.#sent) {
      speech.send({ type: 'audio', take: this.#take, pcm: frame.pcm.buffer });
    }
    this.#quietFrames = frame.rms < SILENCE_RMS ? this.#quietFrames + 1 : 0;
    if (frame.clipped > 0) this.#clipFrames.push(this.#kept.length);
    this.#clipFrames = this.#clipFrames.filter((at) => this.#kept.length - at < CLIP_WINDOW);
    let notice = this.state.notice;
    if (this.#clipFrames.length >= CLIP_FRAMES) {
      notice = 'too_loud';
      clearTimeout(this.#noticeTimer);
      this.#noticeTimer = setTimeout(() => {
        if (this.state.notice === 'too_loud') this.store.set((s) => ({ ...s, notice: null }));
      }, 2000);
    } else if (this.#quietFrames >= SILENCE_FRAMES) {
      notice = 'silence';
    } else if (notice === 'silence') {
      notice = null;
    }
    // Nobody sees the level while the window is hidden: no renders for it.
    if (document.hidden && notice === this.state.notice) return;
    this.store.set((s) => ({
      ...s,
      levels: [...s.levels.slice(-(LEVEL_HISTORY - 1)), Math.min(1, frame.rms * 4)],
      notice,
    }));
  }

  #notice(notice: DictationNotice, ms: number | null): void {
    clearTimeout(this.#noticeTimer);
    this.store.set((s) => ({ ...s, notice }));
    if (ms !== null) {
      this.#noticeTimer = setTimeout(() => {
        if (this.state.notice === notice) this.store.set((s) => ({ ...s, notice: null }));
      }, ms);
    }
  }

  async #openMic(): Promise<Microphone> {
    if (this.#mic !== null) return this.#mic;
    this.#opening ??= (async () => {
      const deviceId = await resolveMicrophone(getSetting('voice.microphone'));
      const mic = await Microphone.open({
        deviceId,
        echoCancellation: getSetting('voice.echoCancellation'),
        onFrame: (frame) => this.#onFrame(frame),
        onEnded: () => void this.#onMicEnded(),
      });
      this.#mic = mic;
      return mic;
    })().finally(() => {
      this.#opening = null;
    });
    return this.#opening;
  }

  async #onMicEnded(): Promise<void> {
    this.#mic?.close();
    this.#mic = null;
    this.#preroll = [];
    const { phase } = this.state;
    if (phase !== 'recording' && phase !== 'starting') {
      this.#evaluateMic();
      return;
    }
    // Unplugged mid-take: carry on with the default microphone.
    try {
      const mic = await Microphone.open({
        deviceId: null,
        echoCancellation: getSetting('voice.echoCancellation'),
        onFrame: (frame) => this.#onFrame(frame),
        onEnded: () => void this.#onMicEnded(),
      });
      this.#mic = mic;
      this.#notice('mic_changed', 4000);
    } catch (error) {
      this.stop();
      if (this.state.phase === 'finishing') return;
      this.#fail(this.state.target, 'no_microphone', messageOf(error), false);
    }
  }

  #closeMic(): void {
    this.#mic?.close();
    this.#mic = null;
    this.#preroll = [];
  }

  /** Opens or closes the ready microphone to match the person's choice. */
  #evaluateMic(): void {
    const { phase } = this.state;
    if (phase === 'starting' || phase === 'recording') return;
    const policy = getSetting('voice.micReady');
    const ready =
      getSetting('voice.enabled') &&
      this.#modelReady &&
      this.#targets.size > 0 &&
      phase !== 'finishing' &&
      (policy === 'always' ||
        (policy === 'focused' && document.hasFocus() && document.visibilityState === 'visible'));
    if (ready && this.#mic === null) {
      this.#openMic().catch(() => undefined);
    } else if (!ready && this.#mic !== null && phase !== 'finishing') {
      this.#closeMic();
    }
  }

  #install(): void {
    if (this.#installed) return;
    this.#installed = true;
    speech.on((event) => this.#onSpeech(event));
    host.on('voice.progress', ({ install }) => {
      if (install.kind === 'installed') this.#modelReady = true;
      const waiting = this.#progress;
      this.#progress = [];
      for (const resolve of waiting) resolve(install);
    });
    // Whether the model is here decides if the ready microphone may open.
    void host
      .call('voice.state')
      .then((state) => {
        if (state.model.install.kind !== 'installed') return;
        this.#modelReady = true;
        this.#evaluateMic();
      })
      .catch(() => undefined);
    window.addEventListener('focus', () => this.#evaluateMic());
    window.addEventListener('blur', () => this.#evaluateMic());
    onWindowVisibility((visibility) => {
      this.#evaluateMic();
      // In the tray, the model's memory goes back unless a take is running.
      if (visibility === 'hidden' && this.state.phase === 'idle') speech.send({ type: 'release' });
    });
    host.on('settings.changed', (change) => {
      if (!change.key.startsWith('voice.')) return;
      if (change.key === 'voice.microphone' || change.key === 'voice.echoCancellation') {
        if (this.state.phase === 'idle' || this.state.phase === 'error') this.#closeMic();
      }
      if (change.key === 'voice.enabled' && change.value === false) this.cancel();
      this.#evaluateMic();
    });
    bridge.voice.onToggle(() => this.toggle());
    window.addEventListener('pointerdown', (event) => this.#onPointer(event, true), {
      capture: true,
    });
    window.addEventListener('pointerup', (event) => this.#onPointer(event, false), {
      capture: true,
    });
  }

  /** The mouse button the person chose dictates while Complot is in front. */
  #onPointer(event: PointerEvent, down: boolean): void {
    const choice = getSetting('voice.mouseButton');
    const button = choice === 'mouse4' ? 3 : choice === 'mouse5' ? 4 : choice === 'middle' ? 1 : -1;
    if (button < 0 || event.button !== button) return;
    event.preventDefault();
    event.stopPropagation();
    if (down) this.press();
    else this.release();
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const dictation = new DictationController();

// The microphone's cues: one when listening really starts (the microphone is open and the take
// is kept), one when it ends, however it ends: a press, a shortcut, a cancel, a failure.
let listening = false;
dictation.store.subscribe(() => {
  const now = dictation.store.get().phase === 'recording';
  if (now === listening) return;
  listening = now;
  playCue(now ? 'open' : 'close').catch(() => undefined);
});
