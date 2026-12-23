# CLAUDE.md

Guidance for any agent working in this repository. These rules are the only project rules that apply here.

## What Complot is

A desktop app, Windows first, for getting real work out of AI agents with your own subscriptions. It has two sections, switched from the title bar. Switching changes the whole workspace.

- **Code** — chat-first threads over your project folders. Each thread drives a coding CLI you already have installed and signed in to. The app's job is to take an idea to a merged pull request in as few clicks as possible: worktrees, branches, review, commit, push and pull request all happen in the interface. A side panel holds changes, files, a terminal and a browser.
- **Agents** — persistent, named agents you talk to. They keep their own workspace and memory, can use a browser on their own, run on the model you choose, and can work on a schedule.

It is a graphical app, and Code has two views of the same projects: **Chat**, the threads, and **Terminals**, the coding CLIs themselves in real terminals, arranged on the screen. A terminal is also a tab of the side panel.

## Priorities, in order

1. **How it looks and feels.** Minimal, calm, high contrast, every detail finished.
2. **Everything works.** A feature that is visible must be real and useful. No mock data, no dead controls.
3. **Performance.** RAM and CPU are measured, not assumed.

## Hard rules

1. **Written from scratch.** No code, text or assets are taken from any other project.
2. **The repository speaks of Complot.** Another product is named only where the app works with it (a coding CLI, a model provider, GitHub, a connected service, the operating system) or where its license asks for it. No comparisons.
3. **English** for code, comments, identifiers and source strings. The interface ships in English and Spanish, switchable at runtime. Every user-facing string goes through the i18n layer.
4. **Build and test on Windows natively.** Never inside WSL.
5. **Never normalize a CLI's vocabulary.** Each CLI's own names for models, effort levels and permission modes are shown exactly as that CLI reports them. Flattening them would hand someone full access when they asked for the careful mode. Capabilities are verified per CLI and per version at runtime, never assumed.
6. **A control that does not apply does not exist.** Do not render it disabled and do not fake a value. If it is missing for a reason the person should know, say the reason.
7. **Secrets never enter the repository or the logs.** Tokens live in the OS-protected store.
8. **Agents keep running when the window closes.** Close hides to the tray. Only Quit ends work, and it asks first when something is running.

## Design rules

- **Tokens only.** Every color, radius, space, type size, duration and easing comes from a token. No hardcoded values in components.
- **The content leads.** Assistant output is plain text with no container. Secondary information is small, muted and on one line; it expands only when asked.
- **Controls are text or a glyph with a chevron.** No boxed buttons inside the composer, no labels that repeat the icon.
- **Boxes are direct.** A menu, popover or dialog row is one icon plus one short label. No descriptions, no second lines, no footers. An explanation, when needed, is a hover tooltip.
- **Color means something.** Chrome is neutral. Color appears only for state (changes, warnings, errors) and for one accent.
- **Glyphs are optically centered.** Check every icon inside a box.
- **Surfaces cut, content animates.** Never fade a surface in a way that shows what is behind it. Never animate layout properties.
- **Every surface works at any width.** Use container queries. Controls degrade from label, to glyph, to an overflow menu.
- **The container paints, the children do not.** One layer of surface per region; children separate with a hairline.

## Architecture in one paragraph

Three kinds of process. The **main** process is thin: windows, tray, lifecycle, native dialogs, OS integration. The **host** is a utility process that owns everything that must outlive the window: agent sessions, terminals, git, storage, schedules. The **renderer** is interface only. The renderer talks to the host through one typed RPC contract defined in `src/shared`. Business logic never lives in the renderer or in main. See `docs/architecture.md`.

## Working here

- Each feature owns its folders. Shared registries are append-only: add your line, do not reorder or reformat the others.
- Before saying something is done: typecheck, lint, unit tests and the real-app smoke test pass, and you looked at the result in the running app.
- Conventional Commits (`feat:`, `fix:`, `refactor:`, with a scope). Commit small. Never use `--no-verify`. Never push unless asked to.
