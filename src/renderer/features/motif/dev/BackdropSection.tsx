import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  BACKDROP_COLORS,
  BACKDROPS,
  type BackdropColor,
  type BackdropVariant,
} from '../../../../shared/appearance';
import { Backdrop, type BackdropZone } from '../backdrop/Backdrop';
import { BackdropThumb } from '../backdrop/BackdropThumb';
import { PICTURES, type PictureId } from '../backdrop/pictures';
import type { LuminanceMap } from '../backdrop/scene';
import { loseContext, openSessions } from '../backdrop/session';
import { reducePicture } from '../backdrop/settings';

const BUTTON =
  'h-(--control-h) rounded-md px-8 text-ui text-ink-2 hover:bg-fill-1 aria-pressed:bg-fill-2 aria-pressed:text-ink';

function Choice<T extends string | number>({
  label,
  options,
  value,
  onChange,
  name,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  name: string;
}) {
  return (
    <div className="flex items-center gap-4">
      <span className="pr-4 text-meta text-ink-3">{label}</span>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          data-choice={`${name}:${option}`}
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={BUTTON}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

/** The empty thread, as far as the backdrop is concerned: a greeting and a composer in the middle. */
function Stage({
  full,
  children,
  onZones,
  text,
  onText,
  onSend,
}: {
  full: boolean;
  children: ReactNode;
  onZones: (zones: readonly BackdropZone[]) => void;
  text: string;
  onText: (text: string) => void;
  onSend: () => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const greeting = useRef<HTMLHeadingElement>(null);
  const composer = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const box = stage.current;
    if (box === null) return;
    const measure = (): void => {
      const origin = box.getBoundingClientRect();
      const zones = [greeting.current, composer.current].flatMap((element) => {
        if (element === null) return [];
        const rect = element.getBoundingClientRect();
        return [
          {
            x: rect.left - origin.left,
            y: rect.top - origin.top,
            width: rect.width,
            height: rect.height,
          },
        ];
      });
      onZones(zones);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    measure();
    return () => observer.disconnect();
  }, [onZones]);

  return (
    <div
      ref={stage}
      data-stage
      className={
        full
          ? 'motif-dev-stage fixed inset-0 z-20 flex flex-col items-center justify-center gap-24 bg-surface'
          : 'motif-dev-stage relative flex h-[620px] flex-col items-center justify-center gap-24 rounded-lg bg-surface hairline'
      }
    >
      {children}
      <h3 ref={greeting} className="motif-dev-hero px-24 text-ink">
        What shall we build?
      </h3>
      <div
        ref={composer}
        className="motif-dev-composer flex w-[min(680px,calc(100%-48px))] flex-col gap-12 bg-raised p-12"
      >
        <input
          data-composer-input
          value={text}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onSend();
          }}
          placeholder="Ask for anything"
          className="h-(--control-h) bg-transparent px-4 text-ui text-ink outline-none placeholder:text-ink-3"
        />
        <div className="flex items-center gap-8 text-meta text-ink-3">
          <span>model</span>
          <span>effort</span>
          <span className="min-w-0 flex-1" />
          <button type="button" data-action="send" onClick={onSend} className={BUTTON}>
            Send
          </button>
        </div>
      </div>
    </div>
  );
}

/** What the backdrop says about itself, read from its attributes. */
function Readout({ generation }: { generation: number }) {
  const [line, setLine] = useState('not mounted');
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new backdrop is a new element to watch
  useEffect(() => {
    const read = (): void => {
      const element = document.querySelector('[data-stage] .motif-backdrop');
      if (element === null) {
        setLine(`not mounted · sessions ${openSessions()}`);
        return;
      }
      const get = (name: string): string => element.getAttribute(name) ?? '–';
      setLine(
        [
          `phase ${get('data-phase')}`,
          `running ${get('data-running')}`,
          `stopped by ${get('data-stopped-by') || 'nothing'}`,
          `renderer ${get('data-renderer')}`,
          `frames/s ${get('data-frames')}`,
          `sessions ${openSessions()}`,
        ].join(' · '),
      );
    };
    read();
    const timer = setInterval(read, 500);
    return () => clearInterval(timer);
  }, [generation]);
  return (
    <p className="text-meta text-ink-3 tabular-nums" data-readout>
      {line}
    </p>
  );
}

