# BDD 规范索引

> 由 `pnpm bdd:index` 自动生成,请勿手工编辑。

## [22-pane-zoom-toggle](./22-pane-zoom-toggle/README.md)

- [`panel-handles.spec.ts`](./22-pane-zoom-toggle/panel-handles.spec.ts)
- [`tab-maximize-indicator.spec.tsx`](./22-pane-zoom-toggle/tab-maximize-indicator.spec.tsx)
- [`xterm-key-passthrough.spec.ts`](./22-pane-zoom-toggle/xterm-key-passthrough.spec.ts)
- [`zoom-toggle.spec.ts`](./22-pane-zoom-toggle/zoom-toggle.spec.ts)

## [47 · dockview StrictMode idempotent applyDefaultLayout](./47-dockview-strictmode-idempotent/README.md)

- [`layout-default-idempotent.spec.ts`](./47-dockview-strictmode-idempotent/layout-default-idempotent.spec.ts)

## [48-main-inject-continuo-meta](./48-main-inject-continuo-meta/README.md)

- [`main-inject.spec.ts`](./48-main-inject-continuo-meta/main-inject.spec.ts)
- [`preload-bridge.spec.ts`](./48-main-inject-continuo-meta/preload-bridge.spec.ts)

## [Agent-controllable debug spike](./49-agent-controllable-debug/README.md)

- [`dap-framing.spec.ts`](./49-agent-controllable-debug/dap-framing.spec.ts)

## [topic 49 · 打磨阶段缺陷修复(P1 批次)](./49-polish-bugfixes/README.md)

- [`agent-auth-cancel-by-window.spec.ts`](./49-polish-bugfixes/agent-auth-cancel-by-window.spec.ts)
- [`atomic-write-concurrent-same-path.spec.ts`](./49-polish-bugfixes/atomic-write-concurrent-same-path.spec.ts)
- [`atomic-write-echo-stat-after-close.spec.ts`](./49-polish-bugfixes/atomic-write-echo-stat-after-close.spec.ts)
- [`atomic-write-no-backup-window.spec.ts`](./49-polish-bugfixes/atomic-write-no-backup-window.spec.ts)
- [`atomic-write-preserve-mode.spec.ts`](./49-polish-bugfixes/atomic-write-preserve-mode.spec.ts)
- [`atomic-write-symlink-resolve-fail-closed.spec.ts`](./49-polish-bugfixes/atomic-write-symlink-resolve-fail-closed.spec.ts)
- [`atomic-write-symlink-target.spec.ts`](./49-polish-bugfixes/atomic-write-symlink-target.spec.ts)
- [`autosave-failure-notified-once.spec.ts`](./49-polish-bugfixes/autosave-failure-notified-once.spec.ts)
- [`autosave-inflight-flush-on-close.spec.tsx`](./49-polish-bugfixes/autosave-inflight-flush-on-close.spec.tsx)
- [`autosave-narrow-subscription.spec.tsx`](./49-polish-bugfixes/autosave-narrow-subscription.spec.tsx)
- [`autosave-resolved-failure.spec.tsx`](./49-polish-bugfixes/autosave-resolved-failure.spec.tsx)
- [`autosave-tab-switch-flush.spec.tsx`](./49-polish-bugfixes/autosave-tab-switch-flush.spec.tsx)
- [`autosave-window-close-flush.spec.tsx`](./49-polish-bugfixes/autosave-window-close-flush.spec.tsx)
- [`clipboard-prune-propagated-all-sites.spec.ts`](./49-polish-bugfixes/clipboard-prune-propagated-all-sites.spec.ts)
- [`clipboard-prune-removed-paths.spec.ts`](./49-polish-bugfixes/clipboard-prune-removed-paths.spec.ts)
- [`code-editor-external-reload-keeps-cursor.spec.tsx`](./49-polish-bugfixes/code-editor-external-reload-keeps-cursor.spec.tsx)
- [`command-hotkeys-precompiled.spec.tsx`](./49-polish-bugfixes/command-hotkeys-precompiled.spec.tsx)
- [`command-palette-closed-no-subscribe.spec.tsx`](./49-polish-bugfixes/command-palette-closed-no-subscribe.spec.tsx)
- [`command-palette-hotkey-precompiled.spec.tsx`](./49-polish-bugfixes/command-palette-hotkey-precompiled.spec.tsx)
- [`command-palette-recent-rank.spec.ts`](./49-polish-bugfixes/command-palette-recent-rank.spec.ts)
- [`command-palette-virtualized.spec.tsx`](./49-polish-bugfixes/command-palette-virtualized.spec.tsx)
- [`contextmenu-plugin-when-lazy.spec.tsx`](./49-polish-bugfixes/contextmenu-plugin-when-lazy.spec.tsx)
- [`contributed-action-error-surfaced.spec.ts`](./49-polish-bugfixes/contributed-action-error-surfaced.spec.ts)
- [`corrupt-snapshot-no-nofollow.spec.ts`](./49-polish-bugfixes/corrupt-snapshot-no-nofollow.spec.ts)
- [`corrupt-snapshot.spec.ts`](./49-polish-bugfixes/corrupt-snapshot.spec.ts)
- [`csp-localhost-dev-only.spec.ts`](./49-polish-bugfixes/csp-localhost-dev-only.spec.ts)
- [`dest-picker-batch-unique.spec.ts`](./49-polish-bugfixes/dest-picker-batch-unique.spec.ts)
- [`dir-changed-broadcast-send-throw.spec.ts`](./49-polish-bugfixes/dir-changed-broadcast-send-throw.spec.ts)
- [`dock-api-ref-cancels-pending-close.spec.ts`](./49-polish-bugfixes/dock-api-ref-cancels-pending-close.spec.ts)
- [`editor-header-narrow-subscription.spec.tsx`](./49-polish-bugfixes/editor-header-narrow-subscription.spec.tsx)
- [`editor-panel-active-tab-subscription.spec.tsx`](./49-polish-bugfixes/editor-panel-active-tab-subscription.spec.tsx)
- [`editor-restore-workspace-guard.spec.ts`](./49-polish-bugfixes/editor-restore-workspace-guard.spec.ts)
- [`explorer-corrupt-preserve.spec.ts`](./49-polish-bugfixes/explorer-corrupt-preserve.spec.ts)
- [`explorer-cross-root-expand-preserve.spec.tsx`](./49-polish-bugfixes/explorer-cross-root-expand-preserve.spec.tsx)
- [`explorer-sidebar-closed-no-subscribe.spec.tsx`](./49-polish-bugfixes/explorer-sidebar-closed-no-subscribe.spec.tsx)
- [`external-file-sync-out-of-order.spec.tsx`](./49-polish-bugfixes/external-file-sync-out-of-order.spec.tsx)
- [`external-url-scheme-whitelist.spec.ts`](./49-polish-bugfixes/external-url-scheme-whitelist.spec.ts)
- [`filerow-decorators-prop.spec.tsx`](./49-polish-bugfixes/filerow-decorators-prop.spec.tsx)
- [`fuzzy-filter-query-lowercase.spec.ts`](./49-polish-bugfixes/fuzzy-filter-query-lowercase.spec.ts)
- [`hook-broker-ingest-stop-race.spec.ts`](./49-polish-bugfixes/hook-broker-ingest-stop-race.spec.ts)
- [`hook-broker-start-stop-timer-race.spec.ts`](./49-polish-bugfixes/hook-broker-start-stop-timer-race.spec.ts)
- [`hook-broker-stop-on-irreversible-quit.spec.ts`](./49-polish-bugfixes/hook-broker-stop-on-irreversible-quit.spec.ts)
- [`hotkey-command-error-surfaced.spec.tsx`](./49-polish-bugfixes/hotkey-command-error-surfaced.spec.tsx)
- [`hotkey-platform-aware-mod.spec.ts`](./49-polish-bugfixes/hotkey-platform-aware-mod.spec.ts)
- [`install-atomic-overwrite.spec.ts`](./49-polish-bugfixes/install-atomic-overwrite.spec.ts)
- [`install-stop-hook-atomic-write.spec.ts`](./49-polish-bugfixes/install-stop-hook-atomic-write.spec.ts)
- [`keybinding-capture-platform-aware.spec.ts`](./49-polish-bugfixes/keybinding-capture-platform-aware.spec.ts)
- [`keybindings-cross-window-sync.spec.ts`](./49-polish-bugfixes/keybindings-cross-window-sync.spec.ts)
- [`keybindings-tab-hotkey-precompiled.spec.tsx`](./49-polish-bugfixes/keybindings-tab-hotkey-precompiled.spec.tsx)
- [`language-from-settings-no-fallback-clobber.spec.tsx`](./49-polish-bugfixes/language-from-settings-no-fallback-clobber.spec.tsx)
- [`locale-reactive-display.spec.tsx`](./49-polish-bugfixes/locale-reactive-display.spec.tsx)
- [`marketplace-prune-landed-pending.spec.ts`](./49-polish-bugfixes/marketplace-prune-landed-pending.spec.ts)
- [`marketplace-reviews-lazy-fetch.spec.tsx`](./49-polish-bugfixes/marketplace-reviews-lazy-fetch.spec.tsx)
- [`marketplace-reviews-sort-on-expand.spec.tsx`](./49-polish-bugfixes/marketplace-reviews-sort-on-expand.spec.tsx)
- [`marketplace-verified-i18n.spec.tsx`](./49-polish-bugfixes/marketplace-verified-i18n.spec.tsx)
- [`mcp-host-close-inflight.spec.ts`](./49-polish-bugfixes/mcp-host-close-inflight.spec.ts)
- [`mcp-host-reverify-on-rotate.spec.ts`](./49-polish-bugfixes/mcp-host-reverify-on-rotate.spec.ts)
- [`merge-preserves-restore-all-windows.spec.ts`](./49-polish-bugfixes/merge-preserves-restore-all-windows.spec.ts)
- [`milkdown-external-reload-epoch.spec.ts`](./49-polish-bugfixes/milkdown-external-reload-epoch.spec.ts)
- [`modal-stacked-esc-top-only.spec.tsx`](./49-polish-bugfixes/modal-stacked-esc-top-only.spec.tsx)
- [`move-copy-no-overwrite.spec.ts`](./49-polish-bugfixes/move-copy-no-overwrite.spec.ts)
- [`multi-window-no-cross-clobber.spec.ts`](./49-polish-bugfixes/multi-window-no-cross-clobber.spec.ts)
- [`notifications-cap.spec.tsx`](./49-polish-bugfixes/notifications-cap.spec.tsx)
- [`panel-close-resurrect-cancels.spec.ts`](./49-polish-bugfixes/panel-close-resurrect-cancels.spec.ts)
- [`permission-fs-scope-i18n.spec.tsx`](./49-polish-bugfixes/permission-fs-scope-i18n.spec.tsx)
- [`permission-prompt-idle-no-subscribe.spec.tsx`](./49-polish-bugfixes/permission-prompt-idle-no-subscribe.spec.tsx)
- [`plugin-ctor-throw-revokes-token.spec.ts`](./49-polish-bugfixes/plugin-ctor-throw-revokes-token.spec.ts)
- [`plugin-data-corrupt-degrade.spec.ts`](./49-polish-bugfixes/plugin-data-corrupt-degrade.spec.ts)
- [`plugin-data-save-unlock-failure.spec.ts`](./49-polish-bugfixes/plugin-data-save-unlock-failure.spec.ts)
- [`plugin-data-store-persist-integrity.spec.ts`](./49-polish-bugfixes/plugin-data-store-persist-integrity.spec.ts)
- [`plugin-fs-cp-no-overwrite.spec.ts`](./49-polish-bugfixes/plugin-fs-cp-no-overwrite.spec.ts)
- [`plugin-fs-rename-no-overwrite.spec.ts`](./49-polish-bugfixes/plugin-fs-rename-no-overwrite.spec.ts)
- [`plugin-fs-scope-grant-revoked-token.spec.ts`](./49-polish-bugfixes/plugin-fs-scope-grant-revoked-token.spec.ts)
- [`plugin-fs-writefile-atomic.spec.ts`](./49-polish-bugfixes/plugin-fs-writefile-atomic.spec.ts)
- [`plugin-id-traversal.spec.ts`](./49-polish-bugfixes/plugin-id-traversal.spec.ts)
- [`plugin-mcp-invoke-reply-trusted-frame.spec.ts`](./49-polish-bugfixes/plugin-mcp-invoke-reply-trusted-frame.spec.ts)
- [`plugin-mcp-ipc-malformed-reply-reaches-helper.spec.ts`](./49-polish-bugfixes/plugin-mcp-ipc-malformed-reply-reaches-helper.spec.ts)
- [`plugin-mcp-malformed-reply-no-hang.spec.ts`](./49-polish-bugfixes/plugin-mcp-malformed-reply-no-hang.spec.ts)
- [`plugin-mcp-reload-cleanup.spec.ts`](./49-polish-bugfixes/plugin-mcp-reload-cleanup.spec.ts)
- [`plugin-mcp-unregister-aborts-invoke.spec.ts`](./49-polish-bugfixes/plugin-mcp-unregister-aborts-invoke.spec.ts)
- [`plugin-warning-cleared-on-transition.spec.ts`](./49-polish-bugfixes/plugin-warning-cleared-on-transition.spec.ts)
- [`plugins-changed-broadcast-send-throw.spec.ts`](./49-polish-bugfixes/plugins-changed-broadcast-send-throw.spec.ts)
- [`popout-consumers-use-helper.spec.ts`](./49-polish-bugfixes/popout-consumers-use-helper.spec.ts)
- [`popout-url-detection.spec.ts`](./49-polish-bugfixes/popout-url-detection.spec.ts)
- [`popout-window-resource-cleanup.spec.ts`](./49-polish-bugfixes/popout-window-resource-cleanup.spec.ts)
- [`quick-open-closed-no-walk.spec.tsx`](./49-polish-bugfixes/quick-open-closed-no-walk.spec.tsx)
- [`quick-open-scan-failed-distinct.spec.tsx`](./49-polish-bugfixes/quick-open-scan-failed-distinct.spec.tsx)
- [`quick-open-virtualized.spec.tsx`](./49-polish-bugfixes/quick-open-virtualized.spec.tsx)
- [`quit-cleanup-guard-reentry.spec.ts`](./49-polish-bugfixes/quit-cleanup-guard-reentry.spec.ts)
- [`read-file-non-utf8.spec.ts`](./49-polish-bugfixes/read-file-non-utf8.spec.ts)
- [`read-git-blob-bounds.spec.ts`](./49-polish-bugfixes/read-git-blob-bounds.spec.ts)
- [`rename-move-lstat-fail-closed.spec.ts`](./49-polish-bugfixes/rename-move-lstat-fail-closed.spec.ts)
- [`rename-no-silent-overwrite.spec.ts`](./49-polish-bugfixes/rename-no-silent-overwrite.spec.ts)
- [`request-scope-swallows-window-closed.spec.ts`](./49-polish-bugfixes/request-scope-swallows-window-closed.spec.ts)
- [`root-drop-partial-refresh.spec.ts`](./49-polish-bugfixes/root-drop-partial-refresh.spec.ts)
- [`save-external-change-conflict.spec.ts`](./49-polish-bugfixes/save-external-change-conflict.spec.ts)
- [`save-race-dirty-preserve.spec.ts`](./49-polish-bugfixes/save-race-dirty-preserve.spec.ts)
- [`scope-correlator-cancel-by-sender.spec.ts`](./49-polish-bugfixes/scope-correlator-cancel-by-sender.spec.ts)
- [`scope-grant-canonicalizes-path.spec.ts`](./49-polish-bugfixes/scope-grant-canonicalizes-path.spec.ts)
- [`scoped-app-shell-stream-early-break.spec.ts`](./49-polish-bugfixes/scoped-app-shell-stream-early-break.spec.ts)
- [`security-file-url-trust.spec.ts`](./49-polish-bugfixes/security-file-url-trust.spec.ts)
- [`security-http-mcp-session-subject.spec.ts`](./49-polish-bugfixes/security-http-mcp-session-subject.spec.ts)
- [`security-marketplace-token-main.spec.ts`](./49-polish-bugfixes/security-marketplace-token-main.spec.ts)
- [`security-stdio-socket-owner.spec.ts`](./49-polish-bugfixes/security-stdio-socket-owner.spec.ts)
- [`security-terminal-mcp-auth-gate.spec.ts`](./49-polish-bugfixes/security-terminal-mcp-auth-gate.spec.ts)
- [`security-terminal-mcp-capability.spec.ts`](./49-polish-bugfixes/security-terminal-mcp-capability.spec.ts)
- [`security-windows-stdio-pipe-per-user.spec.ts`](./49-polish-bugfixes/security-windows-stdio-pipe-per-user.spec.ts)
- [`semver-prerelease-precedence.spec.ts`](./49-polish-bugfixes/semver-prerelease-precedence.spec.ts)
- [`sessions-changed-broadcast-send-throw.spec.ts`](./49-polish-bugfixes/sessions-changed-broadcast-send-throw.spec.ts)
- [`settings-cross-window-sync.spec.ts`](./49-polish-bugfixes/settings-cross-window-sync.spec.ts)
- [`settings-search-lazy-subscribe.spec.tsx`](./49-polish-bugfixes/settings-search-lazy-subscribe.spec.tsx)
- [`settings-search-localized.spec.tsx`](./49-polish-bugfixes/settings-search-localized.spec.tsx)
- [`shell-exec-cap-drain.spec.ts`](./49-polish-bugfixes/shell-exec-cap-drain.spec.ts)
- [`shell-exec-cjk-bytes.spec.ts`](./49-polish-bugfixes/shell-exec-cjk-bytes.spec.ts)
- [`shell-exec-timeout-clamp.spec.ts`](./49-polish-bugfixes/shell-exec-timeout-clamp.spec.ts)
- [`shell-process-tree-kill.spec.ts`](./49-polish-bugfixes/shell-process-tree-kill.spec.ts)
- [`shell-stream-abort.spec.ts`](./49-polish-bugfixes/shell-stream-abort.spec.ts)
- [`shell-stream-concurrent-next.spec.ts`](./49-polish-bugfixes/shell-stream-concurrent-next.spec.ts)
- [`shell-stream-frame-trust.spec.ts`](./49-polish-bugfixes/shell-stream-frame-trust.spec.ts)
- [`shell-stream-reload-kills-children.spec.ts`](./49-polish-bugfixes/shell-stream-reload-kills-children.spec.ts)
- [`shell-stream-start-reject.spec.ts`](./49-polish-bugfixes/shell-stream-start-reject.spec.ts)
- [`sigkill-grace-timer-unref.spec.ts`](./49-polish-bugfixes/sigkill-grace-timer-unref.spec.ts)
- [`statusbar-agent-count-subscription.spec.tsx`](./49-polish-bugfixes/statusbar-agent-count-subscription.spec.tsx)
- [`statusbar-narrow-subscription.spec.tsx`](./49-polish-bugfixes/statusbar-narrow-subscription.spec.tsx)
- [`statusbar-stats-memoized.spec.tsx`](./49-polish-bugfixes/statusbar-stats-memoized.spec.tsx)
- [`stdio-cli-stable-copy-readonly-reinstalled.spec.ts`](./49-polish-bugfixes/stdio-cli-stable-copy-readonly-reinstalled.spec.ts)
- [`stdio-close-no-hang.spec.ts`](./49-polish-bugfixes/stdio-close-no-hang.spec.ts)
- [`stdio-stale-window-binding.spec.ts`](./49-polish-bugfixes/stdio-stale-window-binding.spec.ts)
- [`stop-hook-unknown-window-no-crosstalk.spec.ts`](./49-polish-bugfixes/stop-hook-unknown-window-no-crosstalk.spec.ts)
- [`stop-hook-window-close.spec.ts`](./49-polish-bugfixes/stop-hook-window-close.spec.ts)
- [`switch-root-keep-dirty-tab.spec.ts`](./49-polish-bugfixes/switch-root-keep-dirty-tab.spec.ts)
- [`terminal-chunk-warmup.spec.ts`](./49-polish-bugfixes/terminal-chunk-warmup.spec.ts)
- [`terminal-create-reserve-before-spawn.spec.ts`](./49-polish-bugfixes/terminal-create-reserve-before-spawn.spec.ts)
- [`terminal-exit-clears-loading.spec.ts`](./49-polish-bugfixes/terminal-exit-clears-loading.spec.ts)
- [`terminal-exit-flush.spec.ts`](./49-polish-bugfixes/terminal-exit-flush.spec.ts)
- [`terminal-new-waits-hydration.spec.ts`](./49-polish-bugfixes/terminal-new-waits-hydration.spec.ts)
- [`terminal-panel-fallback-i18n.spec.tsx`](./49-polish-bugfixes/terminal-panel-fallback-i18n.spec.tsx)
- [`terminal-panel-title-subscription.spec.tsx`](./49-polish-bugfixes/terminal-panel-title-subscription.spec.tsx)
- [`terminal-quit-shutdown-gate.spec.ts`](./49-polish-bugfixes/terminal-quit-shutdown-gate.spec.ts)
- [`terminal-readhistory-after-unmount.spec.ts`](./49-polish-bugfixes/terminal-readhistory-after-unmount.spec.ts)
- [`terminal-search-hotkey-after-reinit.spec.ts`](./49-polish-bugfixes/terminal-search-hotkey-after-reinit.spec.ts)
- [`terminal-sessions-title-counter-cleanup.spec.ts`](./49-polish-bugfixes/terminal-sessions-title-counter-cleanup.spec.ts)
- [`terminal-sync-late-list-no-clobber.spec.tsx`](./49-polish-bugfixes/terminal-sync-late-list-no-clobber.spec.tsx)
- [`terminal-sync-workspace-filter.spec.tsx`](./49-polish-bugfixes/terminal-sync-workspace-filter.spec.tsx)
- [`titlebar-narrow-subscription.spec.tsx`](./49-polish-bugfixes/titlebar-narrow-subscription.spec.tsx)
- [`toast-dismiss-i18n.spec.tsx`](./49-polish-bugfixes/toast-dismiss-i18n.spec.tsx)
- [`trash-uses-canonical-removeitems.spec.ts`](./49-polish-bugfixes/trash-uses-canonical-removeitems.spec.ts)
- [`uninstall-id-traversal.spec.ts`](./49-polish-bugfixes/uninstall-id-traversal.spec.ts)
- [`uninstall-scope-cleanup-fail-closed.spec.ts`](./49-polish-bugfixes/uninstall-scope-cleanup-fail-closed.spec.ts)
- [`uninstall-scope-persist-race.spec.ts`](./49-polish-bugfixes/uninstall-scope-persist-race.spec.ts)
- [`watch-error-evict.spec.ts`](./49-polish-bugfixes/watch-error-evict.spec.ts)
- [`watch-pool-evict-after-create.spec.ts`](./49-polish-bugfixes/watch-pool-evict-after-create.spec.ts)
- [`watch-unwatch-owner-ownership.spec.ts`](./49-polish-bugfixes/watch-unwatch-owner-ownership.spec.ts)
- [`windows-tree-kill-order.spec.ts`](./49-polish-bugfixes/windows-tree-kill-order.spec.ts)

## [50 · Agent Debug Engine MVP](./50-agent-debug-engine-mvp/README.md)

- [`build-fetches-debug-adapter.spec.ts`](./50-agent-debug-engine-mvp/build-fetches-debug-adapter.spec.ts)
- [`dap-framing.spec.ts`](./50-agent-debug-engine-mvp/dap-framing.spec.ts)
- [`debug-auth-hint-code-exec.spec.ts`](./50-agent-debug-engine-mvp/debug-auth-hint-code-exec.spec.ts)
- [`debug-child-no-configuration-done-after-session-ended.spec.ts`](./50-agent-debug-engine-mvp/debug-child-no-configuration-done-after-session-ended.spec.ts)
- [`debug-child-no-launch-after-session-ended.spec.ts`](./50-agent-debug-engine-mvp/debug-child-no-launch-after-session-ended.spec.ts)
- [`debug-launch-nul.spec.ts`](./50-agent-debug-engine-mvp/debug-launch-nul.spec.ts)
- [`debug-no-launch-after-session-ended.spec.ts`](./50-agent-debug-engine-mvp/debug-no-launch-after-session-ended.spec.ts)
- [`debug-schemas.spec.ts`](./50-agent-debug-engine-mvp/debug-schemas.spec.ts)
- [`debug-session-tools-fail-after-session-ended.spec.ts`](./50-agent-debug-engine-mvp/debug-session-tools-fail-after-session-ended.spec.ts)
- [`debug-sibling-bounds.spec.ts`](./50-agent-debug-engine-mvp/debug-sibling-bounds.spec.ts)
- [`debug-stack-bounds.spec.ts`](./50-agent-debug-engine-mvp/debug-stack-bounds.spec.ts)
- [`debug-tools-rejected-while-stopping.spec.ts`](./50-agent-debug-engine-mvp/debug-tools-rejected-while-stopping.spec.ts)
- [`fetch-debug-adapter-cache.spec.ts`](./50-agent-debug-engine-mvp/fetch-debug-adapter-cache.spec.ts)
- [`mcp-debug-host.spec.ts`](./50-agent-debug-engine-mvp/mcp-debug-host.spec.ts)
- [`pause-while-stopping.spec.ts`](./50-agent-debug-engine-mvp/pause-while-stopping.spec.ts)
- [`resolve-thread-after-stop-pressed.spec.ts`](./50-agent-debug-engine-mvp/resolve-thread-after-stop-pressed.spec.ts)
- [`resume-stack-threads-in-flight-when-session-ends.spec.ts`](./50-agent-debug-engine-mvp/resume-stack-threads-in-flight-when-session-ends.spec.ts)
- [`revoke-covers-inflight-launch.spec.ts`](./50-agent-debug-engine-mvp/revoke-covers-inflight-launch.spec.ts)
- [`set-breakpoint-child-sync-after-session-ended.spec.ts`](./50-agent-debug-engine-mvp/set-breakpoint-child-sync-after-session-ended.spec.ts)
- [`set-breakpoint-in-flight-when-session-ends.spec.ts`](./50-agent-debug-engine-mvp/set-breakpoint-in-flight-when-session-ends.spec.ts)
- [`stdio-caller-closed.spec.ts`](./50-agent-debug-engine-mvp/stdio-caller-closed.spec.ts)
- [`terminal-token-revoke-kills-debug.spec.ts`](./50-agent-debug-engine-mvp/terminal-token-revoke-kills-debug.spec.ts)
- [`variables-expand-in-flight-when-session-ends.spec.ts`](./50-agent-debug-engine-mvp/variables-expand-in-flight-when-session-ends.spec.ts)
- [`wait-for-stop-while-stopping.spec.ts`](./50-agent-debug-engine-mvp/wait-for-stop-while-stopping.spec.ts)

## [topic-51 debug breakpoint UI](./51-debug-breakpoint-ui/README.md)

- [`debug-panel-navigation.spec.tsx`](./51-debug-breakpoint-ui/debug-panel-navigation.spec.tsx)
- [`debug-panel.spec.tsx`](./51-debug-breakpoint-ui/debug-panel.spec.tsx)
- [`debug-store.spec.ts`](./51-debug-breakpoint-ui/debug-store.spec.ts)
- [`debug-sync-boot.spec.ts`](./51-debug-breakpoint-ui/debug-sync-boot.spec.ts)
- [`debug-view-get-stack.spec.ts`](./51-debug-breakpoint-ui/debug-view-get-stack.spec.ts)
- [`debug-view-get-variables.spec.ts`](./51-debug-breakpoint-ui/debug-view-get-variables.spec.ts)
- [`decorations.spec.tsx`](./51-debug-breakpoint-ui/decorations.spec.tsx)
- [`fetch-failure-feedback.spec.tsx`](./51-debug-breakpoint-ui/fetch-failure-feedback.spec.tsx)
- [`reveal-in-scroll-parent.spec.ts`](./51-debug-breakpoint-ui/reveal-in-scroll-parent.spec.ts)
- [`sync.spec.tsx`](./51-debug-breakpoint-ui/sync.spec.tsx)

## [AgentAuthPrompt(Agent MCP 授权弹窗)](./agent-auth-prompt/README.md)

- [`agent-auth-prompt.spec.tsx`](./agent-auth-prompt/agent-auth-prompt.spec.tsx)
- [`popout-hint.spec.tsx`](./agent-auth-prompt/popout-hint.spec.tsx)

## [agent-auth-prompt-throttle(agent 授权弹窗被拒后有冷却,不能循环弹窗诱导误点)](./agent-auth-prompt-throttle/README.md)

- [`clock-rewind.spec.ts`](./agent-auth-prompt-throttle/clock-rewind.spec.ts)
- [`main-throttle.spec.ts`](./agent-auth-prompt-throttle/main-throttle.spec.ts)
- [`prompt-early-click-focus.spec.tsx`](./agent-auth-prompt-throttle/prompt-early-click-focus.spec.tsx)
- [`prompt-grant-feedback.spec.tsx`](./agent-auth-prompt-throttle/prompt-grant-feedback.spec.tsx)
- [`prompt-grant-guard.spec.tsx`](./agent-auth-prompt-throttle/prompt-grant-guard.spec.tsx)
- [`prompt-keyboard-grant-guard.spec.tsx`](./agent-auth-prompt-throttle/prompt-keyboard-grant-guard.spec.tsx)
- [`renderer-ready-handshake.spec.ts`](./agent-auth-prompt-throttle/renderer-ready-handshake.spec.ts)
- [`renderer-reload.spec.ts`](./agent-auth-prompt-throttle/renderer-reload.spec.ts)
- [`store-slots.spec.ts`](./agent-auth-prompt-throttle/store-slots.spec.ts)
- [`timeout-occupancy.spec.ts`](./agent-auth-prompt-throttle/timeout-occupancy.spec.ts)

## [agent-auth-respond-schema (E146)](./agent-auth-respond-schema/README.md)

- [`agent-auth-respond-schema.spec.ts`](./agent-auth-respond-schema/agent-auth-respond-schema.spec.ts)

## [agent-auth-service](./agent-auth-service/README.md)

- [`agent-auth-service.spec.ts`](./agent-auth-service/agent-auth-service.spec.ts)
- [`attention.spec.ts`](./agent-auth-service/attention.spec.ts)
- [`caller-terminal.spec.ts`](./agent-auth-service/caller-terminal.spec.ts)

## [agent-create-as-new-panel](./agent-create-as-new-panel/README.md)

- [`addpanel-position.spec.ts`](./agent-create-as-new-panel/addpanel-position.spec.ts)

## [agent-terminal-mcp-auth (Agent Terminal MCP Phase 2)](./agent-terminal-mcp-auth/README.md)

- [`auth-store.spec.ts`](./agent-terminal-mcp-auth/auth-store.spec.ts)
- [`revoke-copy-matches-behavior.spec.ts`](./agent-terminal-mcp-auth/revoke-copy-matches-behavior.spec.ts)
- [`revoke-global-count.spec.ts`](./agent-terminal-mcp-auth/revoke-global-count.spec.ts)

## [agent-terminal-mcp-await-stop-hook](./agent-terminal-mcp-await-stop-hook/README.md)

- [`await-stop-hook.spec.ts`](./agent-terminal-mcp-await-stop-hook/await-stop-hook.spec.ts)

## [agent-terminal-mcp-create-session (Agent Terminal MCP Phase 2 + P3 autorun)](./agent-terminal-mcp-create-session/README.md)

- [`agent-create-session.spec.ts`](./agent-terminal-mcp-create-session/agent-create-session.spec.ts)
- [`create-session.spec.ts`](./agent-terminal-mcp-create-session/create-session.spec.ts)
- [`revoke-cancels-inflight.spec.ts`](./agent-terminal-mcp-create-session/revoke-cancels-inflight.spec.ts)

## [agent-terminal-mcp-dispatcher (Agent Terminal MCP Phase 4+)](./agent-terminal-mcp-dispatcher/README.md)

- [`dispatcher.spec.ts`](./agent-terminal-mcp-dispatcher/dispatcher.spec.ts)

## [agent-terminal-mcp-host (Agent Terminal MCP Phase 1)](./agent-terminal-mcp-host/README.md)

- [`host.spec.ts`](./agent-terminal-mcp-host/host.spec.ts)
- [`http-inflight-revoke.spec.ts`](./agent-terminal-mcp-host/http-inflight-revoke.spec.ts)

## [agent-terminal-mcp-install-stop-hook](./agent-terminal-mcp-install-stop-hook/README.md)

- [`hook-events-dir-chmod-unsupported.spec.ts`](./agent-terminal-mcp-install-stop-hook/hook-events-dir-chmod-unsupported.spec.ts)
- [`install-stop-hook-private-perms.spec.ts`](./agent-terminal-mcp-install-stop-hook/install-stop-hook-private-perms.spec.ts)
- [`install-stop-hook-read-error-fail-closed.spec.ts`](./agent-terminal-mcp-install-stop-hook/install-stop-hook-read-error-fail-closed.spec.ts)
- [`install-stop-hook-shell-quoting.spec.ts`](./agent-terminal-mcp-install-stop-hook/install-stop-hook-shell-quoting.spec.ts)
- [`install-stop-hook-symlink-race.spec.ts`](./agent-terminal-mcp-install-stop-hook/install-stop-hook-symlink-race.spec.ts)
- [`install-stop-hook-symlink-refused.spec.ts`](./agent-terminal-mcp-install-stop-hook/install-stop-hook-symlink-refused.spec.ts)
- [`install-stop-hook-workspace-scope.spec.ts`](./agent-terminal-mcp-install-stop-hook/install-stop-hook-workspace-scope.spec.ts)
- [`install-stop-hook.spec.ts`](./agent-terminal-mcp-install-stop-hook/install-stop-hook.spec.ts)
- [`read-capped-nofollow.spec.ts`](./agent-terminal-mcp-install-stop-hook/read-capped-nofollow.spec.ts)

## [agent-terminal-mcp-kill (Agent Terminal MCP Phase 4)](./agent-terminal-mcp-kill/README.md)

- [`kill.spec.ts`](./agent-terminal-mcp-kill/kill.spec.ts)

## [agent-terminal-mcp-list-sessions (Agent Terminal MCP Phase 1)](./agent-terminal-mcp-list-sessions/README.md)

- [`list-sessions.spec.ts`](./agent-terminal-mcp-list-sessions/list-sessions.spec.ts)

## [agent-terminal-mcp-press-key (Agent Terminal MCP P4+)](./agent-terminal-mcp-press-key/README.md)

- [`press-key.spec.ts`](./agent-terminal-mcp-press-key/press-key.spec.ts)

## [agent-terminal-mcp-read-output (Agent Terminal MCP Phase 3)](./agent-terminal-mcp-read-output/README.md)

- [`read-output.spec.ts`](./agent-terminal-mcp-read-output/read-output.spec.ts)

## [agent-terminal-mcp-send-input (Agent Terminal MCP Phase 3)](./agent-terminal-mcp-send-input/README.md)

- [`send-input.spec.ts`](./agent-terminal-mcp-send-input/send-input.spec.ts)

## [agent-terminal-mcp-send-text (Agent Terminal MCP P4+)](./agent-terminal-mcp-send-text/README.md)

- [`send-text.spec.ts`](./agent-terminal-mcp-send-text/send-text.spec.ts)

## [agent-terminal-mcp-stdio-framing (Agent Terminal MCP Stdio Transport)](./agent-terminal-mcp-stdio-framing/README.md) `[contract]`

- [`framing.spec.ts`](./agent-terminal-mcp-stdio-framing/framing.spec.ts)

## [动画落点契约 (M3)](./animation-contracts/README.md) `[contract]`

- [`contracts.spec.ts`](./animation-contracts/contracts.spec.ts)
- [`lazy-motion.spec.tsx`](./animation-contracts/lazy-motion.spec.tsx)
- [`motion-guards.spec.ts`](./animation-contracts/motion-guards.spec.ts)

## [应用菜单栏补全 + 「首选项:打开键盘快捷方式」](./app-menu-bar/README.md)

- [`menu-command-routing.spec.ts`](./app-menu-bar/menu-command-routing.spec.ts)
- [`menu-keybindings.spec.ts`](./app-menu-bar/menu-keybindings.spec.ts)
- [`menu-template.spec.ts`](./app-menu-bar/menu-template.spec.ts)
- [`menu-undo-routing.spec.ts`](./app-menu-bar/menu-undo-routing.spec.ts)
- [`open-keybindings.spec.tsx`](./app-menu-bar/open-keybindings.spec.tsx)

## [assert-json-value-sparse (E183)](./assert-json-value-sparse/README.md)

- [`sparse-array.spec.ts`](./assert-json-value-sparse/sparse-array.spec.ts)

## [attach-target-bounds](./attach-target-bounds/)

- [`attach-target-bounds.spec.ts`](./attach-target-bounds/attach-target-bounds.spec.ts)

## [bdd-index-integrity](./bdd-index-integrity/README.md)

- [`bdd-index-integrity.spec.ts`](./bdd-index-integrity/bdd-index-integrity.spec.ts)

## [bounded-input-preflight(E255/E256/E257 schema-阶段放大族)](./bounded-input-preflight/README.md)

- [`plugin-mcp-reply-preflight.spec.ts`](./bounded-input-preflight/plugin-mcp-reply-preflight.spec.ts)
- [`shared-helper.spec.ts`](./bounded-input-preflight/shared-helper.spec.ts)

## [byte-capped-buffer (E131)](./byte-capped-buffer/README.md)

- [`byte-capped-buffer.spec.ts`](./byte-capped-buffer/byte-capped-buffer.spec.ts)

## [cap-joined-messages(错误串放大族)](./cap-joined-messages/README.md)

- [`cap-joined-messages.spec.ts`](./cap-joined-messages/cap-joined-messages.spec.ts)

## [CategoryTabContent(Settings 内通用 category 渲染器)](./category-tab-content/README.md)

- [`category-tab-content.spec.tsx`](./category-tab-content/category-tab-content.spec.tsx)

## [标题栏 / 状态栏 / 窗口标题跟随活动面板(VSCode 对齐)](./chrome-active-panel/README.md)

- [`chrome-active-panel.spec.tsx`](./chrome-active-panel/chrome-active-panel.spec.tsx)
- [`popout-title-locale-switch.spec.tsx`](./chrome-active-panel/popout-title-locale-switch.spec.tsx)
- [`popout-window-titles.spec.tsx`](./chrome-active-panel/popout-window-titles.spec.tsx)

## [chrome-select-none(界面外框的标题栏 / tab 栏不可选中文字)](./chrome-select-none/README.md)

- [`chrome-select-none.spec.tsx`](./chrome-select-none/chrome-select-none.spec.tsx)

## [清除最近打开 / 编辑器历史 / 命令历史(隐私)](./clear-recent-history/README.md)

- [`clear-history.spec.tsx`](./clear-recent-history/clear-history.spec.tsx)

