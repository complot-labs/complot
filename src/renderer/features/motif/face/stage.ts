/**
 * The troupe on the real page: its clock, when it is awake, where the pointer
 * is, and which characters are on screen. One of each for the whole window.
 */
import { watchOnScreen } from '../../../lib/on-screen';
import type { FaceState, GestureId } from './looks';
import { createTroupe, type Member, type Part, type Traits, type Troupe } from './troupe';

let troupe: Troupe | undefined;

function awakeNow(): boolean {
  const root = document.documentElement.dataset;
  const reduced =
    root.motion === undefined
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : root.motion === 'reduce';
  return root.window !== 'hidden' && root.active !== 'false' && !reduced;
}

function wire(): Troupe {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const made = createTroupe(
    {
      now: () => performance.now(),
      set(run, ms) {
        if (timer !== undefined) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = undefined;
          run();
        }, ms);
      },
      clear() {
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
      },
    },
    Math.random,
  );
  made.setAwake(awakeNow());
  // The theme runtime keeps these attributes on the root: hidden window, window in the
  // background, reduced motion.
  new MutationObserver(() => made.setAwake(awakeNow())).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-window', 'data-active', 'data-motion'],
  });
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    window.addEventListener('pointermove', (event) => made.pointer(event.clientX, event.clientY), {
      passive: true,
    });
    document.documentElement.addEventListener('pointerleave', () => made.pointerGone());
    window.addEventListener('blur', () => made.pointerGone());
  }
  return made;
}

/** The one troupe of this window. */
export function theTroupe(): Troupe {
  troupe ??= wire();
  return troupe;
}

const onStage = new WeakMap<Element, Member>();

/** Puts a character on stage: it gets steps while its element is on screen. Returns its handle. */
export function enter(element: Element, part: Part, state: FaceState, traits: Traits): Member {
  const member = theTroupe().join(part, state, traits);
  const unwatch = watchOnScreen(element, (onScreen) => member.setOnScreen(onScreen));
  onStage.set(element, member);
  return {
    setState: member.setState,
    setOnScreen: member.setOnScreen,
    setHovered: member.setHovered,
    perform: member.perform,
    leave() {
      unwatch();
      onStage.delete(element);
      member.leave();
    },
  };
}

/** Plays one gesture on the character drawn in this element, if it is on stage. */
export function perform(element: Element, gesture: GestureId): void {
  onStage.get(element)?.perform(gesture);
}
