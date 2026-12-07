# Desktop Skill installation

Open a local Skill detail and choose **Install to Agents**. Detected Agent configuration directories are selected by default. Other known targets can be selected manually. This installs to user-level directories; it does not execute a Skill or verify that an Agent has loaded it.

## Workflow

- Preflight reads target directories and prepares the complete source package in temporary storage; it does not create Agent directories.
- Identical contents are skipped. Different contents require **Keep existing** or **Back up and replace** before starting.
- Selection is independent of conflict resolution. Unselected targets are never installed.
- Each target has its own progress and result. Failed targets can be retried without reinstalling successful ones. A changed source or target requires refreshing the preview.
- Replacement stages the complete package, moves the old directory to `.promptman-backups` outside the `skills` directory, and replaces the directory. Stale files are not retained. Failed writes or distribution recording restore the previous directory.
- The result offers target and backup folder links. Successful writes update distribution records and notify the local Agent views.
- The dialog supports Chinese/English, light/dark themes, keyboard focus trapping, Escape when idle, and focus restoration to the entry button.

## Implementation

- UI: `src/components/SkillInstallDialog.tsx` and its CSS module.
- Main-process installer: `electron/main/skillBatchInstall.ts`.
- IPC: `skill:previewBatchInstall`, `skill:applyBatchTarget` in `electron/main/ipc.ts`.
- Shared wire types: `electron/shared/skillInstall.ts`.
- Preflight uses a full SHA-256 content hash rather than the historical distribution checksum, which limits file counts and large-file reads. Consequently, all different existing contents require an explicit decision; legacy baseline matches are not used to authorize automatic replacement.
- Source and target are rechecked before writing. Concurrent batch-installer writes to the same target are rejected. Symlink targets require manual installation.

## Verification

```sh
pnpm test:skill-install
pnpm exec tsc --noEmit --incremental false
pnpm exec tsc -p electron/tsconfig.json --noEmit
pnpm exec eslint src/components/SkillInstallDialog.tsx electron/main/skillBatchInstall.ts electron/shared/skillInstall.ts scripts/skill-batch-install-test.ts
```

Filesystem tests use disposable temporary directories, including package attachments, duplicate installs, conflict decisions, backups, stale-file removal, failed record rollback, retry, source/target changes, invalid paths, symlinks and complete hashing.

Browser smoke checks use a temporary page with mocked IPC: default selection, partial selection, conflict gating, partial failure/retry, focus restoration, no detected Agents, Chinese/English and a 580×650 window. They do not install into the user's real Agent folders. The temporary route is removed afterwards.

A separate hidden Electron process also verifies the sandboxed renderer → preload → IPC → installer chain against two disposable Agent directories. Distribution recording is stubbed in this smoke check; real user data is not accessed. Production compilation is verified with `next build --webpack` in an isolated source copy so the running development server's output remains intact.

Electron main-process changes require recompilation and restarting the development app. Do not restart another running user session merely to perform verification.
