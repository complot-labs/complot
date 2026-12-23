# Architecture

## Processes

| Process | Entry | Owns |
|---|---|---|
| **main** | `src/main/index.ts` | Windows, tray, lifecycle, native dialogs, OS integration. Thin: no business logic. |
| **host** | `src/host/index.ts` (an Electron `utilityProcess`, service name `Complot Host`) | Everything that must outlive the window: storage (SQLite), and later sessions, terminals, git, schedules. |
| **renderer** | `src/renderer/main.tsx` (sandboxed, `app://complot/`) | Interface only. |
| preload | `src/preload/index.ts` | The minimal bridge (`window.complot`, typed in `src/shared/bridge.ts`). |

- Main starts the host with the app and restarts it with backoff (250 ms … 30 s; reset after 60 s alive; `src/main/restarts.ts`). After six such restarts in a row it stops trying and the window says so, with another try. A page that stops three times in a minute is no longer read again by itself either (`crash-count.ts`). The quit flow asks the host for its **busy count** (`system.busy`) and confirms when it is above zero.
- Main brokers one `MessagePort` per peer: one for itself and one per window (`host:request-port` → `host:port`). RPC traffic then flows renderer ↔ host directly, never through main. Main ↔ renderer IPC is only for window concerns (`src/shared/bridge.ts`).
- When the host dies, main tells each window (`host:down`) and sends a new port once it is back; the renderer's client re-subscribes and flushes queued calls without a reload. `<html data-host>` reflects the state.
- **The launch** (`src/main/launch.ts` writes its milestones as one `launch` line in `main.log`, the page's own under `page`). The window is shown with its first picture whole. Until it is, the browser engine would run its page at the lowest priority of the system, as it does any page of a hidden window: main holds the page, the host and itself a step above the ordinary until then (`launch-priority.ts`), and lets go as it shows. Meanwhile nothing starts that the picture does not need: main reads the page's files ahead while Electron starts (`start-files.ts`), the parts fetched apart are read once the window rests (`lib/parts.ts`), and in the host everything that starts a program, reads a repository or clears leftovers goes through `ctx.afterLaunch()` (`src/host/kernel/launch.ts`), which main opens with `launched` as the window shows. Until each tool has been looked at in this run, what it said last is used (`sessions/cache/providers.json`), and the composer shows the controls it gave last (`lib/kept-controls.ts`).
- **What waited for the person when the app closed still waits when it opens**, after a quit or a crash. A tool's request ends with its process, so the engine keeps it as `lapsed`, never as `pending`, with its thread (`Thread.lapsed`, `src/host/sessions/engine/lapsed.ts`); `sessions.answer` finds only the requests of a turn that runs, and `sessions.settleLapsed` takes no choice: a plain question's answer is the next message, anything else is only asked again, or let go. A page an agent asked the person to take over is kept with its tab (`browser_kept_asks`) and, handed back, is the agent's next message. An agent's own asks (`agents_questions`) keep themselves. No turn starts by it: messages of other agents, routines and the pull request watch wait behind it, and a task of the chief's is held until the person acts. Who shows or counts what needs the person asks `waitsForPerson(thread)`, never `thread.state` alone; `AgentStatus.lapsed` and `BrowserTab.request.lapsed` say it for agents.
- Close (X) hides to the tray; only Quit (tray) ends the app. `<html data-window="hidden|visible">` and `onWindowVisibility()` tell features to pause.
- Data folder: `COMPLOT_DATA_DIR` when set, else `%APPDATA%\ComplotDesktop` (packaged). An unpackaged start with no folder of its own is refused before a window, the host or the database exist (`src/main/data-dir.ts`); `COMPLOT_DEV_DEFAULT_DATA=1` asks for the shared `%APPDATA%\ComplotDesktop-dev` on purpose. Every test and script passes its own folder under `.tmp`. Inside: `complot.db` (WAL), `copies/` (its last three copies), `set-aside/` (a database that could not be opened, after a restore), `logs/{main,host}.log` (JSON lines, rotated, redacted), `window-state.json`, `session/` (Chromium).
- `src/node/` is code shared by main and host only; `src/shared/` must run anywhere (no Node or DOM APIs).

## The RPC contract

`src/shared/contract.ts` maps domain names to contracts. Each domain declares methods (`params`/`result`) and events in `src/shared/<domain>.ts`:

```ts
export interface NotesDomain {
  methods: {
    list: { params: undefined; result: Note[] };
    add: { params: { text: string }; result: Note };
  };
  events: { changed: { id: string } };
}
```

- Renderer (`src/renderer/lib/host.ts`): `await host.call('notes.add', { text })` and `const off = host.on('notes.changed', (e) => …)`. Fully typed; no `any`.
- The server says `ready` on each connection once it can answer (the host: once every domain is set up); the client is `connected` from then, and holds calls made while the host is still starting, so their limit counts from then. Calls time out (15 s default, `{ timeoutMs }` per call) with `RpcError` code `timeout`; a dropped connection gives `disconnected`; handler failures arrive as `{ code, message, data? }`. Throw `new RpcError('notes.not_found', '…')` from a handler for a domain error. Core codes: `timeout`, `disconnected`, `unknown_method`, `invalid_params`, `internal`.
- Payloads must be JSON-safe (no `Date`, `Map`, class instances). The machinery in `src/shared/rpc/` only sees a `Transport`, so the same contract can run over a WebSocket later.
- Handlers receive untrusted input: validate params at the boundary (the types are compile-time only).

## Host domains and services

A domain is `src/host/<domain>/index.ts`:

```ts
export default defineDomain('notes', {
  migrations: notesMigrations,
  setup(ctx) {
    ctx.provide('notes', notesApi);            // optional: offer an in-process API
    const sessions = ctx.service('sessions');  // lazy handle; use it in handlers
    return {
      list: () => …,
      add: ({ text }) => { …; ctx.emit('changed', { id }); return note; },
    };
  },
});
```

`ctx` gives `db`, `log`, `settings` (the store), `busy.hold(label)` (returns release; feeds the quit prompt), `emit`, `onShutdown`, `afterLaunch`, `provide`, `service`, `dataDir`. Services are typed in `src/host/services.ts` (`HostServices`); `ctx.service(name)` may be taken during setup and used later; using it throws a clear error if no domain provided it. Domains own their tables, named `<domain>_<thing>`.

## The database, its copies and the way back

- `src/host/storage/copies.ts`: a copy before the first migration of a new version (once per version, awaited) and one a day when nothing is working (`daily.ts`; six hours late at most). Made by SQLite itself (`VACUUM INTO`) in a thread of its own and checked (`snapshot.ts`); a damaged database never becomes a copy. The last three are kept. None is made when less than 1 GB would be left on the disk.
- A database that cannot be opened or migrated ends the start, not the host: it stays with no connection to it, sends main a `storage-fault`, and the window shows `features/storage/StorageFaultScreen.tsx` in place of the app (restore a copy, try again, open the folder). The choice comes back as `storage-act`; after it the host leaves with `HOST_START_AGAIN` and a new one starts clean.
- A restore (`restore.ts`) checks the copy, writes it beside the database, moves the failed one with its log to `set-aside/`, and only then takes its place. Nothing is deleted.

## The agents' browsers on disk

Each agent has a browser profile of its own (`session/Partitions/agent-<id>`). The engine keeps every profile's cache of downloads under 100 MB (`disk-cache-size`), and `src/main/browser/cache-trim.ts` clears an agent's caches past 200 MB, some minutes after the start and every six hours, never while one of its pages is awake. It names the cache folders it may clear; cookies, site storage and sign-ins are not among them.

## A thread's folder

- The Code domain owns where a thread works; nothing else removes that folder. A worktree that was removed (its pull request merged, the thread archived, or by hand) leaves the thread `ready` with `folder: null`, and the next message makes it again before the tool starts (`sessions.addBeforeMessage` → `CodeService.beforeMessage` → `GitService.remakeWorktree`): at the path it had, on its own branch while that exists here or on the remote, else on a new one from the project's base. Never the project's own folder unless the person chose it. `ready` also means the worktree's branch is there: on a thread's first message the tool starts as soon as its folder is, and the state is `preparing` until git has made the branch (`isBeingMade` tells the two apart).
- A worktree goes in one step (`cleanupWorktree`): the folder is moved out of the way, which fails as a whole while a process stands in it, and only then git forgets it. The idle tools of the thread are closed first.
- Files of a folder go back to an earlier state in one way, `code.undoTurn` / `code.putBack` → `GitService.restoreSnapshots`: refused while a thread works there, and the folder as it stands is kept as a snapshot before the first file changes (`code_undos`). The tool hears of it with its next message.
- One status read serves everyone (`GitService.status`). A followed folder where only files changed costs that one read per burst: what the next step needs besides it is kept until a commit, a fetch or the settings move it. The window follows folders and has its project fetched (`git.watch`) only while the Code section is on screen.

## Plans of the chief of staff, and work handed to Code

`src/host/goals/` runs a goal in plain code; a model is woken to decide or to do, never to look how it goes. The chief calls `plan` once with its tasks (owner, what each needs, what "done" means); `runner.ts` then starts what can start, several at once (`goals.atOnce`, and no more threads of Code than `work.together`), one task per agent at a time, passes over an agent at its plan's limit or waits for the reset on one timer, tries a failed task once more in another way or with whoever the plan names, and wakes the chief only when a reading lets something start, when a failure holds others back, or at the end (`plan.ts`, `wakeFor`). What the chief does not object to in the turn that read it counts. A task's owner is an agent (a delegation marked `plan`: same conversation, same level, but its end is the plan's) or a project, where it is an ordinary thread of Code in a worktree of its own, started through the Code domain (`CodeTurns.startThread`) and followed by `code-work.ts` until its turn, its queue and the project's checks are over; failed checks go back to it once. `goals` starts after `agents`, `code`, `checks` and `hosting`, and reaches the agents domain only through `AgentsService.plans`.

What an agent may start in Code: the first thread in a project asks the person, for that agent and that project; from then on it does not (`goals_code_projects`, taken back in the agent's details). A thread it starts takes the tool the person chose for it, with its access held at or under the agent's own (`clampControls`), and one the person widened since is no longer the agent's to send on. Commits, pushes and pull requests follow the thread's own rules.

The chief has two tools for all of this, `plan` and `change_plan` (a change to a project's code is a task of a plan, even alone); any other agent the person let work in Code has one, `work_in_code`. Lists of tasks (`work`) and plans set threads to work under one ceiling, `work.together`, and take turns for a free place (`yieldsPlace` in `work/tasks.ts`: to the one with fewer at work, between equals to the plan). A thread that asks the person keeps its place; one whose tool is at its limit or signed out gives it back and stands in line when it can go on (`CodeWorks.goOn`); no list starts anything before the plans have said what they have at work. `goals/places.test.ts` runs both together in every order.

What is left for the person when a plan ends is read in plain code. The chief marks lines of its last word with "→" (`needsIn` in `framing.ts`; a closing question counts when it marked none), and they wait in `agents.attention` as `decide` until the person writes there or settles them. A thread an agent started, once neither it nor a running plan goes on with it, is `handed` (`ThreadWork`), and `shared/work-home.ts` says whether its work still has to go home: the agents' list and Code's board ask the same function, so both count the same threads.

How its plans stand goes behind the chief's next message when it changed (`GoalRunner.noteFor`), so asking "how is it going" costs no look.

## Shared registries (append-only: add your line, never reorder or reformat others)

| Registry | File |
|---|---|
| RPC contract | `src/shared/contract.ts` |
| Host domains | `src/host/domains.ts` (compiler checks it against the contract) |
| Host services | `src/host/services.ts` |
| Settings | `src/shared/settings-registry.ts` |
| Settings dialog pages | `src/renderer/registries/settings-sections.ts` |
| Shortcuts | `src/renderer/registries/shortcuts.ts` |
| Dev pages | `src/renderer/dev/pages.ts` |

## How to

**Start something with the app.** Anything a launch does not need for its first picture goes through `ctx.afterLaunch(task, afterMs)`: it runs that long after the window shows and never once the host is stopping. A timer of its own from `setup()` lands in the middle of a slow launch.

**Add an RPC method.** Add it to the domain's interface in `src/shared/<domain>.ts`, implement it in the object `setup()` returns in `src/host/<domain>/index.ts` (the compiler insists), call it with `host.call('<domain>.<method>', params)`. A new domain also adds one line to `src/shared/contract.ts` and one to `src/host/domains.ts`.

**Add a setting.** Declare it in your domain's settings object (`src/shared/<domain>.ts`, e.g. `export const notesSettings = { sort: choice(['new', 'old'], 'new') }` with `choice`, `flag`, `integer`, `text` from `src/shared/setting.ts`); a new domain adds one line to `src/shared/settings-registry.ts`. Read it with `useSetting('notes.sort')` / `getSetting()` and write it with `setSetting()` in the renderer, `ctx.settings.get()` in the host. Changes are validated by the host, persisted, and broadcast as `settings.changed`. To show it in the dialog, export a `SettingsSection` (rows via `choiceRow()` or a `custom` control) from your feature and add one line to `settings-sections.ts`.

**Add a migration.** Append `{ name, up }` (SQL string or `(db) => void`) to your domain's list (e.g. `src/host/notes/migrations.ts`). Position N is version N+1 per domain; each runs in its own transaction; never edit, reorder or rename a released one (the runner refuses).

**Add or change a tool of the agents.** The person pays for every word of it: each session of each agent sends all of its tools' definitions and its instructions, so `src/host/agents/spend.test.ts` holds both to a budget. Say an argument once, on the first tool that takes it, and name it bare on the others. Limits (`maxLength`, `minimum`…) are never sent, only checked by the hub (`offered` and `checkInput` in `src/host/tools/schema.ts`). A tool keeps its name; an argument that changes shape keeps the old one readable (`unlisted`, `also`), because conversations that go on learned it. What moves (the time, what a team does, a fact learned elsewhere) goes behind the message (`turn-notes.ts`, `addTurnNote`), never in the instructions: a changed word there makes the tool's maker read the whole conversation again.

**Add a feature with strings and shortcuts.** Put the interface in `src/renderer/features/<feature>/`. Strings: `strings.ts` with `defineStrings({ en: {…}, es: {…} })` (Spanish must match English keys and function signatures), read with `const s = useStrings(featureStrings)`. Every user-facing string goes through it; main's own strings live in `src/main/strings.ts`. Shortcuts: `shortcuts.ts` exporting `{ 'feature.action': { binding: 'Ctrl+K', scope: 'global' | 'code' | 'agents', label, run } }`, plus one line in `registries/shortcuts.ts`. Visual values come only from `src/renderer/styles/tokens.css` (see `docs/design.md`).

## Development

| Command | What it does |
|---|---|
| `pnpm dev` | Dev server with hot reload (F12 opens devtools). Needs `COMPLOT_DATA_DIR`, or `COMPLOT_DEV_DEFAULT_DATA=1` for `ComplotDesktop-dev`; refuses to start otherwise |
| `pnpm typecheck` / `pnpm lint` / `pnpm test` | TypeScript (node, preload, web projects), Biome, Vitest |
| `pnpm smoke` | Builds, then drives the real app with Playwright on a temp data folder; prints idle memory per process (also `test-results/memory.json`) |
| `pnpm shot -- --out x.png [--route "/#/dev/gallery"] [--theme dark\|light] [--material none\|mica\|acrylic] [--language en\|es] [--width 1280 --height 800] [--frame] [--no-build] [--keep]` | Builds and screenshots the real app on a temp data folder. `--frame` captures the window from the screen, with native caption buttons and material. |
| `pnpm package` | Release build (`--mode package`: dev pages and the demo tool compiled out) and NSIS installer in `dist/` (unsigned, publishes nothing). Installs per person as `ComplotDesktop.exe` in `%LOCALAPPDATA%\Programs\complot-desktop`, Start menu › Complot › Complot, no desktop shortcut; the window, tray and Settings still say Complot. `dist/installer-identity.txt` lists, at compile time, every folder, shortcut and registry key the installer will use |
| `pnpm package:check [--no-run] [--update] [--keep]` | Never runs the installer. Reads `dist/` (those names against another program's, sizes, the ten largest files, what must not ship, notices, fuses, archive integrity), then starts `dist/win-unpacked` on a temp data folder with no coding tool and walks it: welcome, both sections, a PowerShell, files, a browser tab, the speech engine, About, close to tray, a second start, quit, memory at rest. `COMPLOT_CHECK_MODELS=<a speech-models folder>` lets it transcribe with a model already on disk. `--update` adds a whole update of a copy of the app, with stand-ins of the releases and of the installer |
| `pnpm release <version> [--dry-run]` | Packages, checks and publishes a version, after asking: [releasing.md](releasing.md) |

- Dev pages: `#/dev/<id>`, registered in `src/renderer/dev/pages.ts`, present in every build except the release package.
- Test hooks (ignored by packaged builds): `COMPLOT_TEST_SETTINGS='{"appearance.theme":"light"}'` seeds settings through validation; `COMPLOT_TEST_BUSY=2` starts the host with two busy holds. `COMPLOT_LOG_LEVEL=debug` adds debug lines.
- Secrets never go to the repo, the database or logs. When they arrive, use Electron's async `safeStorage` API (`encryptStringAsync` / `decryptStringAsync`) in main; the sync one is deprecated.

## Many threads at once

The `work` domain (`src/host/work/`, `src/shared/work.ts`) reads what the `code`, `git`, `hosting` and `checks` domains know of every thread together and adds three things of its own:

- **Merging without a pull request** (`merge.ts`). The merge is worked out by git with no folder (`merge-tree`), so a conflict is known before anything moves; the folder that shows the base is written only when none of the files the merge touches has uncommitted changes there, nothing is staged (for a real merge), no merge is half done, no thread works in it, and no file git does not follow stands in the way, ignored ones included (git would write over those in silence). After a merge that git refused at the last moment or could not finish, the folder is put back: the index of the merge's files, and on disk only a file that is missing or holds exactly what the merge writes, so what someone saved in that moment stays. Undoing goes back to the commit before, only while the base stands at the merge and it is on no remote. The merged work is on a branch before the base lets go of it, made again when it went with its archived thread. No branch, worktree or commit is ever deleted, and nothing is pushed.
- **A list of tasks** (`tasks.ts`): at most 20 at once, at most `work.together` (1 – 6, 3 by default) threads at work, those of lists and of agents' plans counted as one (`ThreadPlaces`); the rest wait in `work_tasks`, across restarts. Nothing starts at the plan's limit, while the tool is not ready, or after two failures in a row. Each starts from the base's last commit, without the folder's uncommitted work. A thread started for an issue is remembered (`work_issues`): a pull request made by the app from its branch ends in "Closes #N", unless its text says so already.
- **Finding words** (`find.ts`): no index; the database is asked conversation by conversation, the latest first, and the host goes on in between.

Where many worktrees stand costs two calls of git per repository, asked only while the board is on screen, and for the thread on screen when its commit changes.

## Updates of the app

A release build looks for a newer version of itself in the releases of its repository (`src/main/updates/`). The address is one line of `.env.package`, which only `--mode package` reads; `MAIN_VITE_UPDATE_FEED` in the environment wins over it (another address, or `none`). Every other build has no feed: nothing runs and no update control exists.

- **What a release holds.** `latest.yml` (version, file name, SHA-512, size; `scripts/feed-file.ts`), the installer, and its SHA-256 for people. The app asks for `releases/latest/download/latest.yml` and follows the redirects; the installer is taken from the same place, never from an address the file names.
- **When.** 30 s after the start, then every four hours. An address with nothing there (404: a private repository, or no release) is one line in the log, asked again a day later or at the next start. Until it has answered with a release once, the state is `none` and nothing of updates is on screen (`kept.ts`, `update-feed.json` in the data folder); the day it answers, the controls appear by themselves.
- **What is said.** Up to date, downloading and ready in Settings › About; the download and then **Update** in the title bar. A check the app made by itself and could not finish reading changes nothing on screen; one the person asked for says why. A download that failed or did not match its checksum is said in Settings alone, the file removed.
- **Installing.** Only on the person's press, after the question when something is running: the host stops, the installer starts silent and detached (`--updated /S --force-run`), the app leaves, and the installer opens the new version on the same data.
- **What it rests on.** The installer is not signed: what the app trusts is the https address of the repository, and the checksum published there.

Tests: `updater.test.ts` follows all of it against a stand-in of the releases (`scripts/lib/standin-releases.ts`), redirects included. `pnpm package:check --update` follows it with the installable app itself: it asks for its real address, which Chromium's own switches send to the stand-in, and a small program takes the installer's place, because the real one writes to the person's own app folder and registry. How a version is published: [releasing.md](releasing.md).

## Budget

What the app may cost, read on the development machine (4 cores, shared with other work, so the load of the whole machine is printed next to every reading). Each line names what measures it; a change that moves a reading past its budget says why in its commit.

| What | Budget | Last reading | Read with |
|---|---|---|---|
| Memory at rest, every process of the app (private) | 450 MB, asserted by `pnpm smoke` | 347 – 365 MB private (window 55 – 60, graphics 135 – 152, host 66 – 70, main 73 – 78); the window's script memory 8 – 9 MB. The working set is printed, not asserted: Windows trims it when memory is short, so the same app read 439 – 465 MB on a busy machine and 631 MB on a quiet one | `pnpm smoke`, `node scripts/calm-memory.ts` |
| Memory after a 3,000-item thread, then a shell, a page and the files list in the side panel, all closed | back within 150 MB of rest | 548 – 566 MB, 549 once the window's script memory is collected (private 363; script 13 MB); the page's process is gone | `node scripts/calm-memory.ts` |
| One thread working, nothing arriving | 6 % of one core, 4 pictures a second | 2026-12-06, `13d1fc9`, median of three takes (machine 12 – 38 %): 3.25 % at 4.2 pictures a second (3.06 – 3.36); caret in the composer 4.4 %; three threads 3.7 %, caret in 4.86 % | `node scripts/calm-measure.ts --only working` |
| One agent in the Agents section, its conversation open | none of its own (a working agent is a working thread) | 2026-12-06, median of three: resting 0.4 % at 0.2 pictures a second; working 3.84 % at 3.4 – 3.6. One take of the three read 25 % resting and 27 % working, at 12 and 7 pictures a second with transitions running on roster rows; the other two did not show it | `--only agents` |
| The agent acting on a page (a scroll and a pause, over and over), its computer’s card on screen | 15 % of one core, what the page shown live cost before; no picture of a page while the window is hidden, the cards are off screen or the page is open large | 2026-12-13, one card (`8caa33b`), median of three read in turn with `2af5dd9` (machine 53 – 100 %): 18.31 % (18.05 – 19.12) against 18.68 % (18.15 – 18.79) for the two cards before, 10 pictures of its page in 20 s for both; open large 16.68 % against 15.64 %; large beside its conversation 28.71 % (28.65 – 29.65: the conversation drawn as the agent works); hidden 13.66 % against 14.01 %, no picture. Before: 2026-12-07, `8da519d`, median of three (machine 18 – 31 %): 15 % at 8.8 pictures a second (14.78 – 15.07), 10 pictures of its page in 20 s; the earlier build's live page 15.04 % (14.81 – 15.07). Open large 11.19 % (10.81 – 11.27), no picture taken. Hidden 9.79 % (7.05 – 10.02; the earlier build 7.1 – 7.28), no picture and no timer: what is left is the agent's own work on its page. Two pages at rest 0.41 %. A fade on the card's edge at each action had cost 32 % | `--only agents` |
| A long answer streaming at 300 characters a second | 25 % of one core | 2026-12-06, median of three: glass on 21.69 % (19.5 – 25.3), glass off 21.14 % (20.7 – 22.3). Part of it is the gallery's own page, which draws again for every piece of text the simulation sends | `--only stream` |
| The chief of staff working, its character in the title bar over a resting section | 4 % of one core | 2026-12-06, median of three: 2.58 % at 3.4 pictures a second; idle 0.11 %; its computer at rest 0.07 %. Its conversation open: working 5.16 %, idle 5.45 % (0.44 – 15.1, at 0.2 – 7 pictures a second: read seconds after its first turn ends). Over a working thread 6.63 % in all | `--only chief` |
| Wheeling the 3,000-item thread end to end, glass on | 22 s of processor time | 16.5 – 20.4 s, against 18.1 – 20.5 s for the build before (read in turn, machine 63 – 100 %) | `--only scroll` |
| Hidden to the tray with three threads working | under 1 % of one core; no pictures, no page timers, no style or layout; the threads still working | 2026-12-06, median of three: 0.12 % (window 0, graphics 0.01), the threads still working; one take at 7.41 % with no picture and no timer, the machine at 55 % | `--only hidden` |
| Launch to a usable window | 2 s | 2.9 – 3.3 s (machine 90 – 100 %). 2026-12-21, on kept data (60 threads, six stand-in tools that work 1.2 s at each start), the machine at 100 % with other work both times, since the process began: 4.7 s to the whole first picture (Electron ready at 1.6 s; the page's code and the host both at 3.7 s). The build before it, the same day: 10.4 s, and then an empty window (the ten-second limit), the page's code at 11.1 s | `node scripts/calm-launch.ts`; the `launch` line of `main.log` |
| Quit until the app's own processes are gone (host, tools, shells) | 2 s | 0.6 – 1.5 s; then the system ends Electron's own processes, 0.7 – 20 s on this machine | `node scripts/calm-quit.ts`, `node scripts/calm-stop.ts` |
| Adding a project until it can be typed in; Send in a new worktree until the turn has started (the message handed to the tool in the worktree) | none set | 2026-12-06, paired with the build before, medians of three (machine at rest 5 – 83 %): row and composer 29 – 30 ms after the click (before 396 – 432 ms); started 113 ms after Send in a small repository (before 3.0 s), 92 ms in one of 30,000 files once its worktree made ahead is ready (24 – 26 s after adding it); sent 8 s after adding that one, 12.1 s (before 41.0 s) | `node scripts/speed-measure.ts --against <build>` |

The test driver holds the page focused and as if on screen even when its window is hidden; the hidden reading takes the caret out first, as hiding to the tray does, and says what the page believed.

These are the development build. The packaged app, as `pnpm package:check` read it: a start of 3.6 s the first time and 1.9 s after, and 328 MB private (564 MB working set) after 20 s at rest.

## Security baseline

`contextIsolation`, `sandbox` (also `app.enableSandbox()`), no `nodeIntegration`; renderer served from `app://complot` with a strict CSP header (dev server gets a relaxed one); navigation and new windows blocked (http/https open in the system browser); webviews refused; permissions default-deny in `src/main/security.ts` (`PERMISSIONS`, with the line to add for the microphone); IPC accepted only from the app's top frame; packaged builds flip the Electron fuses (no run-as-node, no `NODE_OPTIONS`, no inspector, asar-only with integrity check).

## Connected apps

The catalog (`src/shared/app-catalog.ts`) holds each service with the one way in that is true for it, and `wayOf` puts the way that asks least first: an app password for a mailbox (`mail.ts`), the private address a calendar service gives each person (`calendar-feed.ts`, `calendar-ics.ts`), the service's own sign-in (`oauth.ts`), a key, an agent's browser, or an app the person registers with the service. An entry that needs such an app and nothing less goes last in its group.

- **The host is the only client.** A session reaches an app through the tool hub, which asks before an acting tool runs and marks results as data. Passwords, keys, private addresses and tokens are sealed by the system's store and never reach the interface, a log, an event or a model.
- **Discovery trusts what a server says about itself only so far.** A server that answers its first request to anyone but publishes a sign-in is signed in to; one that publishes none is connected as it is, with no credential. A server on the internet cannot name an address of this computer, and a request with a credential never follows a redirect to another host.
- **Connectors the app does not list** come from the public registry (`connectors.ts`, one host: `registry.modelcontextprotocol.io`), and only when the person presses its line under a search: until then nothing typed there leaves the computer. The words are all that is sent. Only remote https servers are offered; an entry that would be installed or run here is not shown. A service the catalog lists or sets aside is never looked for there: the catalog has its one true way in, or why there is none. "The service's own" means the publisher's checked domain is the one the words name and the server is under it. Anything else says who made it, connects only after the person says yes to that name (checked in the host), and is not believed when it says a tool only reads, so every use of it asks and no watch runs on it.
- **An app that lapses under an agent** leaves one card in that conversation (`app-lapses.ts`). Renewing it there tells the agent to go on, as an answer: its turn keeps the level of the work it goes on with (`steered.ts`).
- **What to ask** once an app is connected is `features/agents/catalog/asks/`: a family per service, three requests each, sent as they read. A new entry in the catalog needs its family, its line, its search words, its logo with its record in `docs/assets.md`, and the page its claims come from.

## Window quirks (Windows 11, verified on this machine)

- Caption buttons are native through the window-controls overlay; the renderer sends their colors and the 40 px height from tokens (`--native-caption-*`, `--titlebar-h`) before the window is first shown.
- A translucent overlay color is painted opaque. With a material on, the overlay color is fully transparent so the title bar paint shows through.
- Mica and acrylic switch at runtime (`setBackgroundMaterial`); the native background is set to transparent while a material is on. They also hold when maximized.
- The modal scrim cannot dim the native caption buttons. Elements that overlap the title bar must be `app-no-drag`, or the drag region swallows their clicks.

## Installed tools in tests and scripts

`COMPLOT_PROVIDERS` narrows the coding tools the session engine may load to a comma-separated list of ids (`none`: no tool at all — write the word, because an empty value does not survive the hop from main into the host process). `pnpm test` runs with `none`, and `pnpm smoke` / `pnpm shot` with `demo` (the scripted tool, `COMPLOT_DEMO_DRIVER=1`), so booting a host never starts, probes or spends the quota of an installed tool. A run that needs a real one sets the variable itself (for example `COMPLOT_PROVIDERS=claude`); `pnpm drive` always uses the real tool it is given.

## Updates of the coding tools

`src/host/toolUpdates/` checks the installed tools for newer versions: at start, half a minute after the window is first on screen (never on the way to it), then every six hours, one timer at a time; a check that falls due while the window is hidden waits until it is shown again. Each tool is read where it was installed from, one small GET per tool, on these hosts only: `registry.npmjs.org` (the npm `latest` tag), `downloads.claude.ai`, `antigravity-cli-auto-updater-974169037036.us-central1.run.app`, `cursor.com` and `x.ai` (`TOOL_UPDATE_HOSTS` in `src/shared/toolUpdateHosts.ts`). A newer version is an update whatever its number: no version is held back or told apart. With `toolUpdates.check` off nothing is contacted. "Update" runs in the background: npm into the tool's own prefix (OpenCode 1's `opencode-ai` moves to OpenCode 2's `@opencode/cli` in steps, the old package put back when the install fails, noted in the database so a start after a quit between the steps finishes it: `steps.ts`, `moves.ts`), the app's own steps for Cursor (`unpack.ts`) and Grok 2 (the maker's unified build put in place of `grok.exe` after its checksum, signature and version are checked: `grok-build.ts`; a Grok 1 install updates by npm or its own `grok update` and is never moved to it, the person's own choice by the maker's `grok update --channel unified`), or the tool's own update command (`runner.ts`): the same program with the same arguments a person types, started hidden with its output piped and the null device as its input, so Windows gives the tree one console with no window and nothing of it shows (a `.cmd` launcher runs through `cmd.exe /d /s /c`, never PowerShell); a program that asks Windows for a console of its own would still open a window, and none of the tools' commands does. Updates run at the same time, each on its own; one waits while its tool has a thread or an agent working (the card says for whom, with Cancel), then the tool is kept quiet (`SessionsService.quiet`: its idle sessions and shared processes close, new sessions, probes, plan usage and one-shot writing wait or leave it alone), the command runs, and the tool is asked again before what waited goes on, on the new version; a tool slow to answer after a finished update is told as done after 20 s, at the version installed. Each update is a row at the foot of the left column, above Settings, at every start while it exists (`features/toolUpdates/UpdateRows.tsx`); its close glyph puts it away until the next start, and while the column is out of sight one notice counts them, its Show opening the column. The row and the Accounts card say it in the same words: waiting (for whom, with Cancel), updating (a bar with no amount, then filling with the percent the command prints), "Up to date", or the failure in words (`classify.ts`: administrator rights, in use, no network, a missing package manager, a question nobody can answer, out of time after ten minutes); the card adds the one fix and buttons (Try again, Copy command where running it by hand is the fix), and keeps the command, the output and the exit code behind Details. What was verified for each tool, on which version, its update command and what an update does to it while it runs: the comment at the top of `plans.ts`. Tests use stand-in tools and a loopback feed (`COMPLOT_TEST_TOOL_UPDATES`, `scripts/lib/standin-tools.ts`); `background.test.ts` runs each stand-in through the runner while the system's window events are watched (`scripts/lib/window-watch.ts`); nothing real is updated by a test.

The tools are looked at (`ProviderRegistry`, `src/host/sessions/engine/providers.ts`) once per run, two at a time from the window's first picture on, the open conversation's first, each followed by its plan usage. After that a tool is looked at again when it is used or the person comes back to the window, and then only if it was not ready, its program file changed, or an hour passed. An idle session's process closes after `sessions.idleCloseMinutes` at most: the three last used stay, a routine's or a watch's goes after a minute, and all go sooner while the computer has under 1 GB (or 8 %) of memory free; never one at work, with a request open, or with something in the background (`DriverSession.background`, `addBackgroundSource`).

Plan usage (`src/host/sessions/engine/limits.ts`, the `LimitsBook`) is one record per tool, read only through the tool and never through its stored sign-in: Claude Code's get_usage control request (the report behind its `/usage`), Codex's `account/rateLimits/read`, Grok's `_x.ai/billing` on its agent protocol; Antigravity, Cursor and OpenCode give the app nothing and their card says why in one line. A read costs no turn: on a running session it is one request (Claude about 25 ms, Grok about 0.2 s); with none, the tool is started for it with its updater off and stopped (Claude about 1 s, Grok 2–3 s). It is asked when Accounts or the ring's popover opens, when a turn ends, at a window's reset, and while the window shows on a one-minute tick that asks only what is older than five minutes, one tool after another (`features/usage/store.ts`); nothing is asked while the window is hidden, and a tool that is updating is left alone. Each window keeps the tool's own name and reset; a passed window leaves at its reset with no read, and a limit lifts with it. A figure belongs to the account and plan it was read under: when either changes it goes, and the tool is asked again. The card, the ring, the composer's warning and an agent's limited state read this record; a figure older than five minutes, or one that could not be read again, says its age.

## The coding tools in terminals

`src/host/desk/` owns what the terminals of the Terminals view are for; `src/host/terminal/` runs them. A tool runs as the terminal's own program (`TerminalProgram`), with no shell around it: when it ends, the terminal is asleep and its last screen stays in the `terminal` domain until it is woken or closed. A shell is a shell.

What a tool is doing is read from what it says itself, in this order, and nothing polls (`reader.ts`): its program status reports (OSC 7501, which the host's emulator answers, window or no window), else its window title, else, for Cursor alone, its own words on the screen. A tool that says none of it is `idle`. A question is said once it has stood half a second; a turn is announced only after the person pressed Enter in it. The tests replay what each tool wrote (`fixtures/`, recorded with a stand-in for its model).

Which conversation it is in (`conversations.ts`, `service.ts`) is known for certain or not at all. Claude Code, Grok, OpenCode, Cursor and Pi are given an id at launch where their help lists the switch. After that, since a person can begin, pick or fork another one inside the tool: Claude Code keeps it per process, OpenCode reports it, Codex, Grok and Antigravity log each prompt with its conversation and its moment, and a program that leaves prints it. When nothing tells two apart, or the conversation was left for a clean one, `resumes` is false and waking starts a new one.

Every switch passed to a tool is one its installed version lists in `--help`, read once per version (`help.ts`): Codex's `--no-daemon`, Antigravity's `--no-server` and OpenCode's `--standalone` keep each from leaving a background service behind. A tool is installed only when it was looked for and is not there, by the maker's own line, seen in the terminal it was asked for in. A running tool of this computer in a test or a script needs every home it knows moved to scratch, not the profile folder alone: Codex, for one, does not follow it (`CODEX_HOME` moves it).

## The way in from a phone

`src/host/pocket/` lets the person reach this app from their own phone. It is off until they turn it on in Settings › Phone, and nothing listens while it is off. On, one HTTP server (`door.ts`) stands on 127.0.0.1 alone, at a port kept from one time to the next, and the person's private network (Tailscale) carries it to the phone over HTTPS: `road.ts` drives its command line, reads what it answers and never guesses, asks it for that one address and takes back that one address. Its public way (Funnel) is never used: where it is on for the address nothing is served, and a request that came through it is refused. Everything it answers is in `host.log` (`tailscale answered`), without names, addresses or sign-ins.

A phone comes in by a QR (a code of 192 bits after the `#`, five minutes, one phone, over when its box closes), and only when the person presses Allow after comparing the two digits both sides show. What it gets is a key of 256 bits in a cookie no script can read (`__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict`); the host keeps its hash alone, and ends it after 60 days without use. An iPhone's Home Screen icon opens apart from its browser: the manifest is made for each paired phone, with a start address whose own one-use code gives the icon its key (the browser's cookies come along too since iOS 17.2, so either way works). Safari may leave the cookie out of a socket it opens for a restored page: the page then asks for a pass with it, good for one socket within seconds. Five phones at most; one that is removed is out at once.

A phone is a peer of the kind `phone`, over a WebSocket (`line.ts`: events joined every 100 ms, only the last word on a thing, `same` for an answer the page has, compressed). `RpcServer.accept` refuses such a peer without a gate. **The gate** (`gate.ts`) is a closed list: every method and every event of the contract has a line there, open with a reason or closed with one, and the build and `gate.test.ts` fail when one is missing. An open method says what it takes field by field (`shapes.ts`); what it names is looked up in the host (`visit.ts`): a thread, a folder the app knows, a file inside it with links followed, a terminal of the Terminals view, a pull request of a thread. No access without limits is given from a phone. What goes out loses accounts, remotes' addresses, scripts and paths of programs. When you add a method, decide there.

The page itself is `src/pocket/` (`src/pocket/connection/` is its end of the road, without a look), built to `out/pocket/`; the door serves the files it finds there when it opens, by their exact names. It draws with the window's own stores and parts (`src/renderer/`): `scripts/build/pocket.ts` puts the page's own module in the place of the few that need the window (the bridge, the host, the settings, tooltips, the picture viewer), so what a thread shows is written once. A part of the window that reaches for another of its modules may bring half of it along: the page's first weight is said by its build, and stays under 400 KB compressed (a terminal is read apart). `node scripts/pocket-page.ts` draws it with a stand-in computer; `pnpm pocket:dev` runs it in a browser of this computer against a real host on a scratch folder. While the way is on, a phone is paired and something works, main keeps the computer from sleeping by itself (`src/main/awake.ts`).
