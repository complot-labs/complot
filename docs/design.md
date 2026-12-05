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

The Agents section uses the same chrome and tokens, but its content is livelier: agents have a face, a color and bubbles on both sides.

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

The contrast knob (Appearance → Contrast, −2 … +2, default 0) scales `--text-3`, `--text-2`, `--line` only: each step is ×1.12. A floor inside each mix keeps `--text-2` at 7:1 and `--text-3` at 4.5:1 at step −2 too. The ratios of every ink on every surface (the four layers, a hovered and a selected row on each), both modes, every accent and every step are held by `src/shared/token-contrast.test.ts`; `node scripts/contrast-table.ts` prints them. State colors and the accent as text read at 4.5:1 or better, on the layers and on their own soft chip.

State colors. Each has a solid (text, icons, dots) and a soft (14 % over the base, for chips and row tints):

| Token | Meaning | Dark | Light |
|---|---|---|---|
| `--ok` | added, passed, done | `#46b96e` | `#19713d` |
| `--bad` | removed, failed, destructive | `#ee6d67` | `#b72c27` |
| `--warn` | needs you, limit close | `#e3a33e` | `#8e560b` |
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
- **Radius:** `--r-xs` 4 (keycaps, inline code) · `--r-sm` 6 (chips, small controls) · `--r-md` 8 (rows, buttons, inputs, menu items) · `--r-lg` 10 (cards, code blocks) · `--r-xl` 12 (menus, popovers, the content card) · `--r-2xl` 16 (dialogs, user messages) · `--r-3xl` 20 (the composer) · `--r-full` (pills, avatars).
- **Nesting:** inner radius = outer radius − padding (a menu of radius 12 with padding 4 has items of radius 8).
- **Corner smoothing:** surfaces of radius ≥ 12 and avatars use `corner-shape: squircle`.
  A smoothed corner reads tighter than an arc of the same radius, so smoothed surfaces use `--r-xl-smooth`, `--r-2xl-smooth` and `--r-3xl-smooth` (the radius × 1.6 where the engine supports the shape, × 1 where it does not): the corner then matches the arc it replaces. Utilities: `smooth-xl`, `smooth-2xl`, `smooth-3xl`.
- **Control heights:** 24 (dense chips), 28 (toolbars, composer controls), 32 (default buttons and inputs), 36 (primary action in dialogs).
- **Rows:** 28 (sidebar thread), 30 (menu item), 44 min (settings row), 52 (agent in the roster).
- **Icons:** 16 px slot, stroke 1.5, 14 px in dense chips, 20 px only in empty states. Hit targets never below 24 × 24.
- **Hairlines:** 1 device pixel (`--hair`: 1px at 100 %, 0.5px at 200 %).
- **Reading column:** max 736 px, centered, gutters 24 px (16 px when the column is narrower than 560 px).

### 2.4 Elevation

There are three layers and no more: window, surface, raised. A layer paints once; children separate with a hairline, never with another fill.

| Token | Dark | Light |
|---|---|---|
| `--shadow-pop` (menus, popovers, toasts) | `0 0 0 var(--hair) var(--line), 0 10px 28px -10px rgb(0 0 0 / .55), 0 3px 8px -3px rgb(0 0 0 / .4)` | `0 0 0 var(--hair) var(--line), 0 10px 28px -10px rgb(0 0 0 / .16), 0 3px 8px -3px rgb(0 0 0 / .08)` |
| `--shadow-dialog` | `0 0 0 var(--hair) var(--line), 0 28px 72px -20px rgb(0 0 0 / .65)` | `0 0 0 var(--hair) var(--line), 0 28px 72px -20px rgb(0 0 0 / .22)` |
| `--shadow-composer` | `0 8px 24px -12px rgb(0 0 0 / .35)` | `0 6px 20px -10px rgb(0 0 0 / .10)` |

Buttons are flat. Shadows never animate.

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
| `--spring-soft` | CSS `linear()` curve, stiffness 195, damping 23.7, 578 ms | composer height, avatar pose changes |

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
| Toast | rises 16 px + fade 300 ms; leaves in 200 ms; 4 s; errors stay; at most 3 |
| Copy confirmation | the glyph swaps to a check for 1.5 s. No toast |
| Skeleton | shown only after 200 ms, kept at least 400 ms, static |
| Window geometry | never animated |

