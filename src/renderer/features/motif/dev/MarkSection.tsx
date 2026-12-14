import { useMemo } from 'react';
import { AppMark } from '../mark/AppMark';
import {
  GLYPH_FRAMES,
  type GlyphSize,
  ICON_FRAMES,
  ICON_SIZES,
  ICON_TILE,
  type IconSize,
  TRAY_ATTENTION,
  TRAY_INK,
  TRAY_SIZES,
  type TrayTone,
} from '../mark/definition';
import { drawGlyph, drawTileIcon } from '../mark/raster';
import { PixelCanvas } from './PixelCanvas';

const TONES: readonly TrayTone[] = ['on-dark', 'on-light'];
const taskbar = (tone: TrayTone): 'dark' | 'light' => (tone === 'on-dark' ? 'dark' : 'light');
const SMALL_ICONS = ICON_SIZES.filter((size) => size <= 64);

function Tile({ size, zoom }: { size: IconSize; zoom?: number }) {
  const pixels = useMemo(() => drawTileIcon(size, ICON_FRAMES[size], ICON_TILE), [size]);
  return <PixelCanvas pixels={pixels} size={size} zoom={zoom} />;
}

function Glyph({
  size,
  tone,
  attention = false,
  zoom,
}: {
  size: GlyphSize;
  tone: TrayTone;
  attention?: boolean;
  zoom?: number;
}) {
  const pixels = useMemo(
    () =>
      drawGlyph(
        size,
        GLYPH_FRAMES[size],
        TRAY_INK[tone],
        attention ? TRAY_ATTENTION[tone] : TRAY_INK[tone],
      ),
    [size, tone, attention],
  );
  return <PixelCanvas pixels={pixels} size={size} zoom={zoom} />;
}

export function MarkSection() {
  return (
    <section className="flex flex-col gap-16">
      <h2 className="text-title font-semibold">The mark</h2>
      <div className="flex flex-wrap items-start gap-24">
        <Tile size={256} />
        <div className="flex flex-col gap-12">
          {TONES.map((tone) => (
            <div key={tone} className="motif-dev-taskbar" data-tone={taskbar(tone)}>
              {SMALL_ICONS.map((size) => (
                <Tile key={size} size={size} />
              ))}
            </div>
          ))}
          <p className="text-meta text-ink-3">
            App icon at {SMALL_ICONS.join(', ')} px, as written to the icon file
          </p>
          {TONES.map((tone) => (
            <div key={tone} className="motif-dev-taskbar" data-tone={taskbar(tone)}>
              {TRAY_SIZES.map((size) => (
                <Glyph key={size} size={size} tone={tone} />
              ))}
              {TRAY_SIZES.map((size) => (
                <Glyph key={size} size={size} tone={tone} attention />
              ))}
            </div>
          ))}
          <p className="text-meta text-ink-3">
            Tray icon at {TRAY_SIZES.join(', ')} px, plain and with the disc lit
          </p>
        </div>
        <div className="flex flex-col gap-12">
          <div className="flex items-center gap-12">
            <Tile size={16} zoom={8} />
            <Tile size={24} zoom={6} />
            <Tile size={32} zoom={5} />
          </div>
          {TONES.map((tone) => (
            <div key={tone} className="motif-dev-taskbar" data-tone={taskbar(tone)}>
              <Glyph size={16} tone={tone} zoom={8} />
              <Glyph size={16} tone={tone} attention zoom={8} />
              <Glyph size={20} tone={tone} attention zoom={6} />
            </div>
          ))}
          <p className="text-meta text-ink-3">Enlarged, pixel for pixel</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-24 text-ink">
        {[12, 14, 16, 20, 24, 32, 48, 64, 96].map((size) => (
          <AppMark key={size} size={size} />
        ))}
        <span className="flex items-center gap-8 text-ui text-ink-2">
          <AppMark size={16} /> Complot
        </span>
        <span className="flex items-center gap-8 text-ui text-ink-3">
          <AppMark size={16} /> in the quiet gray
        </span>
      </div>
      <p className="text-meta text-ink-3">
        AppMark in the interface at 12, 14, 16, 20, 24, 32, 48, 64 and 96 px, in the current color
      </p>
    </section>
  );
}
