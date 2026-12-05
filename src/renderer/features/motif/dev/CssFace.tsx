import { type CSSProperties, useMemo } from 'react';
import { faceLayout } from '../face/engine';
import { generateFace, gridFor } from '../face/generate';
import { BODY_ALPHA, modelOf } from '../face/poses';

/**
 * The same face built from elements and animated by CSS alone. It exists only
 * to be measured against the canvas faces on the bench: it is not part of the
 * product.
 */
export function CssFace({
  seed,
  size = 32,
  state,
}: {
  seed: string;
  size?: number;
  state: 'idle' | 'working';
}) {
  const model = useMemo(() => modelOf(generateFace(seed, gridFor(size)), seed), [seed, size]);
  const layout = faceLayout(size, model.grid);
  return (
    <span className="motif-dev-cssface" data-state={state} style={{ width: size, height: size }}>
      {model.dots.map((dot) => {
        const along = (dot.col + dot.row) / (2 * (model.grid - 1));
        const style = {
          left: layout.x + dot.col * layout.pitch,
          top: layout.y + dot.row * layout.pitch,
          width: layout.dot,
          height: layout.dot,
          '--dev-alpha': dot.eye ? 1 : dot.level * BODY_ALPHA,
          '--dev-delay': `${Math.round(-(along + model.phase) * 1500)}ms`,
        } as CSSProperties;
        return (
          <i key={`${dot.col}-${dot.row}`} data-eye={dot.eye ? '' : undefined} style={style} />
        );
      })}
    </span>
  );
}
