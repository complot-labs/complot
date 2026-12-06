import { describe, expect, it } from 'vitest';
import { APP_LOGOS } from './logos';

/**
 * The services' logos are the makers' files (one scaled down, as recorded): each
 * file's SHA-256 is the one docs/assets.md records for it. A file replaced or
 * edited fails here until the record is updated with its new source.
 */
const RECORDED: Readonly<Record<string, string>> = {
  'clickup.svg': 'a8b08e70df4a7d7c949a423b4f3caa04671e209617c8b73bc24cff846ae2e017',
  'fastmail-dark.svg': '16de31a4e782a2ba793a8a7aebada7147f168e6af8569df7708c3948a916b524',
  'fastmail-light.png': '420473d8a7498d931d505eb96323f9dab54cfa7c01319fc5c914f77724c6ec59',
  'huggingface.svg': '942cad1ccda905ac5a659dfd2d78b344fccfb84a8a3ac3721e08f488205638a0',
  'linear.svg': '9326c9bb47752fe51157e5e024e0282875e9163ee22825151f80999037760d78',
  'notion-dark.svg': 'a57f584c242103b736adad35ff9fa0fa5876459f1a400561f463798436b3d39b',
  'notion-light.svg': '840a6f78e87f39cc4a4b0743a00cc6fd82c07ba5dc51d778d7976b6575bcf4fb',
  'sentry-dark.svg': '571c19be8e29153eda4420ae6b128da6697de850cd848a4e86c2adcebaa40b74',
  'sentry-light.svg': '3ea0c60d331b98b8b5459d4df4c0564a422c2845665e7e324a74752801e3b44c',
  'supabase.svg': 'eb9ffcd100ad26228a578100ba7cbfc5b383e4995338d122abdc6a3b4d210ed3',
  'todoist.svg': '9adff05124fc2e773bcf4c7fff454ce341899d1806782dee543405bd77d53383',
};

const drawings = import.meta.glob<string>('../../../assets/apps/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const pictures = import.meta.glob<string>('../../../assets/apps/*.png', {
  query: '?inline',
  import: 'default',
  eager: true,
});
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const svgs = Object.fromEntries(
  Object.entries(drawings).map(([path, text]) => [nameOf(path), text]),
);
const bytes: Record<string, Uint8Array<ArrayBuffer>> = {
  ...Object.fromEntries(
    Object.entries(drawings).map(([path, text]) => [nameOf(path), new TextEncoder().encode(text)]),
  ),
  ...Object.fromEntries(
    Object.entries(pictures).map(([path, url]) => [
      nameOf(path),
      Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (char) => char.charCodeAt(0)),
    ]),
  ),
};

async function sha256(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe("the services' logos", () => {
  it('are exactly the recorded files', async () => {
    expect(Object.keys(bytes).sort()).toEqual(Object.keys(RECORDED).sort());
    for (const [name, data] of Object.entries(bytes)) {
      expect(await sha256(data), name).toBe(RECORDED[name]);
    }
  });

  it('as drawings, hold only shapes: no script, no link out, no picture inside', () => {
    for (const [name, text] of Object.entries(svgs)) {
      expect(text, name).not.toMatch(/<script|<image|<foreignObject|\son[a-z]+\s*=|data:|@import/i);
      expect(text, name).not.toMatch(/href\s*=\s*["'](?!#)/i);
      expect(text, name).not.toMatch(/url\(\s*['"]?(?!#)/i);
    }
  });

  it('give every listed service with a logo both backgrounds', () => {
    for (const [service, logo] of Object.entries(APP_LOGOS)) {
      expect(logo.light, service).not.toBe('');
      expect(logo.dark, service).not.toBe('');
    }
  });
});