## [cli-args-folder (Issue #45)](./cli-args-folder/README.md)

- [`cli-args-folder.spec.ts`](./cli-args-folder/cli-args-folder.spec.ts)

## [co-api(Continuo UI 内部 IPC 入口)](./co-api/README.md) `[contract]`

- [`co-api.spec.ts`](./co-api/co-api.spec.ts)

## [code-editor-language](./code-editor-language/README.md)

- [`code-editor-language.spec.tsx`](./code-editor-language/code-editor-language.spec.tsx)
- [`crlf-huge-block.spec.ts`](./code-editor-language/crlf-huge-block.spec.ts)
- [`deep-nesting-parse-overflow.spec.tsx`](./code-editor-language/deep-nesting-parse-overflow.spec.tsx)
- [`diff-language.spec.tsx`](./code-editor-language/diff-language.spec.tsx)
- [`format-deep-json.spec.ts`](./code-editor-language/format-deep-json.spec.ts)
- [`format-wide-deep-json.spec.ts`](./code-editor-language/format-wide-deep-json.spec.ts)
- [`huge-block-fence-container.spec.tsx`](./code-editor-language/huge-block-fence-container.spec.tsx)
- [`huge-block-fence-heading.spec.ts`](./code-editor-language/huge-block-fence-heading.spec.ts)
- [`huge-block-fence-mismatch.spec.ts`](./code-editor-language/huge-block-fence-mismatch.spec.ts)
- [`indented-code-key.spec.tsx`](./code-editor-language/indented-code-key.spec.tsx)
- [`log-and-json-lines.spec.tsx`](./code-editor-language/log-and-json-lines.spec.tsx)
- [`log-hyphen-name.spec.ts`](./code-editor-language/log-hyphen-name.spec.ts)
- [`log-hyphen-run.spec.ts`](./code-editor-language/log-hyphen-run.spec.ts)
- [`long-line-language.spec.tsx`](./code-editor-language/long-line-language.spec.tsx)
- [`md-huge-leaf-block.spec.tsx`](./code-editor-language/md-huge-leaf-block.spec.tsx)
- [`reload-huge-block.spec.tsx`](./code-editor-language/reload-huge-block.spec.tsx)

## [code-editor-theme](./code-editor-theme/README.md)

- [`code-editor-theme.spec.tsx`](./code-editor-theme/code-editor-theme.spec.tsx)
- [`current-line-fold-controls.spec.ts`](./code-editor-theme/current-line-fold-controls.spec.ts)

## [cold-start-drag-folder (Issue #45)](./cold-start-drag-folder/README.md)

- [`cold-start-drag-folder.spec.ts`](./cold-start-drag-folder/cold-start-drag-folder.spec.ts)
- [`reload-after-fresh.spec.ts`](./cold-start-drag-folder/reload-after-fresh.spec.ts)

## [色觉差异 / 强制颜色下的非颜色线索](./color-vision-cues/README.md)

- [`editor-forced-colors.spec.ts`](./color-vision-cues/editor-forced-colors.spec.ts)
- [`terminal-min-contrast.spec.ts`](./color-vision-cues/terminal-min-contrast.spec.ts)
- [`toast-severity-icons.spec.tsx`](./color-vision-cues/toast-severity-icons.spec.tsx)

## [column-resize (Sidebar 拖拽改宽)](./column-resize/README.md)

- [`compute.spec.ts`](./column-resize/compute.spec.ts)

## [combobox-virtual-activedescendant](./combobox-virtual-activedescendant/)

- [`virtual-window.spec.tsx`](./combobox-virtual-activedescendant/virtual-window.spec.tsx)

## [命令可发现性:应用菜单随界面语言 + 常用动作进命令面板(VSCode 对齐)](./command-discoverability/README.md)

- [`app-menu.spec.ts`](./command-discoverability/app-menu.spec.ts)
- [`commands-behavior.spec.tsx`](./command-discoverability/commands-behavior.spec.tsx)
- [`explorer-tree-actions.spec.tsx`](./command-discoverability/explorer-tree-actions.spec.tsx)
- [`window-commands-popout.spec.ts`](./command-discoverability/window-commands-popout.spec.ts)
- [`window-view-action-ipc.spec.ts`](./command-discoverability/window-view-action-ipc.spec.ts)
- [`workbench-commands.spec.ts`](./command-discoverability/workbench-commands.spec.ts)

## [command-hotkey-live-lookup](./command-hotkey-live-lookup/)

- [`live-lookup.spec.tsx`](./command-hotkey-live-lookup/live-lookup.spec.tsx)

## [command-hotkeys(全局快捷键派发)](./command-hotkeys/README.md)

- [`command-hotkeys.spec.ts`](./command-hotkeys/command-hotkeys.spec.ts)

## [command-palette(⌘P 浮层 / 模糊搜索 / 键盘导航)](./command-palette/README.md)

- [`CommandPalette.spec.tsx`](./command-palette/CommandPalette.spec.tsx)
- [`command-palette-dotted-i-query-plain-i-highlight.spec.tsx`](./command-palette/command-palette-dotted-i-query-plain-i-highlight.spec.tsx)
- [`command-palette-dotted-i-word-highlight.spec.tsx`](./command-palette/command-palette-dotted-i-word-highlight.spec.tsx)
- [`command-palette-emoji-query-no-cross-codepoint-match.spec.ts`](./command-palette/command-palette-emoji-query-no-cross-codepoint-match.spec.ts)
- [`command-palette-lowercased-dotted-i-query-highlight.spec.tsx`](./command-palette/command-palette-lowercased-dotted-i-query-highlight.spec.tsx)
- [`fuzzy.spec.ts`](./command-palette/fuzzy.spec.ts)
- [`hotkey.spec.tsx`](./command-palette/hotkey.spec.tsx)
- [`store.spec.ts`](./command-palette/store.spec.ts)
- [`word-filter.spec.ts`](./command-palette/word-filter.spec.ts)

## [command-palette-recent(命令面板最近执行)](./command-palette-recent/README.md)

- [`recent.spec.ts`](./command-palette-recent/recent.spec.ts)

## [command-secondary-hotkeys](./command-secondary-hotkeys/README.md)

- [`command-secondary-hotkeys.spec.tsx`](./command-secondary-hotkeys/command-secondary-hotkeys.spec.tsx)

## [配置显示语言(workbench.action.configureLocale)](./configure-locale/README.md)

- [`configure-locale.spec.tsx`](./configure-locale/configure-locale.spec.tsx)

## [ConfirmDialog(通用确认对话框)](./confirm-dialog/README.md)

- [`confirm-dialog-keyboard.spec.tsx`](./confirm-dialog/confirm-dialog-keyboard.spec.tsx)
- [`confirm-dialog.spec.tsx`](./confirm-dialog/confirm-dialog.spec.tsx)
- [`overwrite-confirm-focus.spec.tsx`](./confirm-dialog/overwrite-confirm-focus.spec.tsx)

## [core-plugins(内置插件)](./core-plugins/README.md)

- [`core-plugins.spec.ts`](./core-plugins/core-plugins.spec.ts)
- [`settings-chunk-parallel.spec.tsx`](./core-plugins/settings-chunk-parallel.spec.tsx)

## [CreateInput(Explorer 新建文件 / 文件夹 sticky bar)](./create-input/README.md)

- [`create-input.spec.tsx`](./create-input/create-input.spec.tsx)

## [create-user-terminal(新建 user terminal 共用流程)](./create-user-terminal/README.md)

- [`create-user-terminal.spec.ts`](./create-user-terminal/create-user-terminal.spec.ts)

## [ct-b3-socket-safety](./ct-b3-socket-safety/)

- [`socket-safety.spec.ts`](./ct-b3-socket-safety/socket-safety.spec.ts)

## [debounce(尾随防抖,可选 maxWait)](./debounce/README.md)

- [`debounce.spec.ts`](./debounce/debounce.spec.ts)

## [debug-adapter-crash(调试适配器意外退出 → 结束会话并提示)](./debug-adapter-crash/README.md)

- [`dap-client-connection-lost.spec.ts`](./debug-adapter-crash/dap-client-connection-lost.spec.ts)
- [`debug-launch-adapter-killed-before-initialized.spec.ts`](./debug-adapter-crash/debug-launch-adapter-killed-before-initialized.spec.ts)
- [`debug-service-adapter-loss.spec.ts`](./debug-adapter-crash/debug-service-adapter-loss.spec.ts)
- [`debug-store-adapter-crash.spec.ts`](./debug-adapter-crash/debug-store-adapter-crash.spec.ts)

## [debug-adapter-temp-dir(调试适配器不在系统临时目录留下空目录)](./debug-adapter-temp-dir/README.md)

- [`adapter-storage-dir.spec.ts`](./debug-adapter-temp-dir/adapter-storage-dir.spec.ts)

## [debug-user-controls · 用户接管调试会话 / 调试控制台 / 停下时自动定位](./debug-user-controls/README.md)

- [`background-open.spec.ts`](./debug-user-controls/background-open.spec.ts)
- [`breakpoint-added-then-edited-before-push.spec.tsx`](./debug-user-controls/breakpoint-added-then-edited-before-push.spec.tsx)
- [`breakpoint-added-then-edited-twice-before-move-reply.spec.tsx`](./debug-user-controls/breakpoint-added-then-edited-twice-before-move-reply.spec.tsx)
- [`breakpoint-gutter.spec.tsx`](./debug-user-controls/breakpoint-gutter.spec.tsx)
- [`breakpoint-tracking.spec.tsx`](./debug-user-controls/breakpoint-tracking.spec.tsx)
- [`debug-auto-reveal.spec.ts`](./debug-user-controls/debug-auto-reveal.spec.ts)
- [`debug-console.spec.tsx`](./debug-user-controls/debug-console.spec.tsx)
- [`debug-ipc-and-mcp.spec.ts`](./debug-user-controls/debug-ipc-and-mcp.spec.ts)
- [`debug-scope-loaded-during-evaluate-refresh.spec.tsx`](./debug-user-controls/debug-scope-loaded-during-evaluate-refresh.spec.tsx)
- [`debug-service-user-controls.spec.ts`](./debug-user-controls/debug-service-user-controls.spec.ts)
- [`debug-toolbar-keys.spec.tsx`](./debug-user-controls/debug-toolbar-keys.spec.tsx)
- [`debug-variables-refresh-discarded-by-other-session-evaluate.spec.ts`](./debug-user-controls/debug-variables-refresh-discarded-by-other-session-evaluate.spec.ts)
- [`debug-variables-stale-after-evaluate-refresh.spec.ts`](./debug-user-controls/debug-variables-stale-after-evaluate-refresh.spec.ts)
- [`file-changes-wiring.spec.ts`](./debug-user-controls/file-changes-wiring.spec.ts)

## [装饰层契约 (M4)](./decor-contracts/README.md) `[contract]`

- [`beams-reduced-motion-render.spec.tsx`](./decor-contracts/beams-reduced-motion-render.spec.tsx)
- [`beams-reduced-motion.spec.ts`](./decor-contracts/beams-reduced-motion.spec.ts)
- [`license.spec.ts`](./decor-contracts/license.spec.ts)

## [shell decor / Splash / PopoutHost 装饰组件](./decor-shell/README.md)

- [`decor-shell.spec.tsx`](./decor-shell/decor-shell.spec.tsx)
- [`splash-lifecycle.spec.tsx`](./decor-shell/splash-lifecycle.spec.tsx)

## [design-system](./design-system/README.md)

- [`components.spec.tsx`](./design-system/components.spec.tsx)
- [`contrast.spec.ts`](./design-system/contrast.spec.ts)
- [`roving-index.spec.ts`](./design-system/roving-index.spec.ts)
- [`style-contracts.spec.ts`](./design-system/style-contracts.spec.ts)
- [`theme-provider.spec.tsx`](./design-system/theme-provider.spec.tsx)
- [`tokens.spec.ts`](./design-system/tokens.spec.ts)

## [design Modal — focus trap / overlay / escape / tab cycle](./design-system-modal/README.md)

- [`modal-drag-block.spec.tsx`](./design-system-modal/modal-drag-block.spec.tsx)
- [`modal-sync-initial-focus.spec.tsx`](./design-system-modal/modal-sync-initial-focus.spec.tsx)
- [`modal-viewport.spec.ts`](./design-system-modal/modal-viewport.spec.ts)
- [`modal.spec.tsx`](./design-system-modal/modal.spec.tsx)

## [design ProgressBar(视图顶部的不确定进度细条)](./design-system-progress-bar/README.md)

- [`progress-bar.spec.tsx`](./design-system-progress-bar/progress-bar.spec.tsx)

## [design Switch(开关)](./design-system-switch/README.md)

- [`switch.spec.tsx`](./design-system-switch/switch.spec.tsx)

## [design Tabs(垂直 tab 列表)](./design-system-tabs/README.md)

- [`tabs.spec.tsx`](./design-system-tabs/tabs.spec.tsx)

## [窗口缩放比例(devicePixelRatio)变化后重算像素相关布局](./device-pixel-ratio-change/README.md)

- [`device-pixel-ratio.spec.ts`](./device-pixel-ratio-change/device-pixel-ratio.spec.ts)
- [`terminal-window-reattach.spec.ts`](./device-pixel-ratio-change/terminal-window-reattach.spec.ts)

## [对话框的可访问说明(aria-describedby / alertdialog)](./dialog-accessible-description/README.md)

- [`dialog-description.spec.tsx`](./dialog-accessible-description/dialog-description.spec.tsx)

## [原生对话框挂在发起窗口上](./dialog-parent-window/README.md)

- [`dialog-parent-window.spec.ts`](./dialog-parent-window/dialog-parent-window.spec.ts)

## [dirty-close-confirm](./dirty-close-confirm/README.md)

- [`close-confirm-flow.spec.ts`](./dirty-close-confirm/close-confirm-flow.spec.ts)
- [`close-discard-late-dirty.spec.tsx`](./dirty-close-confirm/close-discard-late-dirty.spec.tsx)
- [`close-save-inflight-single-write.spec.tsx`](./dirty-close-confirm/close-save-inflight-single-write.spec.tsx)
- [`dirty-close-dialog.spec.ts`](./dirty-close-confirm/dirty-close-dialog.spec.ts)
- [`dockshell-save-on-close.spec.tsx`](./dirty-close-confirm/dockshell-save-on-close.spec.tsx)
- [`quit-window-destroyed.spec.ts`](./dirty-close-confirm/quit-window-destroyed.spec.ts)
- [`renderer-dirty-close.spec.ts`](./dirty-close-confirm/renderer-dirty-close.spec.ts)

## [dock-api-ref(DockviewApi 单例 + focus/openOrFocus)](./dock-api-ref/README.md) `[contract]`

- [`dock-api-ref.spec.ts`](./dock-api-ref/dock-api-ref.spec.ts)

## [Dock 组不随面板内容滚动(标签栏固定,只滚内容)](./dock-group-scroll-containment/README.md)

- [`group-scroll-containment.spec.ts`](./dock-group-scroll-containment/group-scroll-containment.spec.ts)

## [dock-group-sizes(只用鼠标调整组大小:双击分隔条等分 / 双击 tab 展开 / 最大化组)](./dock-group-sizes/README.md)

- [`group-sizes.spec.ts`](./dock-group-sizes/group-sizes.spec.ts)
- [`group-split-sizing.spec.ts`](./dock-group-sizes/group-split-sizing.spec.ts)
- [`sash-drag-cursor.spec.ts`](./dock-group-sizes/sash-drag-cursor.spec.ts)
- [`tab-double-click.spec.tsx`](./dock-group-sizes/tab-double-click.spec.tsx)

## [dock-layout-json-safe-write — 布局写盘前清洗成 JSON-safe](./dock-layout-json-safe-write/README.md)

- [`make-json-safe.spec.ts`](./dock-layout-json-safe-write/make-json-safe.spec.ts)

## [dock-layout-per-window-seq](./dock-layout-per-window-seq/README.md)

- [`atomic-write.spec.ts`](./dock-layout-per-window-seq/atomic-write.spec.ts)
- [`close-flush.spec.ts`](./dock-layout-per-window-seq/close-flush.spec.ts)
- [`deep-layout-shared-refs.spec.ts`](./dock-layout-per-window-seq/deep-layout-shared-refs.spec.ts)
- [`deep-layout.spec.ts`](./dock-layout-per-window-seq/deep-layout.spec.ts)
- [`file-mutex.spec.ts`](./dock-layout-per-window-seq/file-mutex.spec.ts)
- [`layout-ipc.spec.ts`](./dock-layout-per-window-seq/layout-ipc.spec.ts)
- [`merge-preserve-current-only.spec.ts`](./dock-layout-per-window-seq/merge-preserve-current-only.spec.ts)
- [`migrate-edge-paths.spec.ts`](./dock-layout-per-window-seq/migrate-edge-paths.spec.ts)
- [`persistence-v3.spec.ts`](./dock-layout-per-window-seq/persistence-v3.spec.ts)
- [`safe-handle-ctx.spec.ts`](./dock-layout-per-window-seq/safe-handle-ctx.spec.ts)
- [`window-seq-allocate.spec.ts`](./dock-layout-per-window-seq/window-seq-allocate.spec.ts)
- [`window-seq-service.spec.ts`](./dock-layout-per-window-seq/window-seq-service.spec.ts)

## [dock-layout-restore-feedback](./dock-layout-restore-feedback/)

- [`layout-restore-feedback.spec.tsx`](./dock-layout-restore-feedback/layout-restore-feedback.spec.tsx)

## [dock 不产生浮动组](./dock-no-floating-groups/README.md)

- [`dock-no-floating-groups.spec.tsx`](./dock-no-floating-groups/dock-no-floating-groups.spec.tsx)

## [dock-panel-error-boundary — 内置面板加载失败只影响该面板,可就地重试](./dock-panel-error-boundary/README.md)

- [`panel-error-boundary.spec.tsx`](./dock-panel-error-boundary/panel-error-boundary.spec.tsx)

## [同组切换 dock 面板:视口保持、点 tab 焦点进内容(VSCode 对齐)](./dock-panel-switch-keep-view/README.md)

- [`keep-scroll.spec.tsx`](./dock-panel-switch-keep-view/keep-scroll.spec.tsx)
- [`tab-click-focus.spec.tsx`](./dock-panel-switch-keep-view/tab-click-focus.spec.tsx)

## [dock-plugin-panel-placeholder — 未注册面板类型显示占位,布局不丢](./dock-plugin-panel-placeholder/README.md)

- [`plugin-panel-disabled-uninstalled.spec.tsx`](./dock-plugin-panel-placeholder/plugin-panel-disabled-uninstalled.spec.tsx)
- [`plugin-panel-focus.spec.tsx`](./dock-plugin-panel-placeholder/plugin-panel-focus.spec.tsx)
- [`plugin-panel-placeholder.spec.tsx`](./dock-plugin-panel-placeholder/plugin-panel-placeholder.spec.tsx)

## [dock-reconciler-api-rebuild — dock api 变化 / 布局恢复后终端 panel 全量重建](./dock-reconciler-api-rebuild/README.md)

- [`api-rebuild.spec.tsx`](./dock-reconciler-api-rebuild/api-rebuild.spec.tsx)
- [`restore-after-fromjson.spec.tsx`](./dock-reconciler-api-rebuild/restore-after-fromjson.spec.tsx)

## [dock-reconciler-seen-prune](./dock-reconciler-seen-prune/README.md)

- [`reload-then-switch-workspace-no-focus-steal.spec.tsx`](./dock-reconciler-seen-prune/reload-then-switch-workspace-no-focus-steal.spec.tsx)
- [`seen-prune.spec.tsx`](./dock-reconciler-seen-prune/seen-prune.spec.tsx)

## [dock-reconciler-windowid-filter](./dock-reconciler-windowid-filter/README.md)

- [`filter-pure-fn.spec.ts`](./dock-reconciler-windowid-filter/filter-pure-fn.spec.ts)
- [`ingress-filter.spec.ts`](./dock-reconciler-windowid-filter/ingress-filter.spec.ts)
- [`non-finite-windowid.spec.ts`](./dock-reconciler-windowid-filter/non-finite-windowid.spec.ts)
- [`ownership-immutability.spec.ts`](./dock-reconciler-windowid-filter/ownership-immutability.spec.ts)
- [`proxy-coapi-regression.spec.ts`](./dock-reconciler-windowid-filter/proxy-coapi-regression.spec.ts)
- [`runtime-guard.spec.ts`](./dock-reconciler-windowid-filter/runtime-guard.spec.ts)
- [`single-window-noop.spec.ts`](./dock-reconciler-windowid-filter/single-window-noop.spec.ts)
- [`warn-rate-limit.spec.ts`](./dock-reconciler-windowid-filter/warn-rate-limit.spec.ts)

## [dock-reset-layout — 「视图:重置布局」](./dock-reset-layout/README.md)

- [`reset-layout.spec.ts`](./dock-reset-layout/reset-layout.spec.ts)

## [dock 图层收进自身层叠上下文](./dock-stacking-context/README.md)

- [`dock-isolation.spec.tsx`](./dock-stacking-context/dock-isolation.spec.tsx)

## [dock-terminal-layout-strip — 持久化布局剥离终端 panel](./dock-terminal-layout-strip/README.md)

- [`strip-terminal-layout-restore.spec.ts`](./dock-terminal-layout-strip/strip-terminal-layout-restore.spec.ts)
- [`strip-terminal-layout.spec.ts`](./dock-terminal-layout-strip/strip-terminal-layout.spec.ts)

## [dock / 终端的焦点与组行为对齐 VSCode](./dock-terminal-vscode-focus/README.md)

- [`active-tab-visible.spec.ts`](./dock-terminal-vscode-focus/active-tab-visible.spec.ts)
- [`agent-panel-keeps-maximized.spec.ts`](./dock-terminal-vscode-focus/agent-panel-keeps-maximized.spec.ts)
- [`agent-terminal-group.spec.ts`](./dock-terminal-vscode-focus/agent-terminal-group.spec.ts)
- [`agent-terminal-keeps-focus.spec.ts`](./dock-terminal-vscode-focus/agent-terminal-keeps-focus.spec.ts)
- [`group-mru.spec.ts`](./dock-terminal-vscode-focus/group-mru.spec.ts)
- [`new-terminal-focus.spec.ts`](./dock-terminal-vscode-focus/new-terminal-focus.spec.ts)
- [`popout-reference.spec.ts`](./dock-terminal-vscode-focus/popout-reference.spec.ts)
- [`terminal-split-min-width.spec.ts`](./dock-terminal-vscode-focus/terminal-split-min-width.spec.ts)
- [`terminal-title-i18n.spec.ts`](./dock-terminal-vscode-focus/terminal-title-i18n.spec.ts)

## [DropdownMenu(触发按钮弹出的菜单)](./dropdown-menu/README.md)

- [`dropdown-menu.spec.tsx`](./dropdown-menu/dropdown-menu.spec.tsx)

## [e2e 不留下系统剪贴板改动](./e2e-clipboard-guard/README.md)

- [`e2e-clipboard-guard.spec.ts`](./e2e-clipboard-guard/e2e-clipboard-guard.spec.ts)
- [`mac-store-dir.spec.ts`](./e2e-clipboard-guard/mac-store-dir.spec.ts)

## [e2e 测试钩子就绪 = 应用已能响应按键](./e2e-test-hooks-ready/README.md)

- [`mounted-signal.spec.tsx`](./e2e-test-hooks-ready/mounted-signal.spec.tsx)

## [可编辑元素原生右键菜单](./edit-context-menu/README.md)

- [`edit-context-menu.spec.ts`](./edit-context-menu/edit-context-menu.spec.ts)
- [`editor-context-marker.spec.ts`](./edit-context-menu/editor-context-marker.spec.ts)
- [`keyboard-menu-main.spec.ts`](./edit-context-menu/keyboard-menu-main.spec.ts)
- [`keyboard-menu-renderer.spec.ts`](./edit-context-menu/keyboard-menu-renderer.spec.ts)

## [编辑区可访问名称(对齐 VSCode 编辑器名称,WCAG 4.1.2)](./editor-accessible-name/README.md)

- [`editor-accessible-name.spec.tsx`](./editor-accessible-name/editor-accessible-name.spec.tsx)

## [editor-action(EditorHeader 工具按钮贡献)](./editor-action/README.md)

- [`editor-action.spec.ts`](./editor-action/editor-action.spec.ts)

## [editor-auto-closing(退格成对删除 / 有选区时包裹 / 光标后字符决定是否闭合)](./editor-auto-closing/README.md)

- [`auto-closing.spec.ts`](./editor-auto-closing/auto-closing.spec.ts)
- [`backtick-before-existing-template.spec.ts`](./editor-auto-closing/backtick-before-existing-template.spec.ts)
- [`quote-before-existing-string-start.spec.ts`](./editor-auto-closing/quote-before-existing-string-start.spec.ts)
- [`quote-overtype-before-node-start.spec.ts`](./editor-auto-closing/quote-overtype-before-node-start.spec.ts)

## [括号对着色(editor.bracketPairColorization.enabled)](./editor-bracket-colorization/README.md)

- [`bracket-colorization.spec.tsx`](./editor-bracket-colorization/bracket-colorization.spec.tsx)
- [`php-two-char-brackets.spec.tsx`](./editor-bracket-colorization/php-two-char-brackets.spec.tsx)

## [括号匹配高亮(editor.matchBrackets)](./editor-bracket-matching/README.md)

- [`bracket-matching.spec.ts`](./editor-bracket-matching/bracket-matching.spec.ts)

## [编辑器剪贴板(复制 / 剪切 / 粘贴,对齐 VSCode)](./editor-clipboard/README.md)

- [`clipboard-copy-html.spec.ts`](./editor-clipboard/clipboard-copy-html.spec.ts)
- [`clipboard-copy-paste.spec.ts`](./editor-clipboard/clipboard-copy-paste.spec.ts)
- [`clipboard-cut-same-line-cursor.spec.ts`](./editor-clipboard/clipboard-cut-same-line-cursor.spec.ts)
- [`milkdown-code-copy.spec.tsx`](./editor-clipboard/milkdown-code-copy.spec.tsx)
- [`milkdown-paste.spec.ts`](./editor-clipboard/milkdown-paste.spec.ts)

## [editor-close-brackets-multicursor(多光标输入右引号 / 右括号跳过自动补上的那个)](./editor-close-brackets-multicursor/README.md)

- [`close-brackets-multicursor.spec.ts`](./editor-close-brackets-multicursor/close-brackets-multicursor.spec.ts)
- [`overtype-multicursor-all-or-nothing.spec.ts`](./editor-close-brackets-multicursor/overtype-multicursor-all-or-nothing.spec.ts)

## [关闭编辑器 tab 回到组内最近使用的 tab](./editor-close-mru/README.md)

- [`editor-close-mru.spec.ts`](./editor-close-mru/editor-close-mru.spec.ts)

## [保存进行中关闭编辑器(editor-close-while-saving)](./editor-close-while-saving/README.md)

- [`close-image-tab-during-case-rename.spec.tsx`](./editor-close-while-saving/close-image-tab-during-case-rename.spec.tsx)
- [`close-saved-while-saving.spec.tsx`](./editor-close-while-saving/close-saved-while-saving.spec.tsx)
- [`close-tab-case-renamed-in-chain-then-cmd-w-closes-next.spec.tsx`](./editor-close-while-saving/close-tab-case-renamed-in-chain-then-cmd-w-closes-next.spec.tsx)
- [`editor-close-while-saving.spec.tsx`](./editor-close-while-saving/editor-close-while-saving.spec.tsx)

## [CSS 颜色色块与取色器(editor.colorDecorators)](./editor-color-decorators/README.md)

- [`color-decorators.spec.tsx`](./editor-color-decorators/color-decorators.spec.tsx)

## [editor-completion-ime(输入法组字期间不弹补全)](./editor-completion-ime/README.md)

- [`completion-ime.spec.ts`](./editor-completion-ime/completion-ime.spec.ts)

## [editor-completion-keys —— 补全列表开着时的按键](./editor-completion-keys/README.md)

- [`completion-keys.spec.ts`](./editor-completion-keys/completion-keys.spec.ts)
- [`explicit-completion-dollar-not-word-char-in-python-go.spec.ts`](./editor-completion-keys/explicit-completion-dollar-not-word-char-in-python-go.spec.ts)
- [`explicit-completion-word-with-combining-mark-or-symbol.spec.ts`](./editor-completion-keys/explicit-completion-word-with-combining-mark-or-symbol.spec.ts)
- [`explicit-completion-word-with-non-ascii-or-dollar.spec.ts`](./editor-completion-keys/explicit-completion-word-with-non-ascii-or-dollar.spec.ts)

## [editor-completion-undo(接受补全 / Emmet 展开前后断开撤销)](./editor-completion-undo/README.md)

- [`completion-undo.spec.ts`](./editor-completion-undo/completion-undo.spec.ts)

## [editor-crlf-line-endings](./editor-crlf-line-endings/README.md)

- [`code-editor-crlf.spec.tsx`](./editor-crlf-line-endings/code-editor-crlf.spec.tsx)
- [`document-eol.spec.tsx`](./editor-crlf-line-endings/document-eol.spec.tsx)
- [`mixed-eol-undo-after-save.spec.tsx`](./editor-crlf-line-endings/mixed-eol-undo-after-save.spec.tsx)
- [`mixed-eol-undo-during-save.spec.tsx`](./editor-crlf-line-endings/mixed-eol-undo-during-save.spec.tsx)

## [编辑器光标样式 / 宽度 / 闪烁(VSCode editor.cursorStyle / cursorWidth / cursorBlinking)](./editor-cursor-options/README.md)

- [`editor-cursor-options.spec.tsx`](./editor-cursor-options/editor-cursor-options.spec.tsx)
- [`markdown-code-block-options.spec.ts`](./editor-cursor-options/markdown-code-block-options.spec.ts)

## [关闭未保存的编辑器 tab(保存 / 不保存 / 取消)](./editor-dirty-close/README.md)

- [`auto-dismiss-not-consent.spec.tsx`](./editor-dirty-close/auto-dismiss-not-consent.spec.tsx)
- [`batch-close-recheck.spec.tsx`](./editor-dirty-close/batch-close-recheck.spec.tsx)
- [`close-all-dialog-mixed-clean-gone.spec.tsx`](./editor-dirty-close/close-all-dialog-mixed-clean-gone.spec.tsx)
- [`confirm-stale-premise.spec.tsx`](./editor-dirty-close/confirm-stale-premise.spec.tsx)
- [`dirty-close-save.spec.tsx`](./editor-dirty-close/dirty-close-save.spec.tsx)
- [`single-box-late-and-two-candidates.spec.tsx`](./editor-dirty-close/single-box-late-and-two-candidates.spec.tsx)

## [编辑器 Emmet(对齐 VSCode 内置 emmet 扩展)](./editor-emmet/README.md)

- [`emmet.spec.ts`](./editor-emmet/emmet.spec.ts)

## [外部追加时光标跟随(editor-external-append-cursor)](./editor-external-append-cursor/README.md)

- [`external-append-cursor.spec.tsx`](./editor-external-append-cursor/external-append-cursor.spec.tsx)
- [`external-sync-starvation.spec.tsx`](./editor-external-append-cursor/external-sync-starvation.spec.tsx)

## [editor-external-link-feedback](./editor-external-link-feedback/README.md)

- [`blocked-scheme-milkdown.spec.tsx`](./editor-external-link-feedback/blocked-scheme-milkdown.spec.tsx)
- [`external-link-feedback.spec.tsx`](./editor-external-link-feedback/external-link-feedback.spec.tsx)

## [编辑器查找面板随界面语言(对齐 VSCode 查找控件)](./editor-find-i18n/README.md)

- [`editor-find-i18n.spec.tsx`](./editor-find-i18n/editor-find-i18n.spec.tsx)

## [编辑器查找类命令经命令注册表分发(可改键);菜单「查找」在 Markdown 编辑 / 预览里同样生效](./editor-find-keybindings/README.md)

- [`find-keybindings.spec.ts`](./editor-find-keybindings/find-keybindings.spec.ts)
- [`markdown-find-keybindings.spec.tsx`](./editor-find-keybindings/markdown-find-keybindings.spec.tsx)
- [`markdown-menu-find.spec.tsx`](./editor-find-keybindings/markdown-menu-find.spec.tsx)

## [编辑器查找控件:计数 / 无结果、快捷键、历史、强制颜色(对齐 VSCode findWidget)](./editor-find-widget/README.md)

- [`editor-find-widget.spec.tsx`](./editor-find-widget/editor-find-widget.spec.tsx)
- [`find-exact-match.spec.tsx`](./editor-find-widget/find-exact-match.spec.tsx)
- [`find-group-tab-switch.spec.tsx`](./editor-find-widget/find-group-tab-switch.spec.tsx)
- [`find-input-commit.spec.tsx`](./editor-find-widget/find-input-commit.spec.tsx)
- [`find-match-scan.spec.ts`](./editor-find-widget/find-match-scan.spec.ts)
- [`find-preserve-case.spec.ts`](./editor-find-widget/find-preserve-case.spec.ts)
- [`find-replace-step.spec.tsx`](./editor-find-widget/find-replace-step.spec.tsx)
- [`find-seed-scope-case.spec.tsx`](./editor-find-widget/find-seed-scope-case.spec.tsx)
- [`find-widget-model.spec.ts`](./editor-find-widget/find-widget-model.spec.ts)
- [`literal-search.spec.ts`](./editor-find-widget/literal-search.spec.ts)
- [`multiline-empty-at-start.spec.ts`](./editor-find-widget/multiline-empty-at-start.spec.ts)
- [`regex-multiline.spec.tsx`](./editor-find-widget/regex-multiline.spec.tsx)
- [`regex-replace-two-digit-group-ref.spec.ts`](./editor-find-widget/regex-replace-two-digit-group-ref.spec.ts)
- [`regex-whole-word.spec.ts`](./editor-find-widget/regex-whole-word.spec.ts)
- [`replace-all-bulk-fold.spec.tsx`](./editor-find-widget/replace-all-bulk-fold.spec.tsx)
- [`replace-all-bulk-many-anchors.spec.tsx`](./editor-find-widget/replace-all-bulk-many-anchors.spec.tsx)
- [`replace-all-bulk-markers.spec.tsx`](./editor-find-widget/replace-all-bulk-markers.spec.tsx)
- [`replace-all-bulk-other-view.spec.tsx`](./editor-find-widget/replace-all-bulk-other-view.spec.tsx)
- [`replace-all-bulk-scope.spec.tsx`](./editor-find-widget/replace-all-bulk-scope.spec.tsx)
- [`replace-all-bulk.spec.tsx`](./editor-find-widget/replace-all-bulk.spec.tsx)
- [`replace-step-next-from-match-list.spec.ts`](./editor-find-widget/replace-step-next-from-match-list.spec.ts)
- [`replace-step-next-skips-empty-match-at-match-end.spec.ts`](./editor-find-widget/replace-step-next-skips-empty-match-at-match-end.spec.ts)

## [打开文件后焦点进编辑器(VSCode 对齐)](./editor-focus-on-open/README.md)

- [`editor-focus-registry.spec.ts`](./editor-focus-on-open/editor-focus-registry.spec.ts)
- [`explorer-new-file-superseded-keeps-focus.spec.tsx`](./editor-focus-on-open/explorer-new-file-superseded-keeps-focus.spec.tsx)
- [`markdown-link-focus.spec.ts`](./editor-focus-on-open/markdown-link-focus.spec.ts)
- [`markdown-link-superseded-keeps-focus.spec.ts`](./editor-focus-on-open/markdown-link-superseded-keeps-focus.spec.ts)
- [`open-at-line-focus.spec.ts`](./editor-focus-on-open/open-at-line-focus.spec.ts)
- [`open-at-line-interleaved.spec.ts`](./editor-focus-on-open/open-at-line-interleaved.spec.ts)
- [`open-at-line-same-file-order.spec.ts`](./editor-focus-on-open/open-at-line-same-file-order.spec.ts)
- [`open-at-line-second-open-fails.spec.ts`](./editor-focus-on-open/open-at-line-second-open-fails.spec.ts)
- [`open-at-line-superseded-markdown-no-late-reveal.spec.ts`](./editor-focus-on-open/open-at-line-superseded-markdown-no-late-reveal.spec.ts)
- [`open-at-line-superseded-no-late-reveal.spec.ts`](./editor-focus-on-open/open-at-line-superseded-no-late-reveal.spec.ts)
- [`quick-open-focus.spec.tsx`](./editor-focus-on-open/quick-open-focus.spec.tsx)
- [`quick-open-superseded-keeps-focus.spec.tsx`](./editor-focus-on-open/quick-open-superseded-keeps-focus.spec.tsx)

## [TS / JS 转到定义(F12 / ⌘ 单击 / ⌘ 悬停),接真实 TypeScript 语言服务](./editor-go-to-definition/README.md)

- [`definition-late-files-require.spec.ts`](./editor-go-to-definition/definition-late-files-require.spec.ts)
- [`definition-late-files-specifier.spec.ts`](./editor-go-to-definition/definition-late-files-specifier.spec.ts)
- [`definition-late-files.spec.ts`](./editor-go-to-definition/definition-late-files.spec.ts)
- [`definition-no-needless-rebuild.spec.ts`](./editor-go-to-definition/definition-no-needless-rebuild.spec.ts)
- [`definition-preview-surrogate.spec.ts`](./editor-go-to-definition/definition-preview-surrogate.spec.ts)
- [`go-to-definition.spec.ts`](./editor-go-to-definition/go-to-definition.spec.ts)
- [`location-out-of-range.spec.ts`](./editor-go-to-definition/location-out-of-range.spec.ts)
- [`nonutf8-saved.spec.ts`](./editor-go-to-definition/nonutf8-saved.spec.ts)
- [`pos-on-text.spec.ts`](./editor-go-to-definition/pos-on-text.spec.ts)
- [`ts-nonregular-file.spec.ts`](./editor-go-to-definition/ts-nonregular-file.spec.ts)

## [转到行 / 列(⌃G,Quick Open `:`)](./editor-goto-line/README.md)

- [`codemirror-keys.spec.ts`](./editor-goto-line/codemirror-keys.spec.ts)
- [`goto-line-command.spec.ts`](./editor-goto-line/goto-line-command.spec.ts)
- [`goto-line-parse.spec.ts`](./editor-goto-line/goto-line-parse.spec.ts)
- [`goto-line-positional-parts.spec.tsx`](./editor-goto-line/goto-line-positional-parts.spec.tsx)
- [`goto-line-quick-open.spec.tsx`](./editor-goto-line/goto-line-quick-open.spec.tsx)
- [`goto-line-stale-doc.spec.tsx`](./editor-goto-line/goto-line-stale-doc.spec.tsx)
- [`goto-line-visible-column.spec.tsx`](./editor-goto-line/goto-line-visible-column.spec.tsx)

