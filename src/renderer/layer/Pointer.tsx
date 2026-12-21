/**
 * The agent's pointer, drawn where the person sees the agent's page and nowhere in it: the
 * page never meets it, and what the agent reads of the page never holds it. The same pointer
 * stands in the layer over the page shown large (its own document) and over the small picture
 * of the page on the agent's card, scaled with that picture.
 */
import { type CSSProperties, useEffect, useState } from 'react';
import type { PointerState } from '../../shared/layer';
import './pointer.css';

export interface AgentPointerProps {
  /** Where the agent acted last, in its page's on-screen pixels; `null`: not yet. */
  readonly state: PointerState | null;
  /** Its resting place, in the box's own pixels: where it waits until the agent acts. */
  readonly rest: { readonly x: number; readonly y: number };
  /** The box's pixels per on-screen pixel of the page: a small picture draws the page smaller. */
  readonly scale?: number;
  /** In view: the agent works on the page, or has just acted on it. Otherwise it fades. */
  readonly shown: boolean;
  readonly name: string;
  /** The agent's colour: a token name (`--agent-<color>`), or `accent` (the app's accent). */
  readonly color: string;
  /** Drawn smaller, over a small picture of the page. */
  readonly small?: boolean;
}

export function AgentPointer({
  state,
  rest,
  scale = 1,
  shown,
  name,
  color,
  small = false,
}: AgentPointerProps) {
  const at =
    state === null || state.x === null || state.y === null
      ? rest
      : { x: state.x * scale, y: state.y * scale };
  const kind = state?.kind ?? 'rest';
  // An act given again (the pointer came late), or a new page, places it without a mark.
  const marked = state !== null && !state.quiet;
  const field = marked && (kind === 'type' || kind === 'key') ? state.field : null;
  return (
    <div
      className="ly-pointer-layer"
      data-idle={shown ? undefined : ''}
      data-small={small ? '' : undefined}
      style={pointerColor(color)}
      aria-hidden="true"
    >
      {field !== null && state !== null && (
        <span
          key={state.n}
          className="ly-field"
          style={{
            left: field.x * scale,
            top: field.y * scale,
            width: field.width * scale,
            height: field.height * scale,
          }}
        />
      )}
      <div
        className="ly-pointer"
        data-kind={kind}
        data-act={state?.n ?? 0}
        style={{ transform: `translate(${at.x}px, ${at.y}px)` }}
      >
        <div className="ly-glyph">
          {marked && (kind === 'click' || kind === 'drag') && (
            <span key={state.n} className="ly-ring" />
          )}
          {marked && kind === 'read' && <span key={state.n} className="ly-read" />}
          <svg className="ly-arrow" viewBox="0 0 16 20" width="26" height="32" aria-hidden="true">
            <path d="M1 1 L1 16 L5 12.5 L7.8 18.8 L10.4 17.7 L7.7 11.6 L12.6 11.6 Z" />
          </svg>
        </div>
        <span className="ly-tag">{name}</span>
      </div>
    </div>
  );
}

/**
 * The pointer's colour and the ink on it: an agent's colour (`--agent-<color>`, its ink the
 * sheet's near-black), or `accent`, the app's accent with the accent's own ink (a Code thread's
 * agent, which has no colour of its own).
 */
export function pointerColor(color: string): CSSProperties {
  const vars: Record<string, string> =
    color === 'accent'
      ? { '--ly-color': 'var(--accent)', '--ly-ink': 'var(--on-accent)' }
      : { '--ly-color': `var(--agent-${color})` };
  return vars as CSSProperties;
}

/** Its resting place in a box: the middle, a little above, where the eye starts on a page. */
export function restIn(box: { readonly width: number; readonly height: number }): {
  readonly x: number;
  readonly y: number;
} {
  return { x: Math.round(box.width / 2), y: Math.round(box.height * 0.4) };
}

/** How long an act keeps the pointer in view by itself, whatever the agent's state says. */
const ACT_SHOWN_MS = 4000;

/**
 * True for a few seconds after each act: an act is the agent at work on the page, even where
 * its state has not said so yet.
 */
export function useJustActed(state: PointerState | null): boolean {
  const [fresh, setFresh] = useState(false);
  const n = state !== null && !state.quiet ? state.n : 0;
  useEffect(() => {
    if (n === 0) return;
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), ACT_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [n]);
  return fresh;
}
