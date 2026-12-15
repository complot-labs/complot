/**
 * The tool's effort-like control as a sliding pill, at the foot of the model
 * picker: a thick track, a round knob, a dot at each of the tool's levels and
 * the level's own name above it, under the tool's own noun (Effort, Reasoning
 * effort, Variant…). Every level is the same neutral ink; what tells them
 * apart is how far the track is filled and, at the two highest, streaks that
 * drift through the filled part, strongest at the highest. The streaks are
 * held pictures on the window's one pace and rest under reduced motion; the
 * picker unmounts it when it closes, so nothing moves then.
 */
import './effort.css';
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { SessionControl } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { stepWhileSeen } from '../../../lib/pacer';
import { composerStrings } from '../strings';
import { DRIFT_PER_FRAME, endStop, lifeOf, nearestStop, stepStop, stopAt } from './effort';
import { valueLabel } from './model';
import { type ControlScope, noteOf, useNoteText } from './parts';

/** One picture of the streaks: ten a second, the spinner's beat, so the two share a picture. */
const STREAK_FRAME_MS = 100;

export interface EffortSliderProps {
  readonly control: SessionControl;
  readonly scope: ControlScope;
  readonly onPick: (control: SessionControl, id: string) => void;
}

export function EffortSlider({ control, scope, onPick }: EffortSliderProps) {
  const s = useStrings(composerStrings);
  const note = useNoteText()(noteOf(control, scope));
  const { options } = control;
  const count = options.length;
  const chosen = options.findIndex((option) => option.id === control.value);
  const travel = useRef<HTMLSpanElement>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const streaks = useRef<HTMLSpanElement>(null);
  /** While the knob is dragged: where it is (0 – 1). It lands on the nearest level when let go. */
  const [drag, setDrag] = useState<number | null>(null);

  const shown = drag === null ? chosen : nearestStop(options, drag);
  const at = drag ?? (chosen < 0 ? 0 : stopAt(chosen, count));
  const life = lifeOf(shown, count);
  const level = options[shown]?.label ?? valueLabel(control);

  // The streaks drift while the level is one of the two highest and the slider is on screen.
  useEffect(() => {
    const element = streaks.current;
    if (element === null || life === 0) return;
    const speed = DRIFT_PER_FRAME[life];
    const show = (frame: number): void => {
      element.style.setProperty('--effort-drift', `${frame * speed}px`);
    };
    show(0);
    return stepWhileSeen(element, STREAK_FRAME_MS, show);
  }, [life]);

  const commit = (index: number): void => {
    const option = options[index];
    if (option !== undefined && option.unavailable === null) onPick(control, option.id);
  };

  /** The place on the track under the pointer, 0 – 1, from where the knob's centre can go. */
  const placeOf = (clientX: number): number => {
    const box = travel.current?.getBoundingClientRect();
    if (box === undefined || box.width === 0) return 0;
    const half = (knob.current?.offsetWidth ?? 0) / 2;
    return Math.min(1, Math.max(0, (clientX - box.left - half) / box.width));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    setDrag(placeOf(event.clientX));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag !== null) setDrag(placeOf(event.clientX));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag === null) return;
    const landed = nearestStop(options, placeOf(event.clientX));
    setDrag(null);
    if (landed >= 0) commit(landed);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const from = Math.max(0, chosen);
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = stepStop(options, from, 1);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown')
      next = stepStop(options, from, -1);
    else if (event.key === 'Home') next = endStop(options, 1);
    else if (event.key === 'End') next = endStop(options, -1);
    if (next === null) return;
    event.preventDefault();
    if (next >= 0 && next !== chosen) commit(next);
  };

  const style = { '--effort-at': at } as CSSProperties;

  return (
    <div className="composer-effort">
      <div className="ui-menu-label effort-head">
        <span className="truncate">
          {note === null ? control.label : s.withNote(control.label, note)}
        </span>
        <span className="effort-level">{level}</span>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={control.label}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, count - 1)}
        aria-valuenow={Math.max(0, shown)}
        aria-valuetext={level}
        aria-orientation="horizontal"
        className="effort-slider"
        data-life={life}
        data-dragging={drag === null ? undefined : ''}
        style={style}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        onKeyDown={onKeyDown}
      >
        <span className="effort-clip" aria-hidden="true">
          <span className="effort-travel">
            <span className="effort-runner">
              <span className="effort-fill">
                <span ref={streaks} className="effort-streaks" />
              </span>
            </span>
          </span>
        </span>
        <span ref={travel} className="effort-travel" aria-hidden="true">
          {options.map((option, index) => (
            <span
              key={option.id}
              className="effort-stop"
              data-value={option.id}
              data-filled={index <= shown ? '' : undefined}
              data-disabled={option.unavailable === null ? undefined : ''}
              style={{ '--effort-stop': stopAt(index, count) } as CSSProperties}
            />
          ))}
          <span className="effort-runner">
            <span ref={knob} className="effort-knob" />
          </span>
        </span>
      </div>
    </div>
  );
}
