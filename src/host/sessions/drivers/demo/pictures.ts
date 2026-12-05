import { deflateSync } from 'node:zlib';

/**
 * Pictures and files the demo tool sees and makes, drawn here so that its
 * turns are the same every time: a PNG encoder small enough to read, a chart,
 * a "screenshot" of a page, a one-page PDF and a CSV.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const body = Buffer.concat([head.subarray(4), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([head.subarray(0, 4), body, crc]);
}

/** RGBA pixels, row by row. */
export type Painter = (x: number, y: number) => readonly [number, number, number, number];

export function encodePng(width: number, height: number, paint: Painter): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  let at = 0;
  for (let y = 0; y < height; y++) {
    raw[at++] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = paint(x, y);
      raw[at++] = r;
      raw[at++] = g;
      raw[at++] = b;
      raw[at++] = a;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

function mix(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

/** A bar chart on a light card: what a script that plots data would leave behind. */
export function chartPng(): Buffer {
  const width = 640;
  const height = 400;
  const bars = [0.42, 0.68, 0.55, 0.81, 0.63, 0.9];
  return encodePng(width, height, (x, y) => {
    const inPlot = x > 48 && x < width - 32 && y > 40 && y < height - 48;
    if (!inPlot) return [246, 246, 244, 255];
    if ((height - 48 - y) % 64 === 0) return [222, 222, 218, 255];
    const slot = Math.floor((x - 48) / ((width - 80) / bars.length));
    const within = (x - 48) % ((width - 80) / bars.length);
    const value = bars[slot] ?? 0;
    const top = height - 48 - value * (height - 96);
    if (within > 14 && within < 70 && y > top) {
      const t = (y - top) / (height - 48 - top);
      return [mix(64, 40, t), mix(112, 82, t), mix(214, 168, t), 255];
    }
    return [252, 252, 250, 255];
  });
}

/** A page as a browser would show it: a bar, a heading, lines of text, a button. */
export function screenPng(seed = 0): Buffer {
  const width = 960;
  const height = 600;
  const hue = [
    [92, 72, 220],
    [28, 140, 110],
    [214, 96, 48],
    [40, 110, 200],
  ][seed % 4] as [number, number, number];
  return encodePng(width, height, (x, y) => {
    if (y < 44) return y === 43 ? [214, 214, 210, 255] : [238, 238, 236, 255];
    if (y > 92 && y < 128 && x > 64 && x < 520) return [36, 36, 40, 255];
    for (let line = 0; line < 6; line++) {
      const top = 168 + line * 34;
      const right = 64 + 760 - ((line * 97 + seed * 41) % 240);
      if (y > top && y < top + 12 && x > 64 && x < right) return [150, 150, 156, 255];
    }
    if (y > 400 && y < 448 && x > 64 && x < 240) return [hue[0], hue[1], hue[2], 255];
    const t = y / height;
    return [mix(252, 244, t), mix(252, 244, t), mix(250, 246, t), 255];
  });
}

/** A one-page PDF that says one line. */
export function reportPdf(): Buffer {
  const text = 'Quarterly numbers, drawn by the demo tool.';
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

export function dataCsv(): Buffer {
  const rows = ['quarter,revenue,cost', 'Q1,42,30', 'Q2,68,41', 'Q3,55,39', 'Q4,81,47'];
  return Buffer.from(`${rows.join('\n')}\n`, 'utf8');
}