## [编辑器拆分(多编辑器组)](./editor-groups/README.md)

- [`close-all-late-dirty.spec.tsx`](./editor-groups/close-all-late-dirty.spec.tsx)
- [`close-all-pinned-elsewhere-closed-during-confirm.spec.tsx`](./editor-groups/close-all-pinned-elsewhere-closed-during-confirm.spec.tsx)
- [`close-all-reask-stacks-on-save-prompt.spec.tsx`](./editor-groups/close-all-reask-stacks-on-save-prompt.spec.tsx)
- [`close-all-save-partial.spec.tsx`](./editor-groups/close-all-save-partial.spec.tsx)
- [`close-all-shared-doc-closed-elsewhere.spec.tsx`](./editor-groups/close-all-shared-doc-closed-elsewhere.spec.tsx)
- [`close-confirm-stale-dialog.spec.tsx`](./editor-groups/close-confirm-stale-dialog.spec.tsx)
- [`close-docs-reask-loop.spec.tsx`](./editor-groups/close-docs-reask-loop.spec.tsx)
- [`close-group-all-shared-docs.spec.tsx`](./editor-groups/close-group-all-shared-docs.spec.tsx)
- [`close-group-auto-dismiss-not-consent.spec.tsx`](./editor-groups/close-group-auto-dismiss-not-consent.spec.tsx)
- [`close-group-auto-dismissed-moved-back.spec.tsx`](./editor-groups/close-group-auto-dismissed-moved-back.spec.tsx)
- [`close-group-dialog-moved-and-clean.spec.tsx`](./editor-groups/close-group-dialog-moved-and-clean.spec.tsx)
- [`close-group-dialog-only-listed-moved.spec.tsx`](./editor-groups/close-group-dialog-only-listed-moved.spec.tsx)
- [`close-group-gone-during-confirm.spec.ts`](./editor-groups/close-group-gone-during-confirm.spec.ts)
- [`close-group-late-dirty.spec.tsx`](./editor-groups/close-group-late-dirty.spec.tsx)
- [`close-group-shared-doc-closed-elsewhere.spec.tsx`](./editor-groups/close-group-shared-doc-closed-elsewhere.spec.tsx)
- [`close-group-tab-arrived-during-confirm.spec.ts`](./editor-groups/close-group-tab-arrived-during-confirm.spec.ts)
- [`close-reask-dirtied-after-asked.spec.ts`](./editor-groups/close-reask-dirtied-after-asked.spec.ts)
- [`close-reask-not-consent.spec.tsx`](./editor-groups/close-reask-not-consent.spec.tsx)
- [`close-reask-saved-elsewhere.spec.tsx`](./editor-groups/close-reask-saved-elsewhere.spec.tsx)
- [`close-reask-saved-then-dirtied.spec.ts`](./editor-groups/close-reask-saved-then-dirtied.spec.ts)
- [`close-wait-leak.spec.tsx`](./editor-groups/close-wait-leak.spec.tsx)
- [`editor-document-changes.spec.ts`](./editor-groups/editor-document-changes.spec.ts)
- [`editor-groups-close-dirty.spec.tsx`](./editor-groups/editor-groups-close-dirty.spec.tsx)
- [`editor-groups-commands.spec.ts`](./editor-groups/editor-groups-commands.spec.ts)
- [`editor-groups-milkdown-sync.spec.tsx`](./editor-groups/editor-groups-milkdown-sync.spec.tsx)
- [`editor-groups-order.spec.tsx`](./editor-groups/editor-groups-order.spec.tsx)
- [`editor-groups-panel.spec.tsx`](./editor-groups/editor-groups-panel.spec.tsx)
- [`editor-groups-persist.spec.ts`](./editor-groups/editor-groups-persist.spec.ts)
- [`editor-groups-reload-undo.spec.tsx`](./editor-groups/editor-groups-reload-undo.spec.tsx)
- [`editor-groups-store.spec.ts`](./editor-groups/editor-groups-store.spec.ts)
- [`editor-groups-undo-fuzz-ambiguous-delimiter.spec.tsx`](./editor-groups/editor-groups-undo-fuzz-ambiguous-delimiter.spec.tsx)
- [`editor-groups-undo-fuzz-ambiguous-word.spec.tsx`](./editor-groups/editor-groups-undo-fuzz-ambiguous-word.spec.tsx)
- [`editor-groups-undo-fuzz.spec.tsx`](./editor-groups/editor-groups-undo-fuzz.spec.tsx)
- [`reload-many-hunks.spec.tsx`](./editor-groups/reload-many-hunks.spec.tsx)
- [`save-as-over-pinned-in-other-group.spec.ts`](./editor-groups/save-as-over-pinned-in-other-group.spec.ts)
- [`window-active-group.spec.tsx`](./editor-groups/window-active-group.spec.tsx)

## [EditorHeader(单行 Header,tabs + mode 切换)](./editor-header/README.md)

- [`editor-header.spec.tsx`](./editor-header/editor-header.spec.tsx)
- [`tab-label-description.spec.ts`](./editor-header/tab-label-description.spec.ts)

## [editor-hooks (M-Editor Step E2)](./editor-hooks/README.md)

- [`auto-save.spec.ts`](./editor-hooks/auto-save.spec.ts)
- [`editor-file-actions.spec.ts`](./editor-hooks/editor-file-actions.spec.ts)
- [`untitled-during-open.spec.ts`](./editor-hooks/untitled-during-open.spec.ts)

## [editor-hooks-react(useAutoSave / useEditorFile / useExternalFileSync)](./editor-hooks-react/README.md)

- [`autosave-discard-confirm.spec.tsx`](./editor-hooks-react/autosave-discard-confirm.spec.tsx)
- [`external-sync-rename-in-flight.spec.tsx`](./editor-hooks-react/external-sync-rename-in-flight.spec.tsx)
- [`external-sync-revert-dirty-misses-change.spec.tsx`](./editor-hooks-react/external-sync-revert-dirty-misses-change.spec.tsx)
- [`external-sync-stale-revert-displaces-newer-read.spec.tsx`](./editor-hooks-react/external-sync-stale-revert-displaces-newer-read.spec.tsx)
- [`use-auto-save.spec.tsx`](./editor-hooks-react/use-auto-save.spec.tsx)
- [`use-editor-file.spec.tsx`](./editor-hooks-react/use-editor-file.spec.tsx)
- [`use-external-file-sync.spec.tsx`](./editor-hooks-react/use-external-file-sync.spec.tsx)

## [编辑器图片预览与 Markdown 相对路径图片(对齐 VSCode media-preview / markdown 预览)](./editor-image-preview/README.md)

- [`failed-read-retry.spec.tsx`](./editor-image-preview/failed-read-retry.spec.tsx)
- [`image-zoom.spec.tsx`](./editor-image-preview/image-zoom.spec.tsx)
- [`markdown-image-style.spec.ts`](./editor-image-preview/markdown-image-style.spec.ts)
- [`markdown-image.spec.tsx`](./editor-image-preview/markdown-image.spec.tsx)
- [`open-image.spec.tsx`](./editor-image-preview/open-image.spec.tsx)
- [`outside-doc-image.spec.ts`](./editor-image-preview/outside-doc-image.spec.ts)
- [`read-image.spec.ts`](./editor-image-preview/read-image.spec.ts)
- [`statusbar-image.spec.tsx`](./editor-image-preview/statusbar-image.spec.tsx)

## [缩进参考线(editor.guides.indentation)](./editor-indent-guides/README.md)

- [`active-guide-folded-blank-runs-linear.spec.ts`](./editor-indent-guides/active-guide-folded-blank-runs-linear.spec.ts)
- [`active-guide-folded-header-level-zero-no-hidden-scan.spec.ts`](./editor-indent-guides/active-guide-folded-header-level-zero-no-hidden-scan.spec.ts)
- [`active-guide-folded-header-line.spec.tsx`](./editor-indent-guides/active-guide-folded-header-line.spec.tsx)
- [`active-guide-next-line-deeper-by-more-than-one-level.spec.tsx`](./editor-indent-guides/active-guide-next-line-deeper-by-more-than-one-level.spec.tsx)
- [`active-guide-scan-cap-50000-lines.spec.ts`](./editor-indent-guides/active-guide-scan-cap-50000-lines.spec.ts)
- [`blank-lines-scan-cap.spec.ts`](./editor-indent-guides/blank-lines-scan-cap.spec.ts)
- [`indent-guides.spec.tsx`](./editor-indent-guides/indent-guides.spec.tsx)

## [editor-indentation](./editor-indentation/README.md)

- [`backspace-indentation-tab-stop.spec.ts`](./editor-indentation/backspace-indentation-tab-stop.spec.ts)
- [`code-editor-indentation.spec.tsx`](./editor-indentation/code-editor-indentation.spec.tsx)
- [`convert-indentation-keeps-cursor-inside-indentation.spec.tsx`](./editor-indentation/convert-indentation-keeps-cursor-inside-indentation.spec.tsx)
- [`enter-at-document-start-keeps-indentation.spec.ts`](./editor-indentation/enter-at-document-start-keeps-indentation.spec.ts)
- [`enter-in-deep-indentation-clears-whitespace-before-cursor.spec.ts`](./editor-indentation/enter-in-deep-indentation-clears-whitespace-before-cursor.spec.ts)
- [`enter-in-indentation-independent-of-line-position.spec.ts`](./editor-indentation/enter-in-indentation-independent-of-line-position.spec.ts)
- [`enter-in-leading-whitespace-keeps-cursor-column.spec.ts`](./editor-indentation/enter-in-leading-whitespace-keeps-cursor-column.spec.ts)
- [`enter-in-leading-whitespace-keeps-visible-column.spec.ts`](./editor-indentation/enter-in-leading-whitespace-keeps-visible-column.spec.ts)
- [`enter-in-string-keeps-space-before-bracket.spec.ts`](./editor-indentation/enter-in-string-keeps-space-before-bracket.spec.ts)
- [`enter-whitespace.spec.ts`](./editor-indentation/enter-whitespace.spec.ts)
- [`indentation-guess.spec.ts`](./editor-indentation/indentation-guess.spec.ts)
- [`indentation-statusbar-commands.spec.tsx`](./editor-indentation/indentation-statusbar-commands.spec.tsx)
- [`shift-keeps-position-inside-indentation.spec.ts`](./editor-indentation/shift-keeps-position-inside-indentation.spec.ts)

## [editor-jsx-auto-close(JSX / TSX 输入 `>` 补结束标签)](./editor-jsx-auto-close/README.md)

- [`jsx-auto-close.spec.ts`](./editor-jsx-auto-close/jsx-auto-close.spec.ts)

## [语言功能类编辑器命令:格式化 / 重命名 / 转到定义 / 快速修复 / 下一个问题 / 触发建议 / 扩展·收缩选区](./editor-language-commands/README.md)

- [`json-format.spec.ts`](./editor-language-commands/json-format.spec.ts)
- [`language-commands.spec.ts`](./editor-language-commands/language-commands.spec.ts)
- [`lint-panel.spec.ts`](./editor-language-commands/lint-panel.spec.ts)

## [editor-language-config](./editor-language-config/README.md)

- [`bracket-enter-adjacent-in-string-not-exploded.spec.ts`](./editor-language-config/bracket-enter-adjacent-in-string-not-exploded.spec.ts)
- [`bracket-enter-in-quoted-attribute-not-exploded.spec.ts`](./editor-language-config/bracket-enter-in-quoted-attribute-not-exploded.spec.ts)
- [`bracket-enter-in-string-comment-not-exploded.spec.ts`](./editor-language-config/bracket-enter-in-string-comment-not-exploded.spec.ts)
- [`bracket-enter-in-yaml-cdata-inline-code-not-exploded.spec.ts`](./editor-language-config/bracket-enter-in-yaml-cdata-inline-code-not-exploded.spec.ts)
- [`bracket-enter-ini-quote-pairing.spec.ts`](./editor-language-config/bracket-enter-ini-quote-pairing.spec.ts)
- [`bracket-enter-ini-section-header-quote.spec.ts`](./editor-language-config/bracket-enter-ini-section-header-quote.spec.ts)
- [`bracket-enter-space-after-cursor.spec.ts`](./editor-language-config/bracket-enter-space-after-cursor.spec.ts)
- [`bracket-enter-space-before-cursor.spec.ts`](./editor-language-config/bracket-enter-space-before-cursor.spec.ts)
- [`comment-tokens-missing-languages.spec.ts`](./editor-language-config/comment-tokens-missing-languages.spec.ts)
- [`electric-close-bracket-only-space-tab-indent.spec.ts`](./editor-language-config/electric-close-bracket-only-space-tab-indent.spec.ts)
- [`fold-budget-success.spec.ts`](./editor-language-config/fold-budget-success.spec.ts)
- [`fold-chunk-summary.spec.ts`](./editor-language-config/fold-chunk-summary.spec.ts)
- [`fold-scan-cap.spec.ts`](./editor-language-config/fold-scan-cap.spec.ts)
- [`fold-viewport-staircase.spec.ts`](./editor-language-config/fold-viewport-staircase.spec.ts)
- [`handlebars-keeps-html-editing-config.spec.ts`](./editor-language-config/handlebars-keeps-html-editing-config.spec.ts)
- [`html-region-marker-around-implicitly-closed-elements.spec.ts`](./editor-language-config/html-region-marker-around-implicitly-closed-elements.spec.ts)
- [`language-config.spec.ts`](./editor-language-config/language-config.spec.ts)
- [`python-yaml-no-syntax-fold-fallback.spec.ts`](./editor-language-config/python-yaml-no-syntax-fold-fallback.spec.ts)
- [`region-marker-fold-does-not-cross-syntax-fold.spec.ts`](./editor-language-config/region-marker-fold-does-not-cross-syntax-fold.spec.ts)
- [`region-marker-fold-survives-unfinished-syntax-tree.spec.ts`](./editor-language-config/region-marker-fold-survives-unfinished-syntax-tree.spec.ts)
- [`yaml-enter-increase-indent-ignores-brackets-in-strings-comments.spec.ts`](./editor-language-config/yaml-enter-increase-indent-ignores-brackets-in-strings-comments.spec.ts)

## [行号栏鼠标选行(对齐 VSCode)](./editor-line-number-select/README.md)

- [`line-number-select.spec.ts`](./editor-line-number-select/line-number-select.spec.ts)

## [editor-markdown-autolink-edit](./editor-markdown-autolink-edit/README.md)

- [`autolink-edit.spec.tsx`](./editor-markdown-autolink-edit/autolink-edit.spec.tsx)

## [editor-markdown-ime-composition](./editor-markdown-ime-composition/README.md)

- [`ime-composition.spec.ts`](./editor-markdown-ime-composition/ime-composition.spec.ts)

## [editor-markdown-link-href](./editor-markdown-link-href/README.md)

- [`link-href-roundtrip.spec.ts`](./editor-markdown-link-href/link-href-roundtrip.spec.ts)

## [editor-markdown-lists](./editor-markdown-lists/README.md)

- [`markdown-list-roundtrip.spec.ts`](./editor-markdown-lists/markdown-list-roundtrip.spec.ts)

## [editor-markdown-writing-keys](./editor-markdown-writing-keys/README.md)

- [`key-after-selection.spec.tsx`](./editor-markdown-writing-keys/key-after-selection.spec.tsx)
- [`writing-keys.spec.tsx`](./editor-markdown-writing-keys/writing-keys.spec.tsx)

## [editor-merge-conflict(编辑器内合并冲突:着色 + 接受动作 + 命令)](./editor-merge-conflict/README.md)

- [`conflict-syntax-mask-fuzz.spec.ts`](./editor-merge-conflict/conflict-syntax-mask-fuzz.spec.ts)
- [`conflict-syntax-mask.spec.ts`](./editor-merge-conflict/conflict-syntax-mask.spec.ts)
- [`merge-conflict-colors.spec.ts`](./editor-merge-conflict/merge-conflict-colors.spec.ts)
- [`merge-conflict-model.spec.ts`](./editor-merge-conflict/merge-conflict-model.spec.ts)
- [`merge-conflict-view.spec.ts`](./editor-merge-conflict/merge-conflict-view.spec.ts)

## [editor-mermaid-preview](./editor-mermaid-preview/README.md)

- [`mermaid-directive-css.spec.ts`](./editor-mermaid-preview/mermaid-directive-css.spec.ts)
- [`mermaid-preview.spec.ts`](./editor-mermaid-preview/mermaid-preview.spec.ts)
- [`milkdown-code-block-config.spec.tsx`](./editor-mermaid-preview/milkdown-code-block-config.spec.tsx)
- [`theme-switch-in-flight.spec.ts`](./editor-mermaid-preview/theme-switch-in-flight.spec.ts)

## [editor-milkdown-chrome-i18n](./editor-milkdown-chrome-i18n/README.md)

- [`link-tooltip-button-names.spec.tsx`](./editor-milkdown-chrome-i18n/link-tooltip-button-names.spec.tsx)
- [`milkdown-chrome-i18n.spec.tsx`](./editor-milkdown-chrome-i18n/milkdown-chrome-i18n.spec.tsx)
- [`milkdown-relocale-state.spec.tsx`](./editor-milkdown-chrome-i18n/milkdown-relocale-state.spec.tsx)

## [editor-milkdown-roundtrip-safety](./editor-milkdown-roundtrip-safety/README.md)

- [`bom-after-accepted.spec.tsx`](./editor-milkdown-roundtrip-safety/bom-after-accepted.spec.tsx)
- [`bom-no-switch-anyway.spec.tsx`](./editor-milkdown-roundtrip-safety/bom-no-switch-anyway.spec.tsx)
- [`deferred-confirm.spec.ts`](./editor-milkdown-roundtrip-safety/deferred-confirm.spec.ts)
- [`editor-panel-unsafe.spec.tsx`](./editor-milkdown-roundtrip-safety/editor-panel-unsafe.spec.tsx)
- [`effective-mode.spec.ts`](./editor-milkdown-roundtrip-safety/effective-mode.spec.ts)
- [`merge-conflict.spec.ts`](./editor-milkdown-roundtrip-safety/merge-conflict.spec.ts)
- [`milkdown-parser-syntax.spec.tsx`](./editor-milkdown-roundtrip-safety/milkdown-parser-syntax.spec.tsx)
- [`milkdown-preview.spec.tsx`](./editor-milkdown-roundtrip-safety/milkdown-preview.spec.tsx)
- [`milkdown-roundtrip-safety.spec.ts`](./editor-milkdown-roundtrip-safety/milkdown-roundtrip-safety.spec.ts)
- [`wikilink-quick-check-linear.spec.ts`](./editor-milkdown-roundtrip-safety/wikilink-quick-check-linear.spec.ts)
- [`wysiwyg-create-fail.spec.tsx`](./editor-milkdown-roundtrip-safety/wysiwyg-create-fail.spec.tsx)

## [editor-milkdown-roundtrip-style](./editor-milkdown-roundtrip-style/README.md)

- [`roundtrip-style.spec.tsx`](./editor-milkdown-roundtrip-style/roundtrip-style.spec.tsx)

## [editor-milkdown-roundtrip-verbatim](./editor-milkdown-roundtrip-verbatim/README.md)

- [`roundtrip-verbatim.spec.tsx`](./editor-milkdown-roundtrip-verbatim/roundtrip-verbatim.spec.tsx)

## [editor-milkdown-structure-writeback](./editor-milkdown-structure-writeback/README.md)

- [`hr-input-rule.spec.tsx`](./editor-milkdown-structure-writeback/hr-input-rule.spec.tsx)
- [`inline-edit-fuzz.spec.tsx`](./editor-milkdown-structure-writeback/inline-edit-fuzz.spec.tsx)
- [`link-inner-marks.spec.tsx`](./editor-milkdown-structure-writeback/link-inner-marks.spec.tsx)
- [`structure-edit-fuzz.spec.tsx`](./editor-milkdown-structure-writeback/structure-edit-fuzz.spec.tsx)
- [`structure-writeback.spec.tsx`](./editor-milkdown-structure-writeback/structure-writeback.spec.tsx)

## [editor-milkdown-writeback](./editor-milkdown-writeback/README.md)

- [`milkdown-ctx-contract.spec.tsx`](./editor-milkdown-writeback/milkdown-ctx-contract.spec.tsx)
- [`milkdown-writeback.spec.tsx`](./editor-milkdown-writeback/milkdown-writeback.spec.tsx)
- [`unmark-spaces-many-pieces.spec.ts`](./editor-milkdown-writeback/unmark-spaces-many-pieces.spec.ts)

## [鼠标多光标修饰键对齐 VSCode(⌥ 单击添加光标)](./editor-mouse-multicursor/README.md)

- [`click-reveal.spec.ts`](./editor-mouse-multicursor/click-reveal.spec.ts)
- [`column-select.spec.ts`](./editor-mouse-multicursor/column-select.spec.ts)
- [`drag-drop-guard.spec.ts`](./editor-mouse-multicursor/drag-drop-guard.spec.ts)
- [`multi-cursor-limit.spec.ts`](./editor-mouse-multicursor/multi-cursor-limit.spec.ts)
- [`multicursor-modifier.spec.ts`](./editor-mouse-multicursor/multicursor-modifier.spec.ts)

## [后退 / 前进(⌃- / ⌃⇧-)](./editor-navigation-history/README.md)

- [`navigation-batch-close.spec.tsx`](./editor-navigation-history/navigation-batch-close.spec.tsx)
- [`navigation-deleted-active-no-duplicate.spec.ts`](./editor-navigation-history/navigation-deleted-active-no-duplicate.spec.ts)
- [`navigation-goto-line.spec.tsx`](./editor-navigation-history/navigation-goto-line.spec.tsx)
- [`navigation-history.spec.ts`](./editor-navigation-history/navigation-history.spec.ts)
- [`navigation-open-at-line.spec.ts`](./editor-navigation-history/navigation-open-at-line.spec.ts)
- [`navigation-popout.spec.tsx`](./editor-navigation-history/navigation-popout.spec.tsx)
- [`navigation-stack.spec.ts`](./editor-navigation-history/navigation-stack.spec.ts)
- [`picker-origin-after-doc-change.spec.tsx`](./editor-navigation-history/picker-origin-after-doc-change.spec.tsx)

## [光标处单词的其它出现处(editor.occurrencesHighlight)](./editor-occurrences-highlight/README.md)

- [`long-word-clusters.spec.ts`](./editor-occurrences-highlight/long-word-clusters.spec.ts)
- [`long-word-scan.spec.ts`](./editor-occurrences-highlight/long-word-scan.spec.ts)
- [`multiline-selection-no-highlight.spec.ts`](./editor-occurrences-highlight/multiline-selection-no-highlight.spec.ts)
- [`occurrences-highlight.spec.tsx`](./editor-occurrences-highlight/occurrences-highlight.spec.tsx)
- [`whitespace-selection-no-highlight.spec.ts`](./editor-occurrences-highlight/whitespace-selection-no-highlight.spec.ts)

## [editor-orphaned-tab](./editor-orphaned-tab/README.md)

- [`autosave-paused-notice.spec.tsx`](./editor-orphaned-tab/autosave-paused-notice.spec.tsx)
- [`orphaned-external-clean.spec.tsx`](./editor-orphaned-tab/orphaned-external-clean.spec.tsx)
- [`orphaned-external-sync.spec.tsx`](./editor-orphaned-tab/orphaned-external-sync.spec.tsx)
- [`orphaned-folder-rename-keeps-children.spec.ts`](./editor-orphaned-tab/orphaned-folder-rename-keeps-children.spec.ts)
- [`orphaned-panel.spec.tsx`](./editor-orphaned-tab/orphaned-panel.spec.tsx)
- [`orphaned-recheck.spec.tsx`](./editor-orphaned-tab/orphaned-recheck.spec.tsx)
- [`orphaned-root-gone.spec.tsx`](./editor-orphaned-tab/orphaned-root-gone.spec.tsx)
- [`orphaned-store.spec.ts`](./editor-orphaned-tab/orphaned-store.spec.ts)
- [`orphaned-trash-confirm.spec.tsx`](./editor-orphaned-tab/orphaned-trash-confirm.spec.tsx)
- [`root-presence-main.spec.ts`](./editor-orphaned-tab/root-presence-main.spec.ts)
- [`save-recreates-parent-dirs.spec.ts`](./editor-orphaned-tab/save-recreates-parent-dirs.spec.ts)

## [editor-pending-input-flush](./editor-pending-input-flush/README.md)

- [`pending-input-flush.spec.tsx`](./editor-pending-input-flush/pending-input-flush.spec.tsx)

## [editor-popout-root(Editor 弹出 popout 后编辑器跟随所在文档取选区)](./editor-popout-root/README.md)

- [`editor-popout-root.spec.tsx`](./editor-popout-root/editor-popout-root.spec.tsx)

## [预览编辑器(preview editor)](./editor-preview-tab/README.md)

- [`editor-preview-entry-points.spec.tsx`](./editor-preview-tab/editor-preview-entry-points.spec.tsx)
- [`editor-preview-header.spec.tsx`](./editor-preview-tab/editor-preview-header.spec.tsx)
- [`editor-preview-navigation.spec.ts`](./editor-preview-tab/editor-preview-navigation.spec.ts)
- [`editor-preview-open.spec.ts`](./editor-preview-tab/editor-preview-open.spec.ts)
- [`editor-preview-persist.spec.ts`](./editor-preview-tab/editor-preview-persist.spec.ts)
- [`editor-preview-setting-off-during-read.spec.ts`](./editor-preview-tab/editor-preview-setting-off-during-read.spec.ts)
- [`editor-preview-store.spec.ts`](./editor-preview-tab/editor-preview-store.spec.ts)

## [⌃Tab / ⌃⇧Tab:按组内最近使用顺序切换编辑器](./editor-recent-cycle/README.md)

- [`editor-recent-cycle.spec.ts`](./editor-recent-cycle/editor-recent-cycle.spec.ts)

## [重新打开已关闭的编辑器(⇧⌘T)](./editor-reopen-closed/README.md)

- [`reopen-batch-inflight-group-id-reuse.spec.ts`](./editor-reopen-closed/reopen-batch-inflight-group-id-reuse.spec.ts)
- [`reopen-chain-no-steal.spec.ts`](./editor-reopen-closed/reopen-chain-no-steal.spec.ts)
- [`reopen-closed-deleted.spec.tsx`](./editor-reopen-closed/reopen-closed-deleted.spec.tsx)
- [`reopen-closed-editor-popout.spec.ts`](./editor-reopen-closed/reopen-closed-editor-popout.spec.ts)
- [`reopen-closed-editor.spec.ts`](./editor-reopen-closed/reopen-closed-editor.spec.ts)
- [`reopen-inflight-group-id-reuse.spec.ts`](./editor-reopen-closed/reopen-inflight-group-id-reuse.spec.ts)
- [`reopen-noop-keeps-inflight-open.spec.ts`](./editor-reopen-closed/reopen-noop-keeps-inflight-open.spec.ts)
- [`reopen-overlapping-unreadable.spec.ts`](./editor-reopen-closed/reopen-overlapping-unreadable.spec.ts)
- [`reopen-three-overlapping.spec.ts`](./editor-reopen-closed/reopen-three-overlapping.spec.ts)
- [`reopen-undo-stack.spec.tsx`](./editor-reopen-closed/reopen-undo-stack.spec.tsx)
- [`reopen-unreadable-keeps-inflight-open.spec.ts`](./editor-reopen-closed/reopen-unreadable-keeps-inflight-open.spec.ts)

## [editor-revert-file](./editor-revert-file/README.md)

- [`revert-after-inflight-save-stale.spec.ts`](./editor-revert-file/revert-after-inflight-save-stale.spec.ts)
- [`revert-confirm-stale-read.spec.ts`](./editor-revert-file/revert-confirm-stale-read.spec.ts)
- [`revert-confirm-tab-gone.spec.ts`](./editor-revert-file/revert-confirm-tab-gone.spec.ts)
- [`revert-during-inflight-save.spec.ts`](./editor-revert-file/revert-during-inflight-save.spec.ts)
- [`revert-file.spec.tsx`](./editor-revert-file/revert-file.spec.tsx)
- [`revert-not-found-typed-while-reading.spec.ts`](./editor-revert-file/revert-not-found-typed-while-reading.spec.ts)
- [`revert-typed-while-reading.spec.ts`](./editor-revert-file/revert-typed-while-reading.spec.ts)
- [`revert-undo-milkdown.spec.tsx`](./editor-revert-file/revert-undo-milkdown.spec.tsx)

## [editor-save-as(另存为 + 新建无标题文件 + 保存失败提示带「另存为… / 重试」)](./editor-save-as/README.md)

- [`save-as-both-spellings-case-renamed-in-chain-then-save.spec.ts`](./editor-save-as/save-as-both-spellings-case-renamed-in-chain-then-save.spec.ts)
- [`save-as-case-rename-back-then-save.spec.ts`](./editor-save-as/save-as-case-rename-back-then-save.spec.ts)
- [`save-as-case-rename-then-save-as-same-path.spec.ts`](./editor-save-as/save-as-case-rename-then-save-as-same-path.spec.ts)
- [`save-as-case-rename-then-save.spec.ts`](./editor-save-as/save-as-case-rename-then-save.spec.ts)
- [`save-as-case-rename-twice-then-save.spec.ts`](./editor-save-as/save-as-case-rename-twice-then-save.spec.ts)
- [`save-as-case-rename-with-other-spelling-tab-open-then-save-other.spec.ts`](./editor-save-as/save-as-case-rename-with-other-spelling-tab-open-then-save-other.spec.ts)
- [`save-as-case-variant-of-deleted-file-open-in-other-group.spec.ts`](./editor-save-as/save-as-case-variant-of-deleted-file-open-in-other-group.spec.ts)
- [`save-as-case-variant-of-deleted-open-file.spec.ts`](./editor-save-as/save-as-case-variant-of-deleted-open-file.spec.ts)
- [`save-as-case-variant-of-deleted-tab-keeps-saved-tab-pin.spec.ts`](./editor-save-as/save-as-case-variant-of-deleted-tab-keeps-saved-tab-pin.spec.ts)
- [`save-as-case-variant-of-deleted-tab-while-typing-in-written.spec.ts`](./editor-save-as/save-as-case-variant-of-deleted-tab-while-typing-in-written.spec.ts)
- [`save-as-commands.spec.ts`](./editor-save-as/save-as-commands.spec.ts)
- [`save-as-default-dir.spec.ts`](./editor-save-as/save-as-default-dir.spec.ts)
- [`save-as-elsewhere-with-queued-save.spec.ts`](./editor-save-as/save-as-elsewhere-with-queued-save.spec.ts)
- [`save-as-image-copy.spec.ts`](./editor-save-as/save-as-image-copy.spec.ts)
- [`save-as-image-onto-case-renamed-target-deleted-mid-copy.spec.ts`](./editor-save-as/save-as-image-onto-case-renamed-target-deleted-mid-copy.spec.ts)
- [`save-as-image-onto-open-file-being-case-renamed.spec.ts`](./editor-save-as/save-as-image-onto-open-file-being-case-renamed.spec.ts)
- [`save-as-image-onto-open-file-different-case-spelling.spec.ts`](./editor-save-as/save-as-image-onto-open-file-different-case-spelling.spec.ts)
- [`save-as-onto-open-file-different-case-spelling.spec.ts`](./editor-save-as/save-as-onto-open-file-different-case-spelling.spec.ts)
- [`save-as-onto-open-file-renamed-in-chain.spec.ts`](./editor-save-as/save-as-onto-open-file-renamed-in-chain.spec.ts)
- [`save-as-onto-open-file-source-closed-updates-target-tab.spec.ts`](./editor-save-as/save-as-onto-open-file-source-closed-updates-target-tab.spec.ts)
- [`save-as-onto-open-file-source-closed-while-queued.spec.ts`](./editor-save-as/save-as-onto-open-file-source-closed-while-queued.spec.ts)
- [`save-as-onto-open-file-write-inflight.spec.ts`](./editor-save-as/save-as-onto-open-file-write-inflight.spec.ts)
- [`save-as-onto-unopened-file-opened-and-saved-mid-write.spec.ts`](./editor-save-as/save-as-onto-unopened-file-opened-and-saved-mid-write.spec.ts)
- [`save-as-onto-unopened-file-opened-in-other-case-mid-write.spec.ts`](./editor-save-as/save-as-onto-unopened-file-opened-in-other-case-mid-write.spec.ts)
- [`save-as-same-path-after-inflight-save.spec.ts`](./editor-save-as/save-as-same-path-after-inflight-save.spec.ts)
- [`save-as-superseded-deleted-tab-not-in-reopen-history.spec.ts`](./editor-save-as/save-as-superseded-deleted-tab-not-in-reopen-history.spec.ts)
- [`save-as-untitled-closed-mid-write-number-reused.spec.ts`](./editor-save-as/save-as-untitled-closed-mid-write-number-reused.spec.ts)
- [`save-as.spec.ts`](./editor-save-as/save-as.spec.ts)
- [`save-chain-nfd-spelling-after-other-spelling-case-rename.spec.ts`](./editor-save-as/save-chain-nfd-spelling-after-other-spelling-case-rename.spec.ts)
- [`save-dialog-ipc.spec.ts`](./editor-save-as/save-dialog-ipc.spec.ts)
- [`save-failure-actions.spec.tsx`](./editor-save-as/save-failure-actions.spec.tsx)
- [`save-image-as-open-target-source-renamed-while-queued.spec.ts`](./editor-save-as/save-image-as-open-target-source-renamed-while-queued.spec.ts)
- [`saveas-other-group-autosave-flush.spec.tsx`](./editor-save-as/saveas-other-group-autosave-flush.spec.tsx)
- [`untitled-focus-and-name.spec.tsx`](./editor-save-as/untitled-focus-and-name.spec.tsx)
- [`untitled.spec.ts`](./editor-save-as/untitled.spec.ts)

## [editor-save-conflict-compare](./editor-save-conflict-compare/README.md)

- [`conflict-compare.spec.ts`](./editor-save-conflict-compare/conflict-compare.spec.ts)
- [`conflict-dialog.spec.tsx`](./editor-save-conflict-compare/conflict-dialog.spec.tsx)
- [`conflict-diff-editor-settings.spec.tsx`](./editor-save-conflict-compare/conflict-diff-editor-settings.spec.tsx)
- [`conflict-diff-eol-only-change-selection-chars.spec.tsx`](./editor-save-conflict-compare/conflict-diff-eol-only-change-selection-chars.spec.tsx)
- [`conflict-diff-group-sync.spec.tsx`](./editor-save-conflict-compare/conflict-diff-group-sync.spec.tsx)
- [`conflict-diff-model.spec.ts`](./editor-save-conflict-compare/conflict-diff-model.spec.ts)
- [`conflict-diff-panel.spec.tsx`](./editor-save-conflict-compare/conflict-diff-panel.spec.tsx)
- [`conflict-diff-persistence.spec.ts`](./editor-save-conflict-compare/conflict-diff-persistence.spec.ts)
- [`conflict-diff-save.spec.ts`](./editor-save-conflict-compare/conflict-diff-save.spec.ts)
- [`conflict-line-diff.spec.ts`](./editor-save-conflict-compare/conflict-line-diff.spec.ts)
- [`use-disk-typed-while-reading.spec.ts`](./editor-save-conflict-compare/use-disk-typed-while-reading.spec.ts)

## [editor-save-during-rename —— 保存写盘进行中改名 / 移动](./editor-save-during-rename/README.md)

- [`save-during-rename.spec.ts`](./editor-save-during-rename/save-during-rename.spec.ts)

## [滚动超过最后一行(editor.scrollBeyondLastLine)](./editor-scroll-beyond-last-line/README.md)

- [`scroll-beyond-last-line.spec.tsx`](./editor-scroll-beyond-last-line/scroll-beyond-last-line.spec.tsx)

## [editor-search-git-decorations(编辑器 tab 标题 / 搜索结果文件名按 git 状态着色)](./editor-search-git-decorations/README.md)

- [`contrast.spec.ts`](./editor-search-git-decorations/contrast.spec.ts)
- [`editor-tab-git.spec.tsx`](./editor-search-git-decorations/editor-tab-git.spec.tsx)
- [`git-status-shared.spec.tsx`](./editor-search-git-decorations/git-status-shared.spec.tsx)
- [`search-file-git.spec.tsx`](./editor-search-git-decorations/search-file-git.spec.tsx)
- [`settings.spec.ts`](./editor-search-git-decorations/settings.spec.ts)

## [editor-session-restore(Editor tab session 持久化与恢复)](./editor-session-restore/README.md)

- [`close-flush-during-restore.spec.ts`](./editor-session-restore/close-flush-during-restore.spec.ts)
- [`editor-session-restore.spec.ts`](./editor-session-restore/editor-session-restore.spec.ts)
- [`flush-during-restore-keeps-session-state.spec.ts`](./editor-session-restore/flush-during-restore-keeps-session-state.spec.ts)
- [`flush-during-restore-store-changed-keeps-session-state.spec.ts`](./editor-session-restore/flush-during-restore-store-changed-keeps-session-state.spec.ts)
- [`root-unavailable-hold.spec.ts`](./editor-session-restore/root-unavailable-hold.spec.ts)
- [`transient-read-failure-groups.spec.ts`](./editor-session-restore/transient-read-failure-groups.spec.ts)
- [`transient-read-failure-merge.spec.ts`](./editor-session-restore/transient-read-failure-merge.spec.ts)
- [`transient-read-failure.spec.ts`](./editor-session-restore/transient-read-failure.spec.ts)

## [editor-snippet-multicursor(多光标接受片段补全)](./editor-snippet-multicursor/README.md)

- [`snippet-multicursor.spec.ts`](./editor-snippet-multicursor/snippet-multicursor.spec.ts)

## [编辑器状态跨重启 / 切 tab 保持(VSCode 对齐)](./editor-state-restart/README.md)

- [`editor-state-restart.spec.tsx`](./editor-state-restart/editor-state-restart.spec.tsx)

## [editor-store (M-Editor Step E1)](./editor-store/README.md)

- [`editor-store.spec.ts`](./editor-store/editor-store.spec.ts)

## [editor-system-language(系统语言与界面语言分开:编辑器内容按系统语言)](./editor-system-language/README.md)

- [`editor-system-language.spec.tsx`](./editor-system-language/editor-system-language.spec.tsx)

## [编辑器 tab 与编辑器组管理(移动 / 固定 / 跨组切换 / 组 MRU / 组管理命令 / 按序号直达)](./editor-tab-management/README.md)

