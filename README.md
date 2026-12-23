<p align="center">
  <img src=".github/media/hero.webp" alt="Complot. Every agent, in on the plot." width="100%">
</p>

Complot is a Windows app that brings the AI coding agents you already use into one window. They work in your own project folders, with your own plans, and you see what each one does, which one waits for you and what is ready.

**[Download for Windows](https://github.com/complot-labs/complot/releases/latest)** · [What changed](CHANGELOG.md) · [What leaves your computer](#what-leaves-your-computer) · [How it is built](docs/architecture.md)

<img src=".github/media/terminals-moving.webp" alt="Three tools in terminals of one project: a third one is opened, carried beside the first, and one goes to its full size and back" width="100%">

## Code

Your projects, in two views of the same work.

**Chat.** Each thread drives one of your tools. It can work in the project's folder or in a copy of its own (a git worktree), so several go on at once without stepping on each other. You read the changes beside the conversation, write notes on the lines, undo a turn, and commit, push, open the pull request and merge it without leaving the window.

<img src=".github/media/chat.webp" alt="A thread in Code: the conversation at the left, the changes it made at the right" width="100%">

**Terminals.** The same tools in real terminals, side by side, moved and split by hand. Complot shows which one works, which one waits for you and which one is done. When you open the app again, each one can pick up its own conversation.

## Agents

Agents are the ones that stay. Each has a name, a role, a folder and a memory of its own, runs on the tool you choose, and can use a browser that is only its own. You talk to them, leave them work at a time of day or when something changes, and connect them to your mail, your calendar and other services. They ask before they act on your behalf, and how much they may do without asking is yours to set.

<img src=".github/media/agents.webp" alt="The Agents section: a list of agents and a conversation with one of them" width="100%">

## The app you are building, beside it

A page you are working on opens in a browser tab at the side of the conversation. An Expo project opens in a drawn phone, or in two, with the size and the safe areas of the real ones.

<img src=".github/media/phone.webp" alt="A thread with the app it is building open in a phone at its side" width="100%">

## Complot on your phone

Scan a code with your iPhone or Android, press Allow on the computer once both show the same two digits, and Complot is on your phone: answer what waits for you, follow a thread, read its changes, write in a terminal. It works the same at home and away. The way there is your own [Tailscale](https://tailscale.com) network, from your computer to your phone, with nothing of ours in between. It is off until you turn it on in Settings › Phone, and the computer has to be on, with Complot open or in the tray.

<img src=".github/media/pocket.webp" alt="Three screens of the phone: a thread that asks to run the tests, the list of what needs you, and a terminal with its answers as buttons" width="100%">

<sub>The pictures are the app itself, with invented projects and people. Stand-ins take the place of the real tools in them.</sub>

## What you need

- Windows 11, 64-bit.
- At least one coding tool: Claude Code, Codex, OpenCode, Cursor, Grok or Antigravity (and Pi, in the terminals). If one is missing, Complot offers its maker's own install command and you decide.
- An account or a subscription with that tool's maker. Complot sells none and adds no cost of its own.
- Git, for copies, commits and pull requests. GitHub is optional.

Closing the window leaves the work going in the tray. Quit ends it, and asks first when something is running. The interface is in English and Spanish.

## What leaves your computer

Complot has no account, no analytics and no server of its own. Your conversations, settings and agents are in a database on your disk, in `%APPDATA%\ComplotDesktop`. Your code stays in your folders, and the copies made for threads are in that same place on your disk.

These are the connections it makes:

| To | When | What for |
|---|---|---|
| The makers of your coding tools | While they work | The tools themselves talk to their makers, as they do in a terminal, with the account you signed in to. What you write and the code they read goes there. Naming a thread or writing a commit message uses the same tool |
| Your git remotes | When you push or pull, and a fetch every few minutes for the project on screen | Plain git. The background fetch can be turned off |
| `api.github.com` | Only after you connect GitHub | Pull requests, issues and checks |
| `github.com` | A little after the start and every four hours | A newer version of Complot, from this repository's releases |
| `registry.npmjs.org`, `downloads.claude.ai`, `cursor.com`, `x.ai` and Antigravity's update address | At the start and every six hours, for the tools you have installed | Newer versions of your tools. It can be turned off |
| `huggingface.co` | When you download a speech model | Dictation. Your voice is turned into text on your computer |
| The services you connect to an agent | While an agent uses or watches them | Mail, calendars and the rest, only the ones you connect |
| `registry.modelcontextprotocol.io` | When you press to look for other connectors | The words of that search |
| Your Tailscale network | Only if you turn the phone on | Carries the page to your own phones, encrypted from your computer to them. For its secure address, the computer's name in that network is written in the public record of certificates; Complot says so before |
| Apple, Google, Mozilla or Microsoft, whichever serves the phone's browser | Only if you turn notifications on in the phone | Carries each notification, encrypted: they see which phone it is for, not what it says |
| The sites you or an agent open | In the built-in browser | As in any browser |

Tokens, passwords and keys are encrypted with Windows' own protection for your user. They are never written to the logs or shown to a model. The conversations are not encrypted: anyone who can read your user's files can read them.

## Install

1. Download `ComplotDesktop-Setup-<version>.exe` from the [latest release](https://github.com/complot-labs/complot/releases/latest).
2. Open it. It installs for your user only and asks for no administrator rights.

**The installer is not signed yet**, so Windows may say "Windows protected your PC". To go on, press *More info* and then *Run anyway*. To see first that your file is the one published here, compare its SHA-256 with the one written in the release:

```powershell
Get-FileHash .\ComplotDesktop-Setup-<version>.exe
```

To remove it, use *Installed apps* in Windows. Your data stays in `%APPDATA%\ComplotDesktop` until you delete that folder.

## Updates

Complot looks for a newer version in the releases of this repository. It downloads it in the background, compares it with the checksum published beside it, and shows **Update** in the title bar. Nothing is installed until you press it. A download that does not match is thrown away.

## Build it yourself

You need Windows, [Node.js](https://nodejs.org) 24 or newer, [pnpm](https://pnpm.io) 11 and git. The installer also carries Microsoft's C runtime, taken from the Visual Studio Build Tools (C++ workload) of your computer.

```powershell
git clone https://github.com/complot-labs/complot
cd complot
pnpm install
pnpm package          # the installer, in dist/
```

`pnpm package:check` reads what was built and walks the app without running the installer. A build of yours looks for updates here too: set `MAIN_VITE_UPDATE_FEED` to your own address, or to `none`, before packaging.

For development, give the app a data folder of its own:

```powershell
$env:COMPLOT_DATA_DIR = "$PWD\.tmp\dev"
pnpm dev
```

[docs/architecture.md](docs/architecture.md) says how it is put together, [docs/design.md](docs/design.md) how it looks, and [docs/releasing.md](docs/releasing.md) how a version is published.

## Security

Found something that could harm the people who use Complot? Please write [in private](https://github.com/complot-labs/complot/security/advisories/new), not in an issue. [SECURITY.md](SECURITY.md) says what helps.

## License

[MIT](LICENSE). What others made and Complot carries keeps its own license: it is listed in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) and in Settings › About.

The names and marks of the tools and services belong to their owners. Complot is not made or endorsed by any of them.

---

Complot is the successor to Jarvis Workspace; the earlier project lives on at [github.com/celsiusm/jarvis-workspace](https://github.com/celsiusm/jarvis-workspace).
