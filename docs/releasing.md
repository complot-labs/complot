# Publishing a version

One command does it: `pnpm release`. It refuses what is not ready, shows what it is about to publish and asks before the last step. Do these in order, in PowerShell, in this folder.

## Once, on this computer

1. Node.js 24 or newer, pnpm 11, git, and the Visual Studio Build Tools with the C++ workload (the installer carries Microsoft's C runtime from there).
2. GitHub's command-line tool, signed in with an account that can write to the repository:

   ```powershell
   winget install GitHub.cli
   gh auth login
   ```

3. `pnpm install`

## Each version

Say the version is 0.2.23.

1. **Get what is on GitHub.** On `main`, with nothing uncommitted:

   ```powershell
   git switch main
   git pull
   ```

2. **Check the code.**

   ```powershell
   pnpm install
   pnpm typecheck
   pnpm lint
   pnpm test
   ```

3. **Write what changed.** At the top of `CHANGELOG.md`, `## 0.2.23 (2026-12-28)` and under it a few lines for the people who use the app. They become the text of the release.
4. **Put the number** in `package.json`, `"version": "0.2.23"`. It must be higher than the last one published, or nobody is offered it.
5. **Commit and push.**

   ```powershell
   git add CHANGELOG.md package.json
   git commit -m "chore(release): Complot 0.2.23"
   git push
   ```

6. **Try it without publishing.** About ten minutes: it packages, checks the package, and shows what would go up.

   ```powershell
   pnpm release 0.2.23 --dry-run
   ```

   The installer is now in `dist/`. Install it on your own computer and use it for a while.

7. **Publish.** The package from the dry run is used as it is while the commit is the same:

   ```powershell
   pnpm release 0.2.23 --packaged
   ```

   Read what it shows and type `0.2.23`. It puts three files in a release called `v0.2.23`: the installer, `latest.yml` (what the app reads) and the SHA-256. GitHub shows the release only once all three are up.

8. **Look at it.** Open the address it prints. An installed app finds the new version at its next start or within four hours, and shows **Update** in the title bar.

## While the repository is private

Everything above works, and only the members of the repository see the releases. Installed apps ask, get "not found" and say nothing. The day the repository is public they find the newest release by themselves. Nothing has to be built again.

## When something goes wrong

- **It refuses.** Each line says what is missing and what to do.
- **The package check fails.** Nothing was published. The line that starts with `FAIL` says what; `.tmp/package-shots` has pictures of it.
- **The upload fails half way.** Open the repository's releases, delete the draft if there is one, and run step 7 again.
- **A published version is bad.** Publish a higher one with the fix. Deleting the bad release stops new downloads: apps are then offered the one before it, which is older, so those who already updated stay where they are until the fix.
- **`gh` says it cannot find the repository.** `gh auth status` shows which account is signed in; it needs write access.

The address of the repository is in one place, `.env.package`. The app looks for updates there and `pnpm release` publishes there.
