import { useEffect, useRef } from 'react';
import type { BackdropColor, BackdropVariant } from '../../../../shared/appearance';
import { toRgb } from '../rgb';
import { cellAlpha, makeStipple } from './math';
import { makePicture, type PictureId } from './pictures';
import { type LuminanceMap, REST, type Scene } from './scene';
import '../motif.css';

export interface BackdropThumbProps {
  readonly variant: BackdropVariant;
  /** For `picture`: which one. */
  readonly picture?: PictureId | LuminanceMap;
  readonly color?: BackdropColor;
  /** The width in pixels; the height follows at 16 : 10. */
  readonly width?: number;
  readonly className?: string;
}

/** The window the thumb is a miniature of, in CSS pixels. */
const WINDOW_WIDTH = 1440;
const COLS = 36;
const ROWS = 22;
const MATRIX_COLS = 15;
const MATRIX_ROWS = 9;

const pictures = new Map<PictureId, LuminanceMap>();
let stipple: Uint8Array | undefined;

/**
 * A small still preview of a backdrop variant, for the Appearance page. It is
 * drawn once, in software: no worker, no WebGL, nothing that moves.
 */
export function BackdropThumb({
  variant,
  picture = 'peaks',
  color = 'ink',
  width = 108,
  className,
}: BackdropThumbProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const height = Math.round((width * ROWS) / COLS);

  useEffect(() => {
    const target = canvas.current;
    if (target === null || variant === 'none') return;
    const draw = (): void => {
      const ratio = window.devicePixelRatio;
      target.width = Math.round(width * ratio);
      target.height = Math.round(height * ratio);
      const context = target.getContext('2d');
      if (context === null) return;
      context.clearRect(0, 0, target.width, target.height);
      const [red, green, blue] = toRgb(getComputedStyle(target).color);
      context.fillStyle = `rgb(${red} ${green} ${blue})`;
      const matrix = variant === 'matrix';
      const cols = matrix ? MATRIX_COLS : COLS;
      const rows = matrix ? MATRIX_ROWS : ROWS;
      const pitch = target.width / cols;
      const radius = pitch * (matrix ? 0.2 : 0.36);
      let scene: Scene | undefined;
      if (variant !== 'still') {
        let map: LuminanceMap | undefined;
        if (variant === 'picture') {
          map = typeof picture === 'object' ? picture : pictures.get(picture);
          if (map === undefined && typeof picture === 'string') {
            map = makePicture(picture);
            pictures.set(picture, map);
          }
          stipple ??= makeStipple(16);
        }
        scene = {
          variant,
          cols,
          rows,
          // A miniature of a whole window: every dot stands for a patch of it.
          cell: WINDOW_WIDTH / cols,
          zones: [{ x: cols * 0.3, y: rows * 0.42, width: cols * 0.4, height: rows * 0.2 }],
          invert: document.documentElement.dataset.theme === 'light' && typeof picture === 'object',
          ...(map === undefined ? {} : { picture: map }),
          ...(variant === 'picture' && stipple !== undefined ? { stipple } : {}),
        };
      }
      const still = stipple ?? (variant === 'still' ? makeStipple(16) : undefined);
      if (variant === 'still') stipple = still;
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          let alpha: number;
          if (scene === undefined) {
            const rank = still?.[(row % 16) * 16 + (col % 16)] ?? 255;
            alpha = rank < 60 ? 0.5 + 0.5 * (1 - rank / 60) : 0;
          } else {
            alpha = cellAlpha(scene, { ...REST, time: 14 }, col, row);
          }
          if (alpha <= 0) continue;
          context.globalAlpha = alpha;
          context.beginPath();
          context.arc((col + 0.5) * pitch, (row + 0.5) * pitch, radius, 0, Math.PI * 2);
          context.fill();
        }
      }
      context.globalAlpha = 1;
    };
    draw();
    // The ink changes with the theme and with the accent.
    const observer = new MutationObserver(draw);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'style', 'class'],
    });
    target.addEventListener('transitionend', draw);
    return () => {
      observer.disconnect();
      target.removeEventListener('transitionend', draw);
    };
  }, [variant, picture, width, height]);

  return (
    <span
      className={className === undefined ? 'motif-thumb' : `motif-thumb ${className}`}
      data-variant={variant}
      data-color={color}
      style={{ width, height }}
    >
      {variant !== 'none' && <canvas ref={canvas} />}
    </span>
  );
}
