# Assets: where they come from and under which terms

Everything visual that Complot did not draw itself is listed here, with its source and its terms. Add a line when you add an asset; an asset without a line does not ship.

## Fonts

Bundled as variable fonts, latin and latin-ext subsets only, self-hosted (no network request). Loaded from `src/renderer/styles/fonts.css`; the UI family uses `font-display: block`.

| Family | Package | License | Notice |
|---|---|---|---|
| Geist (default UI face) | `@fontsource-variable/geist` 5.3.0 | SIL Open Font License 1.1 | `resources/licenses/geist-OFL.txt` |
| Geist Mono (code, terminal) | `@fontsource-variable/geist-mono` 5.3.0 | SIL Open Font License 1.1 | `resources/licenses/geist-mono-OFL.txt` |
| Inter (optional UI face) | `@fontsource-variable/inter` 5.3.0 | SIL Open Font License 1.1 | `resources/licenses/inter-OFL.txt` |

The license texts carry the copyright notices and ship with the app (`resources/**` is packaged). The fonts are not modified and not renamed. The "System" option uses Segoe UI Variable and Cascadia Mono as installed with Windows; nothing is bundled for it.

## Icons

The set is drawn for this app (`src/renderer/ui/glyphs/`, docs/design.md §3). Its names, the idea of many of its glyphs and the outline of two (`wrench`, `palette`) come from `lucide-react` 1.87.0, ISC license (`resources/licenses/lucide-ISC.txt`), which was the set before it; the notice ships with the app. Nothing imports the package any more.

## Provider marks

`src/renderer/assets/marks/`: one symbol per tool the app drives, shown small next to the tool's name so a person can tell them apart, in its maker's own colors. Each shape comes from its maker's own kit, fetched on 2026-12-05 (Antigravity's full-color icon on 2026-12-06, Pi's on 2026-12-22). Nothing was redrawn, traced or simplified: every element and attribute of each file is carried as the file has it, the path data byte for byte (`marks.test.ts` checks the generated data against the files in `svg/`).

What was changed, and nothing else:

- the root element is reduced to a view box. In a one-color file the per-path fill is removed so the shape takes the maker's color for the mode (`--mark-<id>`, below); a full-color file keeps every fill, each held by a token of exactly the file's value;
- `github`: the clip wrapper is dropped (the clip equals the view box, so the geometry is the same);
- `codex`, `antigravity` and `pi`: the source files carry their own clear space, so the component uses a view box fitted to the ink (`178 178 360 360`, `22.15 22.5 135 135` and `165.29 165.29 469.43 469.43`) to draw them at the same optical size as the others. The paths are untouched;
- `antigravity`: the file's mask and blur filters have ids; each drawn mark gives them its own suffix (and every `url(#…)` that points at them), so two marks on one page never share one. The values are the file's;
- `cursor`: the file styles its one path through a class; the class and the style block are dropped with the fill. The cube is taller than wide (466.73 × 532.09) and is drawn whole inside the square slot;
- `opencode`: the inner shade keeps the opacity of the maker's file for the mode: 20 % on light backgrounds, 28 % on dark ones.

| id | Symbol | Source | Terms |
|---|---|---|---|
| `claude` | Claude Spark | Press kit linked from https://www.anthropic.com/news, file "Claude Spark - Clay.svg" | https://www.anthropic.com/legal/trademark-guidelines |
| `codex` | OpenAI Blossom (no separate Codex mark is published as a vector) | https://openai.com/brand/ → "Download logos", file `OAI_OpenAI-Blossom_Black.svg` | "Usage terms" on the same page |
| `grok` | Grok logomark | https://x.ai/brand → "Download all logos" (hosted on `data.x.ai`), file `Grok_Logomark_Dark.svg` | https://x.ai/legal/brand-guidelines |
| `opencode` | opencode logo, default | https://opencode.ai/brand, file `opencode-logo-transparent-light.svg` | The brand page itself |
| `antigravity` | Google Antigravity icon, full color | https://antigravity.google/press → "Icon - full color", file `antigravity-icon__full-color.svg` (`/assets/image/brand/`), fetched on 2026-12-06 into an empty folder outside the repository and read before use: paths, ellipses, one mask and Gaussian blur filters, every reference internal, no script, no link, no embedded picture. The file in `svg/` is that file, unchanged | https://policies.google.com/terms and https://about.google/brand-resource-center/guidance/ (the press page states no terms of its own) |
| `cursor` | Cursor cube, 2D | https://cursor.com/brand → "Download brand assets" (the archive is hosted on the page's own storage), file `General Logos/Cube/SVG/CUBE_2D_LIGHT.svg`, fetched on 2026-12-06 | The brand page itself |
| `github` | Invertocat | https://brand.github.com/foundations/logo → "Download the logo files", file `GitHub_Invertocat_Black.svg` | The same page |
| `pi` | Pi's own mark, in its three colors | https://pi.dev/logo.svg, the file its site serves, fetched on 2026-12-22: three paths, no reference, no script. The file in `svg/` is that file without its XML declaration | The site states none |

A tool without a mark gets the generic glyph (`square-terminal` from the icon set).

### The colors

Every mark is drawn in its maker's color for the background it sits on, everywhere a mark is drawn: the composer's model control, the picker's rail, menus, account cards, an agent's model control, the welcome, Settings. The colors are tokens in `src/renderer/styles/tokens.css`, never written in a component.

