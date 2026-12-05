import workletUrl from './capture-worklet.ts?worker&url';

/**
 * The microphone: audio only, mono, 16 kHz, in 50 ms frames with their
 * loudness. Frames stay in this window's memory; they go to the speech
 * process only during a take and are never written to disk.
 */

export interface Frame {
  readonly pcm: Int16Array<ArrayBuffer>;
  /** Root-mean-square loudness, 0 … 1. */
  readonly rms: number;
  /** Flat tops at full scale in this frame: the input clips. */
  readonly clipped: number;
}

export type CaptureError = 'no_microphone' | 'mic_blocked';

export class CaptureFailure extends Error {
  readonly code: CaptureError;
  constructor(code: CaptureError, message: string) {
    super(message);
    this.code = code;
  }
}

export interface CaptureOptions {
  /** A remembered device; the default one when it is missing. */
  readonly deviceId: string | null;
  readonly echoCancellation: boolean;
  readonly onFrame: (frame: Frame) => void;
  /** The device went away (unplugged) or Windows took it. */
  readonly onEnded: () => void;
}

export class Microphone {
  readonly #stream: MediaStream;
  readonly #context: AudioContext;
  readonly #node: AudioWorkletNode;
  #closed = false;

  private constructor(stream: MediaStream, context: AudioContext, node: AudioWorkletNode) {
    this.#stream = stream;
    this.#context = context;
    this.#node = node;
  }

  static async open(options: CaptureOptions): Promise<Microphone> {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: options.deviceId === null ? undefined : { ideal: options.deviceId },
          channelCount: 1,
          echoCancellation: options.echoCancellation,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new CaptureFailure('mic_blocked', 'The microphone is blocked');
      }
      throw new CaptureFailure('no_microphone', 'No microphone could be opened');
    }
    const context = new AudioContext({ sampleRate: 16_000, latencyHint: 'interactive' });
    try {
      await context.audioWorklet.addModule(workletUrl);
      const source = context.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(context, 'complot-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      });
      source.connect(node);
      const mic = new Microphone(stream, context, node);
      node.port.onmessage = (
        event: MessageEvent<{ pcm: ArrayBuffer; rms: number; clipped: number }>,
      ) => {
        if (mic.#closed) return;
        const { pcm, rms, clipped } = event.data;
        options.onFrame({ pcm: new Int16Array(pcm), rms, clipped });
      };
      for (const track of stream.getAudioTracks()) {
        track.addEventListener('ended', () => {
          if (!mic.#closed) options.onEnded();
        });
      }
      if (context.state === 'suspended') await context.resume();
      return mic;
    } catch (error) {
      for (const track of stream.getTracks()) track.stop();
      void context.close();
      throw error;
    }
  }

  /** The device in use, as Windows names it. */
  get label(): string {
    return this.#stream.getAudioTracks()[0]?.label ?? '';
  }

  get deviceId(): string {
    return this.#stream.getAudioTracks()[0]?.getSettings().deviceId ?? '';
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#node.port.onmessage = null;
    this.#node.disconnect();
    for (const track of this.#stream.getTracks()) track.stop();
    void this.#context.close();
  }
}

/** Audio inputs, by label (ids change when a device is plugged back in). */
export async function listMicrophones(): Promise<Array<{ id: string; label: string }>> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((device) => device.kind === 'audioinput' && device.deviceId !== 'communications')
    .map((device) => ({ id: device.deviceId, label: device.label }));
}

/** The id of a remembered device now, found by its label when the id changed. */
export async function resolveMicrophone(
  remembered: { id: string; label: string } | null,
): Promise<string | null> {
  if (remembered === null) return null;
  const devices = await listMicrophones().catch(() => []);
  if (devices.some((device) => device.id === remembered.id)) return remembered.id;
  return devices.find((device) => device.label === remembered.label)?.id ?? null;
}
