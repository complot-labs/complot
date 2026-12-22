import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { applyAct, slantOf } from './apply';
import { ARC_LOOKS, type FaceState, MANNERS } from './looks';
import { type Geometry, geometryOf, recipeOf } from './recipe';
import { enter } from './stage';
import type { Member } from './troupe';
import './face.css';

export type { FaceState } from './looks';

export interface FaceProps {
  /** `<body>:<variation>`, or any other text: the same seed always gives the same character. */
  readonly seed: string;
  /** The agent's color (any CSS color). Without it the body takes the ink of the theme. */
  readonly color?: string | undefined;
  /** In pixels: 16, 20, 24, 32, 56 and 96 are the designed sizes. */
  readonly size?: number;
  /** The character is the status light of its agent. */
  readonly state?: FaceState;
  /** Accessible name. Without it the character is decoration next to the agent's name. */
  readonly label?: string;
  /** A portrait: it shows its state and never moves (a choice in a grid, a past message). */
  readonly still?: boolean;
  /**
   * While it waits for the person, a ring round it, inside its own square: the body steps down to
   * make room for it. For the roster alone, where nothing beside the character asks yet; in a
   * room the card asks.
   */
  readonly ringed?: boolean;
  readonly className?: string;
}

const BURST = [0, 1, 2, 3, 4, 5] as const;

/** The body's side inside its ring, in even pixels: 26 in 32, 32 in 40. */
function insideRing(size: number): number {
  return Math.round((size * 0.81) / 2) * 2;
}

/** The parts around the body, in whole pixels of this size. */
function measures(size: number) {
  return {
    dot: Math.max(3, Math.round(size * 0.23)),
    dotGap: Math.max(1, Math.round(size * 0.1)),
    // The mark of failure: a disc at the corner, with an exclamation mark that fits inside it.
    badge: Math.max(8, Math.round(size * 0.42)),
    bang: Math.max(1, Math.round(size * 0.07)),
    bangTall: Math.max(3, Math.round(size * 0.17)),
    bangGap: Math.max(1, Math.round(size * 0.04)),
    satellite: Math.max(2, Math.round(size * 0.13)),
    orbit: Math.max(1, Math.round(size * 0.06)),
    ring: Math.max(1.5, Math.round(size * 0.09) / 2),
  };
}

/** The two arcs that stand for the eyes when they are pleased (arches) or shut (sagging lines). */
function arcsOf(geometry: Geometry, kind: 'glad' | 'shut'): { d: string; stroke: number } {
  const { eyeWide, eyeTall, leftAt, rightAt, topAt, tier } = geometry;
  const whole = tier !== 'large';
  const wide = Math.max(eyeWide + 1, Math.round(eyeTall * 0.72));
  const stroke = whole ? Math.max(1.5, eyeWide * 0.75) : eyeWide * 0.8;
  // Far enough apart that the two never touch, and no farther: narrow bodies have little room.
  const apart = rightAt - leftAt;
  const gap = whole ? 1.5 : stroke * 0.7;
  const out = Math.max(0, Math.ceil(wide + stroke + gap - apart) / 2);
  const middle = topAt + eyeTall / 2;
  const rise = kind === 'glad' ? wide * 0.46 : -wide * 0.17;
  const base = kind === 'glad' ? middle + rise / 2 : middle + eyeTall * 0.12 + rise / 2;
  const one = (center: number): string => {
    const from = center - wide / 2;
    return `M${from} ${base}Q${center} ${base - rise * 2} ${from + wide} ${base}`;
  };
  return {
    d: one(leftAt + eyeWide / 2 - out) + one(rightAt + eyeWide / 2 + out),
    stroke,
  };
}

/**
 * An agent's character: one flat body in the agent's color and two eyes. It
 * stands still; now and then the troupe gives it a small gesture, and its
 * state changes its pose, what orbits it, or what it gives way to.
 */
