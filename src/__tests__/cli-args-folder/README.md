# cli-args-folder (Issue #45)

BDD coverage for parsing absolute existing-directory paths from `process.argv`, supporting packaged mode (`skipFirstArg=false`) and dev mode (`skipFirstArg=true`, where `argv[1]='.'` is ignored). `skipAll` disables parsing entirely so launcher/test argv cannot accidentally enter dock mode.

Only fully qualified paths are candidates (`isFullyQualifiedPath`): on Windows `\proj` (root-relative) and `C:proj` (drive-relative) resolve against the main process's current drive / directory and are skipped like relative paths; previously `\proj` became the workspace root as-is.

Plain relative paths (`continuo .`, `continuo proj/`) resolve against the caller's current directory, as in VSCode: `process.cwd()` on cold start, Electron's `second-instance` `workingDirectory` while running. Arguments starting with `-` (Chromium switches, macOS `-psn_…`), empty strings and the Windows root- / drive-relative forms above are still skipped. Previously every relative path was dropped: on cold start `continuo .` silently restored the last session, and while running it opened nothing.
