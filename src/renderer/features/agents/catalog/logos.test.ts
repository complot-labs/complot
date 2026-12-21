import { describe, expect, it } from 'vitest';
import { catalogApp } from '../../../../shared/app-catalog';
import { APP_LOGOS } from './logos';

/**
 * The services' logos are the makers' files (one scaled down, as recorded): each
 * file's SHA-256 is the one docs/assets.md records for it. A file replaced or
 * edited fails here until the record is updated with its new source.
 */
const RECORDED: Readonly<Record<string, string>> = {
  'airtable.png': '67e17b35f98402d3b686f0e2984546de35a354134f8c4d9f293c1880f16a100d',
  'amplitude.png': 'baeef57da0019e2a25cfb8f033bc501d7660c2fc03acb8c88f0d3e61ddf373e6',
  'apify.svg': 'cac6364dbceb1becdb1ef6b75a233834489231c74a9c6fadef6710d9268d90b6',
  'apollo.png': '25ae17edffd848672eceaca705a64de7e7e5226db6d81a8a89208c8def07064f',
  'asana.png': '50c773916600972782af1d81b29a1e0745143fbb922fd0d5cec5b0e4f2b1af72',
  'atlassian-dark.svg': 'bd4503224b66618b57600d6adf3f03e7a1a783a52319de7bee2dd626544a004e',
  'atlassian-light.svg': '4bde9a5f2253655b939847e8df0434bb718bd979922e2f13008a4ffe750c361d',
  'attio-dark.svg': 'be65d187d9c0619e3b45b2429b3823da744e506b579fc4c5b96e587a8ac29a96',
  'attio-light.svg': '3df48c350dbf8abdaae5512b1358834ac409c18f9ab572e69eb46260d80295ed',
  'box.png': '4cc46c0d9436f3f55dda97667493cd94e1884581ff78fced56304b87212dee18',
  'brevo.svg': 'b6a8f454586580a1d79f86cb10b694f316c6bcc0af6e8b88d813d23d85f81f67',
  'buffer.png': '11d46d6ddabfba348fe99147f3c62647cc986f4235d7db2adb80a897ba9ea486',
  'calendly.svg': 'ef2004d8cc8278f8036e3a0a3f57aa1ce11a28289aa64f16356ae74712b7bcfd',
  'clerk.svg': 'e176af85b4fbdece5352ed2fb641bf6f8cb591ad84f72d605d283a829e3c12a1',
  'clickup.svg': 'a8b08e70df4a7d7c949a423b4f3caa04671e209617c8b73bc24cff846ae2e017',
  'close.svg': 'b6fd992c4e771f9c66fddab88f00fa78afcc159468eef78155b209d6964e9b55',
  'cloudflare.svg': 'c9ec1d5d5e4b0924666756a70179395c26b010372f8d7eec3539575281cebf1b',
  'composio.svg': 'b88e4fb637e1f2cb702cbc9ca98b9b88b181bcfcc29fb19993df875f94b91969',
  'context7.png': '5d42a0cad320600ee0ebb805065f212a81a257895e9dc39687b7958602ea4f70',
  'customerio.svg': '2a6c47a81499a7913657481904f5066c7862a88107b7a6889562160113373f9b',
  'datadog-dark.svg': '846d2ee9685255f043eb26f067bb01b1a1411790f0808b8b137fe2caed271b17',
  'datadog-light.svg': '6152f2da16af0e769dc44d62613eb4129af93796d9ca7dba2d50b4f12d274d90',
  'discord.svg': 'd06eaa51e78a9984ebbd3fbc82f0245ac2ecb5bf0150f537204397c1da5c7bd8',
  'dropbox.svg': 'e2c05d2a02b18dad5859a63a72199f6a4e2650790c74013aaf9155dd9a9cd4ce',
  'exa-dark.svg': 'dd513c074073cea14161021369c3eaba164c2124053b492ef91a4f3e37a3f263',
  'exa-light.svg': 'df218d571607bf11e87cec3f886a48984f85a1ab455f9ccafa4b7d884100fba4',
  'fastmail-dark.svg': '16de31a4e782a2ba793a8a7aebada7147f168e6af8569df7708c3948a916b524',
  'fastmail-light.png': '420473d8a7498d931d505eb96323f9dab54cfa7c01319fc5c914f77724c6ec59',
  'figma.svg': '9798b710e015c7f3fa6101779e323568d6a5a022651d427021262ce850467b07',
  'firecrawl.svg': 'eaae76b7227c4b6a694c7575c0c665bd627e373b408b9d1806e0dc876e664289',
  'fireflies.png': '6bec3ebd0ef7bca5053c76ca55cdb59efd17604ce63f9ae47c80c3298f563b7b',
  'freshdesk.svg': 'a6e65122bce8ded01cd52550e84ad6dd23a18fb39474879f75a5df32a114e700',
  'github-dark.svg': 'ccd84c89b1056345608fc3489357f8acc7397e49a3cdc2d418b6c8016911d47b',
  'github-light.svg': '693d7abe6f899646cc2e96856723b45e95f71885a54910b2749f6decdf7e1ee1',
  'gitlab.png': '8274a7c15c1c7c5a07fdb684f8a7e5b417fe74ea2321fdd1c830fc9b18b50cb0',
  'gmail.svg': '0a242131424b796a26247a8edd41d66fa294da6d177897526a19b7e81aedfdb8',
  'google-ads.svg': '69b023ff2ac2e7e72777701822b842f66128a41cd2035188c89ce45e940eb7bc',
  'google-analytics.svg': '7faab2dd8311554908aa5feeacbc9fa77c4c1434df6602c2e105b59d14b05272',
  'google-calendar.svg': 'e9fb155ed9213dbe0a1ff5e45227db188ac56252b62dd662db78752e1214f8ae',
  'google-drive.svg': 'e81939572135bf14ab8e0d0079212b43c3a89daccef0ea16811584198da45942',
  'google-sheets.svg': '3dd989706d03cf9ed780beb45af592bb46aa777edcc18543ea0764463ec936d2',
  'grafana.svg': '47769c89db71187ca3ab6a01a968669aad24c3e0d57a91a8e898ec04beb62fc8',
  'granola.png': '906af4dff73c2ea4cc10601974f9855ae25d965c09679e62ffe84091e29dafbd',
  'helpscout-dark.svg': '3507d01b0583f7396f1c0941b991575b92d9947c590e7b003625da8f8e844d87',
  'helpscout-light.svg': '9a2efc95b8f6fa987bd27725115f91e468d50d24ec4a2aa2d75e0fc86c3629f6',
  'hubspot.png': '81ba53ce8917d2e443e5f4b17bbb8239ee7d73e8212008c4299525a0b80caf1a',
  'huggingface.svg': '942cad1ccda905ac5a659dfd2d78b344fccfb84a8a3ac3721e08f488205638a0',
  'intercom-dark.svg': 'e19d706edaca5709dece39436e990cca29fed194d9bff8976449e2fd5aa4bf30',
  'intercom-light.svg': '5c4a1ad22021454abf5ea8c7577426396008a8015bc5754ab4fba2a946d88f48',
  'jotform.png': '734b98bc4163acffe779a3924d6bb1c43850472ef42e01947ed0923c4fa6d269',
  'kit.png': '58755db6a48163a9de902eec3bdf1ee53b28584c7ab26181e4fc910de6eee200',
  'klaviyo.png': '5e3fad173bdd3b51add29e555d3a1df6c7ed3702e44a65cfe13ace19f4b194d0',
  'linear.svg': '9326c9bb47752fe51157e5e024e0282875e9163ee22825151f80999037760d78',
  'make.png': '9841d7a2112aa69427cf2f612841366e9360ab8c909da74f5dcff1a25cb48abd',
  'mercadolibre.png': '90aefd12dfbf6b40bde357c00b5a7a1b1139103fc88d84a4596dc45872825c50',
  'mercadopago.svg': '802c1e56b7d76e051c06e1310ae61257480e40918221d61f06d50e43667afe0a',
  'meta-ads.svg': '15545fe9859aa185d47c33671c3e7bbb7ad045ef055afb65da0bebefb9cc1f1a',
  'miro.png': '6d1a97e6922fee40efab035b669d1feb74d54074721b968321183a715213b605',
  'mixpanel.png': '45c88ccafb609c1b85f75a5307e56028036f2db8a9b208bd598d6e3e2870f8c6',
  'monday.png': '03c5839ffc8eaec1759f3ce99e329d1cb52e8de5e9cff1e0f0e779fe604c6c08',
  'neon-dark.svg': '6f36debfc1d707351c7bc3a1e771fb24bc47700a622950e7f987edebd13efdef',
  'neon-light.svg': '2b1aaef0b2de5d30b9a00778a0a9b9df2255be08a939a9521f3c93a46de521cf',
  'netlify-dark.svg': '423082c0f2f2256c07d866a7856aa4faaf1b9f6a85d9956908ed4341682cd866',
  'netlify-light.svg': 'ad146aed149c194891d572fba8e711354053d102b2f625006f98fe2b076cc5b0',
  'notion-dark.svg': 'a57f584c242103b736adad35ff9fa0fa5876459f1a400561f463798436b3d39b',
  'notion-light.svg': '840a6f78e87f39cc4a4b0743a00cc6fd82c07ba5dc51d778d7976b6575bcf4fb',
  'outlook.png': '703e207bb1f322fd288bc4d30f6c4ce2d5f88f2ed126bd98f8e5535b84c67aa3',
  'paypal.png': '6d8050cc8b33b9fdca434c4a66bde15cb8540db2a4bc29f7bb9ede78753477df',
  'pipedrive.png': '32005547b7dae4c70db57eb3541de15e8a20ab020ac501aef84e3fc8c3566a7b',
  'planetscale-dark.svg': '3e5b5040981d45b6b91200deda703cc67f40af47a10c0d655ba2a1c1b93e1ebd',
  'planetscale-light.svg': 'f15c3ee6cbf65c2324ab73b6f36c376aa55a303ebccab42e26a14c8ac1155c2d',
  'posthog.svg': 'cbf86a6906501528909db3c8913f7b6ba289bca2d767039eb45e721b7ad909a7',
  'postman.png': '75c1ef3eeb88e7096c3a3388e58e44a57fe1d5cffdea8ae2924aa4105a0f080e',
  'prisma.svg': '97abae988d870fdf1e3a357a6d9250b461c7425beeb1898588ae03d25403e414',
  'quickbooks.png': 'fbb9a774485736d868563505d849ce6fb080cf6019bc0161402f3df7f4616095',
  'razorpay.png': '0e98a192607447ff5f082736ce3bc379c40588f4efcbfa02d237c0d53119378d',
  'render-dark.svg': '0064062569ce555f3446cb6150cae62cc1539631db18a15860bc0917d92fb4d7',
  'render-light.svg': 'b6165cb59990a2e7b4cac954fd09479c2c25c47d38784f08c3faea854385eb1d',
  'resend-dark.svg': '9d6a386b319b8d0f421918e270f843d9996e31021fad9e41bc4c10a8882b9908',
  'resend-light.svg': '7251dba7137e25a4117154bfdaef8333128a9dcc67446912ddcf6d6048573b12',
  'search-console.svg': '9d21f9554b1b20e0c1b55dfe28cdd0e3691261d909d74dbe7d7d3d5f9bd2b2ee',
  'semrush.svg': 'c71deb8dd523399cef29496fa350a942d7d0445dcad0fea398818f474d5208db',
  'sentry-dark.svg': '571c19be8e29153eda4420ae6b128da6697de850cd848a4e86c2adcebaa40b74',
  'sentry-light.svg': '3ea0c60d331b98b8b5459d4df4c0564a422c2845665e7e324a74752801e3b44c',
  'shopify.svg': '66166b2e55d67988b56b4bd28b63c271e2b9713358cb723070a92bde17ad7d63',
  'similarweb.png': '9a35bff3eb5c8f32c2c011ab0c4ed9b2d379afd1fc704ddc5e38683c857373c5',
  'slack.svg': '1f40066b694020057218c46eb2a11982b278d89b2dc8f96a21e4ea04e2b9db3b',
  'smartsheet.png': '2d3f246f2f71f452a9c625f84fc5329be42ae9c634b0f6a6454729354df3c0a5',
  'stripe.svg': '7253e3eb4657773723a696a1f4ad9c8f62794191b9f09c1359db74a51d2d3ae5',
  'supabase.svg': 'eb9ffcd100ad26228a578100ba7cbfc5b383e4995338d122abdc6a3b4d210ed3',
  'teams.png': '0d75f9c91ddcf7acf939f0b22ab0870c2b295acc9bbf6aecad76b88743560b8c',
  'tiendanube-dark.svg': '6d649287ef932e34efb0b42870aebf7b603baf9f226b2f1bdd06d5c1fec8e812',
  'tiendanube-light.svg': '50e0b208b1ac6dda3975c3405c9616dc65a35f1e1cbac34db152cc65c59fe45c',
  'todoist.svg': '9adff05124fc2e773bcf4c7fff454ce341899d1806782dee543405bd77d53383',
  'typeform.png': 'dd49c6d83e45222ae4e32d5bd9df26df7d3518aada5012ef5b725aaf8f3b9ca9',
  'vercel-dark.svg': 'b9d0609118db4332f29e69efae32a8992136e3396a556c24467222992d5b6ead',
  'vercel-light.svg': '1c1507a4a4742f992a689fcb6b61ac8c48c62e1110509b68121356154e67ed91',
  'webflow.png': '5530fa535b6f07cc3d5f41a0bb035b617f24d90a02144d2a1a69644c19481367',
  'whatsapp.svg': 'f7b1311db718533e671645f57cd94b92f0e006e61d7e6581a80675fc5a478fc4',
  'wix.png': '295a1f6f927fd11a3842a4c9f508b4152eca150cb4c54d6cfb64736fad659b80',
  'x.png': '4fee5ee8769fcfca4bec785fb6f94bfd6be1aae2413493b25aaa21849e6caea1',
  'xero.svg': '7ead92e7fe3098f8957593dd5598c16f80aa21f4ff541b86f1779465b5fd4e45',
  'zapier.png': '21e78c9ef8626e2515f696ef728f3c294a62ceef62e11f0585f326e1454227f9',
  'zendesk.png': 'f6dd3c2235d7b7b0ef384366e71d8ea260ea58f95bbd8d82b986fd6ede3d4964',
  'zoom.png': '9ebe81173b0722df0a6cab4b27bfb4784d72ee11dfa8ab33d8fcbed381631366',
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

  it('belong to services the catalogue lists, each sized to sit inside its tile', () => {
    for (const [service, logo] of Object.entries(APP_LOGOS)) {
      expect(catalogApp(service), service).not.toBeNull();
      expect(logo.fit, service).toBeGreaterThanOrEqual(0.5);
      expect(logo.fit, service).toBeLessThanOrEqual(1.2);
    }
  });
});
