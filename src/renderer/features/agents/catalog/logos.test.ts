import { describe, expect, it } from 'vitest';
import { APP_LOGOS } from './logos';

/**
 * The services' logos are the makers' files (one scaled down, as recorded): each
 * file's SHA-256 is the one docs/assets.md records for it. A file replaced or
 * edited fails here until the record is updated with its new source.
 */
const RECORDED: Readonly<Record<string, string>> = {
  'atlassian-dark.svg': 'bd4503224b66618b57600d6adf3f03e7a1a783a52319de7bee2dd626544a004e',
  'atlassian-light.svg': '4bde9a5f2253655b939847e8df0434bb718bd979922e2f13008a4ffe750c361d',
  'attio-dark.svg': 'be65d187d9c0619e3b45b2429b3823da744e506b579fc4c5b96e587a8ac29a96',
  'attio-light.svg': '3df48c350dbf8abdaae5512b1358834ac409c18f9ab572e69eb46260d80295ed',
  'clickup.svg': 'a8b08e70df4a7d7c949a423b4f3caa04671e209617c8b73bc24cff846ae2e017',
  'close.svg': 'b6fd992c4e771f9c66fddab88f00fa78afcc159468eef78155b209d6964e9b55',
  'datadog-dark.svg': '846d2ee9685255f043eb26f067bb01b1a1411790f0808b8b137fe2caed271b17',
  'datadog-light.svg': '6152f2da16af0e769dc44d62613eb4129af93796d9ca7dba2d50b4f12d274d90',
  'exa-dark.svg': 'dd513c074073cea14161021369c3eaba164c2124053b492ef91a4f3e37a3f263',
  'exa-light.svg': 'df218d571607bf11e87cec3f886a48984f85a1ab455f9ccafa4b7d884100fba4',
  'fastmail-dark.svg': '16de31a4e782a2ba793a8a7aebada7147f168e6af8569df7708c3948a916b524',
  'fastmail-light.png': '420473d8a7498d931d505eb96323f9dab54cfa7c01319fc5c914f77724c6ec59',
  'figma.svg': '9798b710e015c7f3fa6101779e323568d6a5a022651d427021262ce850467b07',
  'firecrawl.svg': 'eaae76b7227c4b6a694c7575c0c665bd627e373b408b9d1806e0dc876e664289',
  'github-dark.svg': 'ccd84c89b1056345608fc3489357f8acc7397e49a3cdc2d418b6c8016911d47b',
  'github-light.svg': '693d7abe6f899646cc2e96856723b45e95f71885a54910b2749f6decdf7e1ee1',
  'helpscout-dark.svg': '3507d01b0583f7396f1c0941b991575b92d9947c590e7b003625da8f8e844d87',
  'helpscout-light.svg': '9a2efc95b8f6fa987bd27725115f91e468d50d24ec4a2aa2d75e0fc86c3629f6',
  'huggingface.svg': '942cad1ccda905ac5a659dfd2d78b344fccfb84a8a3ac3721e08f488205638a0',
  'linear.svg': '9326c9bb47752fe51157e5e024e0282875e9163ee22825151f80999037760d78',
  'neon-dark.svg': '6f36debfc1d707351c7bc3a1e771fb24bc47700a622950e7f987edebd13efdef',
  'neon-light.svg': '2b1aaef0b2de5d30b9a00778a0a9b9df2255be08a939a9521f3c93a46de521cf',
  'netlify-dark.svg': '423082c0f2f2256c07d866a7856aa4faaf1b9f6a85d9956908ed4341682cd866',
  'netlify-light.svg': 'ad146aed149c194891d572fba8e711354053d102b2f625006f98fe2b076cc5b0',
  'notion-dark.svg': 'a57f584c242103b736adad35ff9fa0fa5876459f1a400561f463798436b3d39b',
  'notion-light.svg': '840a6f78e87f39cc4a4b0743a00cc6fd82c07ba5dc51d778d7976b6575bcf4fb',
  'planetscale-dark.svg': '3e5b5040981d45b6b91200deda703cc67f40af47a10c0d655ba2a1c1b93e1ebd',
  'planetscale-light.svg': 'f15c3ee6cbf65c2324ab73b6f36c376aa55a303ebccab42e26a14c8ac1155c2d',
  'render-dark.svg': '0064062569ce555f3446cb6150cae62cc1539631db18a15860bc0917d92fb4d7',
  'render-light.svg': 'b6165cb59990a2e7b4cac954fd09479c2c25c47d38784f08c3faea854385eb1d',
  'resend-dark.svg': '9d6a386b319b8d0f421918e270f843d9996e31021fad9e41bc4c10a8882b9908',
  'resend-light.svg': '7251dba7137e25a4117154bfdaef8333128a9dcc67446912ddcf6d6048573b12',
  'sentry-dark.svg': '571c19be8e29153eda4420ae6b128da6697de850cd848a4e86c2adcebaa40b74',
  'sentry-light.svg': '3ea0c60d331b98b8b5459d4df4c0564a422c2845665e7e324a74752801e3b44c',
  'supabase.svg': 'eb9ffcd100ad26228a578100ba7cbfc5b383e4995338d122abdc6a3b4d210ed3',
  'todoist.svg': '9adff05124fc2e773bcf4c7fff454ce341899d1806782dee543405bd77d53383',
  'vercel-dark.svg': 'b9d0609118db4332f29e69efae32a8992136e3396a556c24467222992d5b6ead',
  'vercel-light.svg': '1c1507a4a4742f992a689fcb6b61ac8c48c62e1110509b68121356154e67ed91',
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