- [`held-all-transient-landing.spec.ts`](./editor-tab-management/held-all-transient-landing.spec.ts)
- [`held-tab-single-group-landing.spec.ts`](./editor-tab-management/held-tab-single-group-landing.spec.ts)
- [`hidden-group-noop.spec.ts`](./editor-tab-management/hidden-group-noop.spec.ts)
- [`hidden-group-tab-commands.spec.ts`](./editor-tab-management/hidden-group-tab-commands.spec.ts)
- [`pinned-tab-header.spec.tsx`](./editor-tab-management/pinned-tab-header.spec.tsx)
- [`restore-group-mru-mount-order.spec.ts`](./editor-tab-management/restore-group-mru-mount-order.spec.ts)
- [`restore-keeps-user-pinned-tab.spec.ts`](./editor-tab-management/restore-keeps-user-pinned-tab.spec.ts)
- [`restore-single-group-landing.spec.ts`](./editor-tab-management/restore-single-group-landing.spec.ts)
- [`restore-single-group-restore-target.spec.ts`](./editor-tab-management/restore-single-group-restore-target.spec.ts)
- [`restore-user-pin-group-dropped-as-empty.spec.ts`](./editor-tab-management/restore-user-pin-group-dropped-as-empty.spec.ts)
- [`restore-user-pin-stays-in-its-group.spec.ts`](./editor-tab-management/restore-user-pin-stays-in-its-group.spec.ts)
- [`restore-user-pin-tab-moved-out-of-its-group.spec.ts`](./editor-tab-management/restore-user-pin-tab-moved-out-of-its-group.spec.ts)
- [`restore-user-pin-vanished-group-pins-one-editor.spec.ts`](./editor-tab-management/restore-user-pin-vanished-group-pins-one-editor.spec.ts)
- [`tab-labels-follow-locale-switch.spec.tsx`](./editor-tab-management/tab-labels-follow-locale-switch.spec.tsx)
- [`tab-management-commands.spec.ts`](./editor-tab-management/tab-management-commands.spec.ts)
- [`tab-management-persist.spec.ts`](./editor-tab-management/tab-management-persist.spec.ts)
- [`tab-management-store.spec.ts`](./editor-tab-management/tab-management-store.spec.ts)

## [双击编辑器 tab 栏空白处新建无标题文件](./editor-tabbar-new-untitled/README.md)

- [`tabbar-dblclick.spec.tsx`](./editor-tabbar-new-untitled/tabbar-dblclick.spec.tsx)

## [常用编辑器(CodeMirror)命令进命令注册表](./editor-text-commands/README.md)

- [`add-cursor-adjacent-merge-keeps-leftover.spec.ts`](./editor-text-commands/add-cursor-adjacent-merge-keeps-leftover.spec.ts)
- [`add-cursor-boundary-cursor-merges-into-previous-selection.spec.ts`](./editor-text-commands/add-cursor-boundary-cursor-merges-into-previous-selection.spec.ts)
- [`add-cursor-goal-column-reset-after-undo.spec.ts`](./editor-text-commands/add-cursor-goal-column-reset-after-undo.spec.ts)
- [`add-cursor-leftover-reset-after-undo-goal-column.spec.ts`](./editor-text-commands/add-cursor-leftover-reset-after-undo-goal-column.spec.ts)
- [`add-cursor-leftover-reset-after-undo.spec.ts`](./editor-text-commands/add-cursor-leftover-reset-after-undo.spec.ts)
- [`add-cursor-leftover-reset.spec.ts`](./editor-text-commands/add-cursor-leftover-reset.spec.ts)
- [`add-cursor-merge-into-selection-resets-leftover.spec.ts`](./editor-text-commands/add-cursor-merge-into-selection-resets-leftover.spec.ts)
- [`add-cursor-merge-keeps-vscode-array-order.spec.ts`](./editor-text-commands/add-cursor-merge-keeps-vscode-array-order.spec.ts)
- [`add-cursor-merged-leftover-owner.spec.ts`](./editor-text-commands/add-cursor-merged-leftover-owner.spec.ts)
- [`add-cursor-merged-no-op-cursor-undo.spec.ts`](./editor-text-commands/add-cursor-merged-no-op-cursor-undo.spec.ts)
- [`add-cursor-no-visible-change-updates-leftover.spec.ts`](./editor-text-commands/add-cursor-no-visible-change-updates-leftover.spec.ts)
- [`add-cursor-primary-wins-merge.spec.ts`](./editor-text-commands/add-cursor-primary-wins-merge.spec.ts)
- [`add-cursor-touching-selection-start-merges.spec.ts`](./editor-text-commands/add-cursor-touching-selection-start-merges.spec.ts)
- [`add-next-match-case-fold-continues.spec.ts`](./editor-text-commands/add-next-match-case-fold-continues.spec.ts)
- [`add-next-match-session-ends-on-option-toggle-back.spec.ts`](./editor-text-commands/add-next-match-session-ends-on-option-toggle-back.spec.ts)
- [`add-next-match-session-ends.spec.ts`](./editor-text-commands/add-next-match-session-ends.spec.ts)
- [`backspace-emoji-component.spec.ts`](./editor-text-commands/backspace-emoji-component.spec.ts)
- [`block-comment-backward-selection-direction.spec.ts`](./editor-text-commands/block-comment-backward-selection-direction.spec.ts)
- [`block-comment-multi-cursor-adjacent-insert-cursor.spec.ts`](./editor-text-commands/block-comment-multi-cursor-adjacent-insert-cursor.spec.ts)
- [`block-comment-multi-cursor-fallback-overlap.spec.ts`](./editor-text-commands/block-comment-multi-cursor-fallback-overlap.spec.ts)
- [`block-comment-multi-cursor-loser-selection.spec.ts`](./editor-text-commands/block-comment-multi-cursor-loser-selection.spec.ts)
- [`block-comment-multi-cursor-overlapping-edits.spec.ts`](./editor-text-commands/block-comment-multi-cursor-overlapping-edits.spec.ts)
- [`block-comment-remove-empty-comment-selection.spec.ts`](./editor-text-commands/block-comment-remove-empty-comment-selection.spec.ts)
- [`block-comment-remove-single-space-comment-after-text.spec.ts`](./editor-text-commands/block-comment-remove-single-space-comment-after-text.spec.ts)
- [`block-comment-remove-single-space-comment.spec.ts`](./editor-text-commands/block-comment-remove-single-space-comment.spec.ts)
- [`block-comment-selection-spans-two-comments.spec.ts`](./editor-text-commands/block-comment-selection-spans-two-comments.spec.ts)
- [`block-comment-vue-foreign-block-first-line.spec.ts`](./editor-text-commands/block-comment-vue-foreign-block-first-line.spec.ts)
- [`block-comment-vue-template-text.spec.ts`](./editor-text-commands/block-comment-vue-template-text.spec.ts)
- [`control-then-extend-break.spec.ts`](./editor-text-commands/control-then-extend-break.spec.ts)
- [`css-line-comment-newline-only-selection.spec.ts`](./editor-text-commands/css-line-comment-newline-only-selection.spec.ts)
- [`css-line-comment-whitespace-first-line.spec.ts`](./editor-text-commands/css-line-comment-whitespace-first-line.spec.ts)
- [`ctrl-k-folded-line-keeps-hidden-lines.spec.ts`](./editor-text-commands/ctrl-k-folded-line-keeps-hidden-lines.spec.ts)
- [`cursor-myanmar-spacing-mark-exception.spec.ts`](./editor-text-commands/cursor-myanmar-spacing-mark-exception.spec.ts)
- [`cursor-prepend-across-bidi-level.spec.ts`](./editor-text-commands/cursor-prepend-across-bidi-level.spec.ts)
- [`cursor-prepend-cluster-three-bidi-spans.spec.ts`](./editor-text-commands/cursor-prepend-cluster-three-bidi-spans.spec.ts)
- [`cursor-right-grapheme-cluster.spec.ts`](./editor-text-commands/cursor-right-grapheme-cluster.spec.ts)
- [`cursor-tag-character-spacing-mark.spec.ts`](./editor-text-commands/cursor-tag-character-spacing-mark.spec.ts)
- [`delete-lines-same-line-cursors-primary-column.spec.ts`](./editor-text-commands/delete-lines-same-line-cursors-primary-column.spec.ts)
- [`delete-right-brahmic-linker.spec.ts`](./editor-text-commands/delete-right-brahmic-linker.spec.ts)
- [`delete-right-cluster-control-break.spec.ts`](./editor-text-commands/delete-right-cluster-control-break.spec.ts)
- [`delete-right-cluster-format-control-break.spec.ts`](./editor-text-commands/delete-right-cluster-format-control-break.spec.ts)
- [`delete-right-grapheme-cluster.spec.ts`](./editor-text-commands/delete-right-grapheme-cluster.spec.ts)
- [`delete-right-indic-conjunct.spec.ts`](./editor-text-commands/delete-right-indic-conjunct.spec.ts)
- [`fold-32-cursors-between-sibling-blocks-stays-fast.spec.ts`](./editor-text-commands/fold-32-cursors-between-sibling-blocks-stays-fast.spec.ts)
- [`fold-body-edit-region-end.spec.ts`](./editor-text-commands/fold-body-edit-region-end.spec.ts)
- [`fold-body-many-edits-checks-once.spec.ts`](./editor-text-commands/fold-body-many-edits-checks-once.spec.ts)
- [`fold-edit-after-fold-end-updates-region.spec.ts`](./editor-text-commands/fold-edit-after-fold-end-updates-region.spec.ts)
- [`fold-edit-after-many-blank-lines-stays-fast.spec.ts`](./editor-text-commands/fold-edit-after-many-blank-lines-stays-fast.spec.ts)
- [`fold-edit-before-many-folds-stays-fast.spec.ts`](./editor-text-commands/fold-edit-before-many-folds-stays-fast.spec.ts)
- [`fold-edit-elsewhere-drops-stale-fold.spec.ts`](./editor-text-commands/fold-edit-elsewhere-drops-stale-fold.spec.ts)
- [`fold-edit-two-lines-after-fold-end-updates-region.spec.ts`](./editor-text-commands/fold-edit-two-lines-after-fold-end-updates-region.spec.ts)
- [`fold-many-cursors-big-region-stays-fast.spec.ts`](./editor-text-commands/fold-many-cursors-big-region-stays-fast.spec.ts)
- [`fold-many-cursors-clearing-lines-stays-fast.spec.ts`](./editor-text-commands/fold-many-cursors-clearing-lines-stays-fast.spec.ts)
- [`fold-many-cursors-near-end-of-large-file-stays-fast.spec.ts`](./editor-text-commands/fold-many-cursors-near-end-of-large-file-stays-fast.spec.ts)
- [`fold-many-cursors-sibling-regions-stays-fast.spec.ts`](./editor-text-commands/fold-many-cursors-sibling-regions-stays-fast.spec.ts)
- [`fold-multi-cursor-second-edit-after-fold-end-updates-region.spec.ts`](./editor-text-commands/fold-multi-cursor-second-edit-after-fold-end-updates-region.spec.ts)
- [`fold-multi-cursor-top-and-bottom-stays-fast.spec.ts`](./editor-text-commands/fold-multi-cursor-top-and-bottom-stays-fast.spec.ts)
- [`fold-nested-inner-fold-next-to-edit-updates-region.spec.ts`](./editor-text-commands/fold-nested-inner-fold-next-to-edit-updates-region.spec.ts)
- [`fold-undo-drops-stale-fold.spec.ts`](./editor-text-commands/fold-undo-drops-stale-fold.spec.ts)
- [`fold-undo-moved-fold-hides-selection.spec.ts`](./editor-text-commands/fold-undo-moved-fold-hides-selection.spec.ts)
- [`fold-undo-reveals-hidden-cursors.spec.ts`](./editor-text-commands/fold-undo-reveals-hidden-cursors.spec.ts)
- [`jump-to-bracket-far-apart-cursors-stays-fast.spec.ts`](./editor-text-commands/jump-to-bracket-far-apart-cursors-stays-fast.spec.ts)
- [`jump-to-bracket-html-square-brackets.spec.ts`](./editor-text-commands/jump-to-bracket-html-square-brackets.spec.ts)
- [`jump-to-bracket-many-cursors-stays-fast.spec.ts`](./editor-text-commands/jump-to-bracket-many-cursors-stays-fast.spec.ts)
- [`jump-to-bracket-template-interpolation.spec.ts`](./editor-text-commands/jump-to-bracket-template-interpolation.spec.ts)
- [`line-break-insert-cursor-stays-on-line.spec.ts`](./editor-text-commands/line-break-insert-cursor-stays-on-line.spec.ts)
- [`line-break-insert-multi-cursor-same-whitespace.spec.ts`](./editor-text-commands/line-break-insert-multi-cursor-same-whitespace.spec.ts)
- [`markdown-code-block-delete-lines-keeps-column.spec.ts`](./editor-text-commands/markdown-code-block-delete-lines-keeps-column.spec.ts)
- [`occurrence-commands-sliced.spec.ts`](./editor-text-commands/occurrence-commands-sliced.spec.ts)
- [`select-highlights-primary-intersecting-match.spec.ts`](./editor-text-commands/select-highlights-primary-intersecting-match.spec.ts)
- [`text-commands-dispatch.spec.ts`](./editor-text-commands/text-commands-dispatch.spec.ts)
- [`text-commands-fold-large.spec.ts`](./editor-text-commands/text-commands-fold-large.spec.ts)
- [`text-commands-fold.spec.ts`](./editor-text-commands/text-commands-fold.spec.ts)
- [`text-commands-registry.spec.ts`](./editor-text-commands/text-commands-registry.spec.ts)
- [`text-commands-run.spec.ts`](./editor-text-commands/text-commands-run.spec.ts)
- [`text-commands-vscode-edits.spec.ts`](./editor-text-commands/text-commands-vscode-edits.spec.ts)
- [`transpose-first-line-single-cluster-loser.spec.ts`](./editor-text-commands/transpose-first-line-single-cluster-loser.spec.ts)
- [`transpose-skipped-selection-surrogate.spec.ts`](./editor-text-commands/transpose-skipped-selection-surrogate.spec.ts)
- [`vertical-move-selection.spec.ts`](./editor-text-commands/vertical-move-selection.spec.ts)

## [editor-text-encoding](./editor-text-encoding/README.md)

- [`editor-encoding-flow.spec.ts`](./editor-text-encoding/editor-encoding-flow.spec.ts)
- [`encoding-restart.spec.ts`](./editor-text-encoding/encoding-restart.spec.ts)
- [`eol-undo.spec.tsx`](./editor-text-encoding/eol-undo.spec.tsx)
- [`external-sync-leading-bom.spec.tsx`](./editor-text-encoding/external-sync-leading-bom.spec.tsx)
- [`open-at-line-encoding-reopen.spec.ts`](./editor-text-encoding/open-at-line-encoding-reopen.spec.ts)
- [`open-at-line-encoding.spec.ts`](./editor-text-encoding/open-at-line-encoding.spec.ts)
- [`reopen-dirty-typed-while-reading.spec.ts`](./editor-text-encoding/reopen-dirty-typed-while-reading.spec.ts)
- [`reopen-encoding-during-inflight-save.spec.ts`](./editor-text-encoding/reopen-encoding-during-inflight-save.spec.ts)
- [`reopen-typed-while-reading.spec.ts`](./editor-text-encoding/reopen-typed-while-reading.spec.ts)
- [`restore-failed-after-root-switch.spec.tsx`](./editor-text-encoding/restore-failed-after-root-switch.spec.tsx)
- [`statusbar-encoding.spec.tsx`](./editor-text-encoding/statusbar-encoding.spec.tsx)
- [`text-codec.spec.ts`](./editor-text-encoding/text-codec.spec.ts)

## [editor-undo-stops(撤销断点按编辑类型)](./editor-undo-stops/README.md)

- [`adjacent-pair-deletes-stop-before.spec.ts`](./editor-undo-stops/adjacent-pair-deletes-stop-before.spec.ts)
- [`markdown-code-block-undo.spec.ts`](./editor-undo-stops/markdown-code-block-undo.spec.ts)
- [`markdown-undo-depth.spec.ts`](./editor-undo-stops/markdown-undo-depth.spec.ts)
- [`multi-cursor-adjacent-paren-backspace-not-pair-delete.spec.ts`](./editor-undo-stops/multi-cursor-adjacent-paren-backspace-not-pair-delete.spec.ts)
- [`pair-delete-undo-stop.spec.ts`](./editor-undo-stops/pair-delete-undo-stop.spec.ts)
- [`redo-selection.spec.ts`](./editor-undo-stops/redo-selection.spec.ts)
- [`undo-stops.spec.ts`](./editor-undo-stops/undo-stops.spec.ts)

## [editor-unicode-highlight(不可见 / 双向控制字符与同形字)](./editor-unicode-highlight/README.md)

- [`editor-unicode-highlight.spec.ts`](./editor-unicode-highlight/editor-unicode-highlight.spec.ts)

## [编辑器视图状态按 tab 保留(VSCode 对齐)](./editor-view-state/README.md)

- [`code-editor-view-state.spec.tsx`](./editor-view-state/code-editor-view-state.spec.tsx)
- [`markdown-scroll-hold.spec.ts`](./editor-view-state/markdown-scroll-hold.spec.ts)
- [`milkdown-scroll-restore.spec.tsx`](./editor-view-state/milkdown-scroll-restore.spec.tsx)

## [编辑器视图状态按「编辑器组 + 文件」保存(含折叠区域)](./editor-view-state-groups/README.md)

- [`editor-view-state-groups.spec.tsx`](./editor-view-state-groups/editor-view-state-groups.spec.tsx)
- [`reconcile-rename-group-mru.spec.ts`](./editor-view-state-groups/reconcile-rename-group-mru.spec.ts)
- [`reconcile-rename.spec.ts`](./editor-view-state-groups/reconcile-rename.spec.ts)

## [EditorWelcome(无 tab 占位)](./editor-welcome/README.md)

- [`editor-welcome.spec.tsx`](./editor-welcome/editor-welcome.spec.tsx)
- [`welcome-fit.spec.ts`](./editor-welcome/welcome-fit.spec.ts)

## [按词移动 / 选择 / 删除(⌥← / ⌥→ / ⌥⌫ / ⌥⌦)与双击选词](./editor-word-navigation/README.md)

- [`home-first-non-whitespace.spec.ts`](./editor-word-navigation/home-first-non-whitespace.spec.ts)
- [`word-left-folded-closing-line-keeps-fold.spec.ts`](./editor-word-navigation/word-left-folded-closing-line-keeps-fold.spec.ts)
- [`word-navigation.spec.ts`](./editor-word-navigation/word-navigation.spec.ts)
- [`word-select.spec.ts`](./editor-word-navigation/word-select.spec.ts)

## [editor-word-wrap-viewport](./editor-word-wrap-viewport/README.md)

- [`stable-viewport.spec.ts`](./editor-word-wrap-viewport/stable-viewport.spec.ts)

## [自动换行的续行缩进(VSCode editor.wrappingIndent: same)](./editor-wrapping-indent/README.md)

- [`wrapping-indent.spec.tsx`](./editor-wrapping-indent/wrapping-indent.spec.tsx)

## [EmptyState(dock 全空时占位)](./empty-state/README.md)

- [`empty-state.spec.tsx`](./empty-state/empty-state.spec.tsx)

## [EmptyWorkspace(未选 workspace 占位)](./empty-workspace/README.md)

- [`empty-workspace.spec.tsx`](./empty-workspace/empty-workspace.spec.tsx)

## [功能入口可发现性(对齐 VSCode 菜单 / 活动栏 / 命令面板 / 过滤菜单)](./entry-discoverability/README.md)

- [`activity-active.spec.tsx`](./entry-discoverability/activity-active.spec.tsx)
- [`app-menu-entries.spec.ts`](./entry-discoverability/app-menu-entries.spec.ts)
- [`palette-entries.spec.ts`](./entry-discoverability/palette-entries.spec.ts)
- [`ui-entries.spec.tsx`](./entry-discoverability/ui-entries.spec.tsx)

## [event-bus(Continuo 自定义事件总线 + Plugin.registerEvent)](./event-bus/README.md)

- [`event-bus.spec.ts`](./event-bus/event-bus.spec.ts)

## [explorer-auto-reveal(资源管理器跟随活动编辑器)](./explorer-auto-reveal/README.md)

- [`explorer-auto-reveal.spec.tsx`](./explorer-auto-reveal/explorer-auto-reveal.spec.tsx)

## [explorer-batch-transfer(重构:Explorer 批量移动/复制的单一实现)](./explorer-batch-transfer/README.md)

- [`batch-transfer.spec.ts`](./explorer-batch-transfer/batch-transfer.spec.ts)
- [`copy-paste-source-gone-copies-nothing.spec.ts`](./explorer-batch-transfer/copy-paste-source-gone-copies-nothing.spec.ts)
- [`copy-unsaved.spec.ts`](./explorer-batch-transfer/copy-unsaved.spec.ts)
- [`cut-paste-noop-clears-cut.spec.tsx`](./explorer-batch-transfer/cut-paste-noop-clears-cut.spec.tsx)
- [`cut-paste-other-source-gone-no-replace-prompt.spec.ts`](./explorer-batch-transfer/cut-paste-other-source-gone-no-replace-prompt.spec.ts)
- [`cut-paste-source-gone-no-replace-prompt.spec.ts`](./explorer-batch-transfer/cut-paste-source-gone-no-replace-prompt.spec.ts)
- [`cut-paste-source-gone-no-unsaved-prompt.spec.ts`](./explorer-batch-transfer/cut-paste-source-gone-no-unsaved-prompt.spec.ts)
- [`cut-root-switch.spec.ts`](./explorer-batch-transfer/cut-root-switch.spec.ts)
- [`drop-overwrite-confirm.spec.ts`](./explorer-batch-transfer/drop-overwrite-confirm.spec.ts)
- [`move-replace-case-variant-ancestor.spec.ts`](./explorer-batch-transfer/move-replace-case-variant-ancestor.spec.ts)
- [`move-replace-normalization-twin-linux.spec.ts`](./explorer-batch-transfer/move-replace-normalization-twin-linux.spec.ts)
- [`paste-select-open.spec.tsx`](./explorer-batch-transfer/paste-select-open.spec.tsx)
- [`replace-source-gone.spec.ts`](./explorer-batch-transfer/replace-source-gone.spec.ts)
- [`replace-source-probe.spec.ts`](./explorer-batch-transfer/replace-source-probe.spec.ts)
- [`transfer-progress.spec.tsx`](./explorer-batch-transfer/transfer-progress.spec.tsx)

## [资源管理器入口命令(VSCode 对齐)](./explorer-commands/README.md)

- [`copy-path-keys.spec.ts`](./explorer-commands/copy-path-keys.spec.ts)
- [`explorer-commands-tree.spec.tsx`](./explorer-commands/explorer-commands-tree.spec.tsx)
- [`explorer-commands.spec.ts`](./explorer-commands/explorer-commands.spec.ts)
- [`header-new-target.spec.tsx`](./explorer-commands/header-new-target.spec.tsx)
- [`menu-open-folder.spec.ts`](./explorer-commands/menu-open-folder.spec.ts)
- [`reveal-in-explorer.spec.tsx`](./explorer-commands/reveal-in-explorer.spec.tsx)

## [explorer-confirm-drag-and-drop(误操作防护:资源管理器拖动前确认 / 外部拖入同名确认)](./explorer-confirm-drag-and-drop/README.md)

- [`confirm-drag-and-drop.spec.tsx`](./explorer-confirm-drag-and-drop/confirm-drag-and-drop.spec.tsx)

## [explorer-context-menu(资源管理器右键菜单 plugin 贡献点 V1)](./explorer-context-menu/README.md)

- [`context-menu-items.spec.tsx`](./explorer-context-menu/context-menu-items.spec.tsx)
- [`explorer-context-menu.spec.ts`](./explorer-context-menu/explorer-context-menu.spec.ts)
- [`menu-close-focus.spec.ts`](./explorer-context-menu/menu-close-focus.spec.ts)

## [explorer-create-nested(新建时一次输入嵌套路径)](./explorer-create-nested/README.md)

- [`create-nested.spec.ts`](./explorer-create-nested/create-nested.spec.ts)

## [explorer-decorator(文件树装饰贡献)](./explorer-decorator/README.md)

- [`explorer-decorator.spec.ts`](./explorer-decorator/explorer-decorator.spec.ts)

## [资源管理器双击打不开的文件只提示一次](./explorer-double-click-open/README.md)

- [`click-open-sequencer.spec.ts`](./explorer-double-click-open/click-open-sequencer.spec.ts)
- [`double-click-after-tab-switch-opens-pinned.spec.tsx`](./explorer-double-click-open/double-click-after-tab-switch-opens-pinned.spec.tsx)
- [`double-click-deferred-open-after-later-click.spec.tsx`](./explorer-double-click-open/double-click-deferred-open-after-later-click.spec.tsx)
- [`folder-tree-double-click-superseded-keeps-later-choice.spec.tsx`](./explorer-double-click-open/folder-tree-double-click-superseded-keeps-later-choice.spec.tsx)
- [`folder-tree-double-click.spec.tsx`](./explorer-double-click-open/folder-tree-double-click.spec.tsx)

## [explorer-downgrade-compat(会话文件降级兼容)](./explorer-downgrade-compat/README.md)

- [`explorer-downgrade-compat.spec.ts`](./explorer-downgrade-compat/explorer-downgrade-compat.spec.ts)
- [`explorer-json-corrupt-preserves-ext.spec.ts`](./explorer-downgrade-compat/explorer-json-corrupt-preserves-ext.spec.ts)
- [`explorer-json-corrupt-unreadable-ext-not-deleted.spec.ts`](./explorer-downgrade-compat/explorer-json-corrupt-unreadable-ext-not-deleted.spec.ts)
- [`explorer-json-schema-invalid-unreadable-ext.spec.ts`](./explorer-downgrade-compat/explorer-json-schema-invalid-unreadable-ext.spec.ts)
- [`ext-schema-invalid-preserves-corrupt.spec.ts`](./explorer-downgrade-compat/ext-schema-invalid-preserves-corrupt.spec.ts)

## [explorer-drag-copy(资源管理器树内 ⌥ 拖放复制)](./explorer-drag-copy/README.md)

- [`copy-naming.spec.ts`](./explorer-drag-copy/copy-naming.spec.ts)
- [`drag-copy.spec.tsx`](./explorer-drag-copy/drag-copy.spec.tsx)

## [从资源管理器拖到编辑器 / 终端(explorer-drag-out)](./explorer-drag-out/README.md)

- [`drag-data.spec.ts`](./explorer-drag-out/drag-data.spec.ts)
- [`editor-content-drop.spec.tsx`](./explorer-drag-out/editor-content-drop.spec.tsx)
- [`editor-drop.spec.ts`](./explorer-drag-out/editor-drop.spec.ts)
- [`open-focus-intent.spec.ts`](./explorer-drag-out/open-focus-intent.spec.ts)
- [`tab-bar-drop.spec.tsx`](./explorer-drag-out/tab-bar-drop.spec.tsx)
- [`terminal-drop.spec.tsx`](./explorer-drag-out/terminal-drop.spec.tsx)

## [explorer-dropzone (M-Explorer Step 5d)](./explorer-dropzone/README.md)

- [`drop-handlers.spec.ts`](./explorer-dropzone/drop-handlers.spec.ts)
- [`drop-target-highlight.spec.tsx`](./explorer-dropzone/drop-target-highlight.spec.tsx)
- [`drop-write-no-follow.spec.ts`](./explorer-dropzone/drop-write-no-follow.spec.ts)
- [`folder-tree-row-drop-overlay.spec.tsx`](./explorer-dropzone/folder-tree-row-drop-overlay.spec.tsx)
- [`non-tree-area-drop.spec.tsx`](./explorer-dropzone/non-tree-area-drop.spec.tsx)
- [`stale-drag-state.spec.tsx`](./explorer-dropzone/stale-drag-state.spec.tsx)

## [explorer-expanded-state](./explorer-expanded-state/README.md)

- [`folder-tree-expand-all-batch.spec.tsx`](./explorer-expanded-state/folder-tree-expand-all-batch.spec.tsx)
- [`folder-tree-expand-all-watcher.spec.tsx`](./explorer-expanded-state/folder-tree-expand-all-watcher.spec.tsx)
- [`folder-tree-expanded-state.spec.tsx`](./explorer-expanded-state/folder-tree-expanded-state.spec.tsx)
- [`path-gone-cleanup.spec.ts`](./explorer-expanded-state/path-gone-cleanup.spec.ts)

## [explorer-file-undo(资源管理器文件操作撤销 / 重做)](./explorer-file-undo/README.md)

- [`delete-gone-not-recorded.spec.ts`](./explorer-file-undo/delete-gone-not-recorded.spec.ts)
- [`delete-undo.spec.tsx`](./explorer-file-undo/delete-undo.spec.tsx)
- [`file-undo.spec.ts`](./explorer-file-undo/file-undo.spec.ts)
- [`read-for-undo.spec.ts`](./explorer-file-undo/read-for-undo.spec.ts)
- [`record-sources.spec.ts`](./explorer-file-undo/record-sources.spec.ts)
- [`redo-delete-gone-not-recorded.spec.tsx`](./explorer-file-undo/redo-delete-gone-not-recorded.spec.tsx)
- [`tree-keys.spec.ts`](./explorer-file-undo/tree-keys.spec.ts)
- [`undo-confirm-after-unmount.spec.tsx`](./explorer-file-undo/undo-confirm-after-unmount.spec.tsx)
- [`undo-create-gone-not-recorded.spec.tsx`](./explorer-file-undo/undo-create-gone-not-recorded.spec.tsx)

## [explorer-find-in-folder(资源管理器「在文件夹中查找…」)](./explorer-find-in-folder/README.md)

- [`find-in-folder.spec.tsx`](./explorer-find-in-folder/find-in-folder.spec.tsx)

## [explorer-git-decorations(资源管理器 git 状态装饰 + 默认显示点文件)](./explorer-git-decorations/README.md)

- [`file-row-git.spec.tsx`](./explorer-git-decorations/file-row-git.spec.tsx)
- [`folder-tree-git.spec.tsx`](./explorer-git-decorations/folder-tree-git.spec.tsx)
- [`git-decorations.spec.ts`](./explorer-git-decorations/git-decorations.spec.ts)
- [`git-rev-parse-transient.spec.ts`](./explorer-git-decorations/git-rev-parse-transient.spec.ts)
- [`git-status-service.spec.ts`](./explorer-git-decorations/git-status-service.spec.ts)
- [`git-status-untrusted-repo.spec.ts`](./explorer-git-decorations/git-status-untrusted-repo.spec.ts)
- [`git-unavailable-darwin.spec.ts`](./explorer-git-decorations/git-unavailable-darwin.spec.ts)
- [`hidden-files-default.spec.ts`](./explorer-git-decorations/hidden-files-default.spec.ts)
- [`linux-unicode-normalization-distinct.spec.ts`](./explorer-git-decorations/linux-unicode-normalization-distinct.spec.ts)
- [`use-git-status.spec.tsx`](./explorer-git-decorations/use-git-status.spec.tsx)

## [ExplorerHeader(FolderTree 顶部 Header)](./explorer-header/README.md)

- [`explorer-header.spec.tsx`](./explorer-header/explorer-header.spec.tsx)

## [explorer-hydrate-vs-user-root](./explorer-hydrate-vs-user-root/)

- [`hydrate-vs-user-root.spec.ts`](./explorer-hydrate-vs-user-root/hydrate-vs-user-root.spec.ts)

## [explorer-move-over-unsaved(改名 / 移动到「已删除但未保存」tab 的路径)](./explorer-move-over-unsaved/README.md)

- [`late-dirty-target.spec.tsx`](./explorer-move-over-unsaved/late-dirty-target.spec.tsx)
- [`move-over-unsaved.spec.ts`](./explorer-move-over-unsaved/move-over-unsaved.spec.ts)
- [`replaced-tab-state.spec.ts`](./explorer-move-over-unsaved/replaced-tab-state.spec.ts)

## [explorer-mutate (M-Explorer Step 5)](./explorer-mutate/README.md)

- [`copy-to-clipboard.spec.ts`](./explorer-mutate/copy-to-clipboard.spec.ts)
- [`mutate-actions.spec.ts`](./explorer-mutate/mutate-actions.spec.ts)
- [`open-recent-root.spec.ts`](./explorer-mutate/open-recent-root.spec.ts)
- [`reveal-or-notify.spec.ts`](./explorer-mutate/reveal-or-notify.spec.ts)

## [资源管理器自然排序(explorer-natural-sort)](./explorer-natural-sort/README.md)

- [`explorer-natural-sort.spec.ts`](./explorer-natural-sort/explorer-natural-sort.spec.ts)

## [explorer-open-in-terminal — Explorer 右键「在终端中打开」](./explorer-open-in-terminal/README.md)

- [`open-in-terminal.spec.tsx`](./explorer-open-in-terminal/open-in-terminal.spec.tsx)

## [explorer-open-to-side(资源管理器「在侧边打开」)](./explorer-open-to-side/README.md)

- [`folder-tree-wiring.spec.tsx`](./explorer-open-to-side/folder-tree-wiring.spec.tsx)
- [`open-files-to-side.spec.ts`](./explorer-open-to-side/open-files-to-side.spec.ts)
- [`open-to-side-entry.spec.tsx`](./explorer-open-to-side/open-to-side-entry.spec.tsx)

## [explorer-path-utils(Explorer 跨平台路径 helper)](./explorer-path-utils/README.md)

- [`containment-complexity.spec.ts`](./explorer-path-utils/containment-complexity.spec.ts)
- [`containment-equivalence.spec.ts`](./explorer-path-utils/containment-equivalence.spec.ts)
- [`path-utils.spec.ts`](./explorer-path-utils/path-utils.spec.ts)

## [改名 / 移动正在显示的文件后焦点留在编辑器(VSCode 对齐)](./explorer-rename-editor-focus/README.md)

- [`rename-keeps-editor-focus.spec.tsx`](./explorer-rename-editor-focus/rename-keeps-editor-focus.spec.tsx)

## [Explorer 行内重命名:输入时校验,错误行内提示、输入保留](./explorer-rename-validation/README.md)

- [`rename-validation.spec.tsx`](./explorer-rename-validation/rename-validation.spec.tsx)

## [explorer-root-unavailable(工作区根不可用 / 恢复时资源管理器不显示过期列表)](./explorer-root-unavailable/README.md)

- [`root-identity-change.spec.ts`](./explorer-root-unavailable/root-identity-change.spec.ts)
- [`root-presence-refresh.spec.tsx`](./explorer-root-unavailable/root-presence-refresh.spec.tsx)

## [ExplorerSidebar(VSCode 风固定侧边栏)](./explorer-sidebar/README.md)

- [`explorer-sidebar-hidden-menus.spec.tsx`](./explorer-sidebar/explorer-sidebar-hidden-menus.spec.tsx)
- [`explorer-sidebar-keepalive.spec.tsx`](./explorer-sidebar/explorer-sidebar-keepalive.spec.tsx)
- [`explorer-sidebar-render-isolation.spec.tsx`](./explorer-sidebar/explorer-sidebar-render-isolation.spec.tsx)
- [`explorer-sidebar-window-clamp.spec.tsx`](./explorer-sidebar/explorer-sidebar-window-clamp.spec.tsx)
- [`explorer-sidebar.spec.tsx`](./explorer-sidebar/explorer-sidebar.spec.tsx)

## [资源管理器排序方式(explorer-sort-order)](./explorer-sort-order/README.md)

- [`explorer-sort-order.spec.ts`](./explorer-sort-order/explorer-sort-order.spec.ts)
- [`folder-tree-sort-order-many-expanded-linear.spec.tsx`](./explorer-sort-order/folder-tree-sort-order-many-expanded-linear.spec.tsx)
- [`folder-tree-sort-order.spec.tsx`](./explorer-sort-order/folder-tree-sort-order.spec.tsx)

## [explorer-stores (M-Explorer Step 3)](./explorer-stores/README.md)

- [`explorer.spec.ts`](./explorer-stores/explorer.spec.ts)
- [`persistence-layer.spec.ts`](./explorer-stores/persistence-layer.spec.ts)
- [`persistence-schema.spec.ts`](./explorer-stores/persistence-schema.spec.ts)
- [`workspace.spec.ts`](./explorer-stores/workspace.spec.ts)

## [explorer-symlink-dir](./explorer-symlink-dir/README.md)

- [`folder-tree-symlink-row.spec.tsx`](./explorer-symlink-dir/folder-tree-symlink-row.spec.tsx)
- [`list-dir-symlink.spec.ts`](./explorer-symlink-dir/list-dir-symlink.spec.ts)
- [`tree-symlink-dir.spec.ts`](./explorer-symlink-dir/tree-symlink-dir.spec.ts)

## [explorer-toggle-sidebar(VSCode ⌘B 同款)](./explorer-toggle-sidebar/README.md)

- [`explorer-toggle-sidebar.spec.ts`](./explorer-toggle-sidebar/explorer-toggle-sidebar.spec.ts)

## [explorer-transfer-integrity(Explorer 批量移动/复制/删除/改名的完整性)](./explorer-transfer-integrity/README.md)

- [`copy-into-self-via-symlink.spec.ts`](./explorer-transfer-integrity/copy-into-self-via-symlink.spec.ts)
- [`copy-preserves-symlinks.spec.ts`](./explorer-transfer-integrity/copy-preserves-symlinks.spec.ts)
- [`dest-picker-case-insensitive.spec.ts`](./explorer-transfer-integrity/dest-picker-case-insensitive.spec.ts)
- [`move-exdev-rm-fail.spec.ts`](./explorer-transfer-integrity/move-exdev-rm-fail.spec.ts)
- [`nested-selection.spec.ts`](./explorer-transfer-integrity/nested-selection.spec.ts)
- [`rename-hardlink-eexist.spec.ts`](./explorer-transfer-integrity/rename-hardlink-eexist.spec.ts)

## [explorer-trash-failure(移到废纸篓失败:本地化原因 / 永久删除出路)](./explorer-trash-failure/README.md)

- [`trash-failure-main.spec.ts`](./explorer-trash-failure/trash-failure-main.spec.ts)
- [`trash-failure-ui.spec.tsx`](./explorer-trash-failure/trash-failure-ui.spec.tsx)

## [explorer-tree (M-Explorer Step 4)](./explorer-tree/README.md)

