import { useEffect, useRef } from 'react';
import type { Pixels } from '../mark/raster';

/** Shows raw pixels one to one, or enlarged without smoothing. */
export function PixelCanvas({
  pixels,
  size,
  zoom = 1,
}: {
  readonly pixels: Pixels;
  readonly size: number;
  readonly zoom?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = ref.current?.getContext('2d');
    if (!context) return;
    context.putImageData(new ImageData(pixels, size, size), 0, 0);
  }, [pixels, size]);
  return (
    <canvas
      ref={ref}
      width={size}
      height={size}
      className="motif-dev-pixels"
      style={{ width: size * zoom, height: size * zoom }}
    />
  );
}
