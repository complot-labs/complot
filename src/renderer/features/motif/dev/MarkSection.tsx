import { useMemo } from 'react';
import type { DotRows } from '../grid';
import { AppMark } from '../mark/AppMark';
import { MARK_CANDIDATES } from '../mark/candidates';
import {
  ICON_FRAMES,
  ICON_SIZES,
  ICON_TILE,
  type IconFrame,
  type IconSize,
  MARK,
  TRAY_ATTENTION,
  TRAY_INK,
  TRAY_SIZES,
  type TrayTone,
} from '../mark/definition';
import { drawGlyphIcon, drawTileIcon } from '../mark/raster';
import { PixelCanvas } from './PixelCanvas';

const TONES: readonly TrayTone[] = ['on-dark', 'on-light'];
const taskbar = (tone: TrayTone): 'dark' | 'light' => (tone === 'on-dark' ? 'dark' : 'light');

function Tile({
  rows,
  size,
  zoom,
  frame = ICON_FRAMES[size],
}: {
  rows: DotRows;
  size: IconSize;
  zoom?: number;
  frame?: IconFrame;
}) {
  const pixels = useMemo(() => drawTileIcon(rows, size, ICON_TILE, frame), [rows, size, frame]);
  return <PixelCanvas pixels={pixels} size={size} zoom={zoom} />;
}

/** Other ways to build the 24 px icon, kept for comparison. */
const ALT_24: readonly IconFrame[] = [
  { tile: 22, at: 1, pitch: 3, dot: 2 },
  { tile: 22, at: 1, pitch: 2, dot: 2 },
];

function Glyph({
  rows,
  size,
  tone,
  attention = false,
  zoom,
}: {
  rows: DotRows;
  size: number;
  tone: TrayTone;
  attention?: boolean;
  zoom?: number;
}) {
  const pixels = useMemo(
    () =>
      drawGlyphIcon(
        rows,
        size,
        TRAY_INK[tone],
        attention ? { color: TRAY_ATTENTION[tone] } : undefined,
      ),
    [rows, size, tone, attention],
  );
  return <PixelCanvas pixels={pixels} size={size} zoom={zoom} />;
}

function Candidate({ id, note, rows }: { id: string; note: string; rows: DotRows }) {
  return (
    <li className="flex flex-col gap-12" data-candidate={id}>
      <div className="flex flex-wrap items-end gap-16">
        <Tile rows={rows} size={256} />
        <div className="flex flex-col gap-8">
          <div className="flex items-end gap-12">
            <Tile rows={rows} size={16} zoom={5} />
            <div className="motif-dev-taskbar" data-tone="dark">
              <Glyph rows={rows} size={16} tone="on-dark" zoom={5} />
            </div>
          </div>
          {TONES.map((tone) => (
            <div key={tone} className="motif-dev-taskbar" data-tone={taskbar(tone)}>
              <Tile rows={rows} size={48} />
              <Tile rows={rows} size={32} />
              <Tile rows={rows} size={24} />
              <Tile rows={rows} size={16} />
              <Glyph rows={rows} size={20} tone={tone} />
              <Glyph rows={rows} size={16} tone={tone} />
            </div>
          ))}
        </div>
      </div>
      <p className="text-meta text-ink-3">
        <span className="font-medium text-ink">{id}</span> — {note}
      </p>
    </li>
  );
}

export function MarkSection() {
  return (
    <div className="flex flex-col gap-32">
      <section className="flex flex-col gap-16">
        <h2 className="text-title font-semibold">The mark</h2>
        <div className="flex flex-wrap items-start gap-24">
          <Tile rows={MARK} size={256} />
          <div className="flex flex-col gap-12">
            {TONES.map((tone) => (
              <div key={tone} className="motif-dev-taskbar" data-tone={taskbar(tone)}>
                {ICON_SIZES.filter((size) => size <= 64).map((size) => (
                  <Tile key={size} rows={MARK} size={size} />
                ))}
              </div>
            ))}
            <p className="text-meta text-ink-3">
              App icon at {ICON_SIZES.filter((size) => size <= 64).join(', ')} px, as written to the
              icon file
            </p>
            {TONES.map((tone) => (
              <div key={tone} className="motif-dev-taskbar" data-tone={taskbar(tone)}>
                {TRAY_SIZES.map((size) => (
                  <Glyph key={size} rows={MARK} size={size} tone={tone} />
                ))}
                {TRAY_SIZES.map((size) => (
                  <Glyph key={size} rows={MARK} size={size} tone={tone} attention />
                ))}
              </div>
            ))}
            <p className="text-meta text-ink-3">
              Tray icon at {TRAY_SIZES.join(', ')} px, plain and with the attention dot
            </p>
          </div>
          <div className="flex flex-col gap-12">
            <div className="flex items-center gap-12">
              <Tile rows={MARK} size={16} zoom={8} />
              <Tile rows={MARK} size={24} zoom={6} />
              <Tile rows={MARK} size={32} zoom={5} />
            </div>
            {TONES.map((tone) => (
              <div key={tone} className="motif-dev-taskbar" data-tone={taskbar(tone)}>
                <Tile rows={MARK} size={24} />
                {ALT_24.map((frame) => (
                  <Tile key={frame.pitch} rows={MARK} size={24} frame={frame} />
                ))}
                {ALT_24.map((frame) => (
                  <Tile key={frame.pitch} rows={MARK} size={24} frame={frame} zoom={4} />
                ))}
              </div>
            ))}
            <div className="motif-dev-taskbar" data-tone="dark">
              <Glyph rows={MARK} size={16} tone="on-dark" zoom={8} />
              <Glyph rows={MARK} size={16} tone="on-dark" attention zoom={8} />
              <Glyph rows={MARK} size={20} tone="on-dark" attention zoom={6} />
            </div>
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
          <span className="flex items-center gap-8 text-ui text-accent">
            <AppMark size={20} /> in the accent
          </span>
        </div>
        <p className="text-meta text-ink-3">
          AppMark in the interface at 12, 14, 16, 20, 24, 32, 48, 64 and 96 px, in the current color
        </p>
      </section>

      <section className="flex flex-col gap-16">
        <h2 className="text-title font-semibold">Candidates</h2>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(520px,1fr))] gap-32">
          {MARK_CANDIDATES.map((candidate) => (
            <Candidate key={candidate.id} {...candidate} />
          ))}
        </ul>
      </section>
    </div>
  );
}