- [`batch-move-into-dir-with-inflight-refresh-reads-per-item.spec.tsx`](./explorer-tree/batch-move-into-dir-with-inflight-refresh-reads-per-item.spec.tsx)
- [`create-enter-blur-failure-before-commit-no-resubmit.spec.tsx`](./explorer-tree/create-enter-blur-failure-before-commit-no-resubmit.spec.tsx)
- [`create-enter-blur-just-before-failure-notifies.spec.tsx`](./explorer-tree/create-enter-blur-just-before-failure-notifies.spec.tsx)
- [`create-enter-pending-then-blur-fails.spec.tsx`](./explorer-tree/create-enter-pending-then-blur-fails.spec.tsx)
- [`drag-hover-auto-expand.spec.tsx`](./explorer-tree/drag-hover-auto-expand.spec.tsx)
- [`expand-all-rename-expanded-folder-keeps-expanded.spec.tsx`](./explorer-tree/expand-all-rename-expanded-folder-keeps-expanded.spec.tsx)
- [`expanded-folder-deleted-nameless-parent-event.spec.tsx`](./explorer-tree/expanded-folder-deleted-nameless-parent-event.spec.tsx)
- [`explorer-expand-all-many-folders-stays-fast.spec.ts`](./explorer-tree/explorer-expand-all-many-folders-stays-fast.spec.ts)
- [`explorer-expand-all-shows-progress-while-loading.spec.ts`](./explorer-tree/explorer-expand-all-shows-progress-while-loading.spec.ts)
- [`explorer-many-expanded-folders-load-rebuild-linear.spec.ts`](./explorer-tree/explorer-many-expanded-folders-load-rebuild-linear.spec.ts)
- [`explorer-no-horizontal-scroll.spec.tsx`](./explorer-tree/explorer-no-horizontal-scroll.spec.tsx)
- [`explorer-root-remount-transient-listing-keeps-expanded.spec.tsx`](./explorer-tree/explorer-root-remount-transient-listing-keeps-expanded.spec.tsx)
- [`explorer-tree-many-subfolders-refresh-linear.spec.tsx`](./explorer-tree/explorer-tree-many-subfolders-refresh-linear.spec.tsx)
- [`explorer-tree-refresh-deleted-expanded-folder-with-deferred-refresh.spec.tsx`](./explorer-tree/explorer-tree-refresh-deleted-expanded-folder-with-deferred-refresh.spec.tsx)
- [`explorer-tree-refresh-deleted-expanded-folder.spec.tsx`](./explorer-tree/explorer-tree-refresh-deleted-expanded-folder.spec.tsx)
- [`explorer-tree-refresh-during-rename-keeps-expanded.spec.tsx`](./explorer-tree/explorer-tree-refresh-during-rename-keeps-expanded.spec.tsx)
- [`file-row-focus-style.spec.ts`](./explorer-tree/file-row-focus-style.spec.ts)
- [`file-row-indent-guides.spec.tsx`](./explorer-tree/file-row-indent-guides.spec.tsx)
- [`folder-tree-click-modifiers.spec.tsx`](./explorer-tree/folder-tree-click-modifiers.spec.tsx)
- [`folder-tree-create.spec.tsx`](./explorer-tree/folder-tree-create.spec.tsx)
- [`folder-tree-focus-pinned.spec.tsx`](./explorer-tree/folder-tree-focus-pinned.spec.tsx)
- [`folder-tree-focus-repair.spec.tsx`](./explorer-tree/folder-tree-focus-repair.spec.tsx)
- [`folder-tree-keyboard.spec.tsx`](./explorer-tree/folder-tree-keyboard.spec.tsx)
- [`folder-tree-load-state.spec.tsx`](./explorer-tree/folder-tree-load-state.spec.tsx)
- [`folder-tree-rename-input.spec.tsx`](./explorer-tree/folder-tree-rename-input.spec.tsx)
- [`folder-tree-row-memo.spec.tsx`](./explorer-tree/folder-tree-row-memo.spec.tsx)
- [`folder-tree-scroll-to-item.spec.tsx`](./explorer-tree/folder-tree-scroll-to-item.spec.tsx)
- [`folder-tree-select-all-space.spec.tsx`](./explorer-tree/folder-tree-select-all-space.spec.tsx)
- [`folder-tree-stale-expanded.spec.tsx`](./explorer-tree/folder-tree-stale-expanded.spec.tsx)
- [`in-flight-root-switch-and-rename-gone.spec.tsx`](./explorer-tree/in-flight-root-switch-and-rename-gone.spec.tsx)
- [`local-copy-into-folder-does-not-keep-removed-subfolder-cache.spec.tsx`](./explorer-tree/local-copy-into-folder-does-not-keep-removed-subfolder-cache.spec.tsx)
- [`local-copy-into-folder-recreated-subfolder-does-not-keep-old-cache.spec.tsx`](./explorer-tree/local-copy-into-folder-recreated-subfolder-does-not-keep-old-cache.spec.tsx)
- [`long-copy-defers-unrelated-external-refresh.spec.tsx`](./explorer-tree/long-copy-defers-unrelated-external-refresh.spec.tsx)
- [`long-copy-into-folder-defers-external-change-in-same-folder.spec.tsx`](./explorer-tree/long-copy-into-folder-defers-external-change-in-same-folder.spec.tsx)
- [`move-tracking-local-change-mark.spec.ts`](./explorer-tree/move-tracking-local-change-mark.spec.ts)
- [`refresh-focus-lost.spec.tsx`](./explorer-tree/refresh-focus-lost.spec.tsx)
- [`rename-check-parent-reread-stale-collapses-batch-copied-folder.spec.tsx`](./explorer-tree/rename-check-parent-reread-stale-collapses-batch-copied-folder.spec.tsx)
- [`rename-check-parent-reread-stale-collapses-moved-in-folder-while-loading.spec.tsx`](./explorer-tree/rename-check-parent-reread-stale-collapses-moved-in-folder-while-loading.spec.tsx)
- [`rename-check-parent-reread-stale-collapses-moved-in-folder.spec.tsx`](./explorer-tree/rename-check-parent-reread-stale-collapses-moved-in-folder.spec.tsx)
- [`rename-check-second-read-stale-collapses-new-folder.spec.tsx`](./explorer-tree/rename-check-second-read-stale-collapses-new-folder.spec.tsx)
- [`rename-check-stale-collapses-reappeared-expanded-folder.spec.tsx`](./explorer-tree/rename-check-stale-collapses-reappeared-expanded-folder.spec.tsx)
- [`rename-collapsed-folder-then-child-deleted-forgets-expanded.spec.tsx`](./explorer-tree/rename-collapsed-folder-then-child-deleted-forgets-expanded.spec.tsx)
- [`rename-collapsed-folder-then-collapsed-child-deleted-forgets-nested-expanded.spec.tsx`](./explorer-tree/rename-collapsed-folder-then-collapsed-child-deleted-forgets-nested-expanded.spec.tsx)
- [`rename-collapsed-folder-then-deleted-before-refresh-forgets-nested-expanded.spec.tsx`](./explorer-tree/rename-collapsed-folder-then-deleted-before-refresh-forgets-nested-expanded.spec.tsx)
- [`rename-collapsed-folder-then-stale-child-delete-event-forgets-expanded.spec.tsx`](./explorer-tree/rename-collapsed-folder-then-stale-child-delete-event-forgets-expanded.spec.tsx)
- [`rename-fails-after-source-deleted-forgets-collapsed-subtree.spec.tsx`](./explorer-tree/rename-fails-after-source-deleted-forgets-collapsed-subtree.spec.tsx)
- [`rename-invalid-long-name-surrogate.spec.ts`](./explorer-tree/rename-invalid-long-name-surrogate.spec.ts)
- [`rename-pending-child-deleted-forgets-expanded.spec.tsx`](./explorer-tree/rename-pending-child-deleted-forgets-expanded.spec.tsx)
- [`rename-recheck-read-during-second-rename-keeps-expanded.spec.tsx`](./explorer-tree/rename-recheck-read-during-second-rename-keeps-expanded.spec.tsx)
- [`rename-recheck-reads-bounded-concurrency.spec.tsx`](./explorer-tree/rename-recheck-reads-bounded-concurrency.spec.tsx)
- [`rename-reply-after-watcher-keeps-expanded.spec.tsx`](./explorer-tree/rename-reply-after-watcher-keeps-expanded.spec.tsx)
- [`rename-reply-late-after-child-deleted-forgets-collapsed-subtree.spec.tsx`](./explorer-tree/rename-reply-late-after-child-deleted-forgets-collapsed-subtree.spec.tsx)
- [`stale-rename-check-collapses-copied-or-created-folder.spec.tsx`](./explorer-tree/stale-rename-check-collapses-copied-or-created-folder.spec.tsx)
- [`stale-rename-check-collapses-moved-in-folder.spec.tsx`](./explorer-tree/stale-rename-check-collapses-moved-in-folder.spec.tsx)
- [`tree-active-menu.spec.tsx`](./explorer-tree/tree-active-menu.spec.tsx)
- [`tree-config.spec.ts`](./explorer-tree/tree-config.spec.ts)
- [`tree-keyboard.spec.ts`](./explorer-tree/tree-keyboard.spec.ts)

## [资源管理器树内查找(explorer-tree-find)](./explorer-tree-find/README.md)

- [`folder-tree-find.spec.tsx`](./explorer-tree-find/folder-tree-find.spec.tsx)
- [`hidden-selection-targets.spec.tsx`](./explorer-tree-find/hidden-selection-targets.spec.tsx)
- [`tree-find.spec.ts`](./explorer-tree-find/tree-find.spec.ts)

## [explorer-watch (M-Explorer Step 6)](./explorer-watch/README.md)

- [`folder-tree-dir-changed-unloaded.spec.tsx`](./explorer-watch/folder-tree-dir-changed-unloaded.spec.tsx)
- [`folder-tree-dir-removed.spec.tsx`](./explorer-watch/folder-tree-dir-removed.spec.tsx)
- [`folder-tree-dir-replaced-during-duplicate-load.spec.tsx`](./explorer-watch/folder-tree-dir-replaced-during-duplicate-load.spec.tsx)
- [`folder-tree-dir-replaced-during-load-hidden.spec.tsx`](./explorer-watch/folder-tree-dir-replaced-during-load-hidden.spec.tsx)
- [`folder-tree-dir-replaced-during-load.spec.tsx`](./explorer-watch/folder-tree-dir-replaced-during-load.spec.tsx)
- [`folder-tree-dir-replaced.spec.tsx`](./explorer-watch/folder-tree-dir-replaced.spec.tsx)
- [`folder-tree-hidden-defer.spec.tsx`](./explorer-watch/folder-tree-hidden-defer.spec.tsx)
- [`folder-tree-refresh-skip-unchanged.spec.tsx`](./explorer-watch/folder-tree-refresh-skip-unchanged.spec.tsx)
- [`fs-watch-helpers.spec.ts`](./explorer-watch/fs-watch-helpers.spec.ts)
- [`fs-watch-release-on-reload.spec.ts`](./explorer-watch/fs-watch-release-on-reload.spec.ts)
- [`loader-inflight.spec.tsx`](./explorer-watch/loader-inflight.spec.tsx)
- [`missing-reappear-during-parent-load.spec.tsx`](./explorer-watch/missing-reappear-during-parent-load.spec.tsx)
- [`stale-expanded.spec.tsx`](./explorer-watch/stale-expanded.spec.tsx)
- [`watch-pool.spec.ts`](./explorer-watch/watch-pool.spec.ts)

## [外部文件同步的宿主(external-file-sync-owner)](./external-file-sync-owner/README.md)

- [`external-file-sync-owner.spec.tsx`](./external-file-sync-owner/external-file-sync-owner.spec.tsx)

## [external-link-trusted-domains(外链确认 + 受信任的域)](./external-link-trusted-domains/README.md)

- [`open-external-confirm.spec.ts`](./external-link-trusted-domains/open-external-confirm.spec.ts)
- [`path-pattern-encoding.spec.ts`](./external-link-trusted-domains/path-pattern-encoding.spec.ts)
- [`trust-choice-roundtrip.spec.ts`](./external-link-trusted-domains/trust-choice-roundtrip.spec.ts)
- [`trust-default-button.spec.ts`](./external-link-trusted-domains/trust-default-button.spec.ts)
- [`trusted-domains-add-keeps-newer-draft.spec.tsx`](./external-link-trusted-domains/trusted-domains-add-keeps-newer-draft.spec.tsx)
- [`trusted-domains-settings.spec.tsx`](./external-link-trusted-domains/trusted-domains-settings.spec.tsx)
- [`trusted-domains.spec.ts`](./external-link-trusted-domains/trusted-domains.spec.ts)
- [`trusted-path-double-slash.spec.ts`](./external-link-trusted-domains/trusted-path-double-slash.spec.ts)
- [`unparseable-http.spec.ts`](./external-link-trusted-domains/unparseable-http.spec.ts)

## [工作区外文件的外部修改同步(external-sync-outside-workspace)](./external-sync-outside-workspace/README.md)

- [`outside-workspace-watch.spec.tsx`](./external-sync-outside-workspace/outside-workspace-watch.spec.tsx)
- [`watch-file-main.spec.ts`](./external-sync-outside-workspace/watch-file-main.spec.ts)

## [外部重读时文件超过读取上限(external-sync-too-large)](./external-sync-too-large/README.md)

- [`too-large-reload.spec.tsx`](./external-sync-too-large/too-large-reload.spec.tsx)

## [外部改成解不了码的内容(GBK / 二进制)](./external-sync-undecodable/README.md)

- [`undecodable-reload.spec.tsx`](./external-sync-undecodable/undecodable-reload.spec.tsx)

## [file-failure-reason(打开 / 保存失败提示:动作 + 文件名 + 本地化原因)](./file-failure-reason/README.md)

- [`file-failure-reason.spec.tsx`](./file-failure-reason/file-failure-reason.spec.tsx)

## [file-icon(资源管理器文件图标化)](./file-icon/README.md)

- [`file-icon.spec.ts`](./file-icon/file-icon.spec.ts)

## [file-name-invisible-chars(文件名里的双向控制 / 零宽字符可见化)](./file-name-invisible-chars/README.md)

- [`dirty-close-dialog.spec.ts`](./file-name-invisible-chars/dirty-close-dialog.spec.ts)
- [`file-name-invisible-chars.spec.tsx`](./file-name-invisible-chars/file-name-invisible-chars.spec.tsx)
- [`file-name-whitespace.spec.tsx`](./file-name-invisible-chars/file-name-whitespace.spec.tsx)
- [`line-separator.spec.ts`](./file-name-invisible-chars/line-separator.spec.ts)

## [文件名 Unicode 归一化(filename-unicode-normalization)](./filename-unicode-normalization/README.md)

- [`filename-nfc-match.spec.ts`](./filename-unicode-normalization/filename-nfc-match.spec.ts)

## [自动保存可配置(对照 VSCode `files.autoSave` / `files.autoSaveDelay`)](./files-auto-save/README.md)

- [`auto-save-close-tab.spec.tsx`](./files-auto-save/auto-save-close-tab.spec.tsx)
- [`auto-save-config.spec.ts`](./files-auto-save/auto-save-config.spec.ts)
- [`auto-save-menu.spec.ts`](./files-auto-save/auto-save-menu.spec.ts)
- [`auto-save-triggers.spec.tsx`](./files-auto-save/auto-save-triggers.spec.tsx)
- [`blur-skips-failed-background.spec.tsx`](./files-auto-save/blur-skips-failed-background.spec.tsx)
- [`close-tab-save-inflight-single-write.spec.tsx`](./files-auto-save/close-tab-save-inflight-single-write.spec.tsx)
- [`inflight-tab-closed-blocked.spec.tsx`](./files-auto-save/inflight-tab-closed-blocked.spec.tsx)
- [`inflight-tab-gone.spec.tsx`](./files-auto-save/inflight-tab-gone.spec.tsx)
- [`save-all-inflight-autosave-single-write.spec.tsx`](./files-auto-save/save-all-inflight-autosave-single-write.spec.tsx)
- [`save-with-encoding-inflight-clean.spec.ts`](./files-auto-save/save-with-encoding-inflight-clean.spec.ts)
- [`saveas-onto-open-inflight.spec.tsx`](./files-auto-save/saveas-onto-open-inflight.spec.tsx)
- [`two-groups-single-write.spec.tsx`](./files-auto-save/two-groups-single-write.spec.tsx)

## [三处查找的选项一致(名称 / tooltip 快捷键 / 切换键)](./find-options-parity/README.md)

- [`find-options-parity.spec.tsx`](./find-options-parity/find-options-parity.spec.tsx)

## [关闭弹窗 / tab / 面板后的焦点归属(VSCode 对齐)](./focus-after-close/README.md)

- [`close-all-editors-focus.spec.ts`](./focus-after-close/close-all-editors-focus.spec.ts)
- [`close-group-keeps-shown-panel.spec.ts`](./focus-after-close/close-group-keeps-shown-panel.spec.ts)
- [`close-last-tab-mru-empty-group.spec.tsx`](./focus-after-close/close-last-tab-mru-empty-group.spec.tsx)
- [`dock-drop-focus.spec.ts`](./focus-after-close/dock-drop-focus.spec.ts)
- [`dock-panel-close-focus.spec.ts`](./focus-after-close/dock-panel-close-focus.spec.ts)
- [`editor-tab-close-focus.spec.tsx`](./focus-after-close/editor-tab-close-focus.spec.tsx)
- [`modal-esc-focus.spec.tsx`](./focus-after-close/modal-esc-focus.spec.tsx)

## [聚焦不把视口拉到光标处(VSCode 对齐)](./focus-keeps-scroll/README.md)

- [`focus-keeps-scroll.spec.tsx`](./focus-keeps-scroll/focus-keeps-scroll.spec.tsx)

## [folder-tree-rename-feedback](./folder-tree-rename-feedback/)

- [`rename-reject-feedback.spec.tsx`](./folder-tree-rename-feedback/rename-reject-feedback.spec.tsx)

## [font-settings(编辑器 / 终端的字体族与行高)](./font-settings/README.md)

- [`font-settings.spec.tsx`](./font-settings/font-settings.spec.tsx)
- [`terminal-font-settings.spec.tsx`](./font-settings/terminal-font-settings.spec.tsx)

## [放大 / 缩小编辑器与终端字体(VSCode fontZoom 命令 + mouseWheelZoom)](./font-zoom/README.md)

- [`font-zoom.spec.tsx`](./font-zoom/font-zoom.spec.tsx)

## [强制颜色模式下的选中 / 高亮 / 按下状态](./forced-colors-states/README.md)

- [`forced-colors.spec.ts`](./forced-colors-states/forced-colors.spec.ts)
- [`single-marker.spec.tsx`](./forced-colors-states/single-marker.spec.tsx)

## [format-hotkey(命令 hotkey 显示格式化)](./format-hotkey/README.md)

- [`format-hotkey.spec.ts`](./format-hotkey/format-hotkey.spec.ts)

## [fs-adapter (M-Explorer Step 1)](./fs-adapter/README.md)

- [`atomic-write-long-name.spec.ts`](./fs-adapter/atomic-write-long-name.spec.ts)
- [`fs-adapter.spec.ts`](./fs-adapter/fs-adapter.spec.ts)
- [`list-dir-without-stats.spec.ts`](./fs-adapter/list-dir-without-stats.spec.ts)
- [`read-capped-size-mismatch.spec.ts`](./fs-adapter/read-capped-size-mismatch.spec.ts)
- [`read-file-fifo.spec.ts`](./fs-adapter/read-file-fifo.spec.ts)

## [fs-dir-changed-payload-guard (E173)](./fs-dir-changed-payload-guard/README.md)

- [`guard.spec.ts`](./fs-dir-changed-payload-guard/guard.spec.ts)

## [fs-ipc-bridge (M-Explorer Step 2)](./fs-ipc-bridge/README.md)

- [`fs-ipc-bridge.spec.ts`](./fs-ipc-bridge/fs-ipc-bridge.spec.ts)

## [「从 Git URL 安装」输入行(GitUrlInstallForm)](./git-url-install-form/README.md)

- [`git-url-install-form.spec.tsx`](./git-url-install-form/git-url-install-form.spec.tsx)

## [groupKeepingOrder(按 key 分组的共享实现)](./group-keeping-order/README.md)

- [`group-keeping-order.spec.ts`](./group-keeping-order/group-keeping-order.spec.ts)

## [HeaderActions(Dockview group header 自定义按钮)](./header-actions/README.md)

- [`header-actions.spec.tsx`](./header-actions/header-actions.spec.tsx)

## [帮助类命令(命令面板)](./help-commands/README.md)

- [`help-commands.spec.ts`](./help-commands/help-commands.spec.ts)

## [high-contrast-theme(高对比度深色 / 高对比度浅色主题 + 系统高对比度自动切换)](./high-contrast-theme/README.md)

- [`hc-host-color-scheme.spec.ts`](./high-contrast-theme/hc-host-color-scheme.spec.ts)
- [`hc-hover-disabled.spec.ts`](./high-contrast-theme/hc-hover-disabled.spec.ts)
- [`hc-rules.spec.ts`](./high-contrast-theme/hc-rules.spec.ts)
- [`hc-terminal.spec.tsx`](./high-contrast-theme/hc-terminal.spec.tsx)
- [`hc-theme-switch.spec.tsx`](./high-contrast-theme/hc-theme-switch.spec.tsx)
- [`hc-tokens.spec.ts`](./high-contrast-theme/hc-tokens.spec.ts)

## [hook-broker-field-caps (E150)](./hook-broker-field-caps/README.md)

- [`parse-stop-payload-caps.spec.ts`](./hook-broker-field-caps/parse-stop-payload-caps.spec.ts)

## [hotkey-editor-handled](./hotkey-editor-handled/README.md)

- [`hotkey-editor-handled.spec.tsx`](./hotkey-editor-handled/hotkey-editor-handled.spec.tsx)

## [快捷键提示:tooltip 与菜单项键位(对齐 VSCode)](./hotkey-hints/README.md)

- [`hotkey-hints.spec.tsx`](./hotkey-hints/hotkey-hints.spec.tsx)

## [hotkey-ime-composition(输入法组字中的按键不触发工作台快捷键)](./hotkey-ime-composition/README.md)

- [`hotkey-ime-composition.spec.tsx`](./hotkey-ime-composition/hotkey-ime-composition.spec.tsx)

## [快捷键键名词汇:捕获 / 匹配 / 显示 一致](./hotkey-key-vocabulary/README.md)

- [`key-vocabulary.spec.ts`](./hotkey-key-vocabulary/key-vocabulary.spec.ts)

## [hotkey-menu-suppression(菜单开着时不执行工作台快捷键;菜单失焦即关)](./hotkey-menu-suppression/README.md)

- [`context-menu-loop-blur.spec.tsx`](./hotkey-menu-suppression/context-menu-loop-blur.spec.tsx)
- [`hotkey-menu-suppression.spec.tsx`](./hotkey-menu-suppression/hotkey-menu-suppression.spec.tsx)

## [hotkey-modal-suppression(Modal 打开时不执行工作台快捷键)](./hotkey-modal-suppression/README.md)

- [`hotkey-modal-suppression.spec.tsx`](./hotkey-modal-suppression/hotkey-modal-suppression.spec.tsx)

## [快捷键主键:⌥ / ⇧ 组合按物理键取主键,Space / 小键盘用 VSCode 键名(录制与匹配同源)](./hotkey-physical-key/README.md)

- [`hotkey-physical-key.spec.ts`](./hotkey-physical-key/hotkey-physical-key.spec.ts)

## [i18n-count-plural(英文计数文案按单复数)](./i18n-count-plural/README.md)

- [`count-plural.spec.tsx`](./i18n-count-plural/count-plural.spec.tsx)

## [topic 16 i18n en zh ko](./i18n-en-zh-ko/README.md)

- [`bootstrap-locale-sync.spec.ts`](./i18n-en-zh-ko/bootstrap-locale-sync.spec.ts)
- [`catalog-en-style.spec.ts`](./i18n-en-zh-ko/catalog-en-style.spec.ts)
- [`catalog-language-purity.spec.ts`](./i18n-en-zh-ko/catalog-language-purity.spec.ts)
- [`catalog-zh-ko-style.spec.ts`](./i18n-en-zh-ko/catalog-zh-ko-style.spec.ts)
- [`design-layer-no-keys.spec.ts`](./i18n-en-zh-ko/design-layer-no-keys.spec.ts)
- [`error-codes-message-catalog.spec.ts`](./i18n-en-zh-ko/error-codes-message-catalog.spec.ts)
- [`html-lang.spec.ts`](./i18n-en-zh-ko/html-lang.spec.ts)
- [`locale-concurrent.spec.ts`](./i18n-en-zh-ko/locale-concurrent.spec.ts)
- [`locale-store.spec.ts`](./i18n-en-zh-ko/locale-store.spec.ts)
- [`main-i18n.spec.ts`](./i18n-en-zh-ko/main-i18n.spec.ts)
- [`main-menu-rebuild.spec.ts`](./i18n-en-zh-ko/main-menu-rebuild.spec.ts)
- [`popout-locale-broadcast.spec.ts`](./i18n-en-zh-ko/popout-locale-broadcast.spec.ts)
- [`pty-lang-env.spec.ts`](./i18n-en-zh-ko/pty-lang-env.spec.ts)
- [`runtime-label-colon.spec.ts`](./i18n-en-zh-ko/runtime-label-colon.spec.ts)
- [`setting-locale-fields.spec.ts`](./i18n-en-zh-ko/setting-locale-fields.spec.ts)
- [`settings-service.spec.ts`](./i18n-en-zh-ko/settings-service.spec.ts)
- [`t-fallback.spec.ts`](./i18n-en-zh-ko/t-fallback.spec.ts)

## [i18n-set-locale-commit-gen](./i18n-set-locale-commit-gen/)

- [`commit-gen.spec.ts`](./i18n-set-locale-commit-gen/commit-gen.spec.ts)

## [i18n-strings-r2 — i18n 字符串迁移第二批 BDD](./i18n-strings-r2/README.md)

- [`core-plugins-titlekey.spec.ts`](./i18n-strings-r2/core-plugins-titlekey.spec.ts)
- [`dock-locale-sync.spec.tsx`](./i18n-strings-r2/dock-locale-sync.spec.tsx)
- [`editor-mode-switch-i18n.spec.tsx`](./i18n-strings-r2/editor-mode-switch-i18n.spec.tsx)
- [`hardcode-regression.spec.ts`](./i18n-strings-r2/hardcode-regression.spec.ts)
- [`localize-fs-error.spec.ts`](./i18n-strings-r2/localize-fs-error.spec.ts)
- [`output-panel-i18n.spec.tsx`](./i18n-strings-r2/output-panel-i18n.spec.tsx)
- [`registry-titlekey.spec.ts`](./i18n-strings-r2/registry-titlekey.spec.ts)
- [`t-with-fallback.spec.ts`](./i18n-strings-r2/t-with-fallback.spec.ts)

## [IconSidebar(48px 竖向 Activity Bar)](./icon-sidebar/README.md)

- [`icon-sidebar.spec.tsx`](./icon-sidebar/icon-sidebar.spec.tsx)

## [initial-workspace 解析](./initial-workspace/README.md)

- [`initial-workspace.spec.ts`](./initial-workspace/initial-workspace.spec.ts)

## [install-from-git-localized](./install-from-git-localized/README.md)

- [`install-from-git-localized.spec.ts`](./install-from-git-localized/install-from-git-localized.spec.ts)

## [IpcPermissionStore(磁盘 backed 权限存储)](./ipc-permission-store/README.md)

- [`ipc-permission-store.spec.ts`](./ipc-permission-store/ipc-permission-store.spec.ts)

## [IPC safeHandle 契约 (跨里程碑)](./ipc-safe-handle/README.md)

- [`safe-handle.spec.ts`](./ipc-safe-handle/safe-handle.spec.ts)

## [isSortedBy(「已有序则跳过排序」判断的共享实现)](./is-sorted-by/README.md)

- [`is-sorted-by.spec.ts`](./is-sorted-by/is-sorted-by.spec.ts)

## [json-byte-budget (E286)](./json-byte-budget/README.md)

- [`invoke-result-order.spec.ts`](./json-byte-budget/invoke-result-order.spec.ts)
- [`json-byte-budget.spec.ts`](./json-byte-budget/json-byte-budget.spec.ts)
- [`jsonschema-order.spec.ts`](./json-byte-budget/jsonschema-order.spec.ts)

## [KeybindingCaptureModal(快捷键捕获 modal)](./keybinding-capture-modal/README.md)

- [`keybinding-capture-modal.spec.tsx`](./keybinding-capture-modal/keybinding-capture-modal.spec.tsx)
- [`keycap-platform.spec.tsx`](./keybinding-capture-modal/keycap-platform.spec.tsx)

## [keybinding-user-priority](./keybinding-user-priority/README.md)

- [`keybinding-user-priority.spec.tsx`](./keybinding-user-priority/keybinding-user-priority.spec.tsx)
- [`panel-arbitration.spec.tsx`](./keybinding-user-priority/panel-arbitration.spec.tsx)

## [keybindings-store](./keybindings-store/)

- [`keybindings-store.spec.ts`](./keybindings-store/keybindings-store.spec.ts)

## [KeybindingsTabContent(快捷键参考表 SettingTab)](./keybindings-tab-content/README.md)

- [`keybinding-edit-after-command-reregister.spec.tsx`](./keybindings-tab-content/keybinding-edit-after-command-reregister.spec.tsx)
- [`keybindings-search-pause-label-partial.spec.ts`](./keybindings-tab-content/keybindings-search-pause-label-partial.spec.ts)
- [`keybindings-search-pause-label.spec.ts`](./keybindings-tab-content/keybindings-search-pause-label.spec.ts)
- [`keybindings-tab-content.spec.tsx`](./keybindings-tab-content/keybindings-tab-content.spec.tsx)

## [键盘焦点与区域导航(VSCode 对齐)](./keyboard-focus-parity/README.md)

- [`code-editor-tab.spec.tsx`](./keyboard-focus-parity/code-editor-tab.spec.tsx)
- [`dock-tab-single-stop.spec.tsx`](./keyboard-focus-parity/dock-tab-single-stop.spec.tsx)
- [`editor-empty-focus.spec.tsx`](./keyboard-focus-parity/editor-empty-focus.spec.tsx)
- [`focus-parts.spec.ts`](./keyboard-focus-parity/focus-parts.spec.ts)
- [`focus-sidebar.spec.ts`](./keyboard-focus-parity/focus-sidebar.spec.ts)
- [`panel-root-focus-indicator.spec.ts`](./keyboard-focus-parity/panel-root-focus-indicator.spec.ts)
- [`popout-focus.spec.tsx`](./keyboard-focus-parity/popout-focus.spec.tsx)
- [`reactivate-active-panel.spec.ts`](./keyboard-focus-parity/reactivate-active-panel.spec.ts)
- [`statusbar-activitybar-keyboard.spec.tsx`](./keyboard-focus-parity/statusbar-activitybar-keyboard.spec.tsx)
- [`tabnav-close-focus.spec.tsx`](./keyboard-focus-parity/tabnav-close-focus.spec.tsx)

## [keyed-registry-base(重构:Map 型贡献 registry 的共享基类)](./keyed-registry-base/README.md)

- [`keyed-registry.spec.ts`](./keyed-registry-base/keyed-registry.spec.ts)
- [`listener-isolation.spec.ts`](./keyed-registry-base/listener-isolation.spec.ts)

## [多窗口下的界面语言同步(单向:发起窗口 → main)](./language-cross-window-sync/README.md)

- [`external-language-change.spec.ts`](./language-cross-window-sync/external-language-change.spec.ts)
- [`language-cross-window-sync.spec.tsx`](./language-cross-window-sync/language-cross-window-sync.spec.tsx)
- [`language-mount-stale-system-push-after-other-window-sets.spec.tsx`](./language-cross-window-sync/language-mount-stale-system-push-after-other-window-sets.spec.tsx)
- [`language-mount-stale-writeback.spec.tsx`](./language-cross-window-sync/language-mount-stale-writeback.spec.tsx)

## [latest-wins](./latest-wins/)

- [`latest-wins.spec.ts`](./latest-wins/latest-wins.spec.ts)

## [layout-ui-store](./layout-ui-store/)

- [`layout-ui-store.spec.ts`](./layout-ui-store/layout-ui-store.spec.ts)

## [lazy-panel(懒加载面板 / 编辑引擎首次挂载不挂起)](./lazy-panel/README.md)

- [`editor-preloaded-sync.spec.tsx`](./lazy-panel/editor-preloaded-sync.spec.tsx)
- [`lazy-panel.spec.tsx`](./lazy-panel/lazy-panel.spec.tsx)
- [`no-suspense-throttle.spec.tsx`](./lazy-panel/no-suspense-throttle.spec.tsx)

## [leaf-name-guard(E274,E268 收口)](./leaf-name-guard/README.md)

- [`leaf-name.spec.ts`](./leaf-name-guard/leaf-name.spec.ts)

## [列表行右键菜单:搜索结果 / 设置项 / 快捷键(对齐 VSCode)](./list-context-menus/README.md)

- [`keybinding-context-menu.spec.tsx`](./list-context-menus/keybinding-context-menu.spec.tsx)
- [`search-context-menu-scrolled.spec.tsx`](./list-context-menus/search-context-menu-scrolled.spec.tsx)
- [`search-context-menu.spec.tsx`](./list-context-menus/search-context-menu.spec.tsx)
- [`search-menu-stale-file-row.spec.tsx`](./list-context-menus/search-menu-stale-file-row.spec.tsx)
- [`search-menu-stale-row.spec.tsx`](./list-context-menus/search-menu-stale-row.spec.tsx)
- [`setting-context-menu.spec.tsx`](./list-context-menus/setting-context-menu.spec.tsx)

## [live-announcer — 全局读屏播报](./live-announcer/README.md)

- [`announce.spec.tsx`](./live-announcer/announce.spec.tsx)

## [local-storage-record-guard](./local-storage-record-guard/)

- [`local-storage-record-guard.spec.ts`](./local-storage-record-guard/local-storage-record-guard.spec.ts)

## [long-session-accumulation(整天不关窗口:随操作次数无界累积)](./long-session-accumulation/README.md)

- [`code-editor-style-modules.spec.tsx`](./long-session-accumulation/code-editor-style-modules.spec.tsx)
- [`shared-layout-release.spec.tsx`](./long-session-accumulation/shared-layout-release.spec.tsx)

## [long-text-wrap(长路径 / 长文件名在对话框与 toast 里折行,韩文界面也一样)](./long-text-wrap/README.md)

- [`long-text-wrap.spec.tsx`](./long-text-wrap/long-text-wrap.spec.tsx)

## [M4 Continuo adopt host](./m4-continuo-adopt-host/README.md)

- [`env-compat.spec.ts`](./m4-continuo-adopt-host/env-compat.spec.ts)

## [macOS 原生集成(Dock / 无窗口菜单 / 系统最近使用 / 标题栏代理图标 / 退出确认)](./macos-native-integration/README.md)

- [`dock-activate.spec.ts`](./macos-native-integration/dock-activate.spec.ts)
- [`menu-no-window.spec.ts`](./macos-native-integration/menu-no-window.spec.ts)
- [`open-file-missing.spec.ts`](./macos-native-integration/open-file-missing.spec.ts)
- [`recent-documents.spec.ts`](./macos-native-integration/recent-documents.spec.ts)
- [`terminal-exit-confirm.spec.ts`](./macos-native-integration/terminal-exit-confirm.spec.ts)
- [`title-bar-represented.spec.tsx`](./macos-native-integration/title-bar-represented.spec.tsx)
- [`title-path-menu.spec.ts`](./macos-native-integration/title-path-menu.spec.ts)

## [main-bundle-mcp-sdk-treeshake](./main-bundle-mcp-sdk-treeshake/README.md)

- [`main-bundle-mcp-sdk-treeshake.spec.ts`](./main-bundle-mcp-sdk-treeshake/main-bundle-mcp-sdk-treeshake.spec.ts)

## [map-with-concurrency (E234/E251)](./map-with-concurrency/README.md)

- [`map-with-concurrency.spec.ts`](./map-with-concurrency/map-with-concurrency.spec.ts)

## [Markdown 锚点链接(`#标题` / `other.md#section` / `#L10`)](./markdown-anchor-links/README.md)

- [`follow-anchor-link.spec.ts`](./markdown-anchor-links/follow-anchor-link.spec.ts)
- [`follow-anchor-superseded.spec.ts`](./markdown-anchor-links/follow-anchor-superseded.spec.ts)
- [`heading-ids.spec.ts`](./markdown-anchor-links/heading-ids.spec.ts)
- [`html-entities.spec.ts`](./markdown-anchor-links/html-entities.spec.ts)
- [`slug-and-fragment.spec.ts`](./markdown-anchor-links/slug-and-fragment.spec.ts)
- [`source-link-modifier.spec.ts`](./markdown-anchor-links/source-link-modifier.spec.ts)
- [`source-mode-bare-link-real-parser.spec.ts`](./markdown-anchor-links/source-mode-bare-link-real-parser.spec.ts)
- [`source-mode-bare-url-indented-block-start.spec.ts`](./markdown-anchor-links/source-mode-bare-url-indented-block-start.spec.ts)
- [`source-mode-bare-url-line-context.spec.ts`](./markdown-anchor-links/source-mode-bare-url-line-context.spec.ts)
- [`source-mode-bare-url-real-parser.spec.ts`](./markdown-anchor-links/source-mode-bare-url-real-parser.spec.ts)
- [`source-mode-bare-www-email-link.spec.ts`](./markdown-anchor-links/source-mode-bare-www-email-link.spec.ts)

## [markdown-editor-style](./markdown-editor-style/README.md)

- [`code-block-active-line.spec.ts`](./markdown-editor-style/code-block-active-line.spec.ts)
- [`floating-viewport-clamp.spec.tsx`](./markdown-editor-style/floating-viewport-clamp.spec.tsx)
- [`list-lead-empty.spec.tsx`](./markdown-editor-style/list-lead-empty.spec.tsx)
- [`milkdown-style-override.spec.ts`](./markdown-editor-style/milkdown-style-override.spec.ts)
- [`wrapper-font-size-var.spec.tsx`](./markdown-editor-style/wrapper-font-size-var.spec.tsx)

## [查找文件引用(反向链接)](./markdown-file-references/README.md)

- [`file-references.spec.tsx`](./markdown-file-references/file-references.spec.tsx)
- [`link-preview-surrogate.spec.ts`](./markdown-file-references/link-preview-surrogate.spec.ts)
- [`linux-unicode-distinct-targets.spec.ts`](./markdown-file-references/linux-unicode-distinct-targets.spec.ts)

## [Markdown 编辑 / 预览模式 ⌘F 查找(对齐 VSCode 编辑器 / Markdown 预览的查找)](./markdown-find/README.md)

- [`markdown-find.spec.tsx`](./markdown-find/markdown-find.spec.tsx)

## [Markdown 粘贴 / 拖入图片(markdown-image-paste)](./markdown-image-paste/README.md)

