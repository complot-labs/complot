# Design language

This document is binding. A component that disagrees with it is a bug. When something is missing here, add it here first, then build it.

## 1. What it should feel like

Calm, exact, fast. A quiet room where the work is the only loud thing.

1. **The content leads.** What the agent wrote is plain text on the surface: no bubble, no avatar, no name. Everything about _how_ it got there is one quiet line that opens on demand.
2. **Two levels of contrast.** Content is near-maximum contrast. Everything secondary — meta, labels, times, placeholders, idle icons — uses one quiet gray. Not three grays. This is what makes a busy thread read calm.
3. **One thing per state.** At any moment a surface offers one obvious action. The rest lives behind a chevron or a menu.
4. **Text or a glyph, never a boxed button, inside the composer and toolbars.** A control is a word with a chevron, or a glyph. Boxes are for primary actions only.
5. **Color is information.** Chrome is neutral. Color appears for state (added, removed, needs you, working, failed) and for the one accent. Never for decoration.
6. **Air.** Generous line height, real margins around the reading column, nothing pressed against an edge.
7. **Still by default.** Motion is short, explains a change, and never loops at full frame rate. Nothing moves when the keyboard triggered it.
8. **Every width is designed.** A surface is correct at 420 px and at 2560 px. Controls degrade from label, to glyph, to an overflow menu. Use container queries, not window breakpoints.
9. **Optional layers stay outside the reading column.** Textured backgrounds and window translucency are opt-in, and never sit behind text someone is reading.

The Agents section uses the same chrome and tokens, but its content is livelier: agents have a character, a color and bubbles on both sides.

## 2. Tokens

All tokens are CSS custom properties defined once in `src/renderer/styles/tokens.css` and exposed to Tailwind through `@theme`. Components use tokens only. A color literal, a pixel radius or a millisecond value outside the token files fails review.

### 2.1 Color

Each mode is generated from three seeds plus a contrast knob. Everything else is a mix of ink over a base, so a custom theme is three colors.

| Seed | Dark (default) | Light |
|---|---|---|
| `--seed-surface` | `#141414` | `#ffffff` |
| `--seed-ink` | `#f3f3f3` | `#111111` |
| `--seed-accent` | the ink (monochrome) | the ink (monochrome) |

Bases (opaque):

| Token | Role | Dark | Light |
|---|---|---|---|
| `--bg-window` | title bar, sidebar, the gap around the content card | surface mixed 30 % toward black → `#0e0e0e` | surface mixed 4.5 % toward ink → `#f4f4f4` |
| `--bg-surface` | the content card: thread, panels, settings pages | `#141414` | `#ffffff` |
| `--bg-raised` | menus, popovers, dialogs, toasts, tooltips | ink 5 % over surface → `#1f1f1f` | `#ffffff` |
| `--bg-inset` | wells: inputs, terminal, code in panels | surface mixed 18 % toward black → `#101010` | ink 3 % over surface → `#f8f8f8` |

Fills (translucent ink, valid on any base; never stack two fills):

| Token | Value | Use |
|---|---|---|
| `--fill-1` | ink 4 % (light: 3.5 %) | hover; user message; code block; composer |
| `--fill-2` | ink 7 % (light: 6 %) | selected row; pressed; active segment |
| `--fill-3` | ink 11 % (light: 9 %) | pressed on selected; drag source |

Lines:

| Token | Value |
|---|---|
| `--line` | ink 8 % (light: 9 %) — every hairline and border |
| `--line-strong` | ink 14 % — input borders on focus-less emphasis, drag handles |

Text (solid mixes of ink over the base they sit on; computed for surface, acceptable on all bases):

| Token | Value | Use |
|---|---|---|
| `--text` | ink | **names and values**: prose, titles, row and menu names, the value in a control |
| `--text-2` | ink 78 % (never under 75 %; light 76 %) | **explanations**: the one grey line of a row, hints, group labels, empty states, notes, icons at rest. At least 7:1 on every surface |
| `--text-3` | ink 60 % (light: 65 %; never under 58 % / 64 %) | **true metadata only**: a time, a count, a size, a shortcut, a placeholder. At least 4.5:1 on every surface. Never something a person must read to act |
| `--text-4` | ink 40 % (light: 48 %) | what cannot be used right now (disabled), and separator dots. 3:1 on the layers |

Two levels do the work. A name is `--text`, with weight where it names a thing or an action (semibold in Settings and in step rows); what explains it is `--text-2`, regular, at the same size. Size, color and weight are never all three used to tell two things apart.

The contrast knob (Appearance → Contrast, −2 … +2, default 0) scales `--text-3`, `--text-2`, `--line` only: each step is ×1.12. A floor inside each mix keeps `--text-2` at 7:1 and `--text-3` at 4.5:1 at step −2 too. The ratios of every ink on every surface (the four layers, a hovered and a selected row on each), both modes, every accent and every step are held by `src/shared/token-contrast.test.ts`; `node scripts/contrast-table.ts` prints them. State colors and the accent as text read at 4.5:1 or better, on the layers and on their own soft chip. A state's word on its soft chip (a badge, the roster's verb) is `--ok-chip`, `--bad-chip`, `--warn-chip`, `--busy-chip`: the state color pulled 10% toward the ink, because a room's header carries the agent's light and took the plain color under 4.5:1 there; `src/shared/chip-contrast.test.ts` holds it on every layer and every agent's header, with a margin for small type.

State colors. Each has a solid (text, icons, dots) and a soft (14 % over the base, for chips and row tints):

| Token | Meaning | Dark | Light |
|---|---|---|---|
| `--ok` | added, passed, done | `#46b96e` | `#19713d` |
| `--bad` | removed, failed, destructive | `#ee6d67` | `#b72c27` |
| `--warn` | needs you, limit close | `#e3a33e` | `#8e560b` |
| `--warn-mark` | the same, drawn as a mark that is not text (a dot, a ring) | `#e3a33e` | `#c27a0c` |
| `--busy` | working, connecting | `#62a8f2` | `#1d62b6` |

Accent. Default is monochrome: `--accent` = ink, `--on-accent` = surface. A primary button is therefore the inverse of the page. Appearance offers presets — Mono, Blue `#4c8dff`, Violet `#8f7cf7`, Green `#3fcf8e`, Amber `#f2a52b`, Coral `#f26d4f`, Rose `#ee5d8f`, Teal `#2fc4bd` — and a custom color. With a chromatic accent: `--on-accent` is black or white by contrast, links and focus use the accent, selection is accent 26 %. In Mono: links are underlined ink, focus is ink 60 %, selection is ink 18 %.

Diff: added line `--ok` 12 % background, removed line `--bad` 12 %, word-level emphasis 26 %, gutter signs in the solid color. A color-blind palette (blue / orange) is an Appearance option.

### 2.2 Type

| Family token | Default | "System" option |
|---|---|---|
| `--font-ui` | Geist Variable, then `Segoe UI Variable Text`, `Segoe UI`, `system-ui`, sans-serif | Segoe UI Variable Text |
| `--font-mono` | Geist Mono Variable, then `Cascadia Mono`, `Consolas`, monospace | Cascadia Mono |

Fonts are bundled (variable, latin + latin-ext), self-hosted, `font-display: block` for the UI family (no swap flash in a desktop app). Appearance → Font offers Default, Inter, System, and any installed family by name.

| Token | Size / line | Weight | Use |
|---|---|---|---|
| `--type-micro` | 11 / 14 | 500 | keycaps, badges, counters |
| `--type-meta` | 12 / 16 | 400 (500 for group labels) | metadata, tooltips, group labels |
| `--type-ui` | 14 / 20 | 400 (600 where it names a thing) | everything in chrome: rows, menus, buttons, inputs, and the line that explains a name |
| `--type-prose` | 14 / 22 | 400 | the thread: prose and the composer |
| `--type-code` | 12.5 / 19 | 400 | code in the thread, diff, terminal (terminal 13 / 18) |
| `--type-title` | 18 / 24 | 600, −0.01em | dialog titles |
| `--type-hero` | 22 / 28 | 600, −0.015em | empty-state greeting, the title of a Settings page |
| `--type-display` | 30 / 36 | 600, −0.02em | onboarding only |

Rules: weights are 400, 500, 600 and nothing else. Tracking is 0 except titles. `font-variant-numeric: tabular-nums` on every number that changes or sits in a column. `font-synthesis: none`. `text-wrap: balance` on titles, `pretty` on prose. Sentence case everywhere; no trailing periods on labels; never all caps. Appearance → Text size scales the root (85 – 125 %).

### 2.3 Space, size, shape