Loops (spinners, shimmers, pulses, avatar idles) are sampled with `steps()` at 8 – 30 fps, pause when not visible or the window is hidden or blurred, and never run under a blurred surface. At most one shimmer is on screen. Reduced motion removes movement and scaling, keeps short fades, and freezes loops on their rest frame.

How the rules above are carried out:

- **Keyboard or pointer.** The root element carries `data-input="key|pointer"` (the last kind of input). Under `key` the movement tokens resolve to zero: surfaces appear at once and leave with the 80 ms fade; the section switch, the sidebar and the panels change without travel.
- **Reduced motion** (system, or forced on or off in Appearance) sets movement and scale to zero and the slide durations to 0; opacity fades stay, and loops rest on their first frame.
- **Sidebar and side panel.** The surface travels with `transform` while the content card's edge follows as a clip, not as a width: collapsing commits the layout at the start and uncovers it, expanding commits it at the end. Nothing reflows during the 200 ms.
- **Section switch.** Both sections stay mounted; the hidden one carries `hidden` and does not render. By keyboard, or while the window is hidden, the switch is instant.
- **Timers that belong to motion** (toast life, copy confirmation, the skeleton rule, tooltip delay) live in `src/renderer/styles/motion.ts`; durations in CSS are tokens. Nothing else writes a time by hand: `pnpm lint` runs a guard that fails on a color literal, a hand-written radius or a raw duration outside `src/renderer/styles/` (`design-guard: allow <reason>` on the line excuses one).

## 3. Iconography and marks

- One icon set: Lucide, through a single `<Icon name size />` component. Stroke 1.5 at every size. Icons take `--text-2` at rest and `--text` on hover or when active. Asymmetric glyphs (send, play, chevrons) are nudged to their optical center in the component's nudge table.
  The line is one pixel: stroke 1.5 on the 24-unit grid at 16 px. Below 16 px the stroke is raised in proportion so the line does not thin into a blur (12 px draws stroke 2); above 16 px it stays 1.5.