export function Face({
  seed,
  color,
  size: square = 32,
  state = 'idle',
  label,
  still = false,
  ringed = false,
  className,
}: FaceProps) {
  const ring = ringed && state === 'waiting';
  const size = ring ? insideRing(square) : square;
  const root = useRef<HTMLSpanElement>(null);
  const eyes = useRef<HTMLSpanElement>(null);
  const orbit = useRef<HTMLSpanElement>(null);
  const member = useRef<Member | null>(null);

  const recipe = useMemo(() => recipeOf(seed), [seed]);
  const geometry = useMemo(() => geometryOf(recipe, size), [recipe, size]);
  const manner = MANNERS[state];
  const tiny = geometry.tier === 'dot';

  // What the troupe's steps need of the latest render.
  const latest = useRef({ geometry, state, phase: recipe.phase });
  latest.current = { geometry, state, phase: recipe.phase };

  // A new state reaches the troupe before the next paint, so its moment starts from the old pose.
  useLayoutEffect(() => {
    member.current?.setState(state);
  }, [state]);

  useEffect(() => {
    const element = root.current;
    if (element === null || still) return;
    const joined = enter(
      element,
      {
        // The parts are looked up at each step: a new state may have drawn others.
        apply: (act) =>
          applyAct(
            { root: element, eyes: eyes.current, orbit: orbit.current },
            latest.current.geometry,
            act,
          ),
        place() {
          const box = element.getBoundingClientRect();
          return box.width === 0
            ? null
            : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        },
      },
      latest.current.state,
      // The phase only spreads the first gesture: a new seed does not start the character over.
      { phase: latest.current.phase, tiny },
    );
    member.current = joined;
    const over = (): void => joined.setHovered(true);
    const out = (): void => joined.setHovered(false);
    element.addEventListener('pointerenter', over);
    element.addEventListener('pointerleave', out);
    return () => {
      element.removeEventListener('pointerenter', over);
      element.removeEventListener('pointerleave', out);
      joined.leave();
      member.current = null;
    };
  }, [tiny, still]);

  const parts = measures(size);
  const ahead = manner.gaze === 'ahead';
  const style = {
    '--chr-size': `${size}px`,
    ...(ring ? { '--chr-edge': `${(square - size) / 2}px` } : {}),
    '--chr-u': `${size / 100}px`,
    '--chr-ew': `${geometry.eyeWide}px`,
    '--chr-eh': `${geometry.eyeTall}px`,
    '--chr-lx': `${geometry.leftAt}px`,
    '--chr-rx': `${geometry.rightAt}px`,
    '--chr-ey': `${geometry.topAt}px`,
    '--chr-lean': `${recipe.lean}deg`,
    '--chr-nudge':
      geometry.tier === 'small' && (geometry.eyeTall - geometry.eyeWide) % 2 !== 0
        ? '0.5px'
        : '0px',
    '--chr-dot': `${parts.dot}px`,
    '--chr-dot-gap': `${parts.dotGap}px`,
    '--chr-badge': `${parts.badge}px`,
    '--chr-bang': `${parts.bang}px`,
    '--chr-bang-tall': `${parts.bangTall}px`,
    '--chr-bang-gap': `${parts.bangGap}px`,
    '--chr-sat': `${parts.satellite}px`,
    '--chr-orbit': `${parts.orbit}px`,
    '--chr-ring': `${parts.ring}px`,
    ...(color === undefined ? {} : { '--chr-color': color }),
  } as CSSProperties;
  const arcs =
    !tiny && ARC_LOOKS.includes(manner.look)
      ? arcsOf(geometry, manner.look === 'glad' ? 'glad' : 'shut')
      : null;
  const naming =
    label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label };

  return (
    <span
      ref={root}
      className={className === undefined ? 'chr' : `chr ${className}`}
      data-state={state}
      data-form={manner.form}
      data-look={manner.look}
      data-tier={geometry.tier}
      data-body={recipe.body.id}
      data-plain={color === undefined ? '' : undefined}
      data-ringed={ring ? '' : undefined}
      style={style}
      {...naming}
    >
      <span className="chr-stage">
        <svg className="chr-body" viewBox="0 0 100 100" aria-hidden="true">
          <path d={recipe.body.path} />
        </svg>
        <span
          ref={eyes}
          className="chr-eyes"
          style={
            {
              translate: ahead ? '0px 0px' : `${geometry.restX}px ${geometry.restY}px`,
              '--chr-slant': ahead ? '0deg' : slantOf(geometry, geometry.restX),
            } as CSSProperties
          }
        >
          <i className="chr-eye" data-side="left" />
          <i className="chr-eye" data-side="right" />
          {arcs !== null && (
            <svg className="chr-arcs" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
              <path d={arcs.d} strokeWidth={arcs.stroke} />
            </svg>
          )}
        </span>
      </span>
      {manner.form === 'dots' && (
        <span className="chr-dots">
          <i />
          <i />
          <i />
        </span>
      )}
      {manner.form === 'bang' && (
        <span className="chr-bang">
          <i />
          <i />
        </span>
      )}
      {manner.loop === 'orbit' && !tiny && (
        <span ref={orbit} className="chr-orbit" data-pair={state === 'browsing' ? '' : undefined}>
          <i />
          <i />
          <i />
          {state === 'browsing' && (
            <>
              <i />
              <i />
              <i />
            </>
          )}
        </span>
      )}
      {ring && <span className="chr-ring" />}
      {state === 'asleep' && (
        <span className="chr-doze">
          <i />
          <i />
        </span>
      )}
      {state === 'done' && !tiny && (
        <span className="chr-burst">
          {BURST.map((index) => (
            <i key={index} />
          ))}
        </span>
      )}
    </span>
  );
}
