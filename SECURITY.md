# Security

## Report a problem

Please write in private: open [a private report](https://github.com/complot-labs/complot/security/advisories/new) on GitHub (the repository's **Security** tab, **Report a vulnerability**). Do not open an issue for it.

What helps:

- the version (Settings › About, **Copy diagnostics**) and your version of Windows;
- what someone could do with it, and the steps to see it;
- logs only if they are needed, read by you first: they are in `%APPDATA%\ComplotDesktop\logs`.

Please do not send tokens, passwords or anyone's conversations. You will get an answer there, and the credit in the release notes if you want it.

## Versions

Only the latest release gets fixes. The app offers it by itself.

## What Complot promises, and what it does not

- An agent that asks before it acts must not find a way around the question. If you find one, it is a security problem.
- A page, a file, a message or a tool's answer must not make an agent do what the person did not allow.
- Tokens, passwords and keys are sealed by Windows for your user, and never reach a log, the interface or a model.
- A page in the built-in browser must not reach the app, your files or another agent's browser.
- A phone reaches the app only after you press Allow on the computer, only through your own network, and only for what the list in `src/host/pocket/gate.ts` opens to it. One you remove is out at once.
- An update is installed only if it matches the checksum published with it, and only when you press Update.

These are not problems of Complot:

- What a coding tool does in the mode you gave it. A mode that never asks, never asks.
- What someone can do who already runs programs as your Windows user: they can read the app's database, as they can read any file of yours.
- The installer is not signed yet. Each release has its SHA-256 to compare.