- Provider and model marks identify the tool a person picked. They are unmodified in shape, monochrome (`currentColor`) inside rows and menus, in their own color only where the provider is the subject (its account card, the model picker's header). They are never animated and never decorative. 14 px inside a 16 px slot.
  The marks are `<ProviderMark id size />` (claude, codex, grok, opencode, antigravity, github; any other id draws a generic terminal glyph). A mark takes the neutral text ink only, never the accent or a state color. Two source files carry their own clear space, so their view is fitted to the ink and every mark reads at the same size. Sources and terms: `docs/assets.md`.
- The app's own mark is a dot-matrix glyph. Dots are the product's motif: the empty-state background, the agent faces and the working indicator all speak the same language.

## 4. The window

- Frameless content with the native caption buttons kept (minimize, maximize with the snap flyout, close). The title bar is 40 px and is a drag region except for its controls.
- Title bar, left to right: sidebar toggle · section switch **Code | Agents** (a two-segment pill, 28 px, sliding thumb in `--fill-2`) · quiet breadcrumb (project / thread, or the agent's name) centered in the remaining space · right-aligned tools for the active section · the caption buttons.
- The sidebar and title bar paint `--bg-window`. The main area is the **content card**: `--bg-surface`, radius 12, a hairline, with a 6 px gap to the right and bottom window edges (and to the left when the sidebar is collapsed).
- Sidebar: 264 px by default, resizable 208 – 420, collapsible. Below a 720 px window it becomes an overlay sheet.
  The width is kept (`workspace.sidebarWidth`); a double-click on the edge resets it, and dragging it well past the minimum collapses it. As a sheet it floats one gap from the window edges on the raised layer, over a scrim; Escape or a click outside closes it.
- **Settings** has one home: the foot of the sidebar, as a full row, or as a glyph beside whatever a section puts in the foot (the usage ring and the account). When the sidebar is collapsed or is a sheet, the same glyph moves to the right of the title bar, so Settings is always one click away and never shown twice.
- The title bar starts 10 px from the window edge so the sidebar toggle's glyph sits on the same vertical line as the icons of the rows below it.
- Side panel (right): lives inside the content card, separated by one hairline. Default 44 % of the card, min 340 px. When the card is narrower than 900 px the panel overlays the thread as a sheet.
  One open state and one width for every panel (`workspace.panelOpen`, `workspace.panelWidth`; 0 means the 44 % share), so the panel stays where the person left it across threads and sections. It never squeezes the thread under 360 px. As a sheet it takes 60 % of the card.
  In Code each thread remembers its own: a thread comes back with its panel open or closed and as wide as it was left there (§5.11); a thread seen for the first time takes the panel as it is.
- Shortcuts: toggle sidebar Ctrl+B · Code Ctrl+1 · Agents Ctrl+2 · toggle side panel Ctrl+Alt+B · settings Ctrl+, · command palette Ctrl+K. All rebindable through the registry; keycaps show the person's binding.
- A section fills the shell through `shell.registerSection({ id, sidebar, sidebarFoot, main, breadcrumb, titleTools })` (`src/renderer/features/shell`).
- Minimum window 420 × 520.

## 5. Components

Every component exists once in `src/renderer/ui/`, is documented in the gallery (`/#/dev/gallery` in development), and supports: both themes, every accent, focus-visible, disabled, the three densities of width, and reduced motion.

Behavior and accessibility come from Base UI; the look is ours. A component's styles are `ui-*` classes in `src/renderer/styles/ui/` (one stylesheet per group), driven by `data-*` attributes for variant, size and state; screens are laid out with the token utilities (`gap-8`, `text-ink-3`, `bg-surface`, `hairline`, `smooth-xl`). A screen never restyles a primitive from outside: if a variant is missing, it is added to the primitive.

### 5.1 Controls

- **Button.** Variants: `primary` (accent fill; one per view), `quiet` (no fill at rest, `--fill-1` on hover — the default for almost everything), `outline` (hairline; secondary action in dialogs), `danger` (quiet with `--bad` text; fills only in a confirm dialog). Sizes 24 / 28 / 32 / 36. A label is a name, so it reads in `--text`; icon-only buttons are square with a tooltip and take `--text-2` at rest.
- **Chevron control.** A word (or a mark plus a word) followed by a 12 px chevron, no box, `--text` (a detail beside it, such as the effort, in `--text-2`), opens a menu. This is the control for model, effort, mode, branch, workspace.
- **Split button.** A primary action with a divider and a chevron segment. Used for the git action only.
- **Switch** 30 × 18, thumb 14. **Checkbox** 16, radius 4. **Radio** 16.
- **Segmented control.** 2 – 4 options, 28 px, sliding thumb.
- **Input / textarea.** 32 px, `--bg-inset`, hairline; focus = `--line-strong` border plus the focus ring. Placeholder `--text-3`.
- **Slider** with a value readout. **Stepper** for small integers.
- **Keycap.** 18 px high, radius 4, `--fill-2`, micro type. Shortcuts are shown in tooltips and menus as keycaps.
- **Badge / chip.** 20 px, radius 6, micro type. Neutral, or a state color in its soft form.
- **Focus ring.** 2 px, offset 2 px, `--focus`; `:focus-visible` only; never clipped.
- **Details decided while building the kit.** A quiet button shows a fill only while its menu is open or it is pressed-on (`aria-pressed`), never merely because something it controls is expanded. A loading button keeps its look and width and swaps its label for the spinner. An unchecked checkbox or radio is outlined in `--text-3` so it reads as a control on every layer. Segments of a segmented control are equal in width and the thumb only translates. Dialog actions are 36 px. A select is a menu: a word in an inset well (or a chevron control) that opens the list at the width of its trigger, with a filter row above ten options; a combobox selects its text on focus so typing replaces the choice. A chip is 24 px when it can be removed or toggled.
- **Spinner.** Twelve steps, ten a second, for generic loading only. **Progress ring** 14 px with the percent in its tooltip. **Meter**: a 4 px bar with a tick at the even pace.

### 5.2 Floating surfaces

- **Menu.** `--bg-raised`, radius 12, padding 4, `--shadow-pop`, min width 180. Items 30 px, radius 8: a 16 px icon, one short label, an optional trailing slot only when it changes the click (a check for the current value, a keycap, a chevron for a submenu). Separators are hairlines with 4 px margin. Group labels are allowed only when a menu has more than seven items. No descriptions, no second lines, no footers. Type-to-filter appears as a search row when a menu has more than ten items.
- **Popover.** Same surface. For pickers and small forms. Max 360 px wide.
- **Tooltip.** `--bg-raised`, radius 6, meta type, max 280 px, the shortcut as a keycap at the end. This is where explanations live.
- **Dialog.** `--bg-raised`, radius 16, `--shadow-dialog`, overlay black 50 % (light: 28 %). Title, optional one-line body, actions bottom-right: quiet Cancel, then the primary. Destructive dialogs name exactly what will be lost.
- **Toast.** Bottom-right of the content card, 320 px, one line plus an optional action word.
- **Command palette.** Centered at 20 % from the top, 560 px, radius 16; one input row, grouped results, keycaps on the right.
  The palette has no scrim and opens at once: it is a tool, not an interruption. It matches the start of the title, then the start of a word, then inside a word, then the first letters of several words ("tsp" finds "Toggle side panel"); keywords count half. Features add commands with `commandPalette.register(…)`.
- **Details decided while building the kit.** A menu is never narrower than its trigger. A filter row hides separators and group labels while it has text. A destructive confirm puts the focus on Cancel. Toasts: the newest is lowest; the clock stops under the pointer, while focus is inside, and while the window is in the background; a toast with an action word has only that button, an error carries a close glyph and stays, a plain one shows the glyph on hover.
- Raised surfaces use `backdrop-filter` blur only when "Translucent menus" is on (default on, blur 16 px, tint 82 %); nothing animates beneath them.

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
- **Working indicator.** A dot-matrix glyph that cycles at 10 fps, then the CLI's own activity text, then elapsed seconds in tabular figures. One per thread.
- **Turn footer.** One meta line: duration · model · changed files with `+` / `−` counts (opens the changes of that turn). Copy and fork appear on hover.
- **Request cards** (approval, question, plan). Inline at the point they occur, radius 12, hairline, no fill. A 16 px glyph in `--warn`, a title in the CLI's own verb, a mono preview in a well, and the CLI's own choices as buttons (the safe choice is primary). Enter takes the primary, Esc declines. The same request is mirrored in the status line above the composer and in the sidebar.
- **Errors.** Inline, one line in `--bad`: what failed, why, and the one action that fixes it.
- **Status line.** Sits just above the composer, meta type: state (Working / Waiting for you / Queued 2) · elapsed · and at the right a single action word (**Stop**). Hidden when idle.
- **Scroll.** Pinned to the bottom while streaming unless the person scrolled up; then a "Jump to latest" pill appears. Text selection survives streaming.

As built (`src/renderer/features/thread`, gallery at `#/dev/thread`):

- The user message's time, copy and edit sit beside the bubble, level with its last line, not beneath it: nothing is reserved under the message, so it stays 16 px from its answer and nothing shifts on hover. Below 560 px the time is dropped.
- A command's own line stays at the top of its well; only the output scrolls, from the bottom, and "N earlier lines · Show all output" is where those lines would be. A command that was only asked about, or was denied, shows no output and no duration.
- A call cut short by Stop reads "stopped" in the quiet color. `--bad` is for what failed by itself.
- Notices that arrive together fold into one line ("3 notices") that opens; one the person must act on never folds. Compaction is a centered rule, not a line.
- A request offers a free-text note only when the tool has a "deny" to carry it. A choice that allows more than this once says what it allows, in mono, after its label. Once settled, a request is one work row: "Allowed · Run npm test?", and a question shows its answer.
- "Jump to latest" is a solid surface with a hairline and the smallest shadow. No blur and no wide shadow may appear over the thread while it scrolls: on the target machine they cost the first 70–160 ms of a scroll.
- Inside the thread, a wheel over a code block, a table or a well moves the thread once that box has nowhere left to go. The app-wide rule that regions keep their scroll does not apply here.
- Hover rules in the thread name what they hide by class (`.ui-btn`), never a bare `:not(…)`: the bare form restyles the whole hovered row, and rows pass under a resting pointer all the time.

### 5.5 The composer

- A card: `--fill-1` over the surface, hairline, radius 20, `--shadow-composer`, max width = the reading column.
- Row one: the editor. Prose type, placeholder "Ask anything", grows to 40 % of the viewport, then scrolls.
- Row two (28 px controls): left — `+` (attach, mention, commands), the **model** chevron control (provider mark · the model's exact name · the effort in `--text-2`), the **mode** chevron control (the CLI's own name for the permission mode; only a value that stops asking is drawn in `--warn`). Right — the context ring (14 px, fills as the context window fills), the microphone, and Send: a 28 px accent circle with an up arrow, which becomes Stop (a square) while a turn runs and the editor is empty.
- Container width ≥ 560: labels as above. 420 – 560: the model control keeps its mark and name without the effort, the mode becomes its glyph. < 420: marks and glyphs only.
- Below the card, only in a thread that has not started: the **context strip** in meta type — project · workspace (the checkout, or a new worktree) · base branch — three chevron controls. It names what the first send will use.
- Drafts persist per thread. Pasted or dropped files become chips. `@` mentions files, `/` opens commands, `Up` in an empty editor recalls the last message.
- While a turn runs, sending queues the message; the queue is visible in the status line and each queued message can be edited or removed.

### 5.6 The empty thread

The greeting ("What are we building?") in hero type, the composer centered at 38 % of the height, and up to three quiet suggestions drawn from the project (the last branch, failing checks, an open review). The optional background (§7) lives here and nowhere else. On the first send the composer travels to its docked position (240 ms) and the background dissolves.

### 5.7 Thread header

44 px inside the content card, no line until the thread scrolls. Left: the title (double-click to rename) and, quiet, the branch. Right: the changes chip (`+40 −12`, opens the Changes panel), the **git action** split button, the side-panel toggle. Narrow: the git action keeps its label, the rest collapses into one overflow menu.

### 5.8 Sidebar (Code)

Top: **New thread** and **Search** rows. Then the attention groups, shown only when non-empty: **Needs you**, **Working**. Then projects: a folder row (collapsible; on hover a `+` and an overflow), with its threads beneath. A thread row has a 12 px state glyph (working: the indicator; needs you: a `--warn` dot; unread: an accent dot; has a pull request: its state glyph; otherwise nothing), the title, and a trailing slot (time, or `+` / `−` counts when it has changes). Finished threads leave the list when archived; "Archived" is a filter. Bottom: the usage ring with the account, and Settings.

### 5.9 Settings

A dialog: `min(960px, 100vw − 48px)` × `min(680px, 100vh − 48px)`. Left navigation 248 px (a 56 px icon rail under 820 px) with the search field on top and, under it, 32 px items of an icon and a semibold name, the chosen one on `--fill-2`; the page on the right with a 640 px content column. The page opens with its title in hero type. Rows: a semibold name left, control right, min 44 px, and at most one line in `--text-2` under the name; cards of radius 10 group rows with hairlines between them; a subsection label in meta type, medium, `--text-2`, above each card, and 32 px of air between groups. A reset glyph appears beside a label only when the value differs from its default. Only rows that grant power or cannot be undone carry a helper line; everything else explains itself in a tooltip. Search replaces the navigation with grouped results; Enter jumps to the row, focuses its control and pulses it twice. Everything applies immediately.

### 5.10 Agents

- **Roster row.** 52 px: a 32 px face, the name (ui type, 500) with the role in `--text-2`, a second line with the last message in meta type, and a trailing slot: the time, an unread dot, or — when the agent waits for the person — a verb chip in `--warn` soft: Answer, Review, Take over.
- **Faces.** Each agent has a generated dot-matrix face: a symmetric pattern of round dots on a 7 × 7 grid (5 × 5 under 24 px, 9 × 9 above 72 px) in the agent's color on a tinted disc. The face is the status light. Idle: a slow breath every few seconds. Working: a wave travels through the dots. Waiting for you: the dots gather and blink. Done: a brief bloom, then rest. Failed: the pattern dims and drops one dot. Asleep: one row of dots, dim. Poses change with `--spring-soft`; loops are sampled at 12 fps and stop when not visible.
- **Conversation.** Bubbles on both sides, radius 18, padding 8 × 12, max `min(78 %, 640px)`. The agent's bubbles use `--fill-1`; the person's bubbles are tinted with the agent's color (22 % over the surface). Runs of messages from the same author within five minutes share one face and one time. Work collapses into a "3 steps" row above the answer exactly as in Code.
- **Header.** The face, name, role; the model chevron control; toggles for the agent's computer and its details.
- **The agent's computer.** Three levels: a lit indicator on the face and header while the browser is in use; a live preview in the side panel with the agent's cursor and the current action; and **Take over**, which hands the real page to the person until they press **Hand back**.
- **Composer.** A pill at rest: `+` · "Message {name}" · microphone · Send. It grows into the card of §5.5 when the text wraps.
- **Tokens.** `--agent-<name>` are the ten colors an agent can wear (slate, red, orange, amber, green, teal, blue, indigo, violet, pink); the light theme mixes each toward the ink (`--agent-ink`) so it holds on a light surface. `--r-bubble` is the bubble radius, 18. An agent's room carries a breath of its color from the top (9 %, fading out over 240 px): light on the card, never a second surface.

### 5.11 Side panel (Code)

- **Tabs.** The panel's head (44 px) is a tab strip: glyph + label per tab, the front one on `--fill-2`. Under 560 px of panel only the front tab keeps its label; the others are glyphs with their name in the tooltip. A tab shows one small dot at its end: `--busy` while it works, ink for unsaved edits, `--bad` when its last command failed; the dot gives way to the close glyph under the pointer. `+` at the end of the strip adds a tab; the strip scrolls sideways (the wheel too) when it overflows, and the front tab is always in view.
  Press shows a tab, drag reorders (live, no ghost), the middle button or the close glyph closes; with the keys: arrows move along, Ctrl+Shift+arrows reorder, Delete closes, Enter or Space asks the tab to start. Ctrl+PageDown / Ctrl+PageUp step through the tabs from anywhere, Ctrl+Alt+W closes the front one; Files Ctrl+Shift+E, Terminal Ctrl+J, Browser Ctrl+Shift+B.
- **What a thread remembers.** Its tabs and their order, the one in front, what each tab holds (the file and line, the terminal's sessions and split, the page's address and device width), and the panel's open state and width. Files, Terminal and Browser open by themselves in a new thread; one the person closes stays closed there.
- **Nothing starts by itself.** A tab that costs something (a shell, a page) starts when the person asks for it — a press on the tab, `+`, a link that opens it — never because a thread came back on screen. Until then it shows one quiet line and one action (Start terminal, Load page). Only the front tab is drawn; a hidden tab keeps its shell running and puts its page to sleep.
- **Inside a tab.** One 36 px tool row under the head: a quiet title (the path, the folder, the address field), then glyph controls of 28 px with tooltips and keycaps, a hairline under it. Find is a second row of the same height that pushes the content down. Nothing in a tab paints a second surface: the tree, the file and the page sit on the card; the terminal sits in its well.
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

## 8. Words

- Short, plain, sentence case. A label names the thing; a button names the action with a verb.
- The words a CLI uses for its models, effort levels and permission modes are its own: never translated, renamed across tools or merged. An id it reports (`xhigh`, `workspace-write`) is drawn as that tool's words by one module, `src/shared/wording.ts`.
- Numbers carry their unit, a space apart, and are tabular: `+40 −12`, `1 min 12 s`, `62 %`, `resets 3:45 pm`.
- Errors: what failed, why, what to do. No apologies, no exclamation marks.
- Every string exists in English and Spanish. Spanish is neutral Latin American, with infinitives and impersonal forms in place of a pronoun.
- The full rules, each tool's vocabulary and the Spanish glossary are in `docs/words.md`; a test (`src/shared/words-guard.test.ts`) keeps every strings table to them.