- [`edit-mode-paste.spec.tsx`](./markdown-image-paste/edit-mode-paste.spec.tsx)
- [`media-insert.spec.ts`](./markdown-image-paste/media-insert.spec.ts)
- [`save-document-image.spec.ts`](./markdown-image-paste/save-document-image.spec.ts)
- [`source-mode-paste.spec.ts`](./markdown-image-paste/source-mode-paste.spec.ts)

## [较大 Markdown 以源码模式打开](./markdown-large-file/README.md)

- [`markdown-large-file.spec.tsx`](./markdown-large-file/markdown-large-file.spec.tsx)
- [`source-mode-bare-url-paragraph-parse-time.spec.ts`](./markdown-large-file/source-mode-bare-url-paragraph-parse-time.spec.ts)

## [markdown-link-keyboard](./markdown-link-keyboard/)

- [`link-keyboard-activate.spec.tsx`](./markdown-link-keyboard/link-keyboard-activate.spec.tsx)
- [`link-keyboard-task-item.spec.tsx`](./markdown-link-keyboard/link-keyboard-task-item.spec.tsx)

## [Markdown 链接解析(`resolveLink`)](./markdown-link-resolve/README.md)

- [`link-case-on-disk.spec.ts`](./markdown-link-resolve/link-case-on-disk.spec.ts)
- [`link-click-no-navigation.spec.tsx`](./markdown-link-resolve/link-click-no-navigation.spec.tsx)
- [`link-open-target.spec.ts`](./markdown-link-resolve/link-open-target.spec.ts)
- [`markdown-link-resolve.spec.ts`](./markdown-link-resolve/markdown-link-resolve.spec.ts)

## [markdown-mark-input-rules](./markdown-mark-input-rules/README.md)

- [`mark-input-rules.spec.tsx`](./markdown-mark-input-rules/mark-input-rules.spec.tsx)

## [markdown-math](./markdown-math/README.md)

- [`macro-bomb.spec.ts`](./markdown-math/macro-bomb.spec.ts)
- [`math-render.spec.tsx`](./markdown-math/math-render.spec.tsx)
- [`math-roundtrip.spec.tsx`](./markdown-math/math-roundtrip.spec.tsx)
- [`math-syntax.spec.ts`](./markdown-math/math-syntax.spec.ts)

## [Markdown 切换模式保留阅读位置与光标(对齐 VSCode 预览与源码按行同步)](./markdown-mode-position/README.md)

- [`mode-handoff.spec.tsx`](./markdown-mode-position/mode-handoff.spec.tsx)
- [`position-map.spec.tsx`](./markdown-mode-position/position-map.spec.tsx)

## [转到符号(⇧⌘O,Quick Open `@`)与侧栏「大纲」视图](./markdown-outline/README.md)

- [`footnote-headings.spec.ts`](./markdown-outline/footnote-headings.spec.ts)
- [`goto-symbol-command.spec.ts`](./markdown-outline/goto-symbol-command.spec.ts)
- [`goto-symbol-quick-open.spec.tsx`](./markdown-outline/goto-symbol-quick-open.spec.tsx)
- [`goto-symbol-stale-doc.spec.tsx`](./markdown-outline/goto-symbol-stale-doc.spec.tsx)
- [`markdown-source-fold-link-reference.spec.ts`](./markdown-outline/markdown-source-fold-link-reference.spec.ts)
- [`markdown-source-fold-math-block.spec.ts`](./markdown-outline/markdown-source-fold-math-block.spec.ts)
- [`markdown-source-fold-regions.spec.ts`](./markdown-outline/markdown-source-fold-regions.spec.ts)
- [`markdown-symbols.spec.ts`](./markdown-outline/markdown-symbols.spec.ts)
- [`outline-current-section-no-flicker-on-reparse.spec.tsx`](./markdown-outline/outline-current-section-no-flicker-on-reparse.spec.tsx)
- [`outline-current-section-stale-ordinal-highlight.spec.tsx`](./markdown-outline/outline-current-section-stale-ordinal-highlight.spec.tsx)
- [`outline-focus-request.spec.tsx`](./markdown-outline/outline-focus-request.spec.tsx)
- [`outline-follow-stale-ordinal.spec.tsx`](./markdown-outline/outline-follow-stale-ordinal.spec.tsx)
- [`outline-handle.spec.ts`](./markdown-outline/outline-handle.spec.ts)
- [`outline-huge-table.spec.ts`](./markdown-outline/outline-huge-table.spec.ts)
- [`outline-incremental-reparse-doc-start.spec.ts`](./markdown-outline/outline-incremental-reparse-doc-start.spec.ts)
- [`outline-model.spec.ts`](./markdown-outline/outline-model.spec.ts)
- [`outline-prefs-cross-window.spec.ts`](./markdown-outline/outline-prefs-cross-window.spec.ts)
- [`outline-view.spec.tsx`](./markdown-outline/outline-view.spec.tsx)
- [`source-mode-structure.spec.ts`](./markdown-outline/source-mode-structure.spec.ts)

## [Markdown 链接路径 / 标题补全(源码模式)](./markdown-path-completion/README.md)

- [`backslash-in-file-name.spec.ts`](./markdown-path-completion/backslash-in-file-name.spec.ts)
- [`case-insensitive-folder.spec.ts`](./markdown-path-completion/case-insensitive-folder.spec.ts)
- [`linux-nfd-name-insert.spec.ts`](./markdown-path-completion/linux-nfd-name-insert.spec.ts)
- [`lowercase-link-uppercase-folder.spec.ts`](./markdown-path-completion/lowercase-link-uppercase-folder.spec.ts)
- [`many-headings.spec.ts`](./markdown-path-completion/many-headings.spec.ts)
- [`own-headings-budget.spec.ts`](./markdown-path-completion/own-headings-budget.spec.ts)
- [`path-completion.spec.ts`](./markdown-path-completion/path-completion.spec.ts)

## [Markdown 源码模式:回车续写列表 / 引用标记](./markdown-source-continue-markup/README.md)

- [`continue-markup.spec.tsx`](./markdown-source-continue-markup/continue-markup.spec.tsx)
- [`indented-code-in-container-enter.spec.tsx`](./markdown-source-continue-markup/indented-code-in-container-enter.spec.tsx)
- [`item-marker-line-indented-code-enter.spec.tsx`](./markdown-source-continue-markup/item-marker-line-indented-code-enter.spec.tsx)
- [`multicursor-enter-cursors-in-same-whitespace.spec.tsx`](./markdown-source-continue-markup/multicursor-enter-cursors-in-same-whitespace.spec.tsx)
- [`multicursor-enter-fallback-after-step-not-continuation.spec.tsx`](./markdown-source-continue-markup/multicursor-enter-fallback-after-step-not-continuation.spec.tsx)
- [`multicursor-enter-many-ordered-cursors-stays-fast.spec.tsx`](./markdown-source-continue-markup/multicursor-enter-many-ordered-cursors-stays-fast.spec.tsx)
- [`multicursor-enter-nested-renumber-under-shifted-item.spec.tsx`](./markdown-source-continue-markup/multicursor-enter-nested-renumber-under-shifted-item.spec.tsx)
- [`multicursor-enter-new-items-same-parent.spec.tsx`](./markdown-source-continue-markup/multicursor-enter-new-items-same-parent.spec.tsx)
- [`multicursor-enter-ordered-slow-parse.spec.tsx`](./markdown-source-continue-markup/multicursor-enter-ordered-slow-parse.spec.tsx)
- [`multicursor-enter-per-line-context.spec.tsx`](./markdown-source-continue-markup/multicursor-enter-per-line-context.spec.tsx)
- [`multicursor-enter-renumber-after-gap.spec.tsx`](./markdown-source-continue-markup/multicursor-enter-renumber-after-gap.spec.tsx)
- [`multicursor-enter-slow-parse.spec.tsx`](./markdown-source-continue-markup/multicursor-enter-slow-parse.spec.tsx)
- [`multicursor-enter-step-onto-lazy-continuation-line.spec.tsx`](./markdown-source-continue-markup/multicursor-enter-step-onto-lazy-continuation-line.spec.tsx)
- [`multicursor-exit-nested-item-number.spec.tsx`](./markdown-source-continue-markup/multicursor-exit-nested-item-number.spec.tsx)
- [`multicursor-exit-nested-under-shifted-item.spec.tsx`](./markdown-source-continue-markup/multicursor-exit-nested-under-shifted-item.spec.tsx)
- [`ordered-multicursor-renumber.spec.tsx`](./markdown-source-continue-markup/ordered-multicursor-renumber.spec.tsx)
- [`ordered-renumber-keeps-nesting.spec.tsx`](./markdown-source-continue-markup/ordered-renumber-keeps-nesting.spec.tsx)
- [`ordered-renumber-tab-and-quote-children.spec.tsx`](./markdown-source-continue-markup/ordered-renumber-tab-and-quote-children.spec.tsx)

## [工作区 Markdown 索引(按需扫描 + 缓存 + 文件变化失效)](./markdown-workspace-index/README.md)

- [`angle-link-quadratic.spec.ts`](./markdown-workspace-index/angle-link-quadratic.spec.ts)
- [`blank-lines-in-deep-list.spec.ts`](./markdown-workspace-index/blank-lines-in-deep-list.spec.ts)
- [`block-work-budget.spec.ts`](./markdown-workspace-index/block-work-budget.spec.ts)
- [`crlf-blank-lines.spec.ts`](./markdown-workspace-index/crlf-blank-lines.spec.ts)
- [`ignore-file-rewritten.spec.ts`](./markdown-workspace-index/ignore-file-rewritten.spec.ts)
- [`indented-rule-after-deep-list.spec.ts`](./markdown-workspace-index/indented-rule-after-deep-list.spec.ts)
- [`inline-work-delimiters.spec.ts`](./markdown-workspace-index/inline-work-delimiters.spec.ts)
- [`inline-work-email.spec.ts`](./markdown-workspace-index/inline-work-email.spec.ts)
- [`inline-work-estimate.spec.ts`](./markdown-workspace-index/inline-work-estimate.spec.ts)
- [`inline-work-pieces.spec.ts`](./markdown-workspace-index/inline-work-pieces.spec.ts)
- [`inline-work-uncovered.spec.ts`](./markdown-workspace-index/inline-work-uncovered.spec.ts)
- [`nested-block-quadratic.spec.ts`](./markdown-workspace-index/nested-block-quadratic.spec.ts)
- [`skipped-dirs-not-cached.spec.ts`](./markdown-workspace-index/skipped-dirs-not-cached.spec.ts)
- [`space-run-quadratic.spec.ts`](./markdown-workspace-index/space-run-quadratic.spec.ts)
- [`symbols-budget.spec.ts`](./markdown-workspace-index/symbols-budget.spec.ts)
- [`unclosed-brackets.spec.ts`](./markdown-workspace-index/unclosed-brackets.spec.ts)
- [`workspace-index.spec.ts`](./markdown-workspace-index/workspace-index.spec.ts)

## [转到工作区中的符号(⌘P `#`:Markdown 标题)](./markdown-workspace-symbols/README.md)

- [`workspace-symbol-follow-after-moved-to-first.spec.tsx`](./markdown-workspace-symbols/workspace-symbol-follow-after-moved-to-first.spec.tsx)
- [`workspace-symbol-selection-follows-rescan.spec.tsx`](./markdown-workspace-symbols/workspace-symbol-selection-follows-rescan.spec.tsx)
- [`workspace-symbols.spec.tsx`](./markdown-workspace-symbols/workspace-symbols.spec.tsx)

## [marketplace(插件市场浏览 Phase 1)](./marketplace/README.md)

- [`filter.spec.ts`](./marketplace/filter.spec.ts)
- [`marketplace.spec.ts`](./marketplace/marketplace.spec.ts)
- [`reviews-parser.spec.ts`](./marketplace/reviews-parser.spec.ts)
- [`semver.spec.ts`](./marketplace/semver.spec.ts)
- [`session-cache.spec.ts`](./marketplace/session-cache.spec.ts)

## [自动检查插件更新可关闭(隐私:extensions.autoCheckUpdates)](./marketplace-auto-check-updates/README.md)

- [`auto-check-updates.spec.tsx`](./marketplace-auto-check-updates/auto-check-updates.spec.tsx)

## [marketplace reviews-fetcher(评论拉取)](./marketplace-reviews-fetcher/README.md)

- [`reviews-fetcher.spec.ts`](./marketplace-reviews-fetcher/reviews-fetcher.spec.ts)

## [marketplace reviews-store](./marketplace-reviews-store/README.md)

- [`reviews-store.spec.ts`](./marketplace-reviews-store/reviews-store.spec.ts)

## [市场评分只用专用令牌(隐私:不悄悄用 GITHUB_TOKEN)](./marketplace-reviews-token/README.md)

- [`reviews-token.spec.tsx`](./marketplace-reviews-token/reviews-token.spec.tsx)

## [MarketplaceTab(插件市场 SettingTab)](./marketplace-tab/README.md)

- [`install-live-state.spec.tsx`](./marketplace-tab/install-live-state.spec.tsx)
- [`marketplace-tab.spec.tsx`](./marketplace-tab/marketplace-tab.spec.tsx)

## [marketplace update-store(Phase 3 — 更新检查)](./marketplace-update-store/README.md)

- [`available-derived.spec.tsx`](./marketplace-update-store/available-derived.spec.tsx)
- [`startup-check-after-init.spec.ts`](./marketplace-update-store/startup-check-after-init.spec.ts)
- [`update-store.spec.ts`](./marketplace-update-store/update-store.spec.ts)

## [MCP session_id schema 单一来源](./mcp-session-id-schema/README.md)

- [`session-id-schema.spec.ts`](./mcp-session-id-schema/session-id-schema.spec.ts)

## [mcp-startup-audit(main 侧 MCP / 启动路径审计修复)](./mcp-startup-audit/README.md)

- [`abort-after-auth.spec.ts`](./mcp-startup-audit/abort-after-auth.spec.ts)
- [`await-stop-hook-gates.spec.ts`](./mcp-startup-audit/await-stop-hook-gates.spec.ts)
- [`protocol-fifo-order.spec.ts`](./mcp-startup-audit/protocol-fifo-order.spec.ts)
- [`sse-backpressure.spec.ts`](./mcp-startup-audit/sse-backpressure.spec.ts)
- [`startup-check-budget.spec.ts`](./mcp-startup-audit/startup-check-budget.spec.ts)
- [`stdio-deferred-start.spec.ts`](./mcp-startup-audit/stdio-deferred-start.spec.ts)
- [`stdio-queue-cap.spec.ts`](./mcp-startup-audit/stdio-queue-cap.spec.ts)

## [mcp-tool-gates(重构:MCP 工具授权 / capability 门控单一来源)](./mcp-tool-gates/README.md)

- [`mcp-tool-gates.spec.ts`](./mcp-tool-gates/mcp-tool-gates.spec.ts)

## [menu-overflow-scroll](./menu-overflow-scroll/README.md)

- [`menu-overflow-scroll.spec.tsx`](./menu-overflow-scroll/menu-overflow-scroll.spec.tsx)

## [migration-shell-env](./migration-shell-env/README.md)

- [`host-helper-import.spec.ts`](./migration-shell-env/host-helper-import.spec.ts)
- [`integration-args-contract.spec.ts`](./migration-shell-env/integration-args-contract.spec.ts)

## [migration-step1-pty-handover](./migration-step1-pty-handover/README.md)

- [`create-failure-rollback.spec.ts`](./migration-step1-pty-handover/create-failure-rollback.spec.ts)
- [`force-kill-cleanup.spec.ts`](./migration-step1-pty-handover/force-kill-cleanup.spec.ts)
- [`multi-window-routing.spec.ts`](./migration-step1-pty-handover/multi-window-routing.spec.ts)
- [`window-close-cleanup.spec.ts`](./migration-step1-pty-handover/window-close-cleanup.spec.ts)

## [migration-step2-buffer-merge (Step 2 of 7-step terminal migration)](./migration-step2-buffer-merge/README.md)

- [`ansi-strip-regression.spec.ts`](./migration-step2-buffer-merge/ansi-strip-regression.spec.ts)
- [`buffer-lifecycle.spec.ts`](./migration-step2-buffer-merge/buffer-lifecycle.spec.ts)
- [`exited-session-replay.spec.ts`](./migration-step2-buffer-merge/exited-session-replay.spec.ts)
- [`no-dangling-import.spec.ts`](./migration-step2-buffer-merge/no-dangling-import.spec.ts)
- [`replay-completeness.spec.ts`](./migration-step2-buffer-merge/replay-completeness.spec.ts)

## [milkdown-crepe-overlays](./milkdown-crepe-overlays/README.md)

- [`crepe-overlays.spec.ts`](./milkdown-crepe-overlays/crepe-overlays.spec.ts)

## [milkdown-drag-drop](./milkdown-drag-drop/README.md)

- [`text-drag-drop.spec.tsx`](./milkdown-drag-drop/text-drag-drop.spec.tsx)

## [milkdown-list-integrity](./milkdown-list-integrity/README.md)

- [`list-integrity.spec.tsx`](./milkdown-list-integrity/list-integrity.spec.tsx)

## [milkdown-list-keys](./milkdown-list-keys/README.md)

- [`list-keys.spec.tsx`](./milkdown-list-keys/list-keys.spec.tsx)

## [milkdown-table-editing](./milkdown-table-editing/README.md)

- [`cross-table-selection.spec.tsx`](./milkdown-table-editing/cross-table-selection.spec.tsx)
- [`external-apply.spec.tsx`](./milkdown-table-editing/external-apply.spec.tsx)
- [`paste-many-children.spec.ts`](./milkdown-table-editing/paste-many-children.spec.ts)
- [`table-block-patches.spec.tsx`](./milkdown-table-editing/table-block-patches.spec.tsx)
- [`table-editing.spec.tsx`](./milkdown-table-editing/table-editing.spec.tsx)
- [`unsaved-edits.spec.tsx`](./milkdown-table-editing/unsaved-edits.spec.tsx)

## [ndjson-line-decoder (E135)](./ndjson-line-decoder/README.md)

- [`ndjson-line-decoder.spec.ts`](./ndjson-line-decoder/ndjson-line-decoder.spec.ts)

## [notify-root-when-hydrated](./notify-root-when-hydrated/)

- [`notify-root-when-hydrated.spec.ts`](./notify-root-when-hydrated/notify-root-when-hydrated.spec.ts)

## [open-failed-toast(打开文件失败的统一提示)](./open-failed-toast/README.md)

- [`open-failed-toast.spec.ts`](./open-failed-toast/open-failed-toast.spec.ts)

## [打开文件…(workbench.action.files.openFile)](./open-file-dialog/README.md)

- [`open-file-dialog.spec.ts`](./open-file-dialog/open-file-dialog.spec.ts)

## [open-panel-focus(用户打开 / 显示面板后焦点进面板)](./open-panel-focus/README.md)

- [`open-panel-focus.spec.tsx`](./open-panel-focus/open-panel-focus.spec.tsx)
- [`panel-chunk-preload.spec.tsx`](./open-panel-focus/panel-chunk-preload.spec.tsx)
- [`view-container-toggle-focus.spec.tsx`](./open-panel-focus/view-container-toggle-focus.spec.tsx)

## [Quick Open 与搜索结果「在侧边打开」(VSCode SIDE_GROUP)](./open-to-side-from-pickers/README.md)

- [`open-to-side-from-pickers.spec.tsx`](./open-to-side-from-pickers/open-to-side-from-pickers.spec.tsx)
- [`search-side-open-superseded-keeps-active-group.spec.ts`](./open-to-side-from-pickers/search-side-open-superseded-keeps-active-group.spec.ts)
- [`side-group.spec.ts`](./open-to-side-from-pickers/side-group.spec.ts)

## [os-file-drop(从 Finder / 桌面拖入磁盘文件:打开,⇧ 才插入)](./os-file-drop/README.md)

- [`drop-batch-superseded-background-keeps-user-tab.spec.ts`](./os-file-drop/drop-batch-superseded-background-keeps-user-tab.spec.ts)
- [`drop-batch-superseded-later-files-keep-active-group.spec.ts`](./os-file-drop/drop-batch-superseded-later-files-keep-active-group.spec.ts)
- [`drop-batch-superseded-no-target-same-group.spec.ts`](./os-file-drop/drop-batch-superseded-no-target-same-group.spec.ts)
- [`drop-closed-during-read.spec.ts`](./os-file-drop/drop-closed-during-read.spec.ts)
- [`drop-many-files-linear.spec.tsx`](./os-file-drop/drop-many-files-linear.spec.tsx)
- [`drop-raced-existing-tab-target-group.spec.ts`](./os-file-drop/drop-raced-existing-tab-target-group.spec.ts)
- [`drop-superseded-keeps-active-group.spec.ts`](./os-file-drop/drop-superseded-keeps-active-group.spec.ts)
- [`editor-group-os-drop.spec.ts`](./os-file-drop/editor-group-os-drop.spec.ts)
- [`editor-os-drop.spec.tsx`](./os-file-drop/editor-os-drop.spec.tsx)
- [`menu-open-drag.spec.tsx`](./os-file-drop/menu-open-drag.spec.tsx)
- [`modal-open-drop.spec.tsx`](./os-file-drop/modal-open-drop.spec.tsx)
- [`window-os-drop.spec.ts`](./os-file-drop/window-os-drop.spec.ts)

## [package-runtime-deps](./package-runtime-deps/README.md)

- [`package-runtime-deps.spec.ts`](./package-runtime-deps/package-runtime-deps.spec.ts)

## [path-cross](./path-cross/)

- [`path-cross.spec.ts`](./path-cross/path-cross.spec.ts)

## [待重启记录跨入口 / 跨页共享](./pending-installs-store/README.md)

- [`pending-installs-store.spec.tsx`](./pending-installs-store/pending-installs-store.spec.tsx)

## [perf-audit(性能优化审计)](./perf-audit/README.md)

- [`code-editor-echo-skip.spec.tsx`](./perf-audit/code-editor-echo-skip.spec.tsx)
- [`debug-decoration-sync-gating.spec.tsx`](./perf-audit/debug-decoration-sync-gating.spec.tsx)
- [`debug-decoration-sync-lazy.spec.tsx`](./perf-audit/debug-decoration-sync-lazy.spec.tsx)
- [`editor-engine-error-boundary.spec.tsx`](./perf-audit/editor-engine-error-boundary.spec.tsx)
- [`editor-engine-lazy.spec.tsx`](./perf-audit/editor-engine-lazy.spec.tsx)
- [`editor-engine-prewarm.spec.tsx`](./perf-audit/editor-engine-prewarm.spec.tsx)
- [`editor-header-memo.spec.tsx`](./perf-audit/editor-header-memo.spec.tsx)
- [`editor-lazy-boundary.spec.ts`](./perf-audit/editor-lazy-boundary.spec.ts)
- [`first-interaction-warmup.spec.tsx`](./perf-audit/first-interaction-warmup.spec.tsx)
- [`main-node-http-cjs.spec.ts`](./perf-audit/main-node-http-cjs.spec.ts)
- [`milkdown-katex-stub.spec.ts`](./perf-audit/milkdown-katex-stub.spec.ts)
- [`renderer-minify.spec.ts`](./perf-audit/renderer-minify.spec.ts)
- [`terminal-data-demux.spec.ts`](./perf-audit/terminal-data-demux.spec.ts)
- [`terminal-resize-gating.spec.ts`](./perf-audit/terminal-resize-gating.spec.ts)

## [PermissionEditorModal(M-Plugin v4.7 事后改主意)](./permission-editor-modal/README.md)

- [`permission-editor-modal.spec.tsx`](./permission-editor-modal/permission-editor-modal.spec.tsx)

## [permission-prompt(授权 UI store + Modal + Manager 集成)](./permission-prompt/README.md)

- [`PermissionPrompt.spec.tsx`](./permission-prompt/PermissionPrompt.spec.tsx)
- [`early-click-focus.spec.tsx`](./permission-prompt/early-click-focus.spec.tsx)
- [`first-appearance-grant-guard.spec.tsx`](./permission-prompt/first-appearance-grant-guard.spec.tsx)
- [`keyboard-grant-guard.spec.tsx`](./permission-prompt/keyboard-grant-guard.spec.tsx)
- [`permission-copy-matches-capability.spec.ts`](./permission-prompt/permission-copy-matches-capability.spec.ts)
- [`plugin-name-and-copy.spec.tsx`](./permission-prompt/plugin-name-and-copy.spec.tsx)
- [`promptStore.spec.ts`](./permission-prompt/promptStore.spec.ts)
- [`select-all-and-checkbox-guard.spec.tsx`](./permission-prompt/select-all-and-checkbox-guard.spec.tsx)
- [`shell-not-preselected.spec.tsx`](./permission-prompt/shell-not-preselected.spec.tsx)

## [permission-record-contract(权限记录单条形态的跨进程统一规则)](./permission-record-contract/README.md)

- [`permission-record.spec.ts`](./permission-record-contract/permission-record.spec.ts)

## [picker-shared(重构:CommandPalette / QuickOpen 共享的 picker 机制)](./picker-shared/README.md)

- [`highlight-surrogates.spec.tsx`](./picker-shared/highlight-surrogates.spec.tsx)
- [`picker-shared.spec.tsx`](./picker-shared/picker-shared.spec.tsx)
- [`quick-navigate.spec.tsx`](./picker-shared/quick-navigate.spec.tsx)

## [plugin-base(插件基类与 Disposable 模型)](./plugin-base/README.md)

- [`plugin-base.spec.ts`](./plugin-base/plugin-base.spec.ts)

## [plugin-capability-revoke(插件能力回收:停用即吊销、跨窗口启停、撤销 mcp-tools)](./plugin-capability-revoke/README.md)

- [`activation-early-revoke.spec.ts`](./plugin-capability-revoke/activation-early-revoke.spec.ts)
- [`activation-hang-revoke.spec.ts`](./plugin-capability-revoke/activation-hang-revoke.spec.ts)
- [`contribution-revoke.spec.ts`](./plugin-capability-revoke/contribution-revoke.spec.ts)
- [`deactivate-revoke.spec.ts`](./plugin-capability-revoke/deactivate-revoke.spec.ts)
- [`enabled-main-broadcast.spec.ts`](./plugin-capability-revoke/enabled-main-broadcast.spec.ts)
- [`enabled-renderer-sync.spec.ts`](./plugin-capability-revoke/enabled-renderer-sync.spec.ts)
- [`fs-permission-revoke-scopes.spec.ts`](./plugin-capability-revoke/fs-permission-revoke-scopes.spec.ts)
- [`mcp-permission-revoke.spec.ts`](./plugin-capability-revoke/mcp-permission-revoke.spec.ts)
- [`query-callback-revoke.spec.ts`](./plugin-capability-revoke/query-callback-revoke.spec.ts)
- [`reload-deactivation-intent.spec.ts`](./plugin-capability-revoke/reload-deactivation-intent.spec.ts)

## [plugin-contributions-core(3 个核心贡献点)](./plugin-contributions-core/README.md)

- [`plugin-integration.spec.ts`](./plugin-contributions-core/plugin-integration.spec.ts)
- [`registries.spec.ts`](./plugin-contributions-core/registries.spec.ts)

## [plugin-data(loadData / saveData)](./plugin-data/README.md)

- [`plugin-data.spec.ts`](./plugin-data/plugin-data.spec.ts)
- [`serialize-order.spec.ts`](./plugin-data/serialize-order.spec.ts)

## [plugin-data-cross-window(插件 data.json 跨窗口缓存失效)](./plugin-data-cross-window/README.md)

- [`install-invalidates.spec.ts`](./plugin-data-cross-window/install-invalidates.spec.ts)
- [`main-broadcast.spec.ts`](./plugin-data-cross-window/main-broadcast.spec.ts)
- [`renderer-invalidate.spec.ts`](./plugin-data-cross-window/renderer-invalidate.spec.ts)

## [plugin-data-uninstall-zombie(卸载后迟到的 saveData 不复活插件目录)](./plugin-data-uninstall-zombie/README.md)

- [`plugin-data-uninstall-zombie.spec.ts`](./plugin-data-uninstall-zombie/plugin-data-uninstall-zombie.spec.ts)
- [`repo-data-json-lock-file.spec.ts`](./plugin-data-uninstall-zombie/repo-data-json-lock-file.spec.ts)
- [`update-data-json-dir-from-repo.spec.ts`](./plugin-data-uninstall-zombie/update-data-json-dir-from-repo.spec.ts)
- [`update-keeps-corrupt-snapshot.spec.ts`](./plugin-data-uninstall-zombie/update-keeps-corrupt-snapshot.spec.ts)

## [plugin-dev-experience — 插件作者视角:无效插件可见、加载错误可定位、运行中修好即生效](./plugin-dev-experience/README.md)

- [`main-side.spec.ts`](./plugin-dev-experience/main-side.spec.ts)
- [`manager.spec.ts`](./plugin-dev-experience/manager.spec.ts)
- [`texts-and-permissions.spec.tsx`](./plugin-dev-experience/texts-and-permissions.spec.tsx)
- [`thrown-params-surrogate.spec.ts`](./plugin-dev-experience/thrown-params-surrogate.spec.ts)

## [plugin-editor-open-verified(插件 `app.editor.openFile`:校验与读取在同一把锁内)](./plugin-editor-open-verified/README.md)

- [`main-read-for-editor.spec.ts`](./plugin-editor-open-verified/main-read-for-editor.spec.ts)
- [`plugin-opened-lifecycle.spec.ts`](./plugin-editor-open-verified/plugin-opened-lifecycle.spec.ts)
- [`scoped-open-end-to-end.spec.ts`](./plugin-editor-open-verified/scoped-open-end-to-end.spec.ts)

## [plugin-failure-notify — 插件激活 / 渲染失败主动提示,错误文案本地化](./plugin-failure-notify/README.md)

- [`disable-failed-without-intent.spec.ts`](./plugin-failure-notify/disable-failed-without-intent.spec.ts)
- [`plugin-failure-notify.spec.tsx`](./plugin-failure-notify/plugin-failure-notify.spec.tsx)

## [plugin-fs-atomic-replace-trash(atomicReplace 的 trash 落点与清扫不出 scope、只动宿主自己的 trash)](./plugin-fs-atomic-replace-trash/README.md)

- [`atomic-replace-trash-scope.spec.ts`](./plugin-fs-atomic-replace-trash/atomic-replace-trash-scope.spec.ts)
- [`rollback-failure-reports-trash.spec.ts`](./plugin-fs-atomic-replace-trash/rollback-failure-reports-trash.spec.ts)

## [plugin-fs-git-blob-scope(readGitBlob 的对象库必须在已授 scope 内)](./plugin-fs-git-blob-scope/README.md)

- [`read-git-blob-scope.spec.ts`](./plugin-fs-git-blob-scope/read-git-blob-scope.spec.ts)

## [plugin-fs-protected-roots(应用自身的数据 / 程序目录对插件不可达,与已授 path-scope 无关)](./plugin-fs-protected-roots/README.md)

- [`identity-cache.spec.ts`](./plugin-fs-protected-roots/identity-cache.spec.ts)
- [`ipc-wiring.spec.ts`](./plugin-fs-protected-roots/ipc-wiring.spec.ts)
- [`protected-roots.spec.ts`](./plugin-fs-protected-roots/protected-roots.spec.ts)

## [plugin-fs-read-cap (E28 + E29 + E30 + E31)](./plugin-fs-read-cap/README.md)

- [`read-concurrency.spec.ts`](./plugin-fs-read-cap/read-concurrency.spec.ts)
- [`read-fairness.spec.ts`](./plugin-fs-read-cap/read-fairness.spec.ts)
- [`read-file-size-cap.spec.ts`](./plugin-fs-read-cap/read-file-size-cap.spec.ts)

## [plugin-fs-rw-lock(plugin-fs 调用之间的读写锁:插件不能在另一次调用的「校验 → 操作」之间改目录结构)](./plugin-fs-rw-lock/README.md)

- [`plugin-fs-rw-lock.spec.ts`](./plugin-fs-rw-lock/plugin-fs-rw-lock.spec.ts)

## [plugin-fs-scope-bridge](./plugin-fs-scope-bridge/)

- [`scope-decision-feedback.spec.ts`](./plugin-fs-scope-bridge/scope-decision-feedback.spec.ts)
- [`scope-request-cancelled.spec.ts`](./plugin-fs-scope-bridge/scope-request-cancelled.spec.ts)

## [plugin-fs scope 授权弹窗的显示路径](./plugin-fs-scope-display-path/README.md)

- [`main-sends-display-path.spec.ts`](./plugin-fs-scope-display-path/main-sends-display-path.spec.ts)
- [`renderer-uses-display-path.spec.ts`](./plugin-fs-scope-display-path/renderer-uses-display-path.spec.ts)

## [plugin-fs-scope-existence-oracle(scope 外路径一律同一条拒绝,不泄露存在性)](./plugin-fs-scope-existence-oracle/README.md)

- [`scope-dotdot-alias.spec.ts`](./plugin-fs-scope-existence-oracle/scope-dotdot-alias.spec.ts)
- [`scope-existence-oracle.spec.ts`](./plugin-fs-scope-existence-oracle/scope-existence-oracle.spec.ts)

## [plugin-fs-scope-request-throttle(scope 授权请求被拒后有冷却,不能循环弹窗诱导误点)](./plugin-fs-scope-request-throttle/README.md)

- [`scope-request-fanout-bounds.spec.ts`](./plugin-fs-scope-request-throttle/scope-request-fanout-bounds.spec.ts)
- [`scope-request-throttle.spec.ts`](./plugin-fs-scope-request-throttle/scope-request-throttle.spec.ts)

## [plugin-fs-scope-shown-timeout(文件夹授权弹窗的无应答超时从开始显示起算)](./plugin-fs-scope-shown-timeout/README.md)

- [`bridge-reports-shown.spec.ts`](./plugin-fs-scope-shown-timeout/bridge-reports-shown.spec.ts)
- [`scope-shown-timeout.spec.ts`](./plugin-fs-scope-shown-timeout/scope-shown-timeout.spec.ts)

## [plugin-fs-token-revoke-retry](./plugin-fs-token-revoke-retry/)

- [`token-revoke-retry.spec.ts`](./plugin-fs-token-revoke-retry/token-revoke-retry.spec.ts)

## [plugin-fs-win-reparse-dirent(Windows 上 dirent 报 symlink 时按 lstat 判真实类型)](./plugin-fs-win-reparse-dirent/README.md)

- [`win-reparse-dirent.spec.ts`](./plugin-fs-win-reparse-dirent/win-reparse-dirent.spec.ts)

## [plugin-fs-write-nofollow(plugin-fs 写操作不跟随叶子符号链接,校验与操作同一策略)](./plugin-fs-write-nofollow/README.md)

- [`write-file-symlink-race.spec.ts`](./plugin-fs-write-nofollow/write-file-symlink-race.spec.ts)

## [plugin-install-clone-size-cap(插件 git 安装 / 更新的 clone 体积上限)](./plugin-install-clone-size-cap/README.md)

- [`clone-size-cap.spec.ts`](./plugin-install-clone-size-cap/clone-size-cap.spec.ts)

## [plugin-install-enable](./plugin-install-enable/README.md)

- [`adopt-installed.spec.ts`](./plugin-install-enable/adopt-installed.spec.ts)
- [`cross-window-grant-follow.spec.tsx`](./plugin-install-enable/cross-window-grant-follow.spec.tsx)
- [`cross-window-installed.spec.ts`](./plugin-install-enable/cross-window-installed.spec.ts)
- [`install-writes-enabled.spec.ts`](./plugin-install-enable/install-writes-enabled.spec.ts)
- [`pending-row-restart.spec.tsx`](./plugin-install-enable/pending-row-restart.spec.tsx)
- [`relaunch-guard.spec.ts`](./plugin-install-enable/relaunch-guard.spec.ts)
- [`relaunch-ipc.spec.ts`](./plugin-install-enable/relaunch-ipc.spec.ts)

## [plugin-ipc-frame-trust(plugin-data / plugin-fs raw IPC 的 frame-trust 门)](./plugin-ipc-frame-trust/README.md)

- [`frame-trust-gate.spec.ts`](./plugin-ipc-frame-trust/frame-trust-gate.spec.ts)

## [plugin-loader(ESM 动态加载)](./plugin-loader/README.md)

- [`plugin-loader.spec.ts`](./plugin-loader/plugin-loader.spec.ts)

## [plugin-main-skip-diagnostics](./plugin-main-skip-diagnostics/README.md)

- [`plugin-main-skip-diagnostics.spec.ts`](./plugin-main-skip-diagnostics/plugin-main-skip-diagnostics.spec.ts)

## [plugin-manager(插件目录扫描 + 启用禁用 + 生命周期编排)](./plugin-manager/README.md)

- [`plugin-manager.spec.ts`](./plugin-manager/plugin-manager.spec.ts)
- [`when-scanned.spec.ts`](./plugin-manager/when-scanned.spec.ts)

## [plugin-manifest(manifest.json 解析与版本比对)](./plugin-manifest/README.md)

- [`plugin-manifest.spec.ts`](./plugin-manifest/plugin-manifest.spec.ts)

## [plugin-mcp-e2e (Plugin → MCP Bridge · 端到端集成)](./plugin-mcp-e2e/README.md) `[integration]`

- [`e2e.spec.ts`](./plugin-mcp-e2e/e2e.spec.ts)

## [plugin-mcp-invoke-bridge(反向调用路由)](./plugin-mcp-invoke-bridge/README.md) `[contract]`

- [`invoke-bridge.spec.ts`](./plugin-mcp-invoke-bridge/invoke-bridge.spec.ts)

## [plugin-mcp-ipc-bridge (Plugin → MCP Bridge · IPC 协议层)](./plugin-mcp-ipc-bridge/README.md) `[contract]`

- [`ipc-protocol.spec.ts`](./plugin-mcp-ipc-bridge/ipc-protocol.spec.ts)

## [plugin-mcp-lifecycle (Plugin → MCP Bridge · 生命周期)](./plugin-mcp-lifecycle/README.md)

- [`lifecycle.spec.ts`](./plugin-mcp-lifecycle/lifecycle.spec.ts)
- [`mcp-tool-reregister-after-double-toggle.spec.ts`](./plugin-mcp-lifecycle/mcp-tool-reregister-after-double-toggle.spec.ts)
- [`mcp-tool-reregister-after-toggle.spec.ts`](./plugin-mcp-lifecycle/mcp-tool-reregister-after-toggle.spec.ts)

## [plugin-mcp-multi-window (Plugin → MCP Bridge · 多窗口)](./plugin-mcp-multi-window/README.md) `[integration]`

- [`multi-window.spec.ts`](./plugin-mcp-multi-window/multi-window.spec.ts)

## [plugin-mcp-permission (Plugin → MCP Bridge · 权限门)](./plugin-mcp-permission/README.md)

- [`permission.spec.ts`](./plugin-mcp-permission/permission.spec.ts)