- **Space:** 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48. Nothing else.
- **Radius — the accentuated round.** `--r-xs` 5 (keycaps, inline code) · `--r-sm` 8 (small wells) · `--r-md` 10 (rows, inputs, menu items) · `--r-lg` 12 (cards, code blocks, request cards) · `--r-xl` 14 (menus, popovers, the content card, a chip of the dock) · `--r-2xl` 22 (dialogs, the palette) · `--r-3xl` 26 (the message pill and its grown card) · `--r-bubble` 20 (the person's bubble) · `--r-full` (capsules, avatars).
- **Capsules.** Buttons, icon buttons, chips, badges, tabs, segmented controls, selects, chevron controls, toasts and search fields are capsules (`--r-full`); a glyph alone is a circle. Other inputs keep `--r-md`. The roundness is permanent: it does not depend on the material.
- **Nesting:** inner radius = outer radius − padding (a menu of radius 14 with padding 4 has items of radius 10; the palette, 22 with padding 6, has rows of 16, which on a 32 px row is a capsule; a tray of the dock, 14 with padding 4, has rows of 10).
- **The pill's corner** is a plain arc, not a smoothed one: at one line (46 px) radius 26 is more than half its height, so it is a capsule; taller, the same 26 is its corner, and nothing changes shape as the text wraps. The 28 px round controls inside it are inset by `--pill-inset` (9 px) so they sit concentric with the capsule's ends.
- **Corner smoothing:** other surfaces of radius ≥ 12 and avatars use `corner-shape: squircle`.
  A smoothed corner reads tighter than an arc of the same radius, so smoothed surfaces use `--r-xl-smooth`, `--r-2xl-smooth` and `--r-3xl-smooth` (the radius × 1.6 where the engine supports the shape, × 1 where it does not): the corner then matches the arc it replaces. Utilities: `smooth-xl`, `smooth-2xl`, `smooth-3xl`.
- **Fewer lines.** Where the bigger radius and the material already separate a thing, it has no hairline of its own: the pill, the chips of the dock and "Jump to latest" carry only the material's rim.
- **Control heights:** 24 (dense chips), 28 (toolbars, composer controls, and every control of a settings row or a panel: buttons, selects, steppers, inputs), 32 (a button that stands by itself, a field with a line to itself in a form), 36 (primary action in dialogs). Controls that share a row share a height.
- **Rows:** 28 (sidebar thread), 30 (menu item), 44 min (settings row), 52 (agent in the roster).
- **Icons:** 16 px slot, stroke 1.5, 14 px in dense chips, 20 px only in empty states. Hit targets never below 24 × 24.
- **Hairlines:** 1 device pixel (`--hair`: 1px at 100 %, 0.5px at 200 %).
- **Reading column:** max 736 px, centered, gutters 24 px (16 px when the column is narrower than 560 px).

### 2.4 Elevation

There are three layers and no more: window, surface, raised. A layer paints once; children separate with a hairline, never with another fill. Everything on the raised layer is the material of §2.6; what it adds here is one soft shadow under each floating thing, by how far it floats:

| Token | For | Dark | Light |
|---|---|---|---|
| `--drop-chip` | chips of the dock, "Jump to latest", tooltips | `0 4px 12px -6px rgb(0 0 0 / .5)` | `0 4px 12px -6px rgb(0 0 0 / .14)` |
| `--drop-pill` | the message pill | `0 10px 28px -14px rgb(0 0 0 / .5)` | `0 10px 28px -14px rgb(0 0 0 / .16)` |
| `--drop-pop` | menus, popovers, toasts | `0 14px 36px -12px rgb(0 0 0 / .6)` | `0 14px 36px -12px rgb(0 0 0 / .2)` |
| `--drop-dialog` | dialogs, the palette | `0 28px 72px -20px rgb(0 0 0 / .65)` | `0 28px 72px -20px rgb(0 0 0 / .24)` |

`--shadow-pop` and `--shadow-dialog` remain for the few solid raised things that are not the material (a sheet that slides, the settings rail): a hairline plus the same drop. One shadow per surface, no glow, no colored light. Buttons are flat. Shadows never animate.

### 2.6 The material: glass

Everything that floats over content is one material, **glass**, switched by one setting: Appearance → Window → **Glass** (`appearance.glass`, on by default). The runtime writes `:root[data-glass="on" | "off"]`.

- **One class.** A floating surface takes `ui-glass` (`src/renderer/styles/ui/glass.css`) and sets only its shape and `--glass-drop`. It never paints a background, a filter or an edge of its own. Two weights and one flush form:

  | | Class | For | Body |
  |---|---|---|---|
  | **Regular** | `.ui-glass` | floats over content and holds a few controls: the pill, the chips of the dock, "Jump to latest", the section switch, the title bar's tools | `--bg-raised` at 58 % (dark) / 62 % (light) |
  | **Thick** | `.ui-glass[data-weight="thick"]` | it is read: menus, popovers, the palette, toasts, tooltips | `--bg-raised` at 78 % (dark) / 82 % (light) |
  | **Dialog** | `.ui-glass[data-weight="dialog"]` | a dialog: read for long, on the scrim. At the thick tint what was behind it came through as paler patches | `--bg-raised` at 96 % |
  | **Bar** | `.ui-glass[data-weight="bar"]` | a header flush with its card (the thread header of both sections) | `--bg-surface` at 64 % (dark) / 68 % (light), no rim, no shadow |

- **Behind it:** `backdrop-filter: blur(22px) saturate(1.7)` (`--glass-blur`, `--glass-saturate`), the same for every weight, then a **clamp** (`--glass-clamp`) that bounds how far the backdrop can go against the text: `brightness(0.45)` behind dark glass, `contrast(0.5) brightness(1.6)` behind light. Over the app’s own layers it changes nothing that is seen; behind a white picture the dark pill stays a dark grey instead of turning mid-grey.
- **Ink on it.** Over the app’s own layers every ink level keeps its floor on every weight, under the hover and the selected fill too (names 12:1, explanations 7:1, metadata 4.5:1). With a picture or a page behind, the body moves toward it, and the two extremes bound every case: white behind dark glass, black behind light. Through the clamp, **every weight keeps a name at 7:1 and an explanation at 4.5:1 over anything**, on the body and on every row state (lowest: the regular body under a selected row, names 7.4:1 dark / 9.7:1 light, explanations 4.6:1 / 4.9:1). Metadata does not hold there (about 3:1), so `--text-3` is never the only carrier of a fact on glass. `src/shared/token-contrast.test.ts` holds the floors and fails without the clamp; `node scripts/contrast-table.ts` prints the table and the tint that would hold each one.
- **The rim is what makes it read as glass.** Four one-device-pixel strokes, all `box-shadow`, no extra element: a lip along the top inside edge (`--glass-lip`: white 17 % dark, white 95 % light), a heel along the bottom inside edge (`--glass-heel`: black 22 % dark, black 3 % light), a ring all round inside (`--glass-ring`: white 6.5 % dark, white 55 % light) and a hairline outside (`--glass-outline`: black 42 % dark, black 10 % light — in light this is what keeps a white surface from dissolving into a white card). Over the top third a barely-there sheen (`--glass-sheen-top`: white 4.5 % dark, 50 % light, fading to nothing at 34 %).
- **Off** (the setting, or the system asking for less transparency — `prefers-reduced-transparency: reduce`, which the stored setting survives): every token resolves to its solid value. The body is `--bg-raised` (the bar: `--bg-surface`), the rim is one hairline in `--line`, the sheen is `none`, and `--glass-filter` is `none`: no backdrop filter is declared anywhere, so off costs nothing. The layout is the same in both.
- **Rules.** Never glass on glass: what sits inside a glass surface is flat and shows a fill only under the pointer. Glass is for the floating layer: cards in the reading column (code blocks, request cards, bubbles, the plan) stay solid. Nothing animates continuously beneath glass: over the empty thread's dot field the pill keeps the body and the rim but drops the blur, and the field keeps its clear zone under it. Blur and shadows never animate; a glass surface appears by opacity and transform only.
- **A lens at the rim** (the backdrop bent in the last pixels of the edge by a displacement filter behind the pill and the section switch) was tried on 2026-12-05 and is not in the app. The material is frosted: what a rim can bend is either too blurred to be seen or, left sharper, fragments of the letters passing under it, which read as specks on the edge. Over text, which is what a thread is, the plain rim looked better at 100 %.
- The gallery page `#/dev/gallery/material` shows both weights and the bar over a busy backdrop, with the switch.

### 2.5 Motion

| Token | Value | Use |
|---|---|---|
| `--dur-0` | 0 ms | anything the keyboard triggered; focus rings; hover-in |
| `--dur-1` | 100 ms | press, exits, menu close |
| `--dur-2` | 150 ms | menu / popover / tooltip open, color, chevrons, word fade |
| `--dur-3` | 200 ms | dialogs, sidebar, panels, row insert, section switch |
| `--dur-4` | 300 ms | toasts, the empty-state dissolve, the composer docking |
| `--ease-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | enter and exit: opacity and scale |
| `--ease-move` | `cubic-bezier(0.2, 0, 0, 1)` | things that travel |
| `--spring-snap` | CSS `linear()` curve, stiffness 438.6, damping 41.9, 405 ms | drops, snaps |
| `--spring-soft` | CSS `linear()` curve, stiffness 195, damping 23.7, 578 ms | composer height |

Choreography:

| Interaction | Motion |
|---|---|
| Hover | background in 0 ms, out 150 ms. No transforms on rows. Only under `(hover: hover) and (pointer: fine)` |
| Press | buttons scale 0.97 for 100 ms. Not rows, not menu items |
| Menu / popover (pointer) | opacity + scale 0.96 → 1 from the trigger, 150 ms `--ease-out`; close: opacity only, 100 ms |
| Menu / palette (keyboard) | appears instantly; closes with an 80 ms fade |
| Tooltip | 500 ms delay, then 120 ms fade; the next tooltips in the same toolbar are instant |
| Dialog | overlay fade 200 ms; panel opacity + scale 0.97 → 1, 200 ms; close 150 ms |
| Sidebar, side panel | slide with `transform` 200 ms `--ease-move`; the layout commits at the end. Never animate width |
| Section switch | the switch thumb slides 200 ms; sidebar content slides 24 px with a crossfade 180 ms; the main area only crossfades 120 ms |
| Thread switch | by keyboard: instant. By pointer: content opacity 0.4 → 1 in 100 ms |
| Message sent | the composer clears instantly; the message rises 6 px with a fade, 200 ms |
| Streaming text | words fade in over 150 ms (opacity only) in the live block; no caret |
| Work row expand | height 200 ms `--ease-move`, content fade 150 ms; chevron rotates 150 ms |
| Toast | drops 16 px + fade 300 ms; leaves in 200 ms; 4 s, a failure 10 s; while others wait their turn, 2 s and a failure 4 s; every one leaves by itself; one at a time |
| Copy confirmation | the glyph swaps to a check for 1.5 s. No toast |
| Skeleton | shown only after 200 ms, kept at least 400 ms, static |
| Window geometry | never animated |

Loops (spinners, shimmers, pulses) are never CSS animations (a running animation is sampled at the display's rate, however coarse its steps): they are held pictures on the window's one pace (`src/renderer/lib/pacer.ts`), whose loops that meet share one picture — the spinner ten a second, the shimmer eight, the working indicator four, a thread's seconds on the same beat. They pause when not visible or the window is hidden, covered or blurred, and never run under a blurred surface. An agent's character has no loop of its own at all: nothing of it moves between two events, and its work steps on one shared beat, about three times a second, below this range on purpose (§5.10). At most one shimmer is on screen. Reduced motion removes movement and scaling, keeps short fades, and freezes loops on their rest frame.

How the rules above are carried out:

- **Keyboard or pointer.** The root element carries `data-input="key|pointer"` (the last kind of input). Under `key` the movement tokens resolve to zero: surfaces appear at once and leave with the 80 ms fade; the section switch, the sidebar and the panels change without travel.
- **Reduced motion** (system, or forced on or off in Appearance) sets movement and scale to zero and the slide durations to 0; opacity fades stay, and loops rest on their first frame.
- **Sidebar and side panel.** The surface travels with `transform` while the content card's edge follows as a clip, not as a width: collapsing commits the layout at the start and uncovers it, expanding commits it at the end. Nothing reflows during the 200 ms.
- **Section switch.** Both sections stay mounted; the hidden one carries `hidden` and does not render. By keyboard, or while the window is hidden, the switch is instant.
- **Timers that belong to motion** (toast life, copy confirmation, the skeleton rule, tooltip delay) live in `src/renderer/styles/motion.ts`; durations in CSS are tokens. Nothing else writes a time by hand: `pnpm lint` runs a guard that fails on a color literal, a hand-written radius or a raw duration outside `src/renderer/styles/` (`design-guard: allow <reason>` on the line excuses one).

## 3. Iconography and marks

- One icon set: Lucide, through a single `<Icon name size />` component. Stroke 1.5 at every size. Icons take `--text-2` at rest and `--text` on hover or when active. Asymmetric glyphs (send, play, chevrons) are nudged to their optical center in the component's nudge table.
  The line is one pixel: stroke 1.5 on the 24-unit grid at 16 px. Below 16 px the stroke is raised in proportion so the line does not thin into a blur (12 px draws stroke 2); above 16 px it stays 1.5.
- Provider and model marks identify the tool a person picked. They are the makers' own icons in the makers' own colors, everywhere a mark is drawn (the composer's model control, the picker's rail, menus, account cards, an agent's model control, the welcome, Settings): a one-color mark takes the maker's file for the background it sits on (`--mark-<id>` per mode: Claude's clay on both, the black file on light and the white one on dark for the others, OpenCode's two tones with the inner shade of each file), and Antigravity's icon is drawn in its full colors. They are never the accent, never a state color, never a tint of ours, never dimmed to show a state (the row around a mark says that it is selected or unavailable), never animated and never decorative. 14 px inside a 16 px slot.
  The marks are `<ProviderMark id size />` (claude, codex, grok, opencode, antigravity, cursor, github; any other id draws a generic terminal glyph). Two source files carry their own clear space, so their view is fitted to the ink and every mark reads at the same size. Each color keeps 3:1 on every surface a mark can sit on, or its shortfall is written down and reported rather than tinted (`src/shared/marks-contrast.test.ts`; in the light mode Claude's clay and Antigravity's lighter colors fall short). Sources, colors and terms: `docs/assets.md`.
- The app's own mark is a dot-matrix glyph. Dots are the product's motif: the empty-state background and the working indicator are made of them, and the agents' characters borrow them for what they do (three dots while thinking, a dot in orbit while working, a burst when done).

## 4. The window

- Frameless content with the native caption buttons kept (minimize, maximize with the snap flyout, close). The title bar is 40 px and is a drag region except for its controls.
- Title bar, left to right: sidebar toggle · section switch **Code | Agents** (a two-segment pill, 28 px, sliding thumb in `--fill-2`) · quiet breadcrumb (project / thread, or the agent's name) centered in the remaining space, which never repeats a header (see below) · right-aligned tools for the active section · the caption buttons.
- The sidebar and title bar paint `--bg-window`. The main area is the **content card**: `--bg-surface`, radius 12, a hairline, with a 6 px gap to the right and bottom window edges (and to the left when the sidebar is collapsed).
- Sidebar: 264 px by default, resizable 208 – 420, collapsible. Below a 720 px window it becomes an overlay sheet.
  The width is kept (`workspace.sidebarWidth`); a double-click on the edge resets it, and dragging it well past the minimum collapses it. As a sheet it floats one gap from the window edges on the raised layer, over a scrim; Escape or a click outside closes it.
- **Settings** has one home: the foot of the sidebar, as a full row, or as a glyph beside whatever a section puts in the foot (the usage ring and the account). When the sidebar is collapsed or is a sheet, the same glyph moves to the right of the title bar, so Settings is always one click away and never shown twice.
- The title bar starts 10 px from the window edge so the sidebar toggle's glyph sits on the same vertical line as the icons of the rows below it.
- Side panel (right): lives inside the content card, separated by one hairline. Default 44 % of the card, min 340 px. When the card is narrower than 900 px the panel overlays the thread as a sheet.
  Each section keeps its own open state and width (Code `workspace.panelOpen`, `workspace.panelWidth`, each of its threads remembering its own on top; Agents `workspace.agentsPanelOpen`, `workspace.agentsPanelWidth`; 0 means the 44 % share), so a trip to the other section leaves the panel as the person left it. Everything drawn in a section knows which one it is, so the frame, its toggle and the shortcut act on that section's panel. It never squeezes the content beside it under 360 px: dragged as wide as it goes it stops there. As a sheet it takes 60 % of the card.
  In Code each thread remembers its own: a thread comes back with its panel open or closed and as wide as it was left there (§5.11); a thread seen for the first time takes the panel as it is.
- Shortcuts: toggle sidebar Ctrl+B · Code Ctrl+1 · Agents Ctrl+2 · toggle side panel Ctrl+Alt+B · settings Ctrl+, · command palette Ctrl+K. All rebindable through the registry; keycaps show the person's binding.
- **A name is written once per screen.** The header of what is open owns its name: that is where it is read and renamed. While that header is on screen it says so (`useHeaderNames(section)`), and the section's breadcrumb, built with `<Breadcrumb headed>`, leaves the last part out and says in quiet ink only where the thing lives: in Code the project alone ("storefront"), nothing for a thread without a project. In Agents the centre is empty while an agent or a room is open: neither lives anywhere but in the roster beside it, and a state or a role written there would be said a second time (the header and the roster row already say them). With no header on screen the breadcrumb says the whole path, its last part in `--text`. The window's own title (taskbar, Alt+Tab) keeps the name. Every section follows it the same way, in two lines: the header that shows the name calls `useHeaderNames('<section>')` (with `false` as its second argument while it does not show it), and the section's breadcrumb passes `headed={useNamedByHeader('<section>')}`; the name is the path's last part, and whatever else the section wants in the title bar comes before it.
- A section fills the shell through `shell.registerSection({ id, sidebar, sidebarFoot, main, breadcrumb, titleTools })` (`src/renderer/features/shell`).
- Minimum window 420 × 520.

## 5. Components

Every component exists once in `src/renderer/ui/`, is documented in the gallery (`/#/dev/gallery` in development), and supports: both themes, every accent, focus-visible, disabled, the three densities of width, and reduced motion.

Behavior and accessibility come from Base UI; the look is ours. A component's styles are `ui-*` classes in `src/renderer/styles/ui/` (one stylesheet per group), driven by `data-*` attributes for variant, size and state; screens are laid out with the token utilities (`gap-8`, `text-ink-3`, `bg-surface`, `hairline`, `smooth-xl`). A screen never restyles a primitive from outside: if a variant is missing, it is added to the primitive.

### 5.1 Controls

- **Button.** A capsule. Variants: `primary` (accent fill; the one solid thing in a group, one per view), `quiet` (no fill at rest, `--fill-1` on hover — the default for almost everything), `outline` (hairline; secondary action in dialogs), `danger` (quiet with `--bad` text; fills only in a confirm dialog), `warn` (the same in `--warn`: the confirm of a step that removes a limit and loses nothing, such as a mode that stops asking). Sizes 24 / 28 / 32 / 36, side padding 8 / 12 / 16 / 20. A label is a name, so it reads in `--text`; icon-only buttons are circles with a tooltip and take `--text-2` at rest. A press squeezes it to 97 % (transform only). A button that floats by itself (the title bar's tools) takes the regular material; its hover fill goes over the glass.
- **Chevron control.** A word (or a mark plus a word) followed by a 12 px chevron, no box, `--text` (a detail beside it, such as the effort, in `--text-2`), opens a menu. This is the control for model, effort, mode, branch, workspace.
- **Split button.** A primary action with a divider and a chevron segment. Used for the git action only.
- **Switch** 30 × 18, thumb 14. **Checkbox** 16, radius 4. **Radio** 16.
- **Segmented control.** 2 – 4 options in a capsule, 28 px, sliding thumb. The section switch is one in the regular material.
- **Input / textarea.** `--bg-inset`, hairline, radius 10; focus = `--line-strong` border plus the focus ring. Placeholder `--text-3`. 28 px wherever it shares a row with other controls (a settings row, a tool row, a panel: the kit's default, the height of the select, the stepper and the buttons beside it); 32 px where it has a line to itself in a form (a dialog, a popover, a request card).
- **Search field.** Whatever searches, finds or filters is one control, `SearchField`: a 28 px capsule, the search glyph 12 px from its start, the same inset at its end. The sidebar's search, the search of Settings, the filter of a list and the find row of every panel are this one; none sets its own size, glyph or shape. A filter row inside a menu and the palette's own line are rows of their surface, not fields.
- **Slider** with a value readout. **Stepper** for small integers.
- **Keycap.** 18 px high, radius 4, `--fill-2`, micro type. Shortcuts are shown in tooltips and menus as keycaps.
- **Badge / chip.** 20 px, a capsule, micro type. Neutral, or a state color in its soft form.
- **Focus ring.** 2 px, offset 2 px, `--focus`; `:focus-visible` only; never clipped.
- **Details decided while building the kit.** A quiet button shows a fill only while its menu is open or it is pressed-on (`aria-pressed`), never merely because something it controls is expanded. A loading button keeps its look and width and swaps its label for the spinner. An unchecked checkbox or radio is outlined in `--text-3` so it reads as a control on every layer, and so is the track of a switch that is off. A toast is one line; when the line is about something with a name of its own (a thread), the name comes first and is cut on its own, at most half the line, and what happened follows in the second ink: neither takes the other away. A list longer than its box (the palette) fades at its end while there is more under it, and the row the keys land on stops above the fade. In a settings row a segmented control that would leave the name less than a few words' room goes under the name. Segments of a segmented control are equal in width and the thumb only translates. Dialog actions are 36 px. A select is a menu: a word in an inset well (or a chevron control) that opens the list at the width of its trigger, with a filter row above ten options; a combobox selects its text on focus so typing replaces the choice. A chip is 24 px when it can be removed or toggled.
- **Spinner.** Twelve steps, ten a second, for generic loading only. **Progress ring** 14 px with the percent in its tooltip. **Meter**: a 4 px bar with a tick at the even pace.

### 5.2 Floating surfaces

Every floating surface is the thick material of §2.6 (`ui-glass` with `data-weight="thick"`): it sets its shape and its shadow, nothing else.

- **Menu.** Radius 14, padding 4, `--drop-pop`, min width 180. Items 30 px, radius 10: a 16 px icon, one short label, an optional trailing slot only when it changes the click (a check for the current value, a keycap, a chevron for a submenu). Separators are hairlines with 4 px margin. Group labels are allowed only when a menu has more than seven items. No descriptions, no second lines, no footers. Type-to-filter appears as a search row when a menu has more than ten items.
- **Popover.** Same surface. For pickers and small forms. Max 360 px wide.
- **Tooltip.** Radius 10, `--drop-chip`, meta type, max 280 px, the shortcut as a keycap at the end. This is where explanations live.
- **Dialog.** Radius 22, `--drop-dialog`, overlay black 50 % (light: 28 %). Title, optional one-line body, actions bottom-right: quiet Cancel, then the primary. Destructive dialogs name exactly what will be lost.
- **Toast.** A capsule in the free middle of the title bar, one at a time, 28 px tall like the section switch beside it, at most 440 px, one line plus an optional action word.
- **Command palette.** Centered at 20 % from the top, 560 px, radius 22, `--drop-dialog`; one input row, grouped results in capsule rows, keycaps on the right.
  The palette has no scrim and opens at once: it is a tool, not an interruption. It matches the start of the title, then the start of a word, then inside a word, then the first letters of several words ("tsp" finds "Toggle side panel"); keywords count half. Features add commands with `commandPalette.register(…)`.
- **Details decided while building the kit.** A menu is never narrower than its trigger. A filter row hides separators and group labels while it has text. A destructive confirm puts the focus on Cancel, and so does the confirm of a lifted limit (`warn`): red is for what is lost, the warning tone for what stops asking. Toasts: one rule for where a toast stands and how it leaves. It stands alone in the free middle of the title bar, the one place of the window with nothing to press (at the bottom right it covered the side panel's last rows and buttons; a second and a third under the bar stood over the content). There is one toast on screen at a time and nothing is ever drawn in a second row: the others wait their turn, in the order they came. Its place is the box the bar leaves free between the section switch and whatever stands at the other end at that moment (the gear, what a section puts there, the caption buttons), a gap of 8 px from each; the toast is as wide as its words, at most 440 px (at 320 a thread's name and what happened were both cut to a dozen letters), and in a narrower box it shrinks and keeps what says most: its line is cut, then the name stands alone, then the action word steps out, and at the narrowest window it is its glyph alone (the tone's own, a bell for a plain line). Only the toast is taken out of the bar's drag region: the window is dragged all around it. It leaves by itself, every one: 4 s, a failure 10 s, and while others wait 2 s on screen, a failure 4 s (only a line raised with `sticky` stays); closing it or pressing its action brings the next after the fade alone. The clock stops under the pointer, while focus is inside, while the window is in the background and while a dialog is open. Every toast can be closed: a failure and a toast with an action word keep the close glyph at their end, a plain one shows it over the end of its line under the pointer. A toast never stands over a dialog: its layer is under everything that floats, one raised while a dialog is open waits until it closes, and what a dialog's own control has to say is said inside the dialog, beside the control.

- **Details decided while finishing Code.** A dialog keeps clear of the title bar above and below (`--dialog-gap-y`): the caption buttons are drawn by the system over the page. While a dialog's scrim is up the caption buttons take the veiled colors too (`:root[data-veiled]`), so the veil is one, to the corner. A question main asks before it stops work (quitting or restarting for an update while something runs) is the app's own confirm dialog, never the system's box, which stays only as the way out when no page can ask. A filled control that waits (a primary button with nothing to send yet) keeps its label readable: the third ink on the second fill. A value cut in the middle is cut by measure, the dots where the beginning ends and the end flush after them. Change counts are drawn once: the header's chip steps back while the Changes tab is in front. The steppers of one settings page share the widest one's width, so their minus buttons line up. In a bubble code starts wrapped; a code block is labelled with its language's name ("TypeScript"), never the fence's id, and with nothing when the language is not known. While a menu of the pill opens downward over an empty conversation, the suggestions under it step back. "@" alone asks for nothing: the menu stays closed until something is typed or there are files to offer. A side panel that would leave less than 200 px of the content beside it (a 720 px window) takes the whole card: a strip is neither a panel nor a thread.

- **Details decided while finishing Agents.** One act is drawn once. A step whose own line or card stands right under it ("Saved to its memory" above "Remembered: …", "Proposed an agent" above its card) is not drawn. A request to take over a page stands beside the page while the agent's Browser tab is open (the reason and "Take over" there), above the field otherwise; the roster keeps its verb, which is how a person gets there. A failed task's reason is read in the message that brought it back ("Clerk could not finish"); its event then says "Failed" alone. "The agent asks you" has one shape, the request card of every thread: outlined, the amber question glyph, the question, the answers. The roster's line: a tool's own question asks for "Answer" like the agent's own, anything to allow or deny for "Review"; a pause and a plan limit stand in front of a failed turn and say it too ("Paused · failed", in `--bad`). In a card of settings the actions at the end of the rows are one shape, the hairline capsule; a destructive one keeps its color. A room's field offers Stop while a member answers, and a message still goes out at once. The Browser tab with no page names the next step ("Ask Writer to open a page") unless the agent is paused.
- Menus and popovers grow from their trigger: scale .96 → 1 on the kit's spring (`--dur-grow`, `--spring-snap`) with the opacity, from the corner nearest the trigger; they leave by opacity alone, faster. Opened by the keyboard, they appear at once. Toasts slide in. Only transform and opacity move: the blur and the shadow are there from the first frame.
- Raised surfaces blur what is behind them only while Glass is on (§2.6); nothing animates beneath them.

### 5.3 Lists and rows

- A row is 28 px (sidebar) with 8 px side padding and radius 8. Rest: `--text`. Hover: `--fill-1`. Selected: `--fill-2`. A row has a leading 16 px slot, a title that truncates with an ellipsis, and one trailing slot.
- Long paths, branch names and model names truncate in the middle; the full value is in the tooltip.
- Relative times ("2m") update live; the exact time is in the tooltip.
  Units: Now, min, h, d, wk, mo, yr, a space after the number ("2 min"). One shared clock ticks once a minute and stops while the window is hidden.
- Tabs: the active tab is cut out in `--fill-2`; nothing slides between tabs. Arrow keys move between rows of a list and between tabs.
- Middle truncation keeps the last 12 characters (a file name, the end of a branch) and lets the head give way.
- Group labels are meta type, medium, in `--text-2`, never uppercase.
- Scrollbars are 8 px, thumb `--fill-3`, visible on hover or while scrolling; regions never chain scroll.
- Every list has an empty state: one quiet line that says what to do next, plus at most one action.

### 5.4 The thread (Code)

- **User message.** Right-aligned, max 80 % of the column, `--fill-1`, radius 16, padding 8 × 12, prose type. Attachments are chips above the text. On hover a meta line appears beneath: time, copy, edit.
- **Assistant text.** Plain prose across the full column. No container, no avatar, no name. Markdown: headings 600 at 1.25 / 1.12 / 1 em; lists with 4 px between items; links accent (or underlined in Mono); inline code radius 4 on `--fill-1`; code blocks radius 10 on `--fill-1` with a quiet language label and a copy glyph on hover; tables with hairlines only.
- **Work.** Everything that is not the answer — thinking, reading, edits, commands, searches, sub-agents — is a one-line row: a 14 px glyph, the tool's own name for the action in `--text` (an id is drawn as words), the target in `--text-2`, and a compact result (`+12 −3`, `4.1 s`, exit code). Consecutive rows form a group. While a turn runs, the group is open and the last row carries the working indicator. When the turn ends, each group collapses to a single row ("6 steps · 1 min 12 s") that opens on click. A row opens to its detail (diff, output) in a `--bg-inset` well with a max height and its own scroll.
- **Working indicator.** A dot-matrix glyph that cycles at 4 frames a second (the elapsed seconds change in the same picture), then the CLI's own activity text, then elapsed seconds in tabular figures. One per thread.
- **Turn footer.** One meta line: duration · model · changed files with `+` / `−` counts (opens the changes of that turn). Copy and fork appear on hover.
- **Request cards** (approval, question, plan). Inline at the point they occur, radius 12, hairline, no fill. A 16 px glyph in `--warn`, a title in the CLI's own verb, a mono preview in a well, and the CLI's own choices as buttons (the safe choice is primary). Enter takes the primary, Esc declines. The same request is mirrored in the status line above the composer and in the sidebar.
- **Errors.** Inline, one line in `--bad`: what failed, why, and the one action that fixes it.
- **The plan.** One numbered list in a quiet card (radius 12, a hairline, no fill) under its work row, with a quiet "1 of 3 tasks" line on top. Done: a check in a circle, the text struck through and quiet. Current: the working indicator and full-strength text — the only line at full strength. Pending: a dotted circle, quiet. Open, the row above it says only "Plan": the card already says how far it is.
- **The dock.** What floats over the end of the thread: the message pill (§5.5) and, above it, a row of chips from the left, each a capsule of the regular material (28 px; radius 14, which is also its corner when a list opens in it). The thread kit's stage lays the row out and wraps every piece a screen hands it in a chip, so a screen's own status needs no surface.
  - **Tasks chip.** While a turn runs and its plan still has a step to do: the working indicator and `1/3 tasks`. A press opens the plan in a popover. It leaves when the plan is complete or the turn ends. It is derived from the thread's items alone (`features/thread/tasks.ts`), so every screen with a stage has it.
  - **Status line.** Meta type: state (Working / Waiting for you / Queued 2) · elapsed · and a single action word (**Stop**) only while the pill's own button is not Stop (a message is being written, or the tool gives the pill none): Stop is on screen once. Hidden when idle. With its queue open it becomes a tray that takes the row.
- **Scroll.** The thread runs to the edges of its card and scrolls under the header bar and under the dock. The column pads itself by the header's height and by the dock's measured height (`--th-head-h`, `--th-dock-h`), so the first and the last message always clear them; when the dock grows (the text of a message wraps, a chip appears) the view follows. Pinned to the bottom while streaming unless the person scrolled up; then "Jump to latest" appears just above the dock. Text selection survives streaming.
- **Where the thread meets the dock** it dissolves into the surface through a gradient over the scroller (never a mask on it). Glass on: it thins out under the pill, which blurs what is left, and is gone by the pill's lower edge. Glass off: it is gone before it reaches the dock. Chips above the pill never stand on text, sharp or thinned (nothing blurs what is behind them): while there are any, the thread is gone before it reaches the dock, as with the glass off; without chips the thread is not hidden any sooner.

As built (`src/renderer/features/thread`, gallery at `#/dev/thread`):

- The user message's time, copy and edit sit beside the bubble, level with its last line, not beneath it: nothing is reserved under the message, so it stays 16 px from its answer and nothing shifts on hover. Below 560 px the time is dropped.
- A command's own line stays at the top of its well; only the output scrolls, from the bottom, and "N earlier lines · Show all output" is where those lines would be. A command that was only asked about, or was denied, shows no output and no duration.
- A call cut short by Stop reads "stopped" in the quiet color. `--bad` is for what failed by itself.
- Notices that arrive together fold into one line ("3 notices") that opens; one the person must act on never folds. Compaction is a centered rule, not a line.
- A request offers a free-text note only when the tool has a "deny" to carry it. A choice that allows more than this once says what it allows, in mono, after its label. Once settled, a request is one work row: "Allowed · Run npm test?", and a question shows its answer. Its choices share one row while they all fit on it; when they do not, they stand one per row at full width, as in a narrow thread: a choice never wraps alone under the others, where it read as a line of text.
- "Jump to latest" is a chip of the regular material under the smallest shadow (`--drop-chip`), its own layer from the start, shown and hidden by opacity alone. It lands in the middle of a line, so besides its drop it carries a little of the dock's fade around it (`--dock-veil`, 12 px of blur over 8 px of spread, part of the same layer): the words it covers do not run into its own. No wide dark shadow may appear over the thread while it scrolls.
- Inside the thread, a wheel over a code block, a table or a well moves the thread once that box has nowhere left to go. The app-wide rule that regions keep their scroll does not apply here.
- Hover rules in the thread name what they hide by class (`.ui-btn`), never a bare `:not(…)`: the bare form restyles the whole hovered row, and rows pass under a resting pointer all the time.

### 5.5 The composer

One pill, the same family in both sections: the regular material (§2.6), radius 26, `--drop-pill`, max width = the reading column. It floats over the end of the thread (§5.4, the dock) and does not move.

- **The field row** is the same wherever a message is written: `+` (attach, mention, commands) · the text · the microphone · Send. Send is a 28 px accent circle with an up arrow; it becomes Stop (a square) while a turn runs and the editor is empty. The row is 46 px on one line — a capsule — and grows with the text to 40 % of the viewport, then scrolls; the controls stay at the last line and nothing changes place as it grows. Prose type, placeholder "Ask anything". While dictating, the recorder strip stands in for the microphone and Send.
- **The foot** — only where the pill drives a coding tool (Code): one quiet row inside the same glass, under the field, no line between them. 28 px controls in meta type. Left: the **access mode** chevron control (the glyph of its current value — the same one its menu shows for that row, docs/words.md §2 — or the control's own shield, lock or box when the value has none; then the tool's own word for the mode; a tool with two access controls shows both). Right: the **model** chevron control (the tool's mark · the model's exact name · the effort in `--text-2`) and the context ring (14 px, fills as the context window fills). Nothing else. The pill is where the model is chosen. The glyphs of the foot stand under the centers of `+` and Send.
- The foot gives up words by fit, never by a width alone while there is room: from 380 px of container width it starts with every label and sheds, a step at a time, only what does not fit — first the effort, then the access mode's word (its glyph stays). < 380: marks and glyphs only. < 300: the access controls move into the foot's overflow menu.
- Below the pill, outside the glass, only in a thread that has not started: the **context strip** in meta type — project · workspace (the checkout, or a new worktree) · base branch — three chevron controls. It names what the first send will use.
- Drafts persist per thread. Pasted or dropped files become chips. `@` mentions files, `/` opens commands, `Up` in an empty editor recalls the last message.
- While a turn runs, sending queues the message; the queue is visible in the status line and each queued message can be edited or removed.

### 5.6 The empty thread

The greeting ("What are we building?") in hero type, the composer centered at 38 % of the height, and up to three quiet suggestions drawn from the project (the last branch, failing checks, an open review). The optional background (§7) lives here and nowhere else. On the first send the composer travels to its docked position (240 ms) and the background dissolves. While the chosen tool is near or at its plan's limit, one quiet line stands just above the pill, in the words of the line a thread shows there ("5-hour limit: 100 % used · resets 3:00 pm"); it leaves with the first message. In a thread that line keeps its meter and drops the hour while a notice of the last turn already writes that reset: a moment is written once.

### 5.7 Thread header

44 px at the top of the content card: a **bar** of the material (§2.6) over the thread, which scrolls under it; no line until the thread scrolls. The side panel starts below it. Left: the title (double-click to rename) and, quiet, the branch. Right: the changes chip (`+40 −12`, opens the Changes panel), the **git action** split button, the side-panel toggle. Narrow: the git action keeps its label, the rest collapses into one overflow menu.

### 5.8 Sidebar (Code)

Top: **New thread** and **Search** rows. Then the attention groups, shown only when non-empty: **Needs you**, **Working**. Then projects: a folder row (collapsible; on hover a `+` and an overflow), with its threads beneath. A thread row has a 12 px state glyph (working: the indicator; needs you: a `--warn` dot; unread: an accent dot; has a pull request: its state glyph; otherwise nothing), the title, and a trailing slot (time, or `+` / `−` counts when it has changes). Finished threads leave the list when archived; "Archived" is a filter. Bottom: the usage ring with the account, and Settings.

### 5.9 Settings

A dialog: `min(960px, 100vw − 48px)` × `min(680px, 100vh − 48px)`. Left navigation 248 px (a 56 px icon rail under 820 px) with the search field on top and, under it, 32 px items of an icon and a semibold name, the chosen one on `--fill-2`; the page on the right with a 640 px content column. The page opens with its title in hero type. Rows: a semibold name left, control right, min 44 px, and at most one line in `--text-2` under the name; cards of radius 10 group rows with hairlines between them; a subsection label in meta type, medium, `--text-2`, above each card, and 32 px of air between groups. A reset glyph appears beside a label only when the value differs from its default. Only rows that grant power or cannot be undone carry a helper line; everything else explains itself in a tooltip. Search replaces the navigation with grouped results; Enter jumps to the row, focuses its control and pulses it twice. Everything applies immediately.

### 5.10 Agents

- **Roster row.** 52 px: a 32 px character, the name (ui type, 500) with the role in `--text-2`, a second line with the last message in meta type, and a trailing slot: the time, an unread dot, or — when the agent waits for the person — a verb chip in `--warn` soft: Answer, Review, Take over.
- **Characters.** Each agent is a character: one flat body in the agent's color (no outline, no gradient, no shadow, no disc behind it) and two eyes, short thick strokes with round ends in `--agent-eye`, small against the body, a little high, resting on a corner of their own and not straight ahead. There are twelve bodies (stone, tile, drop, comb, cloud, pill, fin, bean, kite, clover, star, arch), told apart by silhouette alone at 20 px. The stored recipe is `<body>:<variation>`: the variation moves the eyes' spacing, size and height and leans the body a few degrees, so two agents with the same body and color still differ; a seed from before the bodies maps to one by its hash. Under 20 px the eyes are two crisp 2 px dots that only blink; under 44 px every measure of the eyes is a whole pixel.
  The character is the status light, and the body takes part. _Idle_ stands still, blinks or looks elsewhere now and then, and turns its eyes to the pointer while it moves inside the window. _Listening_, the moment work arrives, widens the eyes and stands taller. _Thinking_ gives the body way to three dots lit in turn. _Working_ reads with upright eyes while one small dot goes round the silhouette, two when it is in its browser. _Waiting_ looks straight at the person with flat eyes inside a quiet ring in `--warn` and swells a little every few seconds. _Done_ hops once, a burst of dots flies off, and it rests with pleased arcs until read. _Failed_ keeps its face, worried, and carries an exclamation mark on a `--bad` disc at its corner: a bare mark in place of the body said that something failed and not who. _Asleep_ (paused) shuts its eyes and dims, and two dots rise off its corner, the far one smaller: a mark drawn once, at every size, because at 20 px shut eyes and drowsy eyes are the same two pixels; _limited_ (out of quota) dims less and sags onto its base, its eyes two heavy dashes riding low. The ten expressions (soft, open, wide, keen, focus, flat, worry, drowsy, glad, shut) are turns, lengths and openings of the two strokes; the last two are arcs.
  Nothing moves between events, and what moves is counted in pictures. Each picture the window draws costs the same few milliseconds of one core (about 5 on the machine this is measured on), however little changed in it, and an animation or a transition asks for one at every refresh of the display, however coarse its steps. So the page animates nothing of a character: no transition, no keyframes. One scheduler steps every character on screen from one timer, a picture a step. A gesture at rest is one picture (the eyes find another place to rest) or two (a blink: shut for 110 ms, open again). A picture drawn after seconds of nothing costs two to three times one in a run of them, so a crowd at rest shares one budget: about one gesture every twenty-four seconds for all of it together. Work steps on one beat, every 320 ms: the dot moves a twelfth of the way round, the next thinking dot lights, and the eyes jump to the next word in the same picture. Characters that wait swell at the same moment, so three cost what one costs. A change of state is a moment of four to nine held pictures, twelve a second: a perk when work arrives, a hop and the dots flying off when it is done, a sag before the mark of a failure. The eyes turn to the pointer at most every 180 ms, and at roster size they have a handful of whole-pixel places, so most moves of the pointer draw nothing. A character that is not on screen, and every character while the window is hidden or in the background or motion is reduced, gets no events: its pose alone shows the state. Measured on the bench of the development page (`scripts/agents-measure.ts`, page and graphics processes over an empty page): five characters at rest under 0.1 % of a core, one at work 1.6 %, one waiting 0.3 %, thirty at work behind a hidden window nothing. Hovering a character shows one line: what the agent is doing, what it waits for, or its role. The line never repeats what is written beside the character: in a roster row (the role and the state are the second line, and a hint there would cover the next row) it says nothing, in a header (the role stands beside it) only when there is a state to say, and in a room, where no name stands beside a member, it leads with the name. A past message carries a still portrait.
- **The picker.** A large live character, the twelve bodies, the ten colors and Shuffle (a whole new character). The large one shows the choice under the pointer before it is taken, and looks back when hovered.
- **Conversation.** Bubbles on both sides, radius 20, padding 8 × 12, max `min(78 %, 640px)`. The agent's bubbles use `--fill-1`; the person's bubbles are tinted with the agent's color (22 % over the surface). Runs of messages from the same author within five minutes share one face and one time. Work collapses into a "3 steps" row above the answer exactly as in Code. The conversation scrolls under the header and under the dock, as in Code (§5.4); what the agent is doing, the plan under way and a page it asks the person to take are chips of the dock.
- **Risk notes.** Under a control whose value widens what the agent may do, a note in `--warn` on `--warn-soft`; a value that removes the limits takes the same warning with a hairline ring in `--warn` and medium weight. Red is kept for what is lost.
- **Header.** A bar of the material over the conversation. The character, the name, what it is doing, the role; the model chevron control; toggles for the agent's browser and its details. What it is doing is a badge in the state's color beside the name: Working (`--busy`), Waiting for you and the plan limit (`--warn`), Paused (neutral), Failed (`--bad`; a pause or a limit in front of a failed turn says both, in red). At rest (idle, done) there is nothing to say, so nothing is drawn; nor while the person holds one of its pages, where the line under the conversation and the page's pill say who has it, and the field has no Stop. The role gives way first as the room narrows; under 420 px the badge goes too and the character alone says it. Over the field, a line with the character says what the agent is doing only while no step of the conversation says it (thinking, writing): a step that runs says it, so the line steps aside; and while the person holds a page, it says the agent waits for it.
- **The agent's browser.** Shown without a browser's frame: no address bar, no toolbar, no screen inset in a wallpaper. The Browser tab of the side panel holds one card, the agent's computer, however many pages it has open, and in its head + (a page of the person's own, opened large in their hands). The card shows the page that matters now: the one that asks the person for something; else the one the agent acts on in its turn; else the one the person holds; else the one the agent used last (acted on or opened; a page another page opened is not one it used); else the newest. When that changes the card cuts to the other page, never slides. The card takes the panel's width up to 640 px, half the agent's 1280 × 800 page, so its picture is always a reduction, sharp, never enlarged; under it one line: the page's icon (a spinner while it loads), its title in ui type 500, a hand while the person holds it, a dot in the page's state, and at the end "3 more pages" in meta type `--text-2` when others are open. The picture is radius `--r-lg`, a hairline edge, 16 : 10, the top of the page. A page without a title says "Untitled page" in `--text-2`, and so does its tab when it is open large: a page has one name wherever it is shown (an address or a host is never a title). A page that failed or crashed says why in words where its picture would be, once. Nothing stands under the card: what the agent did is the conversation's steps. The page the agent drives takes `--busy` on its edge and the dot, with no fade, from its first action of a turn until the turn ends, the person takes the page or the agent acts on another (between two actions the card stays on it); a page it asks the person to take takes `--warn` (its edge and the dot), and the request itself is said once, above the conversation's field; with the card beside it that request carries no picture of the page; a page asleep dims its picture and carries a moon. The whole card is one target (Enter opens it): under the pointer it shows a small Open pill in the middle of its picture. Nothing on the card closes anything: pages are closed from their tabs, large. With no page the tab is the list's empty state (§5.3): one line, "Ask {name} to open a page".
  **Its computer, large.** The card opens the agent's computer on the page it shows, in place of the room (the conversation and its panel); nothing opens it by itself, and "Back to chat" (or Escape, once nothing is on top of it) finds the conversation and its card exactly as they were. Top to bottom: a bar with the conversation's switch at its start, the agent's character, name and state badge centred and "Back to chat" at its end; then, on the left, the conversation when it is shown, and on the right the page side: a row of its pages (a spinner in place of the icon while one loads, the page it acts on marked with the `--busy` dot, a close glyph on the page in front and on the one under the pointer or the keyboard, asking first when the agent is using that page: "{name} is using this page. Close it?"; + only once the person holds the page; an end with pages behind it fades, so no tab is cut mid-word); one quiet row of the page's own controls (back, forward, stop or reload, the address with a dot in the page's state, and a … menu with Copy address and Open in your browser); the page itself; under it, centred, a pill with what the agent is doing in the app's words ("Navigating…", "On another page", "Idle") and Take over, and, while the conversation is hidden, the conversation's own field ("Message {name}", with Stop), which writes to the same conversation. The page is the real page, the same one the person gets on Take over, never a stream of pictures: as sharp, and as current. While the agent works it is shown to be watched: the person's pointer, wheel and keys do not reach it, and the row is quiet: the controls are 14 px glyphs in `--text-4` (`--text-3` where they would apply), never brighter than the buttons they become, and the address is a plain line of text in `--text-3`, not a field. Looking at another of its pages never moves the agent: it acts on the page it chose, and the pill says so. Taken over, the controls become buttons, the address a filled field, the pill says "You are in control" with **Hand back**, and that is the one state on screen: no badge in the bar, no Stop in the field. The agent asking to take a page over marks its page's tab; on that page the pill says the reason alone (Take over beside it says what is asked), with Not now and Take over as the primary action. While it waits for a review or an answer the pill says so ("Waits for your review", "Waits for your answer"), and with the conversation hidden it carries Review or Answer, which brings the conversation on screen where the card is answered. What the pill says is always read whole: where the room is short it wraps rather than being cut. The page's box ends above the pill and the field: a page is drawn above the app, so nothing of the app can float over it.
  **The conversation beside the page.** The room's own conversation, the same view and the same field at its foot, in a column on the left, separated from the page by one hairline (the divider); the page keeps the larger part. The switch at the start of the bar shows and hides it; sending from the floating field opens it, and with it open the floating field is gone: one place to type. Requests are answered in it as in the room; a request to take over the page beside it is said once, under that page, and one for another page is a card in the conversation with that page's picture. The column starts at 380 px and is never narrower than 340 px; the page is never narrower than 560 px beside it (under that most sites switch to their phone layout). Shown or hidden, and its width, are remembered across agents and restarts (`workspace.computerChat`, `workspace.computerChatWidth`, 0 meaning 380). Where the two do not fit side by side (the room under 900 px, as at 720 × 600) the bar's switch shows one at a time, the page with its floating field first and the conversation the whole width, rather than a sheet over the page's lower half: either would be left under 250 px high, and a sheet would change the page's height every time it came and went. Sending from the floating field there keeps the page in front; Escape or the switch brings the page back. The page changes size only at those moments, never while it is watched: opening or hiding the conversation resizes it once, at once; while the divider is dragged the page keeps its size, drawn as its still picture cut by its box, and is resized once when the divider is let go. The agent's tools stay right through a resize because none of them takes a point from before it: every action finds its element on the page at the moment it acts, checks what is under that point before a click, and every screenshot is taken then. While the conversation is hidden, or the large view closed, nothing of it runs.
  The pictures cost nothing unseen. A card asks for its page's picture only while it is on screen, its tab is in front, the Agents section is shown and the window is not hidden; main takes a page again only after it changed (a load, a title, an action of the agent), half a second after the change and never more than once every 2.5 s, from the same engine that draws the page (one capture at the screen's density, scaled down with the best filter to cover the card and cut to it, kept without loss: one pixel of the picture is one pixel of the screen). The last picture of a dozen pages is kept, so a card that comes back shows it at once; a card scrolled away lets its picture go. Watching a page large takes no picture at all.
  **Signed in on its computer.** A site without a tool server for the app (Gmail first, any site in the same way) is connected by signing in on the agent's computer: Sign in on the catalogue row picks the agent, its computer opens large at the site's sign-in page with the page already in the person's hands, and the pill says "Sign in to Gmail, then hand it back". The person signs in themselves; the agent never types a password or a code (the browser tools refuse a password or one-time-code field, and an agent at a sign-in wall asks with the request card "{name} needs you to sign in to {site}" and Open computer), and the app reads, fills and keeps none of it: the sign-in lives in that agent's own browser and nowhere else. A listed service is known signed in from its address alone (Gmail: an inbox at `/mail/u/`), never from what the site stores; any other site is signed in when the person says so (Signed in, beside Hand back). Such a site is the agent's alone: in Your apps its row says where it is signed in, one line of what that means (the agent can do there everything the person can in that browser; sending, deleting, buying and account changes ask first, always), Sign out (that site's storage, for that agent only) and, once signed out, Sign in again. A watch over it reads the site's cheap list of what is new inside the agent's browser, never a drawn page, says so when that list is not a documented way, and has no "act without asking".
- **Composer.** The pill of §5.5 without the foot (the model is in the header): `+` · "Message {name}" · microphone · Send. A paused agent shows a line and Resume in the same pill.
- **The chief of staff.** One agent can lead the others. It is not a row: its tile stands above the roster (a 40 px character, the name, "Chief of staff", and one line of what the team is doing, two parts at most: "2 working · 1 failed", "1 at its plan limit", or "All quiet"). The line counts the chief itself, and it never counts what waits for the person: the badge beside it carries that number alone, and with nothing else to say the line says how many wait ("1 needs you"), never the words of the group right under it. The lead mark is ours: three dots, the middle one raised, 12 px, in the ink of the text it stands beside; it follows the chief's name in the header of its conversation; the tile says "Chief of staff" in words beside the name, so it carries no mark. When something waits for the person the tile carries a count in `--warn` soft that opens the list of what waits, each row a jump to where it is answered. Its menu adds "Replace with another agent…"; with no chief the same place is a quiet outlined tile that offers to create one or to choose one. The first run leads with "Meet your chief of staff" over the three ways to start with a specialist. Its composer says "Hand anything to {name}".
- **Its presence in the title bar.** While a chief exists its character is a glass circle among the title-bar tools, in both sections: the live state at 20 px, a dot in `--warn` when something waits, the team's line on hover, and a click opens its conversation. It is a slot of the shell (`titlePresence` in the registries), so no section owns it.
- **Team events in a conversation.** Coordination stays in the conversation; there is no board. A task handed over is a centred event on both sides ("Asked Research · find the three sources", "Vera asked · …"): a capsule with the other agent's character that opens the other conversation where it happened, and under it the state in meta type (Working, "Research replied" as a link to the answer, or the reason it failed). A task that was not taken says why in the app's own words and time ("Scout reached its plan limit · resets tomorrow at 9:00 AM", "Scout is paused"), never the sentence kept for the agent that assigned it. The task and the answer arrive as that agent's bubble with a caption ("Task from Vera", "Answer from Research"), never the sentence the engine wraps them in; a task short enough for the event to say whole has no bubble. An offer is a card in the agent's column: a hairline box, radius `--r-xl`, a kind line in meta type (Suggested routine, Proposed agent, Proposed team), the name in `--text`, what it does in `--text-2`, and two buttons, Accept (primary) and Dismiss; a team lists its members with a checkbox each and Accept counts them. Answered, the buttons give way to a state word (Accepted in `--ok`, Dismissed and Expired in `--text-3` with the card's words dimmed) and to what was made, as chips that open it. A briefing starts with a centred mark ("Briefing · Since yesterday at 5:10 PM"), then the chief's own words, then a card "Needs you" whose rows jump to each thing in one click and read as done once answered; the instruction the app sends for it is not shown. "Brief me now" is a button of the chief's header (an icon under 720 px). A check-in is a small card of facts, each a jump. A jump walks the timeline to its message and marks the row with `--fill-1` for under two seconds: a mark that is set and removed, never faded.
- **Rooms.** A group at the end of the roster; a row shows the members' characters side by side, never overlapping (two by two in the square one character takes in the roster), and their names. A room is a conversation: the header stacks the members' live characters, each answer carries its author's character and name (the name in the author's color), the person's bubbles are neutral (a step of ink on the fill ramp, never a mix of the accent: in the light theme the accent is the ink). A message written normally is answered by the host (the chief when it is a member); `@name`, `@everyone` or Reply on a message address others. `@` opens the composer's menu with the members as rows, each with its character. An answer that stands right under what it answers quotes nothing; any other reply carries one quoted line above it. Who is answering shows in the dock (characters at work and one line) and in the header. A request never appears in a room: a centred notice says the member needs the person and its button opens the member's own conversation at that point, where the turn shows only what woke it, captioned "In {room}". The notice follows the request: once it is answered or let go, it says the member no longer needs the person, and its button goes.
- **Tokens.** `--agent-<name>` are the ten colors an agent can wear (slate, red, orange, amber, green, teal, blue, indigo, violet, pink); the light theme mixes each 5 % toward the ink (`--agent-ink`) so it holds on a light surface and stays saturated. `--agent-<name>-text` is that color as words (an author's name, the lead mark), never the plain color: in the dark theme the color mixed 55 % with the text ink, in the light theme each color pulled toward the ink by its own share (amber furthest, indigo least) so every name reads alike at about 5.5:1; a test holds 4.5:1 on every layer at every contrast step (`src/shared/agents-ink.test.ts`). `--agent-eye` is the ink of a character's eyes, the same in both themes; A character has no motion tokens: its timing is the scheduler's (`src/renderer/features/motif/face/looks.ts`). `--r-bubble` is the bubble radius, 20. An agent's room carries a breath of its color from the top (9 %, fading out over 240 px): light on the card, never a second surface.

### 5.11 Side panel (Code)

- **Tabs.** The panel's head (44 px) is a tab strip: glyph + label per tab, each a capsule, the front one on `--fill-2` (the shape of the section switch's segments; nothing slides between tabs). The close glyph inside a tab, `+` and the panel's own close are circles. The panel starts under the thread header's bar. Under 560 px of panel only the front tab keeps its label; the others are glyphs with their name in the tooltip. A tab shows one small dot at its end: `--busy` while it works, ink for unsaved edits, `--bad` when its last command failed; the dot gives way to the close glyph under the pointer. `+` at the end of the strip adds a tab; the strip scrolls sideways (the wheel too) when it overflows, and the front tab is always in view.
  Press shows a tab, drag reorders (live, no ghost), the middle button or the close glyph closes; with the keys: arrows move along, Ctrl+Shift+arrows reorder, Delete closes, Enter or Space asks the tab to start. Ctrl+PageDown / Ctrl+PageUp step through the tabs from anywhere, Ctrl+Alt+W closes the front one; Files Ctrl+Shift+E, Terminal Ctrl+J, Browser Ctrl+Shift+B.
- **What a thread remembers.** Its tabs and their order, the one in front, what each tab holds (the file and line, the terminal's sessions and split, the page's address and device width), and the panel's open state and width. Files, Terminal and Browser open by themselves in a new thread; one the person closes stays closed there.
- **Nothing starts by itself.** A tab that costs something (a shell, a page) starts when the person asks for it — a press on the tab, `+`, a link that opens it — never because a thread came back on screen. Until then it shows one quiet line and one action (Start terminal, Load page). Only the front tab is drawn; a hidden tab keeps its shell running and puts its page to sleep.
- **Inside a tab.** One 36 px tool row under the head: a quiet title (the path, the folder, the address field), then glyph controls of 28 px with tooltips and keycaps, a hairline under it. Find is a second row of the same height that pushes the content down. Nothing in a tab paints a second surface: the tree, the file and the page sit on the card; the terminal sits in its well. The panel is content, so it is solid with Glass on or off; only what floats over it is the material (§2.6): its menus and the address list (thick), the hint over a screenshot being chosen (a chip).
- **Closing asks only when something is lost**, and says what: a command still running ("`npm run dev` is still running and will be stopped"), unsaved edits, a file going to the recycle bin.
- **Over a page.** A web page is a native view: the app cannot draw over it. While a menu, a dialog, the palette or a toast overlaps the page, the page is swapped for a still image of itself; tooltips never land on it (the tool row's and the strip's go above).

## 6. Responsive rules

Components respond to their container. The named sizes are: `xs` < 420, `sm` 420 – 560, `md` 560 – 900, `lg` ≥ 900 (container inline size). Rules:

1. Labels drop before controls do. A control that cannot fit becomes its glyph with a tooltip; when there is no room for the glyph it moves into the overflow menu, never off-screen.
2. Side-by-side becomes stacked or overlaid: the side panel becomes a sheet, the settings navigation becomes a rail, the roster becomes a sheet.
3. The reading column keeps its line length; only gutters shrink.
4. Touch and pen: hit targets grow to 36 px under `(pointer: coarse)`.

## 7. Optional layers

### 7.1 Empty-state background

Off the reading column, behind the greeting only. Monochrome: dots in the ink (or the accent) at low alpha. A clear zone surrounds the greeting and the composer.

| Variant | What it is |
|---|---|
| **Field** (default) | an ordered-dither field over slowly drifting noise, with a soft light that follows the pointer |
| **Matrix** | a regular grid of round dots whose brightness breathes and reacts to the pointer |
| **Picture** | a picture — a bundled one or the person's own — rendered as stippled dots |
| **Still** | a static grain, no script; also the fallback for reduced motion and battery |
| **None** | nothing |

Controls in Appearance: variant, intensity (10 – 100), dot size (3 / 4 / 5 px), color (ink or accent). Rendering rules: one pixel per dot cell, upscaled crisp; drawn in a worker at 24 fps at most; stopped when the window is hidden or unfocused, when the thread is not empty, and when anything covers the center; static on battery; never under a blurred surface; released entirely after the first message.

### 7.2 Window material

Appearance → Window: **Solid** (default) or **Translucent** (the system's Mica material). In Translucent only the window layer (`--bg-window`: title bar, sidebar, the gap) lets the material through, tinted at 72 % (dark) / 65 % (light). The content card and every text-heavy surface stay at 96 % or more. When the system turns transparency off, or the window is inactive, the same tokens resolve to their solid values and the app still looks intended.

The window's material and **Glass** (§2.6, the row under it) are two settings that combine: one is what the window is made of, the other what floats inside it. Glass replaced the earlier "Translucent menus" switch.

## 8. Words

- Short, plain, sentence case. A label names the thing; a button names the action with a verb.
- The words a CLI uses for its models, effort levels and permission modes are its own: never translated, renamed across tools or merged. An id it reports (`xhigh`, `workspace-write`) is drawn as that tool's words by one module, `src/shared/wording.ts`.
- Numbers carry their unit, a space apart, and are tabular: `+40 −12`, `1 min 12 s`, `62 %`, `resets 3:45 pm`.
- Errors: what failed, why, what to do. No apologies, no exclamation marks.
- Every string exists in English and Spanish. Spanish is neutral Latin American, with infinitives and impersonal forms in place of a pronoun.
- The full rules, each tool's vocabulary and the Spanish glossary are in `docs/words.md`; a test (`src/shared/words-guard.test.ts`) keeps every strings table to them.