export function BackdropSection() {
  const [variant, setVariant] = useState<BackdropVariant>('field');
  const [intensity, setIntensity] = useState(60);
  const [dotSize, setDotSize] = useState(4);
  const [color, setColor] = useState<BackdropColor>('ink');
  const [pictureId, setPictureId] = useState<PictureId | 'own'>('peaks');
  const [own, setOwn] = useState<LuminanceMap | undefined>(undefined);
  const [zones, setZones] = useState<readonly BackdropZone[]>([]);
  const [text, setText] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [mounted, setMounted] = useState(true);
  const [generation, setGeneration] = useState(0);
  const [software, setSoftware] = useState(false);
  const [paused, setPaused] = useState(false);
  const [slow, setSlow] = useState(false);
  const [covered, setCovered] = useState(false);
  const [full, setFull] = useState(false);
  const [failed, setFailed] = useState<string | undefined>(undefined);

  const remount = (): void => {
    setLeaving(false);
    setText('');
    setMounted(true);
    setGeneration((count) => count + 1);
  };
  const picture = pictureId === 'own' ? (own ?? 'peaks') : pictureId;

  return (
    <div className="flex flex-col gap-24">
      <section className="flex flex-col gap-12" data-block="backdrop">
        <h2 className="text-title font-semibold">Empty-thread backdrop</h2>
        <div className="flex flex-wrap items-center gap-x-24 gap-y-8">
          <Choice
            label="variant"
            name="variant"
            options={BACKDROPS}
            value={variant}
            onChange={setVariant}
          />
          <Choice
            label="dot"
            name="dot"
            options={[3, 4, 5]}
            value={dotSize}
            onChange={setDotSize}
          />
          <Choice
            label="color"
            name="color"
            options={BACKDROP_COLORS}
            value={color}
            onChange={setColor}
          />
          <label className="flex items-center gap-8 text-meta text-ink-3">
            intensity
            <input
              type="range"
              min={10}
              max={100}
              value={intensity}
              data-control="intensity"
              onChange={(event) => setIntensity(Number(event.target.value))}
            />
            <span className="w-(--space-24) text-ink-2 tabular-nums">{intensity}</span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-x-24 gap-y-8">
          <Choice
            label="picture"
            name="picture"
            options={[...PICTURES, 'own'] as const}
            value={pictureId}
            onChange={setPictureId}
          />
          <label className={`${BUTTON} flex items-center`}>
            choose an image…
            <input
              type="file"
              accept="image/*"
              className="hidden"
              data-control="own-picture"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file === undefined) return;
                reducePicture(file)
                  .then((map) => {
                    setOwn(map);
                    setPictureId('own');
                    setVariant('picture');
                    setFailed(undefined);
                  })
                  .catch(() => setFailed('That file is not an image this app can read.'));
              }}
            />
          </label>
          {failed !== undefined && <span className="text-meta text-bad">{failed}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-8">
          <button
            type="button"
            data-action="typing"
            aria-pressed={text !== ''}
            onClick={() => setText((now) => (now === '' ? 'Refactor the settings page' : ''))}
            className={BUTTON}
          >
            typing
          </button>
          <button
            type="button"
            data-action="send-now"
            onClick={() => setLeaving(true)}
            className={BUTTON}
          >
            send
          </button>
          <button type="button" data-action="reset" onClick={remount} className={BUTTON}>
            new empty thread
          </button>
          <button
            type="button"
            data-action="slow"
            aria-pressed={slow}
            onClick={() => setSlow((now) => !now)}
            className={BUTTON}
          >
            slow dissolve
          </button>
          <span className="w-(--space-12)" />
          <button
            type="button"
            data-action="software"
            aria-pressed={software}
            onClick={() => setSoftware((now) => !now)}
            className={BUTTON}
          >
            draw in software
          </button>
          <button type="button" data-action="lose" onClick={loseContext} className={BUTTON}>
            lose the context
          </button>
          <button
            type="button"
            data-action="pause"
            aria-pressed={paused}
            onClick={() => setPaused((now) => !now)}
            className={BUTTON}
          >
            paused
          </button>
          <button
            type="button"
            data-action="cover"
            aria-pressed={covered}
            onClick={() => setCovered((now) => !now)}
            className={BUTTON}
          >
            cover the center
          </button>
          <button
            type="button"
            data-action="full"
            aria-pressed={full}
            onClick={() => setFull((now) => !now)}
            className={BUTTON}
          >
            fill the window
          </button>
        </div>
        <Readout generation={generation} />
        <div className="relative">
          <Stage
            full={full}
            onZones={setZones}
            text={text}
            onText={setText}
            onSend={() => setLeaving(true)}
          >
            {mounted && (
              <Backdrop
                key={generation}
                variant={variant}
                intensity={intensity}
                dotSize={dotSize}
                color={color}
                picture={picture}
                clearZones={zones}
                calm={text !== ''}
                leaving={leaving}
                onGone={() => setMounted(false)}
                paused={paused}
                software={software}
                slow={slow}
              />
            )}
            {full && (
              <button
                type="button"
                data-action="leave-full"
                onClick={() => setFull(false)}
                className={`${BUTTON} absolute top-(--space-8) right-(--space-8)`}
              >
                back
              </button>
            )}
          </Stage>
          {covered && (
            <div
              data-cover
              data-full={full ? '' : undefined}
              className="motif-dev-cover bg-raised p-24 text-ui text-ink-2 hairline"
            >
              A dialog over the center
              <button type="button" onClick={() => setCovered(false)} className={BUTTON}>
                close
              </button>
            </div>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-12" data-block="thumbs">
        <h2 className="text-title font-semibold">Thumbs for the Appearance page</h2>
        <ul className="flex flex-wrap gap-16">
          {BACKDROPS.map((entry) => (
            <li key={entry} className="flex flex-col gap-6 text-meta text-ink-3">
              <BackdropThumb variant={entry} />
              {entry}
            </li>
          ))}
          {PICTURES.map((entry) => (
            <li key={entry} className="flex flex-col gap-6 text-meta text-ink-3">
              <BackdropThumb variant="picture" picture={entry} />
              {entry}
            </li>
          ))}
          <li className="flex flex-col gap-6 text-meta text-accent">
            <BackdropThumb variant="field" color="accent" />
            accent
          </li>
        </ul>
      </section>
    </div>
  );
}