## [plugin-mcp-registry (Plugin → MCP Bridge · 模块层)](./plugin-mcp-registry/README.md)

- [`registry.spec.ts`](./plugin-mcp-registry/registry.spec.ts)
- [`validate-order.spec.ts`](./plugin-mcp-registry/validate-order.spec.ts)

## [plugin-mcp-send-fail-abort](./plugin-mcp-send-fail-abort/)

- [`send-fail-abort.spec.ts`](./plugin-mcp-send-fail-abort/send-fail-abort.spec.ts)

## [plugin-mcp-stub-tool (Plugin → MCP Bridge · main 侧 stub)](./plugin-mcp-stub-tool/README.md)

- [`stub-tool.spec.ts`](./plugin-mcp-stub-tool/stub-tool.spec.ts)

## [plugin-mcp-upstream(PluginMcp 注册的 IPC 实装)](./plugin-mcp-upstream/README.md)

- [`plugin-mcp-upstream.spec.ts`](./plugin-mcp-upstream/plugin-mcp-upstream.spec.ts)

## [plugin-output-channel — 插件输出通道(`app.output`)与「输出」面板](./plugin-output-channel/README.md)

- [`plugin-output-channel-disposed-late-write.spec.ts`](./plugin-output-channel/plugin-output-channel-disposed-late-write.spec.ts)
- [`plugin-output-channel.spec.tsx`](./plugin-output-channel/plugin-output-channel.spec.tsx)
- [`plugin-output-closed-handle-recreated-channel.spec.ts`](./plugin-output-channel/plugin-output-closed-handle-recreated-channel.spec.ts)
- [`plugin-output-default-channel-reinstalled-late-write.spec.ts`](./plugin-output-channel/plugin-output-default-channel-reinstalled-late-write.spec.ts)
- [`plugin-output-default-channel-uninstalled-late-write.spec.ts`](./plugin-output-channel/plugin-output-default-channel-uninstalled-late-write.spec.ts)
- [`plugin-output-recreated-channel-stale-lines.spec.tsx`](./plugin-output-channel/plugin-output-recreated-channel-stale-lines.spec.tsx)

## [plugin-panel-props(第三方插件面板 factory 只拿到最小 props)](./plugin-panel-props/README.md)

- [`plugin-panel-props.spec.tsx`](./plugin-panel-props/plugin-panel-props.spec.tsx)

## [plugin-permission-cross-window(插件授权跨窗口一致)](./plugin-permission-cross-window/README.md)

- [`main-broadcast.spec.ts`](./plugin-permission-cross-window/main-broadcast.spec.ts)
- [`main-merge.spec.ts`](./plugin-permission-cross-window/main-merge.spec.ts)
- [`renderer-invalidate.spec.ts`](./plugin-permission-cross-window/renderer-invalidate.spec.ts)

## [plugin-permissions(声明式权限 + 授权门)](./plugin-permissions/README.md)

- [`plugin-permissions.spec.ts`](./plugin-permissions/plugin-permissions.spec.ts)

## [plugin-reload-gate(插件启动期事件门控)](./plugin-reload-gate/README.md)

- [`plugin-reload-gate.spec.ts`](./plugin-reload-gate/plugin-reload-gate.spec.ts)

## [plugin-render-isolation — 插件贡献渲染出错只影响它自己,不拖垮主窗](./plugin-render-isolation/README.md)

- [`manager-render-failed.spec.ts`](./plugin-render-isolation/manager-render-failed.spec.ts)
- [`render-isolation.spec.tsx`](./plugin-render-isolation/render-isolation.spec.tsx)

## [plugin-settings-section(插件自定义 category 的设置项)](./plugin-settings-section/README.md)

- [`plugin-settings-section.spec.tsx`](./plugin-settings-section/plugin-settings-section.spec.tsx)

## [plugin-shell-kill-on-deactivate(停用/卸载插件终止其 shell 进程)](./plugin-shell-kill-on-deactivate/README.md)

- [`main-kill.spec.ts`](./plugin-shell-kill-on-deactivate/main-kill.spec.ts)
- [`renderer-deactivate.spec.ts`](./plugin-shell-kill-on-deactivate/renderer-deactivate.spec.ts)

## [plugin-shell-stream-backpressure (E61)](./plugin-shell-stream-backpressure/README.md)

- [`backpressure.spec.ts`](./plugin-shell-stream-backpressure/backpressure.spec.ts)

## [plugin-shell-stream-demux(perf:preload 单 listener 分发)](./plugin-shell-stream-demux/README.md)

- [`demux.spec.ts`](./plugin-shell-stream-demux/demux.spec.ts)

## [plugin-symlink-escape(插件仓库里的符号链接不能把宿主的读写引到插件目录之外)](./plugin-symlink-escape/README.md)

- [`plugin-symlink-escape.spec.ts`](./plugin-symlink-escape/plugin-symlink-escape.spec.ts)

## [plugin-uninstall-broadcast(跨窗口卸载撤销插件实例与授权)](./plugin-uninstall-broadcast/README.md)

- [`main-broadcast.spec.ts`](./plugin-uninstall-broadcast/main-broadcast.spec.ts)
- [`main-revoke-path-scope.spec.ts`](./plugin-uninstall-broadcast/main-revoke-path-scope.spec.ts)
- [`pending-prompt-cancel.spec.ts`](./plugin-uninstall-broadcast/pending-prompt-cancel.spec.ts)
- [`renderer-teardown.spec.ts`](./plugin-uninstall-broadcast/renderer-teardown.spec.ts)

## [plugin-zod-contract](./plugin-zod-contract/README.md)

- [`plugin-zod-contract.spec.ts`](./plugin-zod-contract/plugin-zod-contract.spec.ts)
- [`registry-with-plugin-zod.spec.ts`](./plugin-zod-contract/registry-with-plugin-zod.spec.ts)

## [plugins-host(renderer 端 ManagerHost)](./plugins-host/README.md)

- [`plugins-host.spec.ts`](./plugins-host/plugins-host.spec.ts)

## [plugins-ipc-input-limits](./plugins-ipc-input-limits/)

- [`plugins-ipc-input-limits.spec.ts`](./plugins-ipc-input-limits/plugins-ipc-input-limits.spec.ts)

## [plugins-push-payload-guard (E242)](./plugins-push-payload-guard/README.md)

- [`guard.spec.ts`](./plugins-push-payload-guard/guard.spec.ts)

## [plugins-service(主进程插件目录扫描)](./plugins-service/README.md)

- [`enabled-dropped-id-preserves-corrupt.spec.ts`](./plugins-service/enabled-dropped-id-preserves-corrupt.spec.ts)
- [`path-scopes-dropped-entry-preserves-corrupt.spec.ts`](./plugins-service/path-scopes-dropped-entry-preserves-corrupt.spec.ts)
- [`permissions-dropped-record-preserves-corrupt.spec.ts`](./plugins-service/permissions-dropped-record-preserves-corrupt.spec.ts)
- [`permissions-truncated-record-preserves-corrupt.spec.ts`](./plugins-service/permissions-truncated-record-preserves-corrupt.spec.ts)
- [`plugin-metadata-readonly-and-symlink-respected.spec.ts`](./plugins-service/plugin-metadata-readonly-and-symlink-respected.spec.ts)
- [`plugins-service.spec.ts`](./plugins-service/plugins-service.spec.ts)

## [PluginsTabContent(插件 SettingTab 主体)](./plugins-tab-content/README.md)

- [`invalid-plugin-row-surrogate.spec.ts`](./plugins-tab-content/invalid-plugin-row-surrogate.spec.ts)
- [`plugins-tab-content.spec.tsx`](./plugins-tab-content/plugins-tab-content.spec.tsx)

## [plugins-watcher(mtime 自动 watch)](./plugins-watcher/README.md)

- [`baseline-prime-wiring.spec.ts`](./plugins-watcher/baseline-prime-wiring.spec.ts)
- [`list-dirs-baseline.spec.ts`](./plugins-watcher/list-dirs-baseline.spec.ts)
- [`plugins-watcher.spec.ts`](./plugins-watcher/plugins-watcher.spec.ts)

## [可点击控件统一手形光标](./pointer-cursor-parity/README.md)

- [`pointer-cursor.spec.ts`](./pointer-cursor-parity/pointer-cursor.spec.ts)

## [popout 契约 (M5)](./popout-contracts/README.md) `[contract]`

- [`popout-closed-before-load.spec.ts`](./popout-contracts/popout-closed-before-load.spec.ts)
- [`popout-in-flight-shared-group.spec.ts`](./popout-contracts/popout-in-flight-shared-group.spec.ts)
- [`popout-in-flight.spec.ts`](./popout-contracts/popout-in-flight.spec.ts)
- [`popout-mode.spec.ts`](./popout-contracts/popout-mode.spec.ts)
- [`popout-window-size.spec.ts`](./popout-contracts/popout-window-size.spec.ts)
- [`window-open-policy.spec.ts`](./popout-contracts/window-open-policy.spec.ts)

## [popout 子窗里的 dock 组 header(弹出按钮 + 「⋯」菜单)](./popout-header-menu/README.md)

- [`popout-header-menu.spec.tsx`](./popout-header-menu/popout-header-menu.spec.tsx)

## [popout-open-target(活动组在 popout 子窗时,主窗入口打开面板的落点)](./popout-open-target/README.md)

- [`open-file-target.spec.ts`](./popout-open-target/open-file-target.spec.ts)
- [`popout-open-target.spec.ts`](./popout-open-target/popout-open-target.spec.ts)
- [`superseded-open-joins-main-group-created-meanwhile.spec.ts`](./popout-open-target/superseded-open-joins-main-group-created-meanwhile.spec.ts)
- [`superseded-open-start-group-closed.spec.ts`](./popout-open-target/superseded-open-start-group-closed.spec.ts)
- [`superseded-open-start-group-id-reused.spec.ts`](./popout-open-target/superseded-open-start-group-id-reused.spec.ts)
- [`superseded-open-stays-in-command-window.spec.ts`](./popout-open-target/superseded-open-stays-in-command-window.spec.ts)

## [popout 子窗里的面板弹窗与全局热键](./popout-panel-keyboard/README.md)

- [`popout-panel-keyboard.spec.tsx`](./popout-panel-keyboard/popout-panel-keyboard.spec.tsx)
- [`tablist-roving.spec.ts`](./popout-panel-keyboard/tablist-roving.spec.ts)

## [popout-picker(popout 子窗里打开选择器 / 主窗面板时,焦点与界面在同一窗口)](./popout-picker/README.md)

- [`open-at-line-window.spec.ts`](./popout-picker/open-at-line-window.spec.ts)
- [`popout-picker.spec.tsx`](./popout-picker/popout-picker.spec.tsx)
- [`window-focus-ipc.spec.ts`](./popout-picker/window-focus-ipc.spec.ts)

## [popout-stylesheets(popout 子窗跟随主窗后加载的样式)](./popout-stylesheets/README.md)

- [`popout-stylesheets.spec.ts`](./popout-stylesheets/popout-stylesheets.spec.ts)

## [popout 子窗移动:事件驱动,不再每帧轮询](./popout-window-move/README.md)

- [`popout-window-move.spec.ts`](./popout-window-move/popout-window-move.spec.ts)

## [posix-backslash-filename(macOS / Linux 上文件名含 `\`)](./posix-backslash-filename/README.md)

- [`posix-backslash.spec.ts`](./posix-backslash-filename/posix-backslash.spec.ts)

## [preload-no-zod(preload sandbox zod 泄漏守卫)](./preload-no-zod/README.md)

- [`channels-zod-free.spec.ts`](./preload-no-zod/channels-zod-free.spec.ts)

## [process-layering(重构:进程间依赖方向)](./process-layering/README.md)

- [`process-layering.spec.ts`](./process-layering/process-layering.spec.ts)

## [prompt-untrusted-text(授权弹窗里对方可控的字段要可见化,不能冒充系统文案)](./prompt-untrusted-text/README.md)

- [`tool-name-charset.spec.ts`](./prompt-untrusted-text/tool-name-charset.spec.ts)
- [`untrusted-text.spec.tsx`](./prompt-untrusted-text/untrusted-text.spec.tsx)

## [protocol-url(co:// 路由)](./protocol-url/README.md)

- [`protocol-url.spec.ts`](./protocol-url/protocol-url.spec.ts)

## [protocol-url-listener-before-load](./protocol-url-listener-before-load/)

- [`wire-protocol-url.spec.ts`](./protocol-url-listener-before-load/wire-protocol-url.spec.ts)

## [protocol-url-ready-handshake](./protocol-url-ready-handshake/README.md)

- [`ready-handshake.spec.ts`](./protocol-url-ready-handshake/ready-handshake.spec.ts)

## [原型链键名查表(prototype-key-lookup)](./prototype-key-lookup/README.md)

- [`main-permissions-lookup.spec.ts`](./prototype-key-lookup/main-permissions-lookup.spec.ts)
- [`own-value.spec.ts`](./prototype-key-lookup/own-value.spec.ts)
- [`renderer-lookup.spec.ts`](./prototype-key-lookup/renderer-lookup.spec.ts)
- [`renderer-permissions-lookup.spec.ts`](./prototype-key-lookup/renderer-permissions-lookup.spec.ts)

## [quick-open(⌘P 文件模糊搜索)](./quick-open/README.md)

- [`hotkey.spec.tsx`](./quick-open/hotkey.spec.tsx)
- [`store.spec.ts`](./quick-open/store.spec.ts)
- [`walk-files.spec.ts`](./quick-open/walk-files.spec.ts)

## [Quick Open(⌘P)支持 `文件名:行号`](./quick-open-file-line/README.md)

- [`open-clamp-markdown.spec.ts`](./quick-open-file-line/open-clamp-markdown.spec.ts)
- [`quick-open-file-line.spec.tsx`](./quick-open-file-line/quick-open-file-line.spec.tsx)
- [`quick-open-follow-after-typing-reset.spec.tsx`](./quick-open-file-line/quick-open-follow-after-typing-reset.spec.tsx)
- [`quick-open-follow-selection-source.spec.tsx`](./quick-open-file-line/quick-open-follow-selection-source.spec.tsx)

## [Quick Open 文件打分(VSCode fuzzyScorer 对齐)](./quick-open-fuzzy-score/README.md)

- [`quick-open-fuzzy-score.spec.ts`](./quick-open-fuzzy-score/quick-open-fuzzy-score.spec.ts)

## [QuickOpenModal(VSCode ⌘P 文件搜索)](./quick-open-modal/README.md)

- [`no-folder-stale-scan-failed.spec.tsx`](./quick-open-modal/no-folder-stale-scan-failed.spec.tsx)
- [`quick-open-modal.spec.tsx`](./quick-open-modal/quick-open-modal.spec.tsx)
- [`quick-open-no-folder.spec.tsx`](./quick-open-modal/quick-open-no-folder.spec.tsx)
- [`selection-follows-item.spec.tsx`](./quick-open-modal/selection-follows-item.spec.tsx)

## [Quick Open「最近打开」(VSCode 对齐)](./quick-open-recent/README.md)

- [`linux-recent-no-unicode-fold.spec.ts`](./quick-open-recent/linux-recent-no-unicode-fold.spec.ts)
- [`open-tab-other-spelling-not-hidden.spec.ts`](./quick-open-recent/open-tab-other-spelling-not-hidden.spec.ts)
- [`quick-open-recent.spec.tsx`](./quick-open-recent/quick-open-recent.spec.tsx)
- [`recent-stale-outside.spec.tsx`](./quick-open-recent/recent-stale-outside.spec.tsx)
- [`windows-recent-case-insensitive.spec.ts`](./quick-open-recent/windows-recent-case-insensitive.spec.ts)
- [`windows-recent-outside-root-case-duplicate.spec.ts`](./quick-open-recent/windows-recent-outside-root-case-duplicate.spec.ts)

## [recent-roots-cross-window(「最近打开」多窗口不互相覆盖)](./recent-roots-cross-window/README.md)

- [`main-touch.spec.ts`](./recent-roots-cross-window/main-touch.spec.ts)
- [`renderer-sync.spec.ts`](./recent-roots-cross-window/renderer-sync.spec.ts)

## [reconciler-close-keeps-session](./reconciler-close-keeps-session/README.md)

- [`reconciler-close-keeps-session.spec.ts`](./reconciler-close-keeps-session/reconciler-close-keeps-session.spec.ts)
- [`user-close-then-main-deleted.spec.tsx`](./reconciler-close-keeps-session/user-close-then-main-deleted.spec.tsx)

## [registry-capacity (E236)](./registry-capacity/README.md)

- [`registry-capacity.spec.ts`](./registry-capacity/registry-capacity.spec.ts)

## [Release 供应链防线](./release-supply-chain/README.md)

- [`actions-pinned.spec.ts`](./release-supply-chain/actions-pinned.spec.ts)
- [`check-no-secrets.spec.ts`](./release-supply-chain/check-no-secrets.spec.ts)
- [`sibling-ref-pinned.spec.ts`](./release-supply-chain/sibling-ref-pinned.spec.ts)

## [保留键命令显示其键位(转到文件… ⌘P / 显示所有命令 ⇧⌘P)](./reserved-command-hotkeys/README.md)

- [`reserved-command-hotkeys.spec.tsx`](./reserved-command-hotkeys/reserved-command-hotkeys.spec.tsx)
- [`reserved-p-legacy-layout-key.spec.tsx`](./reserved-command-hotkeys/reserved-p-legacy-layout-key.spec.tsx)

## [restore-windows-on-launch(重启恢复全部主窗口 + 开关)](./restore-windows-on-launch/README.md)

- [`restore-windows-setting.spec.tsx`](./restore-windows-on-launch/restore-windows-setting.spec.tsx)
- [`restore-windows.spec.ts`](./restore-windows-on-launch/restore-windows.spec.ts)
- [`startup-wiring.spec.ts`](./restore-windows-on-launch/startup-wiring.spec.ts)

## [ResultMessage(带严重度的操作结果:静态显示 + 常驻播报区播报)](./result-message/README.md)

- [`result-message.spec.tsx`](./result-message/result-message.spec.tsx)

## [ribbon-registry(IconSidebar 活动栏图标贡献)](./ribbon-registry/README.md)

- [`ribbon-registry.spec.ts`](./ribbon-registry/ribbon-registry.spec.ts)

## [save-in-place(编辑器保存覆盖已有文件:原地写,保留文件身份与元数据)](./save-in-place/README.md)

- [`save-failure-notice.spec.tsx`](./save-in-place/save-failure-notice.spec.tsx)
- [`save-in-place-cow-no-space.spec.ts`](./save-in-place/save-in-place-cow-no-space.spec.ts)
- [`save-in-place-failure.spec.ts`](./save-in-place/save-in-place-failure.spec.ts)
- [`save-in-place-recovery-copy-long-name.spec.ts`](./save-in-place/save-in-place-recovery-copy-long-name.spec.ts)
- [`save-in-place.spec.ts`](./save-in-place/save-in-place.spec.ts)

## [save-readonly-file(保存写保护文件:拒绝静默覆盖,显式保存经确认后才覆盖)](./save-readonly-file/README.md)

- [`readonly-atomic-write.spec.ts`](./save-readonly-file/readonly-atomic-write.spec.ts)
- [`save-readonly-confirm.spec.tsx`](./save-readonly-file/save-readonly-confirm.spec.tsx)

## [工程骨架就绪 (M1)](./scaffold/README.md)

- [`preload-api.spec.ts`](./scaffold/preload-api.spec.ts)

## [尚不存在的 scope 目录:授权落地的路径](./scope-path-missing-dir/README.md)

- [`missing-dir.spec.ts`](./scope-path-missing-dir/missing-dir.spec.ts)

## [scoped-app(per-plugin CoApp 包装)](./scoped-app/README.md)

- [`contribution-ownership.spec.ts`](./scoped-app/contribution-ownership.spec.ts)
- [`facade-surface.spec.ts`](./scoped-app/facade-surface.spec.ts)
- [`host-command-rate-limit.spec.ts`](./scoped-app/host-command-rate-limit.spec.ts)
- [`sandbox-sweep.spec.ts`](./scoped-app/sandbox-sweep.spec.ts)
- [`scoped-app.spec.ts`](./scoped-app/scoped-app.spec.ts)

## [读屏结构语义(列表位置 / 只读控件 / 活动栏名称 / dock tab 条 / 地标)](./screen-reader-structure/README.md)

- [`activity-bar-name.spec.tsx`](./screen-reader-structure/activity-bar-name.spec.tsx)
- [`dock-tablist-children.spec.tsx`](./screen-reader-structure/dock-tablist-children.spec.tsx)
- [`landmarks.spec.tsx`](./screen-reader-structure/landmarks.spec.tsx)
- [`picker-option-position.spec.tsx`](./screen-reader-structure/picker-option-position.spec.tsx)
- [`readonly-table-controls.spec.ts`](./screen-reader-structure/readonly-table-controls.spec.ts)
- [`search-tree-position.spec.tsx`](./screen-reader-structure/search-tree-position.spec.tsx)
- [`sidebar-not-landmark.spec.tsx`](./screen-reader-structure/sidebar-not-landmark.spec.tsx)

## [屏幕录制模式(VSCode「开发人员: 切换屏幕录制模式」)](./screencast-mode/README.md)

- [`screencast-mode.spec.tsx`](./screencast-mode/screencast-mode.spec.tsx)

## [SDK Contract BDD](./sdk-contract/README.md) `[contract]`

- [`integration/ipc-plugin-data-store.spec.ts`](./sdk-contract/integration/ipc-plugin-data-store.spec.ts)
- [`integration/path-scope-registry.spec.ts`](./sdk-contract/integration/path-scope-registry.spec.ts)
- [`integration/plugin-data-store.service.spec.ts`](./sdk-contract/integration/plugin-data-store.service.spec.ts)
- [`integration/plugin-fs.service.spec.ts`](./sdk-contract/integration/plugin-fs.service.spec.ts)
- [`integration/plugin-shell-stream.service.spec.ts`](./sdk-contract/integration/plugin-shell-stream.service.spec.ts)
- [`integration/shell.service.spec.ts`](./sdk-contract/integration/shell.service.spec.ts)
- [`plugin-fs-raw-ipc-validation.spec.ts`](./sdk-contract/plugin-fs-raw-ipc-validation.spec.ts)
- [`shape/co-app-version.spec.ts`](./sdk-contract/shape/co-app-version.spec.ts)
- [`shape/runtime-existence.spec.ts`](./sdk-contract/shape/runtime-existence.spec.ts)
- [`shape/scoped-app.spec.ts`](./sdk-contract/shape/scoped-app.spec.ts)
- [`shape/types-contract.spec.ts`](./sdk-contract/shape/types-contract.spec.ts)
- [`shape/web-compat.spec.ts`](./sdk-contract/shape/web-compat.spec.ts)

## [SDK dock namespace](./sdk-dock-namespace/README.md)

- [`dock-openpanel-raw.spec.ts`](./sdk-dock-namespace/dock-openpanel-raw.spec.ts)
- [`dock-scoped-wrapper.spec.ts`](./sdk-dock-namespace/dock-scoped-wrapper.spec.ts)

## [SDK Editor Namespace](./sdk-editor-namespace/README.md)

- [`editor-path-utils.spec.ts`](./sdk-editor-namespace/editor-path-utils.spec.ts)
- [`openFile-boundary.spec.ts`](./sdk-editor-namespace/openFile-boundary.spec.ts)
- [`openFile-cold-load.spec.ts`](./sdk-editor-namespace/openFile-cold-load.spec.ts)
- [`openFile-failure-taxonomy.spec.ts`](./sdk-editor-namespace/openFile-failure-taxonomy.spec.ts)
- [`openFile-happy.spec.ts`](./sdk-editor-namespace/openFile-happy.spec.ts)
- [`openFile-line.spec.ts`](./sdk-editor-namespace/openFile-line.spec.ts)
- [`openFile-milkdown.spec.ts`](./sdk-editor-namespace/openFile-milkdown.spec.ts)
- [`openFile-scoped-permission.spec.ts`](./sdk-editor-namespace/openFile-scoped-permission.spec.ts)
- [`openFile-tab-not-mounted.spec.ts`](./sdk-editor-namespace/openFile-tab-not-mounted.spec.ts)
- [`scrollToLine.spec.ts`](./sdk-editor-namespace/scrollToLine.spec.ts)
- [`viewRefs-store.spec.ts`](./sdk-editor-namespace/viewRefs-store.spec.ts)

## [SDK notifications namespace](./sdk-notifications-namespace/README.md)

- [`notifications-scoped-wrapper.spec.ts`](./sdk-notifications-namespace/notifications-scoped-wrapper.spec.ts)
- [`notifications-show-raw.spec.ts`](./sdk-notifications-namespace/notifications-show-raw.spec.ts)

## [search-editor — 搜索编辑器(`.code-search`)](./search-editor/README.md)

- [`backend.spec.ts`](./search-editor/backend.spec.ts)
- [`header-regex-highlight.spec.ts`](./search-editor/header-regex-highlight.spec.ts)
- [`linux-nfd-filename-open.spec.ts`](./search-editor/linux-nfd-filename-open.spec.ts)
- [`navigation.spec.ts`](./search-editor/navigation.spec.ts)
- [`open.spec.tsx`](./search-editor/open.spec.tsx)
- [`regex-highlight-cubic.spec.ts`](./search-editor/regex-highlight-cubic.spec.ts)
- [`regex-highlight-long-line.spec.ts`](./search-editor/regex-highlight-long-line.spec.ts)
- [`regex-highlight-rerun.spec.tsx`](./search-editor/regex-highlight-rerun.spec.tsx)
- [`result-lines.spec.ts`](./search-editor/result-lines.spec.ts)
- [`run-search-limits.spec.ts`](./search-editor/run-search-limits.spec.ts)
- [`search-editor-tab-title-follows-every-query-change.spec.tsx`](./search-editor/search-editor-tab-title-follows-every-query-change.spec.tsx)
- [`search-view-entry.spec.tsx`](./search-editor/search-view-entry.spec.tsx)
- [`serialization.spec.ts`](./search-editor/serialization.spec.ts)
- [`view.spec.tsx`](./search-editor/view.spec.tsx)

## [在文件中查找 / Quick Open 遵从忽略文件(VSCode `search.useIgnoreFiles`)](./search-ignore-files/README.md)

- [`search-ignore-files.spec.ts`](./search-ignore-files/search-ignore-files.spec.ts)
- [`search-ignore-toggle.spec.tsx`](./search-ignore-files/search-ignore-toggle.spec.tsx)

## [在文件中查找:打开 Markdown 结果在编辑 / 预览模式下定位并选中匹配](./search-open-markdown/README.md)

- [`markdown-reveal.spec.tsx`](./search-open-markdown/markdown-reveal.spec.tsx)
- [`open-preserve-focus.spec.ts`](./search-open-markdown/open-preserve-focus.spec.ts)
- [`preview-frontmatter-reveal-line.spec.tsx`](./search-open-markdown/preview-frontmatter-reveal-line.spec.tsx)

## [search-query-limit(E279)](./search-query-limit/README.md)

- [`search-query-limit.spec.ts`](./search-query-limit/search-query-limit.spec.ts)

## [select-directory-single-flight](./select-directory-single-flight/)

- [`select-directory-single-flight.spec.ts`](./select-directory-single-flight/select-directory-single-flight.spec.ts)

## [serialize-per-key 链排空后回收(race R100)](./serialize-per-key-cleanup/README.md)

- [`runserialperkey-cleanup.spec.ts`](./serialize-per-key-cleanup/runserialperkey-cleanup.spec.ts)

## [工作区会话写盘失败提示](./session-save-failure-feedback/README.md)

- [`session-save-failure-feedback.spec.ts`](./session-save-failure-feedback/session-save-failure-feedback.spec.ts)

## [setting-enum-descriptions(枚举设置每个选项的说明)](./setting-enum-descriptions/README.md)

- [`setting-enum-descriptions.spec.tsx`](./setting-enum-descriptions/setting-enum-descriptions.spec.tsx)

## [setting-item-registry](./setting-item-registry/)

- [`setting-item-registry.spec.ts`](./setting-item-registry/setting-item-registry.spec.ts)

## [SettingItemRow(单个设置项的通用渲染器)](./setting-item-row/README.md)

- [`setting-item-row.spec.tsx`](./setting-item-row/setting-item-row.spec.tsx)

## [setting-tab-registry(设置标签贡献)](./setting-tab-registry/README.md)

- [`setting-tab-registry.spec.ts`](./setting-tab-registry/setting-tab-registry.spec.ts)

## [settings-focus-after-action](./settings-focus-after-action/README.md)

- [`settings-focus-after-action.spec.tsx`](./settings-focus-after-action/settings-focus-after-action.spec.tsx)

## [settings-list-keyboard(设置页 ↑↓ 在设置项之间移动)](./settings-list-keyboard/README.md)

- [`settings-list-keyboard.spec.tsx`](./settings-list-keyboard/settings-list-keyboard.spec.tsx)

## [设置页窄宽布局(settings-narrow-layout)](./settings-narrow-layout/README.md)

- [`settings-narrow-layout.spec.tsx`](./settings-narrow-layout/settings-narrow-layout.spec.tsx)
- [`truncate-title.spec.tsx`](./settings-narrow-layout/truncate-title.spec.tsx)

## [settings-panel(设置 Panel · VSCode 同款)](./settings-panel/README.md)

- [`settings-panel.spec.tsx`](./settings-panel/settings-panel.spec.tsx)

## [settings-toggle(⌘, 切换 Settings panel,VSCode `Toggle` 风)](./settings-toggle/README.md)

- [`settings-toggle.spec.ts`](./settings-toggle/settings-toggle.spec.ts)

## [settings-values](./settings-values/)

- [`settings-stale-local-noop.spec.ts`](./settings-values/settings-stale-local-noop.spec.ts)
- [`values-store.spec.ts`](./settings-values/values-store.spec.ts)

## [shadowed-hotkey-display(冲突落败的快捷键不在界面提示里显示)](./shadowed-hotkey-display/README.md)

- [`shadowed-hotkey-display.spec.tsx`](./shadowed-hotkey-display/shadowed-hotkey-display.spec.tsx)

## [shared-helper-dedup(重构:重复 helper 收口为单一来源)](./shared-helper-dedup/README.md)

- [`lower-if-needed.spec.ts`](./shared-helper-dedup/lower-if-needed.spec.ts)
- [`notify-thrown-error.spec.ts`](./shared-helper-dedup/notify-thrown-error.spec.ts)
- [`single-source-wiring.spec.ts`](./shared-helper-dedup/single-source-wiring.spec.ts)

## [SharedTab(Dockview tab header,带 motion shared layout)](./shared-tab/README.md)

- [`shared-tab.spec.tsx`](./shared-tab/shared-tab.spec.tsx)

## [shell-exec-input-limits](./shell-exec-input-limits/)

- [`exec-input-limits.spec.ts`](./shell-exec-input-limits/exec-input-limits.spec.ts)

## [shell-path-label(shell chrome 路径展示名)](./shell-path-label/README.md)

- [`path-label.spec.ts`](./shell-path-label/path-label.spec.ts)

## [shell-service(plugin app.shell.exec 后端)](./shell-service/README.md)

- [`shell-service.spec.ts`](./shell-service/shell-service.spec.ts)

## [shell-stream-event-parse (E175)](./shell-stream-event-parse/README.md)

- [`parse.spec.ts`](./shell-stream-event-parse/parse.spec.ts)

## [spec-object-guard(E273,E271 registry 族)](./spec-object-guard/README.md)

- [`spec-object-guard.spec.ts`](./spec-object-guard/spec-object-guard.spec.ts)

## [special-file-open(打开 FIFO / socket 等特殊文件)](./special-file-open/README.md)

- [`special-file-open.spec.ts`](./special-file-open/special-file-open.spec.ts)

## [关闭 Chromium 拼写检查(隐私)](./spellcheck-disabled/README.md)

- [`spellcheck-disabled.spec.ts`](./spellcheck-disabled/spellcheck-disabled.spec.ts)

## [splash-terminal-ready-barrier](./splash-terminal-ready-barrier/README.md)

- [`ready-barrier.spec.tsx`](./splash-terminal-ready-barrier/ready-barrier.spec.tsx)
- [`sync-hydrated.spec.ts`](./splash-terminal-ready-barrier/sync-hydrated.spec.ts)
- [`sync-ordering.spec.tsx`](./splash-terminal-ready-barrier/sync-ordering.spec.tsx)

## [Spotlight(装饰用聚光灯 SVG)](./spotlight/README.md)

- [`spotlight.spec.tsx`](./spotlight/spotlight.spec.tsx)

## [startup-critical-path(冷启动关键路径 · renderer)](./startup-critical-path/README.md)

- [`dock-layout-prefetch.spec.tsx`](./startup-critical-path/dock-layout-prefetch.spec.tsx)
- [`init-ipc-prefetch.spec.ts`](./startup-critical-path/init-ipc-prefetch.spec.ts)
- [`notify-root-gate.spec.tsx`](./startup-critical-path/notify-root-gate.spec.tsx)
- [`plugin-source-prefetch.spec.ts`](./startup-critical-path/plugin-source-prefetch.spec.ts)
- [`session-chunk-preload.spec.ts`](./startup-critical-path/session-chunk-preload.spec.ts)
- [`terminal-root-gate.spec.ts`](./startup-critical-path/terminal-root-gate.spec.ts)

## [startup-mode (Issue #30 修复)](./startup-mode/README.md)

- [`startup-mode.spec.ts`](./startup-mode/startup-mode.spec.ts)

## [StatusBar(底部 24px 状态栏)](./status-bar/README.md)

- [`status-bar.spec.tsx`](./status-bar/status-bar.spec.tsx)

## [statusbar-copy-feedback-timer](./statusbar-copy-feedback-timer/)

- [`copy-feedback-timer.spec.tsx`](./statusbar-copy-feedback-timer/copy-feedback-timer.spec.tsx)

## [状态栏光标位置「行 X，列 Y」](./statusbar-editor-selection/README.md)

- [`statusbar-selection.spec.tsx`](./statusbar-editor-selection/statusbar-selection.spec.tsx)

## [statusbar-git-branch(状态栏当前分支项)](./statusbar-git-branch/README.md)

- [`git-dir-recreated.spec.ts`](./statusbar-git-branch/git-dir-recreated.spec.ts)
- [`git-dir-remount-loop.spec.ts`](./statusbar-git-branch/git-dir-remount-loop.spec.ts)
- [`git-dir-remount.spec.ts`](./statusbar-git-branch/git-dir-remount.spec.ts)
- [`git-dir-watch.spec.ts`](./statusbar-git-branch/git-dir-watch.spec.ts)
- [`git-head-service.spec.ts`](./statusbar-git-branch/git-head-service.spec.ts)
- [`rebase-head-name-nonblocking-open.spec.ts`](./statusbar-git-branch/rebase-head-name-nonblocking-open.spec.ts)
- [`statusbar-git-branch.spec.tsx`](./statusbar-git-branch/statusbar-git-branch.spec.tsx)

## [状态栏项的点击区域与悬停底色](./statusbar-item-hit-area/README.md)

- [`statusbar-hit-area.spec.tsx`](./statusbar-item-hit-area/statusbar-hit-area.spec.tsx)

## [statusbar-large-file-stats(大文件的状态栏统计 / 行尾不卡输入)](./statusbar-large-file-stats/README.md)

- [`large-file-stats.spec.tsx`](./statusbar-large-file-stats/large-file-stats.spec.tsx)

## [statusbar-stats-plural(状态栏行 / 词 / 字符统计的单复数)](./statusbar-stats-plural/README.md)

- [`statusbar-stats-plural.spec.tsx`](./statusbar-stats-plural/statusbar-stats-plural.spec.tsx)

## [stdio-revoked-token-binding(token 吊销后,已 hello 的 stdio 连接立即失效)](./stdio-revoked-token-binding/README.md)

- [`inflight-revocation.spec.ts`](./stdio-revoked-token-binding/inflight-revocation.spec.ts)
- [`stdio-revoked-token-binding.spec.ts`](./stdio-revoked-token-binding/stdio-revoked-token-binding.spec.ts)

## [stop-hook broker:不丢事件、不留孤儿等待者](./stop-hook-broker-reliability/README.md)

- [`broker-reliability.spec.ts`](./stop-hook-broker-reliability/broker-reliability.spec.ts)
- [`install-malformed-config.spec.ts`](./stop-hook-broker-reliability/install-malformed-config.spec.ts)

## [SVG 图片预览(与源文本切换)](./svg-preview/README.md)

- [`svg-preview.spec.tsx`](./svg-preview/svg-preview.spec.tsx)

## [switch-window(切换窗口:workbench.action.switchWindow)](./switch-window/README.md)

- [`switch-window-main.spec.ts`](./switch-window/switch-window-main.spec.ts)
- [`switch-window-picker.spec.tsx`](./switch-window/switch-window-picker.spec.tsx)
- [`switch-window-query-before-list.spec.tsx`](./switch-window/switch-window-query-before-list.spec.tsx)

## [tab 右键菜单(对齐 VSCode 编辑器标签右键菜单)](./tab-context-menu/README.md)

- [`batch-close-confirm-target-killed.spec.ts`](./tab-context-menu/batch-close-confirm-target-killed.spec.ts)
- [`close-to-right-targets-current-tabs.spec.tsx`](./tab-context-menu/close-to-right-targets-current-tabs.spec.tsx)
- [`context-menu-reopen-focus.spec.ts`](./tab-context-menu/context-menu-reopen-focus.spec.ts)
- [`editor-batch-close-confirm.spec.tsx`](./tab-context-menu/editor-batch-close-confirm.spec.tsx)
- [`long-press-context-menu.spec.tsx`](./tab-context-menu/long-press-context-menu.spec.tsx)
- [`stale-panel-close-mark.spec.ts`](./tab-context-menu/stale-panel-close-mark.spec.ts)
- [`tab-context-menu-focus.spec.tsx`](./tab-context-menu/tab-context-menu-focus.spec.tsx)
- [`tab-context-menu.spec.tsx`](./tab-context-menu/tab-context-menu.spec.tsx)

## [tab-icons(SettingTab icon 工厂集合)](./tab-icons/README.md)

- [`tab-icons.spec.tsx`](./tab-icons/tab-icons.spec.tsx)

## [terminal-buffer-capacity · 终端输出缓冲区容量](./terminal-buffer-capacity/README.md)

- [`buffer-capacity.spec.ts`](./terminal-buffer-capacity/buffer-capacity.spec.ts)

## [terminal-bundled-font(终端内置 Nerd Font 以 WOFF2 加载)](./terminal-bundled-font/README.md)

- [`fonts-css.spec.ts`](./terminal-bundled-font/fonts-css.spec.ts)

## [terminal-clear-buffer — 清除终端同时清空回放缓冲](./terminal-clear-buffer/README.md)

