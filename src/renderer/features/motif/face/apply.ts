/**
 * One step, carried out on a drawn character: an attribute or one transform
 * changes at once, and the stylesheet eases nothing. The troupe decides when;
 * this is all that ever touches a character between two renders. A step that
 * changes nothing writes nothing, so it asks for no picture.
 */
import { ORBIT_STEPS } from './looks';
import type { Geometry } from './recipe';
import type { Act } from './troupe';

/** The parts of a drawn character a step can change. */
export interface Drawn {
  readonly root: HTMLElement;
  readonly eyes: HTMLElement | null;
  readonly orbit: HTMLElement | null;
}

/** The parts of the character drawn in this element (the root of a `Face`). */
export function drawnIn(root: HTMLElement): Drawn {
  return {
    root,
    eyes: root.querySelector<HTMLElement>('.chr-eyes'),
    orbit: root.querySelector<HTMLElement>('.chr-orbit'),
  };
}

/** The eyes slant into their gaze: this many degrees when they look all the way to one side. */
const SLANT = 9;

export function slantOf(geometry: Geometry, x: number): string {
  if (geometry.reachX === 0) return '0deg';
  return `${Math.round((x / geometry.reachX) * SLANT)}deg`;
}

/** Where each character's eyes were last turned to: what was written, and how the page keeps it. */
const turned = new WeakMap<HTMLElement, { readonly to: string; readonly kept: string }>();

function gaze(drawn: Drawn, geometry: Geometry, x: number, y: number): void {
  const { eyes } = drawn;
  if (eyes === null) return;
  // Small characters keep their eyes on whole pixels; large ones may rest on a half.
  const px = (value: number): number =>
    geometry.tier === 'large' ? Math.round(value * 2) / 2 : Math.round(value);
  // At roster size the eyes have a handful of places: most turns of the pointer move nothing.
  // (A render may have put them elsewhere since: then what the page keeps is not what was written.)
  const to = `${px(x)}px ${px(y)}px`;
  const last = turned.get(eyes);
  if (last !== undefined && last.to === to && eyes.style.translate === last.kept) return;
  eyes.style.translate = to;
  eyes.style.setProperty('--chr-slant', slantOf(geometry, px(x)));
  turned.set(eyes, { to, kept: eyes.style.translate });
}

export function applyAct(drawn: Drawn, geometry: Geometry, act: Act): void {
  const { root, orbit } = drawn;
  switch (act.kind) {
    case 'look':
      root.dataset.look = act.look;
      break;
    case 'blink':
      root.toggleAttribute('data-blink', act.on);
      break;
    case 'gaze':
      gaze(drawn, geometry, act.x * geometry.reachX, act.y * geometry.reachY);
      break;
    case 'pose':
      if (act.pose === null) delete root.dataset.pose;
      else root.dataset.pose = act.pose;
      // How far into the posture: the stylesheet scales it by this.
      if (act.pose === null || act.go === undefined) root.style.removeProperty('--chr-go');
      else root.style.setProperty('--chr-go', String(act.go));
      break;
    case 'hold':
      root.toggleAttribute('data-hold', act.on);
      break;
    case 'burst':
      if (act.frame === null) delete root.dataset.burst;
      else root.dataset.burst = String(act.frame);
      break;
    case 'beat':
      if (orbit !== null) {
        orbit.style.rotate = `${(act.frame % ORBIT_STEPS) * (360 / ORBIT_STEPS)}deg`;
      } else {
        root.dataset.beat = String(act.frame % 3);
      }
      break;
    case 'still':
    case 'settle':
      if (act.kind === 'still') {
        delete root.dataset.pose;
        delete root.dataset.beat;
        delete root.dataset.burst;
        root.style.removeProperty('--chr-go');
        root.removeAttribute('data-hold');
        if (orbit !== null) orbit.style.rotate = '';
      }
      root.removeAttribute('data-blink');
      root.dataset.look = act.look;
      gaze(drawn, geometry, act.ahead ? 0 : geometry.restX, act.ahead ? 0 : geometry.restY);
      break;
  }
}
