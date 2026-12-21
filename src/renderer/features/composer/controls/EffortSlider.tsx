/**
 * The tool's effort-like control as a sliding pill, at the foot of the model
 * picker: a thick track, a round knob, a dot at each of the tool's levels and
 * the level's own name above it, under the tool's own noun (Effort, Reasoning
 * effort, Variant…). Every level is the same neutral ink; what tells them
 * apart is how far the track is filled and, at the two highest, streaks that
 * drift through the filled part, strongest at the highest. The streaks are
 * held pictures on the window's one pace and rest under reduced motion; the
 * picker unmounts it when it closes, so nothing moves then.
 *
 * A tool's mode of the control (`ControlOption.mode`: Codex's Persistent) is not a stop: it is
 * one row under the track, a glyph and the tool's word, switched on and off. While it is on the
 * track is held: the tool runs no level then, the knob rests where it will stand again, and the
 * pair above reads the mode's name.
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
import { modeOption, type SessionControl } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { stepWhileSeen } from '../../../lib/pacer';
import { Icon } from '../../../ui/Icon';
import { composerStrings } from '../strings';
import {
  DRIFT_PER_FRAME,
  endStop,
  levelsOf,
  lifeOf,
  nearestStop,
  stepStop,
  stopAt,
} from './effort';
import { valueLabel } from './model';
import { type ControlScope, noteOf, useNoteText } from './parts';

/** One picture of the streaks: ten a second, the spinner's beat, so the two share a picture. */
const STREAK_FRAME_MS = 100;

export interface EffortSliderProps {
  readonly control: SessionControl;
  readonly scope: ControlScope;
  /** The level the knob stands on: the control's value, or where it rests while a mode is on. */
  readonly rest: string;
  readonly onPick: (control: SessionControl, id: string) => void;
}

export function EffortSlider({ control, scope, rest, onPick }: EffortSliderProps) {
  const s = useStrings(composerStrings);
  const note = useNoteText()(noteOf(control, scope));
  const options = levelsOf(control);
  const count = options.length;
  const mode = modeOption(control);
  const held = mode !== null && control.value === mode.id;
  const chosen = options.findIndex((option) => option.id === rest);
  const travel = useRef<HTMLSpanElement>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const streaks = useRef<HTMLSpanElement>(null);
  /** While the knob is dragged: where it is (0 – 1). It lands on the nearest level when let go. */
  const [drag, setDrag] = useState<number | null>(null);

  const shown = drag === null ? chosen : nearestStop(options, drag);
  const at = drag ?? (chosen < 0 ? 0 : stopAt(chosen, count));
  const life = held ? 0 : lifeOf(shown, count);
  const level = held ? mode.label : (options[shown]?.label ?? valueLabel(control));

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
    if (event.button !== 0 || held) return;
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
    if (held) return;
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
        aria-disabled={held || undefined}
        className="effort-slider"
        data-held={held ? '' : undefined}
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
      {mode !== null && (
        <button
          type="button"
          role="switch"
          aria-checked={held}
          className="ui-menu-item effort-mode"
          data-value={mode.id}
          disabled={mode.unavailable !== null}
          onClick={() => onPick(control, held ? rest : mode.id)}
        >
          <Icon name="infinity" />
          <span className="ui-label">{mode.label}</span>
          {held && (
            <span className="ui-menu-trail">
              <Icon name="check" />
            </span>
          )}
        </button>
      )}
    </div>
  );
}