- [`clear-buffer-main.spec.ts`](./terminal-clear-buffer/clear-buffer-main.spec.ts)
- [`clear-buffer-renderer.spec.tsx`](./terminal-clear-buffer/clear-buffer-renderer.spec.tsx)
- [`clear-buffer-replay.spec.ts`](./terminal-clear-buffer/clear-buffer-replay.spec.ts)

## [关终端 / 退出应用时挂断 shell(后台作业不成孤儿)](./terminal-close-hangup/README.md)

- [`terminal-close-hangup.spec.ts`](./terminal-close-hangup/terminal-close-hangup.spec.ts)

## [terminal-controller-token-redaction](./terminal-controller-token-redaction/README.md)

- [`controller-token-redaction.spec.ts`](./terminal-controller-token-redaction/controller-token-redaction.spec.ts)

## [terminal-create-cancel-orphan](./terminal-create-cancel-orphan/)

- [`create-cancel-orphan.spec.ts`](./terminal-create-cancel-orphan/create-cancel-orphan.spec.ts)

## [terminal-drag-drop](./terminal-drag-drop/README.md)

- [`drag-drop.spec.tsx`](./terminal-drag-drop/drag-drop.spec.tsx)
- [`drop-quote-injection.spec.ts`](./terminal-drag-drop/drop-quote-injection.spec.ts)
- [`drop-quote-powershell.spec.ts`](./terminal-drag-drop/drop-quote-powershell.spec.ts)
- [`drop-quote-windows-nested.spec.ts`](./terminal-drag-drop/drop-quote-windows-nested.spec.ts)
- [`shell-quote.spec.ts`](./terminal-drag-drop/shell-quote.spec.ts)

## [terminal-exited-history](./terminal-exited-history/README.md)

- [`exited-during-workspace-hide-animation.spec.tsx`](./terminal-exited-history/exited-during-workspace-hide-animation.spec.tsx)
- [`exited-history.spec.ts`](./terminal-exited-history/exited-history.spec.ts)
- [`renderer-empty-exited.spec.ts`](./terminal-exited-history/renderer-empty-exited.spec.ts)

## [terminal-file-links — 终端输出里的文件路径可 ⌘ + 单击打开并定位](./terminal-file-links/README.md)

- [`parse.spec.ts`](./terminal-file-links/parse.spec.ts)
- [`provider.spec.ts`](./terminal-file-links/provider.spec.ts)
- [`resolve-main.spec.ts`](./terminal-file-links/resolve-main.spec.ts)
- [`wiring.spec.ts`](./terminal-file-links/wiring.spec.ts)

## [终端获焦时切换终端 / 窗格](./terminal-focus-cycle/README.md)

- [`terminal-focus-cycle.spec.ts`](./terminal-focus-cycle/terminal-focus-cycle.spec.ts)

## [terminal-history-replay-dedup](./terminal-history-replay-dedup/README.md)

- [`main-offsets.spec.ts`](./terminal-history-replay-dedup/main-offsets.spec.ts)
- [`renderer-dedup.spec.ts`](./terminal-history-replay-dedup/renderer-dedup.spec.ts)

## [terminal-input-write-feedback](./terminal-input-write-feedback/)

- [`input-write-reject.spec.ts`](./terminal-input-write-feedback/input-write-reject.spec.ts)

## [terminal-ipc (M-Terminal Step T2)](./terminal-ipc/README.md) `[integration]`

- [`pty-env-path-case.spec.ts`](./terminal-ipc/pty-env-path-case.spec.ts)
- [`read-history-ownership.spec.ts`](./terminal-ipc/read-history-ownership.spec.ts)
- [`sessions-changed-skip-unchanged.spec.ts`](./terminal-ipc/sessions-changed-skip-unchanged.spec.ts)
- [`terminal-ipc.spec.ts`](./terminal-ipc/terminal-ipc.spec.ts)

## [Terminal 键位映射(`mapTerminalKey`)](./terminal-key-mapping/README.md)

- [`terminal-key-mapping.spec.ts`](./terminal-key-mapping/terminal-key-mapping.spec.ts)

## [终端延迟初始化使用最新的设置与主题](./terminal-lazy-init-settings/README.md)

- [`lazy-init-settings.spec.ts`](./terminal-lazy-init-settings/lazy-init-settings.spec.ts)

## [terminal-osc7 - OSC 7 cwd parser migration to @continuo-terminal/react-terminal](./terminal-osc7/README.md)

- [`byte-identical.spec.ts`](./terminal-osc7/byte-identical.spec.ts)
- [`use-terminal-wiring.spec.ts`](./terminal-osc7/use-terminal-wiring.spec.ts)

## [terminal-output-latency](./terminal-output-latency/README.md)

- [`output-latency.spec.ts`](./terminal-output-latency/output-latency.spec.ts)

## [terminal-overflow-throttle](./terminal-overflow-throttle/README.md)

- [`overflow-throttle.spec.ts`](./terminal-overflow-throttle/overflow-throttle.spec.ts)

## [terminal-panel-as-dockview-panel](./terminal-panel-as-dockview-panel/README.md)

- [`core-contract.spec.ts`](./terminal-panel-as-dockview-panel/core-contract.spec.ts)

## [terminal-panel-empty-dock](./terminal-panel-empty-dock/README.md)

- [`empty-state.spec.ts`](./terminal-panel-empty-dock/empty-state.spec.ts)

## [terminal-panel-keyboard-new](./terminal-panel-keyboard-new/README.md)

- [`command-keybinding.spec.ts`](./terminal-panel-keyboard-new/command-keybinding.spec.ts)

## [terminal-paste-sanitize](./terminal-paste-sanitize/README.md)

- [`paste-sanitize.spec.ts`](./terminal-paste-sanitize/paste-sanitize.spec.ts)
- [`paste-wiring.spec.ts`](./terminal-paste-sanitize/paste-wiring.spec.ts)

## [terminal-pty-fd-leak](./terminal-pty-fd-leak/README.md)

- [`pty-fd-leak.spec.ts`](./terminal-pty-fd-leak/pty-fd-leak.spec.ts)

## [terminal-readhistory-failure-feedback](./terminal-readhistory-failure-feedback/)

- [`readhistory-failure-clears-loading.spec.ts`](./terminal-readhistory-failure-feedback/readhistory-failure-clears-loading.spec.ts)

## [terminal-replay-dimensions(历史回放按录制时的终端尺寸)](./terminal-replay-dimensions/README.md)

- [`main-dimensions.spec.ts`](./terminal-replay-dimensions/main-dimensions.spec.ts)
- [`renderer-replay.spec.ts`](./terminal-replay-dimensions/renderer-replay.spec.ts)

## [terminal-resize-debounce](./terminal-resize-debounce/README.md)

- [`dimensions-change-raf.spec.tsx`](./terminal-resize-debounce/dimensions-change-raf.spec.tsx)
- [`resize-debounce.spec.ts`](./terminal-resize-debounce/resize-debounce.spec.ts)
- [`sidebar-width-subscription.spec.ts`](./terminal-resize-debounce/sidebar-width-subscription.spec.ts)

## [terminal-run-in-terminal — 在终端中运行所选文本 / 活动文件](./terminal-run-in-terminal/README.md)

- [`milkdown-selection.spec.tsx`](./terminal-run-in-terminal/milkdown-selection.spec.tsx)
- [`run-in-terminal.spec.ts`](./terminal-run-in-terminal/run-in-terminal.spec.ts)

## [终端读屏支持(screenReaderMode + 输入框可访问名)](./terminal-screen-reader/README.md)

- [`accessibility-main.spec.ts`](./terminal-screen-reader/accessibility-main.spec.ts)
- [`screen-reader-mode.spec.tsx`](./terminal-screen-reader/screen-reader-mode.spec.tsx)
- [`terminal-input-aria-label.spec.tsx`](./terminal-screen-reader/terminal-input-aria-label.spec.tsx)

## [终端滚动命令与未绑定 ⌘ 组合不进 shell](./terminal-scroll-commands/README.md)

- [`scroll-commands.spec.ts`](./terminal-scroll-commands/scroll-commands.spec.ts)
- [`terminal-wiring.spec.tsx`](./terminal-scroll-commands/terminal-wiring.spec.tsx)

## [terminal-search](./terminal-search/README.md)

- [`byte-identical.spec.ts`](./terminal-search/byte-identical.spec.ts)
- [`find-focus-view-attr.spec.tsx`](./terminal-search/find-focus-view-attr.spec.tsx)
- [`find-focus-when.spec.ts`](./terminal-search/find-focus-when.spec.ts)
- [`find-visible-keys.spec.tsx`](./terminal-search/find-visible-keys.spec.tsx)
- [`incremental-from-bottom.spec.tsx`](./terminal-search/incremental-from-bottom.spec.tsx)
- [`invalid-regex.spec.ts`](./terminal-search/invalid-regex.spec.ts)
- [`keymap.spec.ts`](./terminal-search/keymap.spec.ts)
- [`options-rehighlight.spec.ts`](./terminal-search/options-rehighlight.spec.ts)
- [`search-bar.spec.tsx`](./terminal-search/search-bar.spec.tsx)
- [`search-debounce.spec.ts`](./terminal-search/search-debounce.spec.ts)
- [`state-machine.spec.ts`](./terminal-search/state-machine.spec.ts)
- [`theme-decorations.spec.ts`](./terminal-search/theme-decorations.spec.ts)

## [terminal-service (M-Terminal Step T1)](./terminal-service/README.md)

- [`helpers.spec.ts`](./terminal-service/helpers.spec.ts)

## [terminal-sessions-service (Agent Terminal MCP Phase 1)](./terminal-sessions-service/README.md) `[integration]`

- [`terminal-sessions-service.spec.ts`](./terminal-sessions-service/terminal-sessions-service.spec.ts)

## [terminal-sessions-sync](./terminal-sessions-sync/README.md)

- [`sync.spec.ts`](./terminal-sessions-sync/sync.spec.ts)

## [终端 shell 可执行文件不存在时报出原因(对齐 VSCode)](./terminal-shell-missing/README.md)

- [`shell-missing-main.spec.ts`](./terminal-shell-missing/shell-missing-main.spec.ts)
- [`shell-missing-renderer.spec.ts`](./terminal-shell-missing/shell-missing-renderer.spec.ts)

## [拆分终端](./terminal-split/README.md)

- [`process-cwd.spec.ts`](./terminal-split/process-cwd.spec.ts)
- [`reported-cwd-gone.spec.ts`](./terminal-split/reported-cwd-gone.spec.ts)
- [`split-cwd-main.spec.ts`](./terminal-split/split-cwd-main.spec.ts)
- [`terminal-split.spec.ts`](./terminal-split/terminal-split.spec.ts)

## [terminal-store (M-Terminal Step T3 + Agent Terminal MCP P1)](./terminal-store/README.md)

- [`terminal-store.spec.ts`](./terminal-store/terminal-store.spec.ts)

## [terminal-title — 终端 tab 标题:进程名 / 重命名](./terminal-title/README.md)

- [`process-name-surrogate-truncation.spec.ts`](./terminal-title/process-name-surrogate-truncation.spec.ts)
- [`rename-popout.spec.tsx`](./terminal-title/rename-popout.spec.tsx)
- [`title-main.spec.ts`](./terminal-title/title-main.spec.ts)
- [`title-priority.spec.ts`](./terminal-title/title-priority.spec.ts)
- [`title-renderer.spec.tsx`](./terminal-title/title-renderer.spec.tsx)

## [⌃` 切换终端](./terminal-toggle/README.md)

- [`closing-terminal-not-revived.spec.ts`](./terminal-toggle/closing-terminal-not-revived.spec.ts)
- [`terminal-toggle.spec.ts`](./terminal-toggle/terminal-toggle.spec.ts)

## [terminal-url-click](./terminal-url-click/README.md)

- [`terminal-link-blocked-feedback.spec.ts`](./terminal-url-click/terminal-link-blocked-feedback.spec.ts)
- [`terminal-osc8-link.spec.ts`](./terminal-url-click/terminal-osc8-link.spec.ts)
- [`terminal-url-click.spec.ts`](./terminal-url-click/terminal-url-click.spec.ts)

## [终端 URL 链接的范围](./terminal-url-links/README.md)

- [`terminal-url-regex.spec.ts`](./terminal-url-links/terminal-url-regex.spec.ts)

## [终端与 dock tab 交互对齐 VSCode 集成终端](./terminal-vscode-parity/README.md)

- [`clear-terminal-focus.spec.ts`](./terminal-vscode-parity/clear-terminal-focus.spec.ts)
- [`confirm-exit-during-ask.spec.tsx`](./terminal-vscode-parity/confirm-exit-during-ask.spec.tsx)
- [`confirm-on-kill.spec.tsx`](./terminal-vscode-parity/confirm-on-kill.spec.tsx)
- [`context-menu.spec.tsx`](./terminal-vscode-parity/context-menu.spec.tsx)
- [`dock-tab-chrome.spec.tsx`](./terminal-vscode-parity/dock-tab-chrome.spec.tsx)
- [`exit-behavior.spec.tsx`](./terminal-vscode-parity/exit-behavior.spec.tsx)
- [`link-modifier-click.spec.ts`](./terminal-vscode-parity/link-modifier-click.spec.ts)
- [`mac-line-editing-keys.spec.tsx`](./terminal-vscode-parity/mac-line-editing-keys.spec.tsx)
- [`running-process-main.spec.ts`](./terminal-vscode-parity/running-process-main.spec.ts)
- [`skip-shell-hotkeys.spec.ts`](./terminal-vscode-parity/skip-shell-hotkeys.spec.ts)

## [终端 WebGL 渲染器:名额、显隐与上下文丢失(对齐 VSCode xtermTerminal)](./terminal-webgl/README.md)

- [`panel-visibility-wiring.spec.tsx`](./terminal-webgl/panel-visibility-wiring.spec.tsx)
- [`terminal-webgl.spec.ts`](./terminal-webgl/terminal-webgl.spec.ts)

## [terminal-webgl-atlas-page-version](./terminal-webgl-atlas-page-version/README.md)

- [`atlas-page-version.spec.ts`](./terminal-webgl-atlas-page-version/atlas-page-version.spec.ts)

## [terminal-window-isolation (Issue #28 Phase 1)](./terminal-window-isolation/README.md) `[integration]`

- [`terminal-window-isolation.spec.ts`](./terminal-window-isolation/terminal-window-isolation.spec.ts)

## [terminal-windows-pty](./terminal-windows-pty/README.md)

- [`windows-pty.spec.ts`](./terminal-windows-pty/windows-pty.spec.ts)

## [terminal-workspace-isolation](./terminal-workspace-isolation/README.md)

- [`workspaceRoot-roundtrip.spec.ts`](./terminal-workspace-isolation/workspaceRoot-roundtrip.spec.ts)

## [terminal-write (M-Terminal Step T4)](./terminal-write/README.md) `[integration]`

- [`paste-chunks.spec.ts`](./terminal-write/paste-chunks.spec.ts)
- [`safe-write.spec.ts`](./terminal-write/safe-write.spec.ts)
- [`use-terminal-coalesce.spec.ts`](./terminal-write/use-terminal-coalesce.spec.ts)
- [`write-coalesce.spec.ts`](./terminal-write/write-coalesce.spec.ts)

## [text-stats(StatusBar 用统计)](./text-stats/README.md)

- [`text-stats.spec.ts`](./text-stats/text-stats.spec.ts)

## [theme-commands(首选项:颜色主题 / 在浅色和深色主题之间切换)](./theme-commands/README.md)

- [`theme-commands.spec.tsx`](./theme-commands/theme-commands.spec.tsx)

## [third-party-notices(第三方声明:从 VSCode 移植 / 复制的代码与数据)](./third-party-notices/README.md)

- [`bundled-npm-licenses.spec.ts`](./third-party-notices/bundled-npm-licenses.spec.ts)
- [`vscode-notice.spec.ts`](./third-party-notices/vscode-notice.spec.ts)

## [TitleBar(macOS 顶栏:workspace + active file 文件名)](./title-bar/README.md)

- [`title-bar-full-screen-ipc.spec.ts`](./title-bar/title-bar-full-screen-ipc.spec.ts)
- [`title-bar.spec.tsx`](./title-bar/title-bar.spec.tsx)

## [truncate-surrogate-pairs(截断不切开代理对)](./truncate-surrogate-pairs/README.md)

- [`truncate-surrogate-pairs.spec.ts`](./truncate-surrogate-pairs/truncate-surrogate-pairs.spec.ts)

## [unified-toast-notification](./unified-toast-notification/README.md)

- [`alert-elimination.spec.ts`](./unified-toast-notification/alert-elimination.spec.ts)
- [`error-codes-enum.spec.ts`](./unified-toast-notification/error-codes-enum.spec.ts)
- [`notifications-provider.spec.tsx`](./unified-toast-notification/notifications-provider.spec.tsx)
- [`notify-public-api.spec.tsx`](./unified-toast-notification/notify-public-api.spec.tsx)
- [`repeat-announce-after-dismiss.spec.tsx`](./unified-toast-notification/repeat-announce-after-dismiss.spec.tsx)
- [`repeat-announce-after-drop.spec.tsx`](./unified-toast-notification/repeat-announce-after-drop.spec.tsx)
- [`restore-failed-same-name-merge.spec.tsx`](./unified-toast-notification/restore-failed-same-name-merge.spec.tsx)
- [`toast-above-statusbar.spec.ts`](./unified-toast-notification/toast-above-statusbar.spec.ts)
- [`toast-component-tokens.spec.ts`](./unified-toast-notification/toast-component-tokens.spec.ts)
- [`toast-dom-render.spec.tsx`](./unified-toast-notification/toast-dom-render.spec.tsx)
- [`toast-height-limit.spec.tsx`](./unified-toast-notification/toast-height-limit.spec.tsx)
- [`toast-keyboard-focus.spec.tsx`](./unified-toast-notification/toast-keyboard-focus.spec.tsx)
- [`toast-live-announcer.spec.tsx`](./unified-toast-notification/toast-live-announcer.spec.tsx)
- [`toast-pause-focus.spec.tsx`](./unified-toast-notification/toast-pause-focus.spec.tsx)
- [`toast-pause-modal.spec.tsx`](./unified-toast-notification/toast-pause-modal.spec.tsx)
- [`toast-popout-windows.spec.tsx`](./unified-toast-notification/toast-popout-windows.spec.tsx)

## [useCloseWhenGone(弹窗目标从实时列表消失即关闭)](./use-close-when-gone/README.md)

- [`use-close-when-gone.spec.tsx`](./use-close-when-gone/use-close-when-gone.spec.tsx)

## [useColumnResize(侧栏拖拽 hook)](./use-column-resize/README.md)

- [`use-column-resize.spec.tsx`](./use-column-resize/use-column-resize.spec.tsx)

## [useCommandHotkeys(全局命令快捷键监听 hook)](./use-command-hotkeys/README.md)

- [`use-command-hotkeys.spec.tsx`](./use-command-hotkeys/use-command-hotkeys.spec.tsx)

## [useDismissOnOutsidePointer(弹出菜单点外部即关闭)](./use-dismiss-on-outside-pointer/README.md)

- [`use-dismiss-on-outside-pointer.spec.tsx`](./use-dismiss-on-outside-pointer/use-dismiss-on-outside-pointer.spec.tsx)

## [useFsWatcher(Explorer 展开路径 ↔ fs.watch)](./use-fs-watcher/README.md)

- [`missing-quadratic.spec.tsx`](./use-fs-watcher/missing-quadratic.spec.tsx)
- [`use-fs-watcher.spec.tsx`](./use-fs-watcher/use-fs-watcher.spec.tsx)

## [useStableCallback(引用恒定的最新回调)](./use-stable-callback/README.md)

- [`use-stable-callback.spec.tsx`](./use-stable-callback/use-stable-callback.spec.tsx)

## [user-settings-main-store(设置值与快捷键覆盖存在主进程文件)](./user-settings-main-store/README.md)

- [`jsonc-trailing-commas-linear.spec.ts`](./user-settings-main-store/jsonc-trailing-commas-linear.spec.ts)
- [`jsonc-unicode-whitespace.spec.ts`](./user-settings-main-store/jsonc-unicode-whitespace.spec.ts)
- [`jsonc-zero-width-space-trailing-comma.spec.ts`](./user-settings-main-store/jsonc-zero-width-space-trailing-comma.spec.ts)
- [`language-adopt-restore-default-follows-system.spec.ts`](./user-settings-main-store/language-adopt-restore-default-follows-system.spec.ts)
- [`language-adopt-settings-unreadable-keeps-override.spec.ts`](./user-settings-main-store/language-adopt-settings-unreadable-keeps-override.spec.ts)
- [`legacy-id-external-edit-reset.spec.ts`](./user-settings-main-store/legacy-id-external-edit-reset.spec.ts)
- [`legacy-id-migration-after-failed-write.spec.ts`](./user-settings-main-store/legacy-id-migration-after-failed-write.spec.ts)
- [`legacy-id-migration-lagging-failed-write-stale.spec.ts`](./user-settings-main-store/legacy-id-migration-lagging-failed-write-stale.spec.ts)
- [`legacy-id-migration-lagging-window-pending-write.spec.ts`](./user-settings-main-store/legacy-id-migration-lagging-window-pending-write.spec.ts)
- [`legacy-id-migration-lagging-window.spec.ts`](./user-settings-main-store/legacy-id-migration-lagging-window.spec.ts)
- [`legacy-id-migration-new-window-stale-snapshot.spec.ts`](./user-settings-main-store/legacy-id-migration-new-window-stale-snapshot.spec.ts)
- [`legacy-id-migration-stale-broadcast-new-id-precondition.spec.ts`](./user-settings-main-store/legacy-id-migration-stale-broadcast-new-id-precondition.spec.ts)
- [`legacy-id-migration-writer-reply-lag-reset.spec.ts`](./user-settings-main-store/legacy-id-migration-writer-reply-lag-reset.spec.ts)
- [`renderer-main-roundtrip.spec.ts`](./user-settings-main-store/renderer-main-roundtrip.spec.ts)
- [`settings-corrupt-readonly-fixed-externally-not-quarantined.spec.ts`](./user-settings-main-store/settings-corrupt-readonly-fixed-externally-not-quarantined.spec.ts)
- [`settings-corrupt-readonly-not-rewritten.spec.ts`](./user-settings-main-store/settings-corrupt-readonly-not-rewritten.spec.ts)
- [`settings-corrupt-readonly-unlocked-keeps-corrupt-copy.spec.ts`](./user-settings-main-store/settings-corrupt-readonly-unlocked-keeps-corrupt-copy.spec.ts)
- [`settings-dangling-symlink-kept.spec.ts`](./user-settings-main-store/settings-dangling-symlink-kept.spec.ts)
- [`settings-dangling-symlink-relative-in-linked-dir.spec.ts`](./user-settings-main-store/settings-dangling-symlink-relative-in-linked-dir.spec.ts)
- [`settings-file-owner-readonly-group-writable.spec.ts`](./user-settings-main-store/settings-file-owner-readonly-group-writable.spec.ts)
- [`settings-file-readonly-not-overwritten.spec.ts`](./user-settings-main-store/settings-file-readonly-not-overwritten.spec.ts)
- [`user-settings-ipc.spec.ts`](./user-settings-main-store/user-settings-ipc.spec.ts)
- [`user-settings-service.spec.ts`](./user-settings-main-store/user-settings-service.spec.ts)

## [wc-gone-hook · 何时回收 webContents 名下的 main 侧资源](./wc-gone-hook/README.md)

- [`wc-gone-hook-navigation.spec.ts`](./wc-gone-hook/wc-gone-hook-navigation.spec.ts)

## [welcome-page(欢迎页 tab + workbench.startupEditor)](./welcome-page/README.md)

- [`startup-welcome-during-workspace-switch.spec.ts`](./welcome-page/startup-welcome-during-workspace-switch.spec.ts)
- [`welcome-menu.spec.ts`](./welcome-page/welcome-menu.spec.ts)
- [`welcome-page.spec.tsx`](./welcome-page/welcome-page.spec.tsx)
- [`welcome-recent-missing-next-prompt-fresh.spec.tsx`](./welcome-page/welcome-recent-missing-next-prompt-fresh.spec.tsx)
- [`welcome-recent-missing-prompt-queue.spec.tsx`](./welcome-page/welcome-recent-missing-prompt-queue.spec.tsx)

## [Windows / Linux 用户视角对齐 VSCode](./win-linux-parity/README.md)

- [`platform-labels.spec.tsx`](./win-linux-parity/platform-labels.spec.tsx)
- [`terminal-clipboard.spec.tsx`](./win-linux-parity/terminal-clipboard.spec.tsx)
- [`terminal-right-click.spec.tsx`](./win-linux-parity/terminal-right-click.spec.tsx)
- [`title-bar-menu.spec.tsx`](./win-linux-parity/title-bar-menu.spec.tsx)

## [window-aware-agent-session](./window-aware-agent-session/README.md) `[integration]`

- [`cross-window-isolation.spec.ts`](./window-aware-agent-session/cross-window-isolation.spec.ts)
- [`mcp-tools-host-factory.spec.ts`](./window-aware-agent-session/mcp-tools-host-factory.spec.ts)

## [窗口底色跟随主题(主进程 BrowserWindow backgroundColor)](./window-background-theme/README.md)

- [`initial-theme.spec.ts`](./window-background-theme/initial-theme.spec.ts)
- [`window-background-theme.spec.tsx`](./window-background-theme/window-background-theme.spec.tsx)
- [`window-theme-persist.spec.ts`](./window-background-theme/window-theme-persist.spec.ts)

## [window-crash-recovery(主窗渲染进程崩溃 / 无响应的提示与恢复)](./window-crash-recovery/README.md)

- [`window-error-dialogs.spec.ts`](./window-crash-recovery/window-error-dialogs.spec.ts)

## [拖文件夹到窗口(`pickDroppedDirectory`)](./window-drop/README.md)

- [`explorer-vs-window-folder-drop.spec.tsx`](./window-drop/explorer-vs-window-folder-drop.spec.tsx)
- [`window-drop.spec.ts`](./window-drop/window-drop.spec.ts)

## [window-ipc-create](./window-ipc-create/README.md)

- [`window-count-cap.spec.ts`](./window-ipc-create/window-count-cap.spec.ts)
- [`window-create-handler.spec.ts`](./window-ipc-create/window-create-handler.spec.ts)

## [主进程开新窗口失败的用户提示](./window-open-failure/README.md)

- [`main-entry-wiring.spec.ts`](./window-open-failure/main-entry-wiring.spec.ts)

## [多窗口启动恢复(`pickWindowsToRestore`)](./window-restore/README.md)

- [`startup-restore-cancel-wiring.spec.ts`](./window-restore/startup-restore-cancel-wiring.spec.ts)
- [`window-restore.spec.ts`](./window-restore/window-restore.spec.ts)

## [窗口位置 / 尺寸 / 焦点的重启恢复](./window-state-restore/README.md)

- [`fullscreen-restore.spec.ts`](./window-state-restore/fullscreen-restore.spec.ts)
- [`multi-display-bounds.spec.ts`](./window-state-restore/multi-display-bounds.spec.ts)
- [`new-window-state.spec.ts`](./window-state-restore/new-window-state.spec.ts)
- [`popout-restore-focus.spec.ts`](./window-state-restore/popout-restore-focus.spec.ts)
- [`popout-restore-position.spec.ts`](./window-state-restore/popout-restore-position.spec.ts)
- [`popout-restore-settle.spec.ts`](./window-state-restore/popout-restore-settle.spec.ts)
- [`popout-window-mode.spec.ts`](./window-state-restore/popout-window-mode.spec.ts)
- [`restore-focus.spec.tsx`](./window-state-restore/restore-focus.spec.tsx)
- [`window-state-persist.spec.ts`](./window-state-restore/window-state-persist.spec.ts)
- [`window-state.spec.ts`](./window-state-restore/window-state.spec.ts)
- [`wiring.spec.ts`](./window-state-restore/wiring.spec.ts)

## [window-workspace-roots-map](./window-workspace-roots-map/README.md)

- [`cwd-fallback-error.spec.ts`](./window-workspace-roots-map/cwd-fallback-error.spec.ts)
- [`notify-root-validation.spec.ts`](./window-workspace-roots-map/notify-root-validation.spec.ts)
- [`renderer-fail-feedback.spec.ts`](./window-workspace-roots-map/renderer-fail-feedback.spec.ts)
- [`service.spec.ts`](./window-workspace-roots-map/service.spec.ts)
- [`workspace-store-empty-string.spec.ts`](./window-workspace-roots-map/workspace-store-empty-string.spec.ts)

## [窗口缩放级别:所有窗口统一、可设置、重启保持(VSCode window.zoomLevel)](./window-zoom/README.md)

- [`window-zoom-main.spec.ts`](./window-zoom/window-zoom-main.spec.ts)
- [`window-zoom-settings.spec.tsx`](./window-zoom/window-zoom-settings.spec.tsx)

## [工作台编辑器命令(⌘W / ⌘S / 下一个·上一个编辑器)](./workbench-editor-commands/README.md)

- [`close-active-rapid.spec.tsx`](./workbench-editor-commands/close-active-rapid.spec.tsx)
- [`editor-commands-registration.spec.ts`](./workbench-editor-commands/editor-commands-registration.spec.ts)
- [`editor-commands.spec.tsx`](./workbench-editor-commands/editor-commands.spec.tsx)
- [`hidden-group-prompt.spec.tsx`](./workbench-editor-commands/hidden-group-prompt.spec.tsx)
- [`popout-close-target.spec.tsx`](./workbench-editor-commands/popout-close-target.spec.tsx)
- [`popout-editor-group-target.spec.tsx`](./workbench-editor-commands/popout-editor-group-target.spec.tsx)
- [`popout-hotkeys.spec.tsx`](./workbench-editor-commands/popout-hotkeys.spec.tsx)
- [`save-hotkey-label.spec.tsx`](./workbench-editor-commands/save-hotkey-label.spec.tsx)
- [`window-close-ipc.spec.ts`](./workbench-editor-commands/window-close-ipc.spec.ts)

## [查看 › 外观:状态栏 / 活动栏 / 标签栏显隐、最大化编辑器组、切换全屏](./workbench-layout-visibility/README.md)

- [`layout-menu.spec.ts`](./workbench-layout-visibility/layout-menu.spec.ts)
- [`layout-visibility.spec.tsx`](./workbench-layout-visibility/layout-visibility.spec.tsx)

## [workbench-missing-commands](./workbench-missing-commands/README.md)

- [`additional-default-keys.spec.ts`](./workbench-missing-commands/additional-default-keys.spec.ts)
- [`open-recent.spec.tsx`](./workbench-missing-commands/open-recent.spec.tsx)
- [`save-all.spec.ts`](./workbench-missing-commands/save-all.spec.ts)
- [`toggle-word-wrap.spec.tsx`](./workbench-missing-commands/toggle-word-wrap.spec.tsx)

## [已有命令补上 VSCode 默认键(⌘J / ⇧⌘D / ⇧⌘U / ⇧⌘V)](./workbench-vscode-default-keys/README.md)

- [`default-keys.spec.ts`](./workbench-vscode-default-keys/default-keys.spec.ts)
- [`toggle-preview-origin.spec.tsx`](./workbench-vscode-default-keys/toggle-preview-origin.spec.tsx)

## [workspace-root-selection-guard](./workspace-root-selection-guard/)

- [`shared-guard.spec.ts`](./workspace-root-selection-guard/shared-guard.spec.ts)

## [workspace-scan-unreadable(工作区里有读不了的目录:搜索 / ⌘P 跳过并提示)](./workspace-scan-unreadable/README.md)

- [`quick-open-skip-hint.spec.tsx`](./workspace-scan-unreadable/quick-open-skip-hint.spec.tsx)
- [`scan-unreadable.spec.ts`](./workspace-scan-unreadable/scan-unreadable.spec.ts)
- [`search-skip-hint.spec.tsx`](./workspace-scan-unreadable/search-skip-hint.spec.tsx)

## [workspace-search — 工作区文本搜索视图(在文件中查找 ⇧⌘F)](./workspace-search/README.md)

- [`glob-repeated-globstar.spec.ts`](./workspace-search/glob-repeated-globstar.spec.ts)
- [`linux-unicode-normalization-distinct-results.spec.ts`](./workspace-search/linux-unicode-normalization-distinct-results.spec.ts)
- [`linux-unicode-normalization-include-exclude.spec.ts`](./workspace-search/linux-unicode-normalization-include-exclude.spec.ts)
- [`same-or-inside-any-of-matches-pairwise.spec.ts`](./workspace-search/same-or-inside-any-of-matches-pairwise.spec.ts)
- [`search-bom-encoding.spec.ts`](./workspace-search/search-bom-encoding.spec.ts)
- [`search-command.spec.ts`](./workspace-search/search-command.spec.ts)
- [`search-engine.spec.ts`](./workspace-search/search-engine.spec.ts)
- [`search-file-batch-after-edit.spec.ts`](./workspace-search/search-file-batch-after-edit.spec.ts)
- [`search-file-batch-after-reload.spec.ts`](./workspace-search/search-file-batch-after-reload.spec.ts)
- [`search-history-actions.spec.tsx`](./workspace-search/search-history-actions.spec.tsx)
- [`search-input-restart.spec.ts`](./workspace-search/search-input-restart.spec.ts)
- [`search-ipc.spec.ts`](./workspace-search/search-ipc.spec.ts)
- [`search-live-update-during-batches.spec.ts`](./workspace-search/search-live-update-during-batches.spec.ts)
- [`search-live-update-other-result-file-changes.spec.ts`](./workspace-search/search-live-update-other-result-file-changes.spec.ts)
- [`search-live-update-other-tab-changes.spec.ts`](./workspace-search/search-live-update-other-tab-changes.spec.ts)
- [`search-live-update.spec.ts`](./workspace-search/search-live-update.spec.ts)
- [`search-no-folder.spec.tsx`](./workspace-search/search-no-folder.spec.tsx)
- [`search-open-editors.spec.tsx`](./workspace-search/search-open-editors.spec.tsx)
- [`search-panel-placement.spec.tsx`](./workspace-search/search-panel-placement.spec.tsx)
- [`search-path-gone.spec.ts`](./workspace-search/search-path-gone.spec.ts)
- [`search-preview.spec.ts`](./workspace-search/search-preview.spec.ts)
- [`search-progress-cancel.spec.tsx`](./workspace-search/search-progress-cancel.spec.tsx)
- [`search-query.spec.ts`](./workspace-search/search-query.spec.ts)
- [`search-regex-lines.spec.ts`](./workspace-search/search-regex-lines.spec.ts)
- [`search-results-many-deleted-paths-stay-fast.spec.ts`](./workspace-search/search-results-many-deleted-paths-stay-fast.spec.ts)
- [`search-results-many-moved-paths-stay-fast.spec.ts`](./workspace-search/search-results-many-moved-paths-stay-fast.spec.ts)
- [`search-tree-reveal.spec.tsx`](./workspace-search/search-tree-reveal.spec.tsx)
- [`search-view.spec.tsx`](./workspace-search/search-view.spec.tsx)

## [workspace-snapshot(按文件夹的会话快照)](./workspace-snapshot/README.md)

- [`flush-during-switch-restore-keeps-retained-tab.spec.ts`](./workspace-snapshot/flush-during-switch-restore-keeps-retained-tab.spec.ts)
- [`held-late-round.spec.ts`](./workspace-snapshot/held-late-round.spec.ts)
- [`in-window-switch.spec.ts`](./workspace-snapshot/in-window-switch.spec.ts)
- [`snapshot-active-group-dropped-follows-group-mru.spec.ts`](./workspace-snapshot/snapshot-active-group-dropped-follows-group-mru.spec.ts)
- [`snapshot-lifecycle.spec.ts`](./workspace-snapshot/snapshot-lifecycle.spec.ts)
- [`snapshot-store.spec.ts`](./workspace-snapshot/snapshot-store.spec.ts)
- [`startup-restore-switch.spec.ts`](./workspace-snapshot/startup-restore-switch.spec.ts)
- [`startup-switch-back-other-folder-restored.spec.ts`](./workspace-snapshot/startup-switch-back-other-folder-restored.spec.ts)
- [`startup-switch-back-unrestored.spec.ts`](./workspace-snapshot/startup-switch-back-unrestored.spec.ts)
- [`startup-switch-back.spec.ts`](./workspace-snapshot/startup-switch-back.spec.ts)
- [`startup-switch-keeps-user-opened-tab.spec.ts`](./workspace-snapshot/startup-switch-keeps-user-opened-tab.spec.ts)
- [`switch-back-root-unavailable.spec.ts`](./workspace-snapshot/switch-back-root-unavailable.spec.ts)
- [`switch-reply-failed-keeps-snapshot.spec.ts`](./workspace-snapshot/switch-reply-failed-keeps-snapshot.spec.ts)

## [workspace-trust(工作区信任 / 受限模式,最小版)](./workspace-trust/README.md)

- [`git-gate.spec.ts`](./workspace-trust/git-gate.spec.ts)
- [`plugin-shell-gate-reload.spec.ts`](./workspace-trust/plugin-shell-gate-reload.spec.ts)
- [`plugin-shell-gate.spec.ts`](./workspace-trust/plugin-shell-gate.spec.ts)
- [`restricted-mode-ui.spec.tsx`](./workspace-trust/restricted-mode-ui.spec.tsx)
- [`workspace-trust-ipc.spec.ts`](./workspace-trust/workspace-trust-ipc.spec.ts)
- [`workspace-trust-service.spec.ts`](./workspace-trust/workspace-trust-service.spec.ts)

## [workspace-window-dedupe(同一文件夹只在一个窗口打开)](./workspace-window-dedupe/README.md)

- [`find-window-with-workspace.spec.ts`](./workspace-window-dedupe/find-window-with-workspace.spec.ts)
- [`focus-workspace-window-ipc.spec.ts`](./workspace-window-dedupe/focus-workspace-window-ipc.spec.ts)
- [`renderer-entries.spec.ts`](./workspace-window-dedupe/renderer-entries.spec.ts)
- [`wiring.spec.ts`](./workspace-window-dedupe/wiring.spec.ts)

## [wrap-panel-close(dock 关闭动画拦截)](./wrap-panel-close/README.md)

- [`wrap-panel-close.spec.ts`](./wrap-panel-close/wrap-panel-close.spec.ts)

## [wrap-panel-close-remove-feedback](./wrap-panel-close-remove-feedback/)

- [`remove-feedback.spec.ts`](./wrap-panel-close-remove-feedback/remove-feedback.spec.ts)

## [zod-jitless](./zod-jitless/README.md)

- [`zod-jitless.spec.ts`](./zod-jitless/zod-jitless.spec.ts)