| id | On light backgrounds | On dark backgrounds | Where the values come from |
|---|---|---|---|
| `claude` | clay `#d97757` | clay `#d97757` | The kit's file is clay ("Claude Spark - Clay.svg"); the trademark guidelines allow no change of color. The kit's other files were not re-read on 2026-12-06 (it is an archive; no download beyond Antigravity's was allowed) |
| `codex` | black `#000000` | white `#ffffff` | The kit's Blossom files are named Black and White; the page says "DON'T add any colors to the Blossom". The hex values of the files were not re-read on 2026-12-06 |
| `grok` | black `#000000` | white `#ffffff` | The kit's logomark files are named Dark and Light. The brand page refused automated reading on 2026-12-06; the hex values were not re-read |
| `opencode` | `#1f1f1f`, inner shade 20 % | `#eeeeee`, inner shade 28 % | Read from the maker's own files `opencode-logo-transparent-light.svg` and `-dark.svg` on 2026-12-06 ("Use the light versions on light backgrounds and the dark versions on dark backgrounds") |
| `antigravity` | its own seven colors | the same | The full-color file (`#3186ff`, `#749bff`, `#ffe432`, `#ffee48`, `#fbbc04`, `#fc413d`, `#00b95c`) |
| `cursor` | `#26251e` | `#edecec` | The kit's CUBE_2D files; seen again on 2026-12-06 in the brand page's own lockup pictures (the logo `#26251E` on `#F0EFEA`, `#EDECEC` on `#1B1913`) |
| `pi` | its own three colors | the same | The file (`#F09082`, `#4D9ABF`, `#F1BE58`) |
| `github` | black `#000000` | white `#ffffff` | The page: "The Invertocat and our wordmark should only appear in white, black, or in few cases grey or green", "use the highest contrast option" |

Which file, where a kit offers more than one: Cursor's kit has the flat 2D cube (its default logo) and app icons in 2.5D, 2D and 3D. The 2D cube is kept: it is the kit's default, and at 14 to 16 px the shading of the 2.5D and 3D icons blurs into a grey patch. Antigravity's press page has a one-color icon, a white one and the full-color one: the full-color one is the icon of the product itself. OpenCode's default logo is the transparent one with the inner shade.

How the colors read is held by `src/shared/marks-contrast.test.ts` (`node scripts/mark-contrast.ts` prints it): each color keeps 3:1 on every surface of the app a mark can sit on (the four layers, a hovered and a selected row on each, every weight of glass over every layer), in both modes and at every step of Appearance → Contrast. Where a maker's color does not, it is not tinted; the shortfall is written down in that test and here:

| Color | Mode | Lowest | Where | What the kit offers instead |
|---|---|---|---|---|
| Claude clay `#d97757` | light | 2.52 | the window layer (2.85) and its hovered and selected rows, the inset well (2.94), hovered and selected rows of every layer (2.76 – 2.91); 3.13 on white | nothing else known: the kit's file is clay |
| Antigravity blue `#3186ff`, red `#fc413d` | light | 2.83, 2.84 | a hovered or selected row of the window layer only | the one-color icon |
| Antigravity green, light blue, amber, yellows | light | 2.09, 2.15, 1.38, 1.03 / 1.01 | every light surface | the one-color icon |
| Pi blue `#4d9abf` | light | 2.53 | the window layer, hovered and selected rows | nothing else known |
| Pi coral `#f09082`, amber `#f1be58` | light | 1.88, 1.38 | every light surface | nothing else known: its blue foot and stem carry the shape |

The makers' exact colors stand where they measure under 3:1: the readings above are recorded, and the test asserts them (a reading that gets worse, or one that no longer falls short and is not struck, fails). The one exception would be a mark that stops being recognisable on a surface at the sizes used; Antigravity's full-color icon on light was looked at for that at 14, 20 and 32 px (`marks-specimen-light-en-1280`, the picker's rail): its yellow foot thins, but the arch and its blue-to-red sweep keep the shape recognisable, so it keeps the full-color file in both modes.

In the dark mode every color of every mark keeps 3:1 everywhere (lowest: Antigravity's red 3.86 and blue 3.87, Claude's clay 4.35, on a selected row of a menu). With a white page behind dark glass, or black behind light glass, the chromatic colors drop further (Claude's clay 2.64 dark, 1.61 light): no color but the ink holds 3:1 on the mid grey the glass leaves there.

### How the marks may be used here

These are trademarks of their owners. They are used only to name the tool a row, a menu item or a thread belongs to, never as decoration and never larger or louder than Complot's own name.

- **Color.** The maker's own color for the background the mark sits on, everywhere a mark is drawn: a one-color mark takes the maker's file for the mode, a full-color mark is drawn as its file draws it. Never the accent, never a state color, never a tint of ours, never dimmed to show a state (a selected or unavailable tool says so with the row around the mark, not with the mark), never animated.
- **Shape.** No stretching, outlining, rotating or combining with other elements. `opencode` is 4 : 5 and its kit asks for at least 16 × 20 px; at the 14 px row size it is smaller than that, which is a known departure.
- **Asked to stop.** `ProviderMark` has a generic glyph: a maker that does not want its mark here gets that instead.

### Regenerating

`marks.ts` is generated from `svg/*.svg`. Replace a file with a newer one from the same source, run `node scripts/gen-marks.mjs src/renderer/assets/marks` and then `pnpm format`, and run `pnpm test`: the test fails when the data and the files disagree.

## Service logos

`src/renderer/assets/apps/`: the logo of each service the Apps catalogue lists (`src/shared/app-catalog.ts`), shown inside one neutral tile (28 px beside the service's name in Settings › Apps, 40 px at the head of its page, 20 px in an agent's apps and watches), cut by the tile's corners: an app icon with its own background fills the tile, a bare mark takes the share of it set by eye in `catalog/logos.ts` (`fit`). Each file in the first table comes from the service's own brand or press page, fetched on 2026-12-06 or (its last fifteen rows) on 2026-12-14; each file in the second is the mark the service's own site serves, fetched on 2026-12-14; each file in the third is the mark a service serves from its own domain, fetched on the same day. Every file is drawn as published: its own colours, nothing redrawn, traced, recoloured or simplified. Two sites draw their mark in the page's ink (`currentColor`) and paint it themselves: those files carry the inks the site itself uses, each set on the root, the path untouched (Intercom, Tiendanube). Where the maker publishes a separate file for dark backgrounds, the light theme shows one file and the dark theme the other (`catalog/logos.ts`). The files are bundled; drawing them asks nothing of the network. `catalog/logos.test.ts` holds each file's SHA-256 (below) and fails when a file changes, and it rejects any SVG with a script, an event attribute, a link out or a picture inside.

Where a kit offers both a flat mark and a colour app icon, the one chosen is the one people recognise from the product at 20 px.

| Service | File here | Source | Chosen, and why | Terms |
|---|---|---|---|---|
| Fastmail | `fastmail-light.png`, `fastmail-dark.svg` | Light: https://www.fastmail.com/media-kit/ → `Fastmail_Logos.zip`, file `Fastmail_Logos_RGB/FM-Icon-RGB.png`. Dark: the icon as https://www.fastmail.com/policies/brand-guidelines/ itself draws it (the inline symbol `i-fm-icon-logo`) | The kit's icon (dark envelope) on light. The kit has no separate dark-background icon and offers the icon only as PNG and EPS; the brand page draws the same icon in vector with a light envelope, used on dark. Changes: the PNG is scaled uniformly from 3073 px to 96 px (decoded at full size it would take about 38 MB of memory for a 28 px picture); in the SVG, `viewbox` is spelled `viewBox` (a standalone SVG is case-sensitive). Nothing else | The brand guidelines page: no other colours, no distortion, no implied endorsement, "use logo files downloaded from the media kit" |
| Linear | `linear.svg` | https://linear.app/brand → `Linear-Brand-Assets.zip`, file `linear-icon.svg` | The colour app icon: the flat logomark is one colour only, and the app icon is what people see in their dock | The brand page: do not alter, no implied endorsement, not combined with other graphics |
| Notion | `notion-light.svg`, `notion-dark.svg` | The Logos page of Notion's media kit, https://notion.notion.site/Logos-6331ef1fc18241f8bae8a4b923b05ce4 → `notion-logos-2024.zip`, files `SVG/notion-logo-block-main.svg` and `SVG/notion-logo-block-sticker-white.svg` | The block (the kit's mark for small spaces): the main block on light, the sticker block on dark, as the page says ("use the sticker variant … against non-light backgrounds"). The mono files are for "situations where color use is limited", which this is not | The same page: no blurring, distorting or inverting |
| Todoist | `todoist.svg` | https://www.todoist.com/press → `todoist-logo.zip`, file `Icon/Color.svg` | The colour icon | None on the press page. The kit holds `Todoist Brand Guidelines.pdf`, which could not be read here (its text sits in embedded fonts and this machine has no PDF renderer): open point below |
| ClickUp | `clickup.svg` | https://clickup.com/brand, file `/assets/brand/v4/Logomark-gradient.svg` | The gradient logomark, the colour mark of the app | https://clickup.com/brand/trademark-guidelines: no change of colours or dimensions, the latest version, no implied endorsement |
| Sentry | `sentry-light.svg`, `sentry-dark.svg` | https://sentry.io/branding/ → its logo generator, glyph only, transparent, no clear space, themes "Dark" and "Light" | Sentry publishes the glyph in one colour per background only: the dark glyph (`#181225`) on light, the white one on dark. The generator builds the file in the page; these are written out with its own path and colours, as its download would (one path, view box 50 × 44) | The branding page: a trademark notice only |
| Supabase | `supabase.svg` | https://supabase.com/brand-assets, file `supabase-icon-green-transparent.svg` | The colour icon; it reads on both themes | The same page: refer to Supabase only, do not change the colours |
| Hugging Face | `huggingface.svg` | https://huggingface.co/brand, file `hf-logo.svg` | The colour logo (the face); it reads on both themes | None stated on the brand page |
| GitHub | `github-light.svg`, `github-dark.svg` | https://brand.github.com/foundations/logo → `GitHub_Logos.zip`, files `GitHub Logos/SVG/GitHub_Invertocat_Black.svg` and `GitHub_Invertocat_White.svg` | The Invertocat, its primary logo: black on light and white on dark. The page allows only those colours | The same page. Allowed: "Use a permitted GitHub logo to inform others that your project integrates with GitHub", less prominently than one's own name. Not allowed: modifying it or implying affiliation |
| Atlassian | `atlassian-light.svg`, `atlassian-dark.svg` | https://atlassian.design/foundations/logos → `atlassian_logo.zip`, files `Atlassian Mark/SVG/Atlassian mark brand RGB.svg` and `Atlassian mark inverse RGB.svg` | The mark: the brand blue on light and the inverse (white) on dark, as the kit pairs them. The blue is dim on the dark theme | https://www.atlassian.com/legal/trademark allows the logos "to identify that your own products are designed for and compatible with Atlassian's products", taken from an official Atlassian site and not modified (resizing aside) |
| Netlify | `netlify-light.svg`, `netlify-dark.svg` | https://www.netlify.com/about/ (Brand assets) → `netlify-logo-monogram.zip`, files `logo-netlify-monogram-lightmode.svg` and `logo-netlify-monogram-darkmode.svg` | The monogram, which the page names for small interface spaces ("in collapsed left navigation UI"): its light-mode and dark-mode files | The same page: "Download and use the logo assets below. Please do not modify or change the resources" |
| Neon | `neon-light.svg`, `neon-dark.svg` | https://neon.com/brand, files `neon-logomark-light-color.svg` and `neon-logomark-dark-color.svg` | The colour logomark, in the light-background and dark-background files the page offers | The same page: "Do not edit, change, distort, recolor, or reconfigure the Neon logo" |
| Attio | `attio-light.svg`, `attio-dark.svg` | https://attio.com/brand → logo pack (`attio-logo-pack.zip`), files `svg/attio-logomark-dark.svg` and `svg/attio-logomark-white.svg` | The logomark, which the page names for "logo grids" and small spaces: the dark one on light and the white one on dark | The same page: keep clear space; do not warp, stretch, recolor or redraw |
| Close | `close.svg` | https://close.com/brand → its logo download (`close-logo-2024.zip`), file `close-logo-2024/mark.svg` | The colour mark; it reads on both themes | The same page: "If your product or service integrates with Close, you may use the brand assets of Close to showcase the integration"; do not modify or imply affiliation |
| PlanetScale | `planetscale-light.svg`, `planetscale-dark.svg` | https://planetscale.com/brand, files `planetscale-logo-mark-black.svg` and `planetscale-logo-mark-white.svg` | The mark, which the page says to use "when space is constrained": black on light and white on dark | None stated beyond that on the page |
| Resend | `resend-light.svg`, `resend-dark.svg` | https://resend.com/brand, files `resend-icon-black.svg` and `resend-icon-white.svg` | The icon: black on light and white on dark | The same page: "Do not alter these files in any way" |
| Vercel | `vercel-light.svg`, `vercel-dark.svg` | https://vercel.com/geist/brands, files `vercel-symbol-black.svg` and `vercel-symbol-white.svg` | The symbol: black on light and white on dark | The same page. Its guidelines let people use the logo "without having to negotiate legal agreements". Not allowed: modifying it or suggesting endorsement |
| Firecrawl | `firecrawl.svg` | https://www.firecrawl.dev/press-brand → `brand-assets.zip`, file `firecrawl-logo.svg` | The flame symbol, which the page names "when square or minimal versions of the logo are required"; it reads on both themes | The same page: "Download our logos and follow the guidelines below" (spacing and colours) |
| Datadog | `datadog-light.svg`, `datadog-dark.svg` | https://www.datadoghq.com/about/resources/ → `Logo_Assets.zip`, files `DD Vector Logos/Icon/SVG/dd_icon_rgb.svg` and `dd_icon_white.svg` | The icon (Bits). The page's own rule is purple on light backgrounds and white on dark ones | Only that rule is stated on the page |
| Render | `render-light.svg`, `render-dark.svg` | https://render.com/newsroom → Download Brand Kit (a zip on the page's own content service), files `Logos/Black/Render logomark - Black.svg` and `Logos/White/Render logomark - White.svg` | The logomark: black on light and white on dark. Change: the file draws the mark in a 400-unit square that it clips to, centred on an 800-unit canvas. Its width, height and view box are narrowed to that square, so the mark fills the tile as the others do. Nothing drawn changes | None stated on the page |
| Exa | `exa-light.svg`, `exa-dark.svg` | https://exa.ai/brand → `exa-logos.zip`, files `logomark/svg/exa-logomark-blue.svg` and `exa-logomark-white.svg` | The logomark: blue on light and white on dark. The deep blue is lost on the dark theme | The same page asks for both parties' approval of co-branded materials (partnerships). A catalogue row naming the service is not co-branding |
| Help Scout | `helpscout-light.svg`, `helpscout-dark.svg` | https://www.helpscout.com/brand/ → `HelpScout-Logos.zip`, files `Mark/Default/HelpScout-Mark-OnLight.svg` and `Mark/Secondary/HelpScout-Mark-OnDark.svg` | The mark, in the kit's on-light and on-dark files | The page's guidelines are a design file that could not be read here; none are stated in the page's text |
| Figma | `figma.svg` | https://www.figma.com/using-the-figma-brand/ → "Logos, to-go" (a zip on the page's own content service), file `Figma Brand Assets/Figma Icon (Full-color)/Figma Icon (Full-color).svg` | The full-colour icon; it reads on both themes | The same page allows "Indicating compatibility" ("your product … works with" Figma). Not allowed: modifying the marks or implying affiliation. One's own marks stay larger |

Marks the services’ own sites serve, read on 2026-12-14. Each is the icon a service’s home page, web app manifest or brand page names as its own, from its own domain or, where marked, from the content service its site is built on. An SVG that only wraps a picture was passed over for the service’s PNG.

| Service | File here | Source | Chosen, and why |
|---|---|---|---|
| X | `x.png` | https://abs.twimg.com/responsive-web/client-web/icon-default-maskable-large.35928fdd5742e477a.png, listed by the web app manifest of https://x.com/ | Its maskable app icon, 512 px: the full-bleed square fits the tile. Its brand toolkit page refuses automated readers |
| Zoom | `zoom.png` | https://zoom.us/apple-touch-icon.png | Its app icon. 72 px, the largest the site serves, so it softens at 40 px |
| PayPal | `paypal.png` | https://www.paypalobjects.com/webstatic/icon/pp258.png, on its own static domain | The monogram, 259 px. Its site refuses automated readers, so no page was read |
| Apify | `apify.svg` | https://apify.com/resources/brand, file `/img/brand/apify-symbol.svg` | The symbol from its brand page |
| PostHog | `posthog.svg` | https://posthog.com/favicon.svg, the icon its home page declares | The hedgehog on its black square |
| Pipedrive | `pipedrive.png` | https://cdn.pdx-2.pipedriveassets.com/www-main-renderer/_next/static/media/favicon-196x196.98c71512.png, declared by https://www.pipedrive.com/ | Its round icon, 196 px |
| monday.com | `monday.png` | https://cdn.prod.website-files.com/656da6fea306219773d04208/65af6bd6e742d497b5f23f69_645898132bbaac20f1963919_256x256.png, declared by https://monday.com/ and hosted on its site builder’s content service | Its app icon, 256 px |
| Airtable | `airtable.png` | https://www.airtable.com/images/favicon/baymax/apple-touch-icon.png, on its own domain | Its one-colour mark on white, 180 px. The colour icon its home page declares is 48 px only |
| Miro | `miro.png` | https://framerusercontent.com/images/6FBG66PBxjV2QFaDfIdUi5mi9A.png, declared by https://miro.com/ and hosted on its site builder’s content service | Its app icon, 128 px |
| Brevo | `brevo.svg` | https://corp-backend.brevo.com/wp-content/uploads/2025/07/Brevo_logo.svg, the icon https://www.brevo.com/ declares | Its round mark |
| Kit | `kit.png` | https://kit.com/apple-touch-icon.png | Its app icon, 180 px |
| Klaviyo | `klaviyo.png` | https://www.klaviyo.com/icons/icon-192x192.png, from its web app manifest | Its round icon, 192 px |
| Similarweb | `similarweb.png` | https://static-us-east-1.similarcdn.com/build/20261213.master.b0233ec/dist/scripts/lite-app/assets/bf0781432ef84ce62b85.png, declared by https://www.similarweb.com/ | Its app icon, 180 px |
| Customer.io | `customerio.svg` | https://customer.io/favicon.svg | Its icon |
| Buffer | `buffer.png` | https://buffer.com/icons/apple-touch-icon.png | Its app icon, 180 px. Its drawn icons are one colour each, one of them white only |
| Apollo | `apollo.png` | https://www.apollo.io/apple-icon.png | Its app icon, 180 px. Its declared SVG only wraps a picture |
| Prisma | `prisma.svg` | https://www.prisma.io/icon.svg | Its icon |
| Mercado Pago | `mercadopago.svg` | https://http2.mlstatic.com/frontend-assets/mp-web-navigation/ui-navigation/7.9.0/mercadopago/favicon.svg, declared by https://www.mercadopago.com.ar/ and by its logo page https://www.mercadopago.com.ar/mp/logo-oficial | The handshake. The kit on its logo page holds lockups with the name only |
| Wix | `wix.png` | https://www.wix.com/favicon.ico, which is a 192 px PNG: saved under .png, bytes unchanged | Its icon |
| Razorpay | `razorpay.png` | https://framerusercontent.com/images/CU1m0xFonUl76ZeaW0IdkQ0M.png, declared by https://razorpay.com/ and hosted on its site builder’s content service | Its mark, 163 px |
| Mercado Libre | `mercadolibre.png` | https://http2.mlstatic.com/ui/navigation/5.6.1/mercadolibre/152x152-precomposed.png, declared by https://www.mercadolibre.com/ | Its app icon, 152 px |
| Xero | `xero.svg` | https://www.xero.com/content/dam/xero/pilot-images/admin/icons/favicon/favicon.svg | Its icon |
| Freshdesk | `freshdesk.svg` | https://www.freshworks.com/beta/icons/template-2026/freshdesk-logo-icon.svg, drawn by https://www.freshworks.com/freshdesk/ | The Freshdesk icon |
| Smartsheet | `smartsheet.png` | https://www.smartsheet.com/sites/default/files/favicons/android-chrome-192x192.png, from its web app manifest | Its app icon, 192 px |
| Calendly | `calendly.svg` | https://calendly.com/media/favicon/icon.svg | Its icon |
| Webflow | `webflow.png` | https://cdn.prod.website-files.com/686294e263eb7e215bd232f7/686d53d0446d4237b2f38c5f_webclip.png, on its own content service | Its app icon, 256 px |
| Jotform | `jotform.png` | https://cdn.jotfor.ms/assets/img/favicons/apple-touch-icon-180x180.png | Its app icon, 180 px |
| Typeform | `typeform.png` | https://cdn.prod.website-files.com/66ffe2174aa8e8d5661c2708/68b6f00951eb33cd19b77288_Frame%201867174.png, declared by https://www.typeform.com/ and hosted on its site builder’s content service | Its app icon, 256 px |
| Fireflies | `fireflies.png` | https://fireflies.ai/apple-icon.png | Its icon, 180 px |
| Granola | `granola.png` | https://www.granola.ai/favicon/apple-touch-icon.png | Its app icon, 180 px. Its declared SVG wraps a picture |
| Amplitude | `amplitude.png` | https://amplitude.com/nextjs-public/favicon/apple-touch-icon.png | Its round icon, 180 px |
| Mixpanel | `mixpanel.png` | https://framerusercontent.com/images/j6EPdIw4BKPE9dPx3zrTjkkAM14.png, declared by https://mixpanel.com/home/ and hosted on its site builder’s content service | Its app icon, 180 px. Its drawn icon is white only |
| Clerk | `clerk.svg` | https://clerk.com/brand-assets, file `v2/downloads/symbol-primary.svg` | The primary symbol, which reads on both themes |
| Context7 | `context7.png` | https://context7.com/favicon.ico, which is a 74 × 75 PNG: saved under .png, bytes unchanged | Its icon, the largest its site serves |
| Zapier | `zapier.png` | https://zapier.com/favicon.ico: its 192 px image written out as PNG, pixels unchanged | Its icon |
| Composio | `composio.svg` | https://composio.dev/favicon.svg | Its mark |
| Asana | `asana.png` | https://asana.com/assets/img/brand/asana-logo-favicon.ico: its 100 px image written out as PNG, pixels unchanged | The three dots. The icon files its brand page links no longer resolve |
| Dropbox | `dropbox.svg` | https://fjord.dropboxstatic.com/warp/conversion/dropbox/warp/icons/Dropbox-logo-nav.svg, drawn in the navigation of https://www.dropbox.com/ | The glyph on its own tile |

Added on 2026-12-14 (each read before use; the SVGs hold paths, groups, masks, gradients and blur filters only, every reference internal):

| Service | File here | Source | Chosen, and why |
|---|---|---|---|
| Gmail | `gmail.svg` | https://www.gstatic.com/images/branding/productlogos/gmail_2026/v2/web/192px.svg, named by Google's own Workspace product pages (https://workspace.google.com/products/gmail/ and its siblings) | Its product icon. Unchanged |
| Google Drive | `google-drive.svg` | https://www.gstatic.com/images/branding/productlogos/drive_2026/v2/web/192px.svg, named by the same pages | Its product icon. Change: `viewBox="0 0 192 192"` added to the root (the file states only its width and height), so it scales inside the tile. Nothing else |
| Google Sheets | `google-sheets.svg` | https://www.gstatic.com/images/branding/productlogos/sheets_2026q3/v1/web/192px.svg, named by the same pages | Its product icon. Unchanged |
| Google Calendar | `google-calendar.svg` | https://www.gstatic.com/images/branding/productlogos/calendar_2026/v2/web/192px.svg, named by the same pages | Its product icon. Change: `viewBox="0 0 192 192"` added to the root, as for Drive. Nothing else |
| Google Ads | `google-ads.svg` | https://www.gstatic.com/images/branding/productlogos/ads/v5/192px.svg, named by https://business.google.com/en-all/google-ads/ | Its product icon. Unchanged |
| Google Analytics | `google-analytics.svg` | https://www.gstatic.com/images/branding/productlogos/google_analytics/v6/192px.svg, named by the same page | Its product icon. Unchanged |
| Meta Ads | `meta-ads.svg` | https://static.xx.fbcdn.net/rsrc.php/y9/r/tL_v571NdZ0.svg, the logo https://www.meta.com/about/ draws in its header, served by Meta's own asset host (read on 2026-12-14) | Meta's mark, the one its ads product carries. The file is the mark beside the name (50 × 11); the mark's fifteen paths and their thirteen gradients are kept unchanged, the name's four paths and the frame's clip are left out and the root is sized to the mark (`viewBox="0 0 15.24 10.16"`) |
| Search Console | `search-console.svg` | https://gstatic.com/search-console/scfe/logo_search_console.svg, drawn by https://search.google.com/search-console/about | Its mark. The file is the mark beside the product's name (278 × 40); the mark's own 40 × 40 group is kept with its paths unchanged, the name's path is left out and the root sized to 40 × 40. The site's icon is the same mark at 32 px only |
| Outlook | `outlook.png` | https://res.public.onecdn.static.microsoft/assets/mail/pwa/v4/pngs/apple-touch-icon.png, the icon https://outlook.live.com/mail/ declares | Its app icon on white, 180 px. Unchanged |
| Microsoft Teams | `teams.png` | https://teams.public.onecdn.static.microsoft/evergreen-assets/icons/microsoft_teams_logo_refresh_v2025.ico, the icon https://teams.microsoft.com/ declares: its 256 px image, stored in the file as PNG, written out with its bytes unchanged | Its app icon |
| HubSpot | `hubspot.png` | https://www.hubspot.com/hubfs/HubSpot_Logos/HubSpot-Inversed-Favicon.png, the icon https://www.hubspot.com/ declares | The sprocket on its orange square, 288 px. Unchanged |
| Cloudflare | `cloudflare.svg` | https://www.cloudflare.com/logo.svg, drawn by https://www.cloudflare.com/ | The cloud without the name. Unchanged. Its press kit holds the cloud beside the name, as PNG and JPEG only |
| GitLab | `gitlab.png` | https://about.gitlab.com/images/ico/favicon-192x192.png, declared by https://about.gitlab.com/ | The tanuki, 192 px. The SVGs of its press kit (https://about.gitlab.com/press/press-kit/) hold the tanuki beside the name |
| Grafana | `grafana.svg` | https://a-us.storyblok.com/f/1022730/20x20/7b3823321e/grafana-menu-icon.svg, drawn by https://grafana.com/ and https://grafana.com/press/ and hosted on its site's content service | Its mark. Unchanged. Its declared icon is 16 px only |
| Zendesk | `zendesk.png` | https://d1eipm3vz40hy0.cloudfront.net/images/logos/favicons/zendesk-icon-152.png, declared by https://www.zendesk.com/ and hosted on its content service | Its app icon, 152 px. Its drawn icon is one colour, switched by the viewer's colour scheme, which an app's own theme does not follow |
| Slack | `slack.svg` | https://a.slack-edge.com/1f40066/marketing/img/nav/logo.svg, drawn in the navigation of https://slack.com/ and of its media kit page https://slack.com/media-kit | The mark in its four colours. Unchanged |
| Semrush | `semrush.svg` | https://www.semrush.com/__static__/favicon.37cab19e6995.svg, declared by https://www.semrush.com/ | Its mark. Unchanged |
| QuickBooks | `quickbooks.png` | https://quickbooks.intuit.com/cas/dam/IMAGE/A7mjJ5rpg/apple-touch-icon-196x196.png, declared by https://quickbooks.intuit.com/ | Its round icon, 196 px. Unchanged |
| Postman | `postman.png` | https://www.postman.com/_mk-www-next/icons/android-chrome-192x192.png, declared by https://www.postman.com/ | Its round icon, 192 px (the same icon at 512 px would take four times the memory for a 40 px picture). Unchanged |
| Stripe | `stripe.svg` | https://images.stripeassets.com/fzn2n1nzq965/1hgcBNd12BfT9VLgbId7By/01d91920114b124fb4cf6d448f9f06eb/favicon.svg, declared by https://stripe.com/ | Its app icon. Unchanged |
| Intercom | `intercom-light.svg`, `intercom-dark.svg` | The mark https://www.intercom.com/ draws in its navigation, an inline drawing in the page's ink (`currentColor`) | The mark. The site paints it with its navigation ink, `--color-black` (#000) and, on its dark sections, `--color-white` (#fff); each file is the mark with one of those set on its root (`color`), the path unchanged and the page's class attribute removed. Its declared icons are 48 px at most |
| Shopify | `shopify.svg` | https://shopify-assets.shopifycdn.com/shopifycloud/brochure/assets/brand-assets/shopify-logo-shopping-bag-full-color-66166b2e55d67988b56b4bd28b63c271e2b9713358cb723070a92bde17ad7d63.svg, drawn by https://www.shopify.com/ | The shopping bag in full colour. Unchanged |
| Make | `make.png` | The icon https://developers.make.com/ declares, served from that address (`/~gitbook/image?url=…favicon%20-%20Make%20light%20mode.png…&width=180&height=180`) | Its icon, 180 px. Unchanged. Its main site refuses automated readers, and its web app (https://eu1.make.com/) declares a 48 px icon only |
| Tiendanube | `tiendanube-light.svg`, `tiendanube-dark.svg` | The mark in the logo https://www.tiendanube.com/ draws in its header, an inline drawing in the page's ink (`currentColor`) | The cloud, which is also its icon (served at 48 px only). The view box is fitted to the mark (`0 0 37.48 27`) and the name's path left out, the mark's path unchanged. The site paints it `--primary-nimbus-blue` (#0050c3) in its header on white and #fff on its blue hero; each file has one of those set on its root (`color`) |

Added on 2026-12-21 with the two message services the agent's browser opens (each read before use; both SVGs hold paths and one style rule that sets their fill, nothing else):

| Service | File here | Source | Chosen, and why |
|---|---|---|---|
| WhatsApp | `whatsapp.svg` | The logo kit of https://whatsappbrand.com/ (WhatsApp's brand resource centre on Meta's brand pages), file `Brand Resource Center Page Downloads/01_Glyph/01_Digital RGB/03_SVG/Digital_Glyph_Green_RGB_2026.svg` of `WhatsApp-Brand-Resource-Center.zip` (read on 2026-12-21) | The glyph in its green, for digital use. Unchanged. Its rules: never modified, never recoloured, never the most prominent element of a page |
| Discord | `discord.svg` | https://discord.com/branding, the symbol kit in colour (`Discord_Symbol_Color/Discord-Symbol-Blurple.svg`, served from https://cdn.discordapp.com/assets/content/a736b95923ddbc155e828651c92471292e40727655d770a06cec89c48ba0b41f.zip, read on 2026-12-21) | The symbol in Blurple. Unchanged. Its rules: “Please do not edit, change, distort, recolor, or reconfigure the Discord logo”, and no use that implies Discord sponsors or acts with Complot |
| Basecamp | `basecamp.svg` | https://basecamp.com/assets/images/general/favicon.svg, declared by https://basecamp.com/ (read on 2026-12-21) | Its mark. Unchanged. |
| beehiiv | `beehiiv.png` | https://app.beehiiv.com/images/navbar_icon.png, declared by the manifest of https://app.beehiiv.com/ (read on 2026-12-21) | Its hive, 637 × 601 px. Unchanged. |
| Cal.com | `calcom.png` | https://cal.com/apple-icon.png, declared by https://cal.com/ (read on 2026-12-21) | Its app icon, 180 px. Unchanged. |
| Consensus | `consensus.svg` | https://consensus.app/favicon.svg, declared by https://consensus.app/ (read on 2026-12-21) | Its mark. Unchanged. |
| Evernote | `evernote.svg` | https://evernote.com/images/evernote-favicon.svg, declared by https://evernote.com/ (read on 2026-12-21) | Its elephant. Unchanged. |
| Expo | `expo.png` | https://static.expo.dev/static/brand/app-icon-512x512.png, declared by https://expo.dev/ (read on 2026-12-21) | Its app icon, 512 px. Unchanged. |
| Fathom | `fathom.png` | https://cdn.prod.website-files.com/6899da9beccbdbe92be49b5d/6a4282cf5eaacfd4a9c4552a_fathom_favicon.png, declared by https://www.fathom.ai/ and hosted on its site builder’s content service (read on 2026-12-21) | Its app icon, 192 px. Unchanged. |
| Framer | `framer.png` | https://framerusercontent.com/images/aXvo6HfUhqvR7oFjFL8b4AcyGfg.png, declared by https://www.framer.com/ (read on 2026-12-21) | Its app icon, 180 px. Unchanged. |
| Gamma | `gamma.svg` | https://static.gamma.app/favicons/favicon_dark.svg, declared by https://gamma.app/ (read on 2026-12-21) | Its mark. Unchanged. |
| incident.io | `incidentio.png` | https://incident.io/icons/icon-192x192.png, declared by https://incident.io/ (read on 2026-12-21) | Its app icon, 192 px. Unchanged. |
| Mailchimp | `mailchimp.png` | https://digitalasset.intuit.com/render/content/dam/intuit/mc-fe/en_us/images/mailchimp-favicons/apple-touch-icon.png, declared by https://mailchimp.com/ and hosted by its maker (read on 2026-12-21) | Its app icon, 180 px. Unchanged. |
| Mercury | `mercury.png` | https://mercury.com/apple-icon.png, declared by https://mercury.com/ (read on 2026-12-21) | Its app icon, 180 px. Unchanged. |
| Metricool | `metricool.png` | https://metricool.com/wp-content/uploads/cropped-web-app-manifest-512x512-1-192x192.png, declared by https://metricool.com/ (read on 2026-12-21) | Its app icon, 192 px. Unchanged. |
| Microsoft Learn | `microsoft-learn.png` | https://learn.microsoft.com/apple-touch-icon.png (read on 2026-12-21) | Its maker’s mark, 192 px. Unchanged. |
| Paddle | `paddle.png` | https://www.paddle.com/icon3.png, declared by https://www.paddle.com/ (read on 2026-12-21) | Its app icon, 192 px. Unchanged. |
| Railway | `railway.png` | https://railway.com/favicon-96x96.png, declared by https://railway.com/ (read on 2026-12-21) | Its icon, 96 px. Unchanged. |
| Readwise | `readwise.svg` | https://d34adp677peecb.cloudfront.net/static/images/new_icons/logo-standalone-dark.3c96569ac523.svg, used by https://readwise.io/mcp and hosted on its content service (read on 2026-12-21) | Its mark on black. Unchanged. |
| RevenueCat | `revenuecat.svg` | https://www.revenuecat.com/favicon/favicon.svg, declared by https://www.revenuecat.com/ (read on 2026-12-21) | Its icon. Unchanged. |
| Tally | `tally.png` | https://tally.so/tally-square.png, declared by https://tally.so/ (read on 2026-12-21) | Its icon, 512 px. Unchanged. |
| Tavily | `tavily.svg` | https://www.tavily.com/icon.svg, declared by https://www.tavily.com/ (read on 2026-12-21) | Its icon. Unchanged. |
| TickTick | `ticktick.png` | https://d107mjio2rjf74.cloudfront.net/web/static/img/apple-touch-icon-180x180.png, declared by https://ticktick.com/ and hosted on its content service (read on 2026-12-21) | Its app icon, 180 px. Unchanged. |
| Trello | `trello.png` | https://www.trello.com/favicon.ico, declared by https://trello.com/mcp (read on 2026-12-21) | The one picture inside that icon file, taken out whole, 256 px. Unchanged. |
| Windsor.ai | `windsor.png` | https://windsor.ai/wp-content/uploads/2020/02/favicon-310-300x300.png, declared by https://windsor.ai/ (read on 2026-12-21) | Its icon, 300 px. Unchanged. |
| WordPress.com | `wordpress.png` | https://0.gravatar.com/blavatar/653166773dc88127bd3afe0b6dfe5ea7?s=114, declared by https://wordpress.com/ and hosted by its maker (read on 2026-12-21) | Its icon, 114 px. Unchanged. |

SHA-256 of the files as committed:

- `airtable.png` 67e17b35f98402d3b686f0e2984546de35a354134f8c4d9f293c1880f16a100d
- `amplitude.png` baeef57da0019e2a25cfb8f033bc501d7660c2fc03acb8c88f0d3e61ddf373e6
- `apify.svg` cac6364dbceb1becdb1ef6b75a233834489231c74a9c6fadef6710d9268d90b6
- `apollo.png` 25ae17edffd848672eceaca705a64de7e7e5226db6d81a8a89208c8def07064f
- `asana.png` 50c773916600972782af1d81b29a1e0745143fbb922fd0d5cec5b0e4f2b1af72
- `atlassian-dark.svg` bd4503224b66618b57600d6adf3f03e7a1a783a52319de7bee2dd626544a004e
- `atlassian-light.svg` 4bde9a5f2253655b939847e8df0434bb718bd979922e2f13008a4ffe750c361d
- `attio-dark.svg` be65d187d9c0619e3b45b2429b3823da744e506b579fc4c5b96e587a8ac29a96
- `attio-light.svg` 3df48c350dbf8abdaae5512b1358834ac409c18f9ab572e69eb46260d80295ed
- `basecamp.svg` 351bdc442b9a6f74224b2bce5a26addba0179a131d8b81590d257d68d2cdfa2f
- `beehiiv.png` eb290bcfd49a4fe51ed957747f538f2586a102110951572de8054d7460683c21
- `brevo.svg` b6a8f454586580a1d79f86cb10b694f316c6bcc0af6e8b88d813d23d85f81f67
- `buffer.png` 11d46d6ddabfba348fe99147f3c62647cc986f4235d7db2adb80a897ba9ea486
- `calcom.png` 1151a8bb9b4ed4a3ef3771c951381dedf6c0d2d951ffbe3629ac048cb031210d
- `calendly.svg` ef2004d8cc8278f8036e3a0a3f57aa1ce11a28289aa64f16356ae74712b7bcfd
- `clerk.svg` e176af85b4fbdece5352ed2fb641bf6f8cb591ad84f72d605d283a829e3c12a1
- `clickup.svg` a8b08e70df4a7d7c949a423b4f3caa04671e209617c8b73bc24cff846ae2e017
- `close.svg` b6fd992c4e771f9c66fddab88f00fa78afcc159468eef78155b209d6964e9b55
- `cloudflare.svg` c9ec1d5d5e4b0924666756a70179395c26b010372f8d7eec3539575281cebf1b
- `composio.svg` b88e4fb637e1f2cb702cbc9ca98b9b88b181bcfcc29fb19993df875f94b91969
- `consensus.svg` 196fdd2f621818686bac9555bc8fad6f5ea2f745758283b3024e45c20632a8a8
- `context7.png` 5d42a0cad320600ee0ebb805065f212a81a257895e9dc39687b7958602ea4f70
- `customerio.svg` 2a6c47a81499a7913657481904f5066c7862a88107b7a6889562160113373f9b
- `datadog-dark.svg` 846d2ee9685255f043eb26f067bb01b1a1411790f0808b8b137fe2caed271b17
- `datadog-light.svg` 6152f2da16af0e769dc44d62613eb4129af93796d9ca7dba2d50b4f12d274d90
- `discord.svg` d06eaa51e78a9984ebbd3fbc82f0245ac2ecb5bf0150f537204397c1da5c7bd8
- `dropbox.svg` e2c05d2a02b18dad5859a63a72199f6a4e2650790c74013aaf9155dd9a9cd4ce
- `evernote.svg` 5e7dbb5299d4747afbbcd0a684a93f7529e8cecccda2c157ec976530e1032237
- `exa-dark.svg` dd513c074073cea14161021369c3eaba164c2124053b492ef91a4f3e37a3f263
- `exa-light.svg` df218d571607bf11e87cec3f886a48984f85a1ab455f9ccafa4b7d884100fba4
- `expo.png` d4e7fddf65a27109120b4c1c2ba66741ad9974dcbee3be65244b27b794c20f70
- `fastmail-dark.svg` 16de31a4e782a2ba793a8a7aebada7147f168e6af8569df7708c3948a916b524
- `fastmail-light.png` 420473d8a7498d931d505eb96323f9dab54cfa7c01319fc5c914f77724c6ec59
- `fathom.png` 5a0c1f29161739af701887e25e5e8854b040c2d296481e7003fc06eea009780f
- `figma.svg` 9798b710e015c7f3fa6101779e323568d6a5a022651d427021262ce850467b07
- `firecrawl.svg` eaae76b7227c4b6a694c7575c0c665bd627e373b408b9d1806e0dc876e664289
- `fireflies.png` 6bec3ebd0ef7bca5053c76ca55cdb59efd17604ce63f9ae47c80c3298f563b7b
- `framer.png` 9528236222691bbdd13f91a92ebe80d07fc5ddaaef55a7e2888d5011299ee418
- `freshdesk.svg` a6e65122bce8ded01cd52550e84ad6dd23a18fb39474879f75a5df32a114e700
- `gamma.svg` 6edef4fd4baabd01413aedbb821a9184f7b00a682d10ffa233e104f018bc22c8
- `github-dark.svg` ccd84c89b1056345608fc3489357f8acc7397e49a3cdc2d418b6c8016911d47b
- `github-light.svg` 693d7abe6f899646cc2e96856723b45e95f71885a54910b2749f6decdf7e1ee1
- `gitlab.png` 8274a7c15c1c7c5a07fdb684f8a7e5b417fe74ea2321fdd1c830fc9b18b50cb0
- `gmail.svg` 0a242131424b796a26247a8edd41d66fa294da6d177897526a19b7e81aedfdb8
- `google-ads.svg` 69b023ff2ac2e7e72777701822b842f66128a41cd2035188c89ce45e940eb7bc
- `google-analytics.svg` 7faab2dd8311554908aa5feeacbc9fa77c4c1434df6602c2e105b59d14b05272
- `google-calendar.svg` e9fb155ed9213dbe0a1ff5e45227db188ac56252b62dd662db78752e1214f8ae
- `google-drive.svg` e81939572135bf14ab8e0d0079212b43c3a89daccef0ea16811584198da45942
- `google-sheets.svg` 3dd989706d03cf9ed780beb45af592bb46aa777edcc18543ea0764463ec936d2
- `grafana.svg` 47769c89db71187ca3ab6a01a968669aad24c3e0d57a91a8e898ec04beb62fc8
- `granola.png` 906af4dff73c2ea4cc10601974f9855ae25d965c09679e62ffe84091e29dafbd
- `helpscout-dark.svg` 3507d01b0583f7396f1c0941b991575b92d9947c590e7b003625da8f8e844d87
- `helpscout-light.svg` 9a2efc95b8f6fa987bd27725115f91e468d50d24ec4a2aa2d75e0fc86c3629f6
- `hubspot.png` 81ba53ce8917d2e443e5f4b17bbb8239ee7d73e8212008c4299525a0b80caf1a
- `huggingface.svg` 942cad1ccda905ac5a659dfd2d78b344fccfb84a8a3ac3721e08f488205638a0
- `incidentio.png` 20d0e9d11a544f8d46085da792658832f57d478c9416449bca3f0a156bb2c008
- `intercom-dark.svg` e19d706edaca5709dece39436e990cca29fed194d9bff8976449e2fd5aa4bf30
- `intercom-light.svg` 5c4a1ad22021454abf5ea8c7577426396008a8015bc5754ab4fba2a946d88f48
- `jotform.png` 734b98bc4163acffe779a3924d6bb1c43850472ef42e01947ed0923c4fa6d269
- `kit.png` 58755db6a48163a9de902eec3bdf1ee53b28584c7ab26181e4fc910de6eee200
- `klaviyo.png` 5e3fad173bdd3b51add29e555d3a1df6c7ed3702e44a65cfe13ace19f4b194d0
- `linear.svg` 9326c9bb47752fe51157e5e024e0282875e9163ee22825151f80999037760d78
- `mailchimp.png` 794278c5093177663748e4a179a7eedf815063f5ccfe0e86b42fee3a5a907901
- `make.png` 9841d7a2112aa69427cf2f612841366e9360ab8c909da74f5dcff1a25cb48abd
- `mercadolibre.png` 90aefd12dfbf6b40bde357c00b5a7a1b1139103fc88d84a4596dc45872825c50
- `mercadopago.svg` 802c1e56b7d76e051c06e1310ae61257480e40918221d61f06d50e43667afe0a
- `mercury.png` f7edf495198e57f6bcdcdebf10e2a974c59a86c87ca37bba7d2923a3bc045904
- `meta-ads.svg` 15545fe9859aa185d47c33671c3e7bbb7ad045ef055afb65da0bebefb9cc1f1a
- `metricool.png` ae2cea79cc77b61d7534d7864a3044c7fdf695ff7c61ec374ab386442ada272c
- `microsoft-learn.png` b0210a8bc84e6d5b7477170a4ee00cd1d2f2459558628a6254384244a1f1084d
- `miro.png` 6d1a97e6922fee40efab035b669d1feb74d54074721b968321183a715213b605
- `mixpanel.png` 45c88ccafb609c1b85f75a5307e56028036f2db8a9b208bd598d6e3e2870f8c6
- `monday.png` 03c5839ffc8eaec1759f3ce99e329d1cb52e8de5e9cff1e0f0e779fe604c6c08
- `neon-dark.svg` 6f36debfc1d707351c7bc3a1e771fb24bc47700a622950e7f987edebd13efdef
- `neon-light.svg` 2b1aaef0b2de5d30b9a00778a0a9b9df2255be08a939a9521f3c93a46de521cf
- `netlify-dark.svg` 423082c0f2f2256c07d866a7856aa4faaf1b9f6a85d9956908ed4341682cd866
- `netlify-light.svg` ad146aed149c194891d572fba8e711354053d102b2f625006f98fe2b076cc5b0
- `notion-dark.svg` a57f584c242103b736adad35ff9fa0fa5876459f1a400561f463798436b3d39b
- `notion-light.svg` 840a6f78e87f39cc4a4b0743a00cc6fd82c07ba5dc51d778d7976b6575bcf4fb
- `outlook.png` 703e207bb1f322fd288bc4d30f6c4ce2d5f88f2ed126bd98f8e5535b84c67aa3
- `paddle.png` ab8e64e3b47757074d2bd8e96a5c7094bab20933805cec15dc3c0f5cc07ee3a5
- `paypal.png` 6d8050cc8b33b9fdca434c4a66bde15cb8540db2a4bc29f7bb9ede78753477df
- `pipedrive.png` 32005547b7dae4c70db57eb3541de15e8a20ab020ac501aef84e3fc8c3566a7b
- `planetscale-dark.svg` 3e5b5040981d45b6b91200deda703cc67f40af47a10c0d655ba2a1c1b93e1ebd
- `planetscale-light.svg` f15c3ee6cbf65c2324ab73b6f36c376aa55a303ebccab42e26a14c8ac1155c2d
- `posthog.svg` cbf86a6906501528909db3c8913f7b6ba289bca2d767039eb45e721b7ad909a7
- `postman.png` 75c1ef3eeb88e7096c3a3388e58e44a57fe1d5cffdea8ae2924aa4105a0f080e
- `prisma.svg` 97abae988d870fdf1e3a357a6d9250b461c7425beeb1898588ae03d25403e414
- `quickbooks.png` fbb9a774485736d868563505d849ce6fb080cf6019bc0161402f3df7f4616095
- `railway.png` 53e5afc236ac9761c36072ecf5ca06b0c0666077fa22aa70b9a3613a5644eb1d
- `razorpay.png` 0e98a192607447ff5f082736ce3bc379c40588f4efcbfa02d237c0d53119378d
- `readwise.svg` 4bc8c8baf121fb0ea5d690470a78901a5cc4c83f300a4260321f1166146347ac
- `render-dark.svg` 0064062569ce555f3446cb6150cae62cc1539631db18a15860bc0917d92fb4d7
- `render-light.svg` b6165cb59990a2e7b4cac954fd09479c2c25c47d38784f08c3faea854385eb1d
- `resend-dark.svg` 9d6a386b319b8d0f421918e270f843d9996e31021fad9e41bc4c10a8882b9908
- `resend-light.svg` 7251dba7137e25a4117154bfdaef8333128a9dcc67446912ddcf6d6048573b12
- `revenuecat.svg` 03648f206cb744862113718d5fbe33e86de0f5478c0030f976a220561844af1b
- `search-console.svg` 9d21f9554b1b20e0c1b55dfe28cdd0e3691261d909d74dbe7d7d3d5f9bd2b2ee
- `semrush.svg` c71deb8dd523399cef29496fa350a942d7d0445dcad0fea398818f474d5208db
- `sentry-dark.svg` 571c19be8e29153eda4420ae6b128da6697de850cd848a4e86c2adcebaa40b74
- `sentry-light.svg` 3ea0c60d331b98b8b5459d4df4c0564a422c2845665e7e324a74752801e3b44c
- `shopify.svg` 66166b2e55d67988b56b4bd28b63c271e2b9713358cb723070a92bde17ad7d63
- `similarweb.png` 9a35bff3eb5c8f32c2c011ab0c4ed9b2d379afd1fc704ddc5e38683c857373c5
- `slack.svg` 1f40066b694020057218c46eb2a11982b278d89b2dc8f96a21e4ea04e2b9db3b
- `smartsheet.png` 2d3f246f2f71f452a9c625f84fc5329be42ae9c634b0f6a6454729354df3c0a5
- `stripe.svg` 7253e3eb4657773723a696a1f4ad9c8f62794191b9f09c1359db74a51d2d3ae5
- `supabase.svg` eb9ffcd100ad26228a578100ba7cbfc5b383e4995338d122abdc6a3b4d210ed3
- `tally.png` e5d7dee48eb3552e37b6e3ef34be89ef0ad9fb86643992f2e88eb9ddf4a1d2e3
- `tavily.svg` c265bd72bed3b8c509a4e3abdd378f4462ef26ff4a3c8789b5aa88c2f6107b65
- `teams.png` 0d75f9c91ddcf7acf939f0b22ab0870c2b295acc9bbf6aecad76b88743560b8c
- `ticktick.png` 2e4abac5862e247e110c2bba9d1e0b7c9166ef396b36f92cf07ebe7bece84a74
- `tiendanube-dark.svg` 6d649287ef932e34efb0b42870aebf7b603baf9f226b2f1bdd06d5c1fec8e812
- `tiendanube-light.svg` 50e0b208b1ac6dda3975c3405c9616dc65a35f1e1cbac34db152cc65c59fe45c
- `todoist.svg` 9adff05124fc2e773bcf4c7fff454ce341899d1806782dee543405bd77d53383
- `trello.png` c6567e3202ec7e1aed0dacdf079aefdef7e2c5c2c03b6a9fe8ee355896dc26d6
- `typeform.png` dd49c6d83e45222ae4e32d5bd9df26df7d3518aada5012ef5b725aaf8f3b9ca9
- `vercel-dark.svg` b9d0609118db4332f29e69efae32a8992136e3396a556c24467222992d5b6ead
- `vercel-light.svg` 1c1507a4a4742f992a689fcb6b61ac8c48c62e1110509b68121356154e67ed91
- `webflow.png` 5530fa535b6f07cc3d5f41a0bb035b617f24d90a02144d2a1a69644c19481367
- `whatsapp.svg` f7b1311db718533e671645f57cd94b92f0e006e61d7e6581a80675fc5a478fc4
- `windsor.png` 0fd54d0fe1df834bbf86e1f738d7bdf1a26a89da9fc4e7d3b7c61e2ab2d81c57
- `wix.png` 295a1f6f927fd11a3842a4c9f508b4152eca150cb4c54d6cfb64736fad659b80
- `wordpress.png` aae6faef25dd11f8119b8f4a84b9811291f201e969652fde6ec0f5a558c68479
- `x.png` 4fee5ee8769fcfca4bec785fb6f94bfd6be1aae2413493b25aaa21849e6caea1
- `xero.svg` 7ead92e7fe3098f8957593dd5598c16f80aa21f4ff541b86f1779465b5fd4e45
- `zapier.png` 21e78c9ef8626e2515f696ef728f3c294a62ceef62e11f0585f326e1454227f9
- `zendesk.png` f6dd3c2235d7b7b0ef384366e71d8ea260ea58f95bbd8d82b986fd6ede3d4964
- `zoom.png` 9ebe81173b0722df0a6cab4b27bfb4784d72ee11dfa8ab33d8fcbed381631366

Every listed service now shows its own mark. Meta Ads was the last: Meta's brand pages refuse automated readers, so its mark was read on 2026-12-14 from the header of Meta's own site, in a browser, and then fetched from Meta's asset host. The letters on a neutral tile (`tileText` in `catalog/listing.ts`) remain for a server the person adds by its address.

### How the logos may be used here

They are trademarks of their owners, used only to name the service a row belongs to, beside its name, never larger than Complot's own name and never as decoration. Nothing in the catalogue says or suggests that a service endorses Complot.

The logo only tells the person which of their own accounts they are connecting. Nowhere in the app does a word suggest a partnership (no "official", "partner" or "certified"). A service that does not want its logo here gets the neutral tile with its letters instead.

## Drawn by the project itself

The app's mark and the dot-matrix pieces are computed by a script or by the app from definitions that live in this repository; nothing in this section comes from outside.

### Generated by a script (the output is committed)

| Asset | Files | Made by | Source | License |
| --- | --- | --- | --- | --- |
| App icon | `resources/icon.ico`, `resources/icon.png`, `resources/icon.svg`, `resources/icons/icon-*.png` | `node scripts/make-icons.ts` | The mark (the piece and the disc) defined in `src/renderer/features/motif/mark/definition.ts`, in ink on a dark tile; each size up to 48 px has its own drawing on whole pixels | Original work, part of this project |
| Tray icons | `resources/tray-on-dark.ico`, `resources/tray-on-light.ico`, and both with `-attention` | `node scripts/make-icons.ts` | The same mark alone, light for a dark taskbar and dark for a light one; in the `-attention` files the disc alone takes the warning color | Original work, part of this project |

### Computed by the app (no file)

| Asset | Where | Source | License |
| --- | --- | --- | --- |
| The mark in the window | `<AppMark>`, `src/renderer/features/motif/mark/AppMark.tsx` (Settings › About) | The same definition as the icon files, drawn as one vector path in the color of the text beside it | Original work, part of this project |
| Agent characters | The twelve bodies of `src/renderer/features/motif/face/bodies.ts`; the eyes and their ten expressions in `looks.ts` and `face.css` of the same folder | Drawn for this project: each outline is built from points written in that file (filleted polygons, closed curves through points, joined circles); the eyes are two strokes | Original work, part of this project |

