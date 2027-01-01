# Third-party notices

Continuo is MIT-licensed (see [LICENSE](LICENSE)). npm packages bundled into the app have their license texts collected at build time into `third-party-licenses.txt` next to each bundle (`out/main`, `out/preload`, `out/renderer`, shipped inside `app.asar`); the few packages the main process loads unbundled keep theirs inside `node_modules`. The components below are copied into this repository or bundled into the packaged app outside of npm, so their notices are collected here.

## Aceternity UI · MIT License

Source copied and adapted (not installed from npm):

- **Spotlight** — `src/shell/decor/Spotlight.tsx`
  - Source: <https://ui.aceternity.com/components/spotlight>
  - Author: Manu Arora
  - Changes: `cn(@/lib/utils)` replaced with `clsx`; keyframes moved to `src/styles/decor.css`; switched to a named export.

- **Background Beams** — `src/shell/decor/BackgroundBeams.tsx`
  - Source: <https://ui.aceternity.com/components/background-beams>
  - Author: Manu Arora
  - Changes: `cn(@/lib/utils)` replaced with `clsx`; removed the unused static outline layer; `useMemo` pins the random transitions to cut re-renders; removed `"use client"`; the gradients stay static under reduced motion.

## MesloLGS Nerd Font Mono

- File: `src/assets/fonts/MesloLGSNerdFontMono-Regular.woff2` (terminal font, bundled into the app), from [Nerd Fonts](https://github.com/ryanoasis/nerd-fonts) `patched-fonts/Meslo/S`.
- Meslo LG: Copyright 2009, 2010, 2013 André Berg — Apache License 2.0. Full text: [`licenses/MesloLGS-NF-LICENSE.txt`](licenses/MesloLGS-NF-LICENSE.txt).
- Nerd Fonts patching: Copyright (c) 2014 Ryan L McIntyre — MIT (patcher) / SIL OFL 1.1 (patched fonts). Full text: [`licenses/nerd-fonts-LICENSE.md`](licenses/nerd-fonts-LICENSE.md).
- Icon glyphs added by Nerd Fonts keep their own licenses:

| Icon set | Upstream | License |
|---|---|---|
| Codicons | <https://github.com/microsoft/vscode-codicons> | CC BY 4.0 |
| Devicons | <https://github.com/devicons/devicon> | MIT |
| extraglyphs | <https://github.com/source-foundry/Hack> | MIT |
| Font Awesome | <https://github.com/FortAwesome/Font-Awesome> | CC BY 4.0 |
| Font Awesome Extension | <https://github.com/AndreLZGava/font-awesome-extension> | MIT |
| Font Logos | <https://github.com/lukas-w/font-logos> | Unlicense |
| Material Design Icons | <https://github.com/Templarian/MaterialDesign-Font> | Apache 2.0 |
| Octicons | <https://github.com/primer/octicons> | MIT |
| Seti UI | <https://github.com/jesseweed/seti-ui> | MIT |
| Pomicons | <https://github.com/gabrielelana/pomicons> | SIL OFL 1.1 |
| Powerline Extra Symbols | <https://github.com/ryanoasis/powerline-extra-symbols> | MIT |
| Powerline Symbols | <https://github.com/powerline/powerline> | MIT |
| Power Symbols IEC | <https://github.com/jloughry/Unicode> | MIT |
| Weather Icons | <https://github.com/erikflowers/weather-icons> | SIL OFL 1.1 |

## Visual Studio Code (microsoft/vscode) · MIT License

Code and data ported or copied from <https://github.com/microsoft/vscode> (© Microsoft Corporation). Code that only follows VS Code's behavior or design is not listed. Full license text: [MIT License text (Visual Studio Code)](#mit-license-text-visual-studio-code).

- `src/panels/Editor/unicode-ambiguous-data.ts` — confusable-character data from `src/vs/base/common/strings.ts` (`AmbiguousCharacters.ambiguousCharacterData`); all language sets except the `qps-ploc` pseudo-locale.
- `src/lib/ConfirmDialog.tsx` — the dialog keyboard handling (macOS Cmd+D triggers the index-1 "Don't Save" button; Left / Right arrows cycle focus when the target is not editable) ported from `Dialog.show` in `src/vs/base/browser/ui/dialog/dialog.ts`.
- `src/lib/fuzzy-scorer.ts` — ported from `src/vs/base/common/fuzzyScorer.ts`, with `matchesPrefix` (`filters.ts`) and `compareAnything` / `compareByPrefix` (`comparers.ts`).
- `src/plugins/picker/use-picker-list.ts` — the quick-navigate accept-on-modifier-release check (`releasedQuickNavigateKey`) ported from `QuickPick.registerQuickNavigation` in `src/vs/platform/quickinput/browser/quickInput.ts`.
- `src/plugins/command-palette/word-filter.ts` — `matchesWords` (with `canMatchWords` / `nextWord` / `isWordSeparator` / `charactersMatch`) and `matchesBaseContiguousSubString` ported from `src/vs/base/common/filters.ts`, combined as `WORD_FILTER` in `src/vs/platform/quickinput/browser/commandsQuickAccess.ts`.
- `src/plugins/command-palette/format-hotkey.ts` — `hotkeyUserSettingsLabel` (the keybindings.json `key` written by Copy in Settings › Keyboard Shortcuts: modifiers in Ctrl / Shift / Alt / Meta order, Meta written `cmd` on macOS, `win` on Windows and `meta` on Linux) ported from `UserSettingsLabelProvider` and `_simpleAsString` in `src/vs/base/common/keybindingLabels.ts`.
- `electron/main/lib/atomic-write.ts` — `renameReplacing` (the Windows rename retry on EPERM / EACCES / EBUSY) ported from `rename` / `renameWithRetry` (`src/vs/base/node/pfs.ts`).
- `electron/shared/compare-file-names.ts` — `compareFileExtensions` ported from `compareFileExtensionsDefault` / `extractExtension` / `compareAndDisambiguateByLength` (`src/vs/base/common/comparers.ts`); `compareSearchPaths` (search result file ordering, shared by Find in Files and the Search Editor) ported from `comparePaths` / `comparePathComponents` in the same file.
- `src/panels/Explorer/explorer-sort.ts` — Explorer sort orders (`explorer.sortOrder`) ported from `FileSorter.compare` (`src/vs/workbench/contrib/files/browser/views/explorerViewer.ts`).
- `src/panels/Explorer/increment-file-name.ts` — `incrementFileName` (the default `'simple'` branch of `explorer.incrementalNaming`) ported from `src/vs/workbench/contrib/files/browser/fileActions.ts`.
- `src/panels/Explorer/tree-config.ts` — the drag preview label `applyDragImage` ported from `src/vs/base/browser/ui/dnd/dnd.ts` (with `getDragLabel` from `explorerViewer.ts` and the `.monaco-drag-image` style from `dnd.css`).
- `src/panels/Explorer/tree-keyboard.ts` — `selectAllTargets` ported from the tree branch of `list.selectAll` (`src/vs/workbench/browser/actions/listCommands.ts`); `expandMultiSelection` ported from the tree branch of `expandMultiSelection` (same file, including microsoft/vscode#352020); `repairSelectionAnchor` ported from the anchor fallback in `MouseController.changeSelection` (`src/vs/base/browser/ui/list/listWidget.ts`); `rangeSelectionOnClick` ported from the range branch of the same `changeSelection` with `getContiguousRangeContaining` / `disjunction` / `relativeComplement`; `findTypeAheadIndex` ported from `TypeNavigationController.onInput` (same file); `isRowFullyVisible` ported from `List.getRelativeTop` (same file), used for the centered reveal of `selectResource` (`src/vs/workbench/contrib/files/browser/views/explorerView.ts`).
- `src/lib/reveal-in-scroll-parent.ts` — the minimal reveal ported from `List.reveal` without `relativeTop` (`src/vs/base/browser/ui/list/listWidget.ts`), used after keyboard focus moves in the debug variable tree.
- `src/panels/Editor/indentation-guesser.ts` — ported from `src/vs/editor/common/model/indentationGuesser.ts`.
- `electron/shared/workspace-search.ts` — `lcut` ported from `src/vs/base/common/strings.ts`; the include / exclude search-path rules in `compileGlobList` (absolute and `./` / `../` paths, `.ext` shorthand) ported from `QueryBuilder.parseSearchPaths` (`src/vs/workbench/services/search/common/queryBuilder.ts`).
- `src/panels/SearchEditor/search-editor-serialization.ts` — the Search Editor `.code-search` format ported from `src/vs/workbench/contrib/searchEditor/browser/searchEditorSerialization.ts` (`serializeSearchConfiguration`, `extractSearchQueryFromLines`, `defaultSearchConfig`, `parseSerializedSearchEditor`, `matchesToSearchResultFormat`, `serializeSearchResultForEditor`), `RESULT_LINE_REGEX` / `FILE_LINE_REGEX` / `findNextRange` / `findPrevRange` from `searchEditor.ts`, tab title / suggested file name from `getName` / `suggestFileName` (`searchEditorInput.ts`), result → file location (`parseSearchResults` / `provideDefinition`, `ELISION_REGEX`) from `extensions/search-result/src/extension.ts` (file ordering uses `compareSearchPaths`, see `compare-file-names.ts`).
- `electron/shared/search-editor-lines.ts` — `elideSearchLine` (single-line match preview with `⟪ N characters skipped ⟫`) ported from `TextSearchMatch` in `src/vs/workbench/services/search/common/search.ts`.
- `src/__tests__/search-editor/fixtures/vscode-ts36031.code-search` — sample Search Editor file copied from `.vscode/searches/ts36031.code-search`.
- `src/panels/Editor/find-preserve-case.ts` — `buildReplaceStringWithCasePreserved` (find / replace "Preserve Case") ported from `src/vs/base/common/search.ts`, with `containsUppercaseCharacter` from `src/vs/base/common/strings.ts`.
- `src/panels/Editor/codemirror-find.ts` — `matchFind` (Find Next / Previous with the find widget closed: start without moving focus, seed the word at the cursor when the search string is empty, then move) ported from `matchFindAction` / `CommonFindController._start` (`src/vs/editor/contrib/find/browser/findController.ts`); find-on-type start position ported from `FindDecorations.startPosition` and `FindModelBoundToEditorModel.research(moveCursor)` (`src/vs/editor/contrib/find/browser/findDecorations.ts`, `findModel.ts`); the start position after a replace ported from `FindModelBoundToEditorModel.replace()` (`setStartPosition`) and `_executeEditorCommand` (`_ignoreModelContentChanged`) in `findModel.ts`; `restoreGroupFind` (re-reveal the find widget without moving focus and re-read the shared options when an editor group switches files) ported from `CommonFindController`'s `onDidChangeModel` handler in `findController.ts`; the find / replace input and option Tab order (`focusByTab`) ported from the Tab / Shift+Tab handling in `FindWidget` (`src/vs/editor/contrib/find/browser/findWidget.ts`); the Replace focus rule in `openReplacePanel` (focus the replace input only when the find input is focused or a non-empty single-line selection is seeded) ported from `StartFindReplaceAction`, and Cmd+Enter in the replace input = Replace All on macOS ported from the `ReplaceAllAction` keybinding, both in `findController.ts`; the `$0` and `\r` handling of regexp replace strings ported from `parseReplaceString` (`src/vs/editor/contrib/find/browser/replacePattern.ts`).
- `src/panels/Editor/regex-multiline.ts` — `isMultilineRegexSource` (whether a regexp find matches across lines) ported from `src/vs/editor/common/model/textModelSearch.ts`.
- `src/panels/Editor/literal-search.ts` — `escapeRegExpCharacters` ported from `src/vs/base/common/strings.ts`; non-regex find matching follows `SearchParams.parseSearchRequest` (`src/vs/editor/common/model/textModelSearch.ts`: `createRegExp(…, { unicode: true })`; `indexOf` when `canUseSimpleSearch`, as in `TextModelSearch._findMatchesInLine`; a regexp that fails to build makes the query invalid); the whole-word test (`wordBoundaryTest`) ported from `leftIsWordBounday` / `rightIsWordBounday` in `textModelSearch.ts`.
- `electron/main/menu-mnemonic.ts` — `mnemonicMenuLabel` and `unmnemonicLabel` ported from `src/vs/base/common/labels.ts`.
- `electron/main/lib/message-box-order.ts` — `massageMessageBoxOptions` (native message box button order per platform, with the index map back to the caller's order) ported from `src/vs/platform/dialogs/electron-main/dialogMainUtils.ts`.
- `src/panels/Editor/tab-label-description.ts` — `shorten` (descriptions that tell same-name editor tabs apart) ported from `src/vs/base/common/labels.ts`; its tests include a subset of `src/vs/base/test/common/labels.test.ts`.
- `src/panels/Editor/editor-focus-registry.ts` — `shouldRestoreFocus` (whether an opened editor still takes focus after the user moved it elsewhere) ported from `EditorPanes.shouldRestoreFocus` (`src/vs/workbench/browser/parts/editor/editorPanes.ts`; the active element is captured before the open awaits, as in `EditorPanes.doOpenEditor`), with `isEditableElement` from `src/vs/base/browser/dom.ts`.
- `electron/main/ipc/window.ipc.ts` — `window:focus` with `mode: 'force'` (bring the app to the front even when another application is active) and the default mode (restore a minimized window before focusing it) ported from `CodeWindow.focus({ mode: FocusMode.Force | FocusMode.Transfer })` / `doFocusWindow` (`src/vs/platform/windows/electron-main/windowImpl.ts`).
- `electron/main/lib/window-state.ts` — `restoredWindowPlacement` (which saved geometry a new main window uses: its own saved state, else — when no main window is open — the last closed window's state; previous-session fullscreen only after an intentional relaunch) ported from `WindowsStateHandler.getNewWindowState` / `doGetNewWindowState` (`src/vs/platform/windows/electron-main/windowsStateHandler.ts`).
- `electron/main/lib/window-state.ts` — `fullScreenSeqsToDemote` (on quit, keep at most one native fullscreen window per display, the last active window first; workaround for electron/electron#34367) ported from `WindowsStateHandler.saveWindowsState` (`src/vs/platform/windows/electron-main/windowsStateHandler.ts`).
- `electron/main/ipc/fs/move-copy.ts` — `copyTree` symlink handling (copy links as-is; relocate absolute targets inside the copied folder) ported from `copy` / `doCopySymlink` (`src/vs/base/node/pfs.ts`).
- `electron/main/services/dap-client.ts` — `dapErrorResponseMessage` (DAP error response text) ported from `RawDebugSession.handleErrorResponse` (`src/vs/workbench/contrib/debug/browser/rawDebugSession.ts`) and `formatPII` (`src/vs/workbench/contrib/debug/common/debugUtils.ts`).
- `src/stores/debug.store.ts` — `appendOutputLines` (debug console: concatenate output onto the previous incomplete line of the same category) ported from `ReplModel.appendOutputToRepl` (`src/vs/workbench/contrib/debug/common/replModel.ts`).
- `src/panels/Debug/DebugPanel.tsx` — `compareBreakpoints` (Breakpoints list order: file basename, line, column) ported from `DebugModel.sortAndDeDup` (`src/vs/workbench/contrib/debug/common/debugModel.ts`).
- `electron/shared/i18n-locales/en.ts` (and `zh.ts` / `ko.ts`) — `panels.debug.debugging_started` / `panels.debug.debugging_stopped` (screen reader status when a debug session starts / ends) from `debuggingStarted` / `debuggingStopped` in `src/vs/workbench/contrib/debug/browser/debugSession.ts`, and `panels.debug.breakpoint.added` / `panels.debug.breakpoint.removed` (announced when the editor gutter toggles a breakpoint) from `breakpointAdded` / `breakpointRemoved` in `src/vs/workbench/contrib/debug/browser/debugService.ts`; zh / ko from the VS Code language packs (<https://github.com/microsoft/vscode-loc>, MIT, © Microsoft Corporation).
- `src/plugins/quick-open/goto-line.ts` — `FILE_LINE_PATTERN` copied from `LINE_COLON_PATTERN` (`extractRangeFromFilter`, `src/vs/workbench/contrib/search/common/search.ts`).
- `src/plugins/quick-open/use-goto-symbol.ts` — `filterGotoSymbols` (a multi-word `@` query that does not match a symbol as a whole matches its first word against the symbol and the remaining words against the container name, boosting the symbol score by the container score) ported from `doGetSymbolPicks` in `src/vs/editor/contrib/quickAccess/browser/gotoSymbolQuickAccess.ts`.
- `electron/shared/host-color-scheme.ts` — `hostColorSchemeFromNativeTheme` ported from `getColorScheme` in `src/vs/platform/theme/electron-main/themeMainServiceImpl.ts`.
- `electron/shared/text-encoding.ts` — encoding ids, labels and order from `SUPPORTED_ENCODINGS` (`src/vs/workbench/services/textfile/common/encoding.ts`); subset.
- `src/panels/Terminal/useTerminal.ts` — high-contrast terminal palettes from the `hcDark` / `hcLight` defaults in `src/vs/workbench/contrib/terminal/common/terminalColorRegistry.ts`.
- `src/styles/theme.css` — high-contrast (`.hc-black` / `.hc-light`) values of Continuo's own slots: syntax colors from `extensions/theme-defaults/themes/hc_black.json` / `hc_light.json`, and the `hcDark` / `hcLight` defaults of `contrastBorder` / `contrastActiveBorder`, debug breakpoint / stack-frame colors, `list.highlightForeground`, `textLink.foreground` and `gitDecoration.*` (some lightened / darkened for contrast); bracket pair colors (`--md-bracket-*`, all four themes) from the `editorBracketHighlight.foreground1..3` / `unexpectedBracket.foreground` defaults in `src/vs/editor/common/core/editorColorRegistry.ts` (some lightened / darkened for contrast), and the color-decorator border (`--md-color-decorator-border`) from `.colorpicker-color-decoration` in `src/vs/editor/contrib/colorPicker/browser/colorPicker.css`; the high-contrast dock drop-target background (`--md-drop-background`) from the `hcDark` / `hcLight` defaults of `editorGroup.dropBackground` in `src/vs/workbench/common/theme.ts`.
- `src/styles/design-tokens.css` — the `.hc-black` / `.hc-light` palettes from the `hcDark` / `hcLight` defaults in `src/vs/platform/theme/common/colors/*.ts` (color registry; some lightened / darkened for contrast).
- `src/panels/Editor/visible-columns.ts` — visible columns (tab stops, full-width characters and emoji counted as 2 columns, stepping by grapheme cluster) ported from `CursorColumns` (`src/vs/editor/common/core/cursorColumns.ts`), with `isFullWidthCharacter` / `isEmojiImprecise` from `src/vs/base/common/strings.ts`.
- `src/panels/Editor/copy-html.ts` — copy-with-syntax-highlighting HTML: `tokenizeLineToHTML` ported from `src/vs/editor/common/languages/textToHtmlTokenizer.ts`, outer wrapper from `getRichTextToCopy` (`src/vs/editor/common/viewModel/viewModelImpl.ts`), `isFullWidthCharacter` from `src/vs/base/common/strings.ts`.
- `src/panels/Editor/editor-font-zoom.ts` — editor font zoom level (clamp to [-5, 20], ±1 steps, reset to 0) ported from `EditorZoom` (`src/vs/editor/common/config/editorZoom.ts`) and the `fontZoom` actions (`src/vs/editor/contrib/fontZoom/browser/fontZoom.ts`); the `1 + level × 0.1` font-size / line-height multiplier from `src/vs/editor/common/config/fontInfo.ts`.
- `src/panels/Terminal/terminal-file-links.ts` — terminal link line / column suffixes (`generateLinkSuffixRegex`, `lineAndColumnRegexClauses`), the path-before-suffix rule (`linkWithSuffixPathCharacters`) and `detectLinksViaSuffix` (quote prefix, opening-bracket candidates), the excluded path characters (`ExcludedPathCharactersClause`) and the git diff file prefix stripping of `detectPathsNoSuffix` (`diffFilePrefix`, `gitDiffLineRegex`) ported from `src/vs/workbench/contrib/terminalContrib/links/browser/terminalLinkParsing.ts`; the suffix test table in `src/__tests__/terminal-file-links/parse.spec.ts` from `src/vs/workbench/contrib/terminalContrib/links/test/browser/terminalLinkParsing.test.ts`.
- `electron/main/services/terminal-child-processes.ts` — whether a terminal's shell has child processes (`countedChildProcess`: direct children only, a single child named in the ignore list does not count) ported from `ChildProcessMonitor._processContainsChildren` (`src/vs/platform/terminal/node/childProcessMonitor.ts`), with the `terminal.integrated.ignoreProcessNames` defaults from `src/vs/platform/terminal/common/terminalPlatformConfiguration.ts`; the child's name taken from the first argument of the full command line (`firstArg`, quoted or up to the first space, same method), read from `ps ... command=` as in `listProcesses` (`src/vs/base/node/ps.ts`) on non-macOS platforms.
- `src/panels/Terminal/useTerminal.ts` — the `terminal.integrated.wordSeparators` default (`wordSeparator`) from `src/vs/workbench/contrib/terminal/common/terminalConfiguration.ts`.
- `src/shell/menu-commands.ts` — undo / redo routing by focus (`undoRedoRoute`: native text input → native undo, focused editor → the editor's own undo stack, otherwise focus the active text editor and undo there) ported from `EditorOrNativeTextInputCommand` (`src/vs/editor/browser/coreCommands.ts`), with the explorer implementation that only handles undo / redo when the explorer has focus and can undo (`UndoCommand.addImplementation(110, 'explorer')` in `src/vs/workbench/contrib/files/browser/files.contribution.ts`).
- `src/shell/dock/run-in-terminal.ts` — `prepareTerminalSendText` (bracketed paste wrapping, newline → carriage return, trailing execute) ported from `TerminalInstance.sendText` (`src/vs/workbench/contrib/terminal/browser/terminalInstance.ts`).
- `electron/shared/i18n-locales/en.ts` (and `zh.ts` / `ko.ts`) — `errors.terminal.shell_not_found` / `errors.terminal.shell_not_a_file` (missing / non-file shell executable) from `launchFail.executableDoesNotExist` / `launchFail.executableIsNotFileOrSymlink` in `src/vs/platform/terminal/node/terminalProcess.ts` (`_validateExecutable`, whose check is ported into `@continuo-terminal/server-node`); zh / ko from the VS Code language packs (<https://github.com/microsoft/vscode-loc>, MIT, © Microsoft Corporation).
- `electron/shared/i18n-locales/en.ts` (and `zh.ts` / `ko.ts`) — `panels.search.match_aria` (Find in Files match row accessible name, also announced by F4 / Shift+F4) from `searchResultAria` in `SearchAccessibilityProvider.getAriaLabel` (`src/vs/workbench/contrib/search/browser/searchResultsView.ts`); zh / ko from the VS Code language packs (<https://github.com/microsoft/vscode-loc>, MIT, © Microsoft Corporation).
- `electron/shared/i18n-locales/en.ts` (and `zh.ts` / `ko.ts`) — `find.history_cleared_input` (announced when Down past the newest history entry clears a find / search input) from `clearedInput` in `src/vs/base/browser/ui/inputbox/inputBox.ts` (`HistoryInputBox.showNextValue`); ko from the VS Code language pack (<https://github.com/microsoft/vscode-loc>, MIT, © Microsoft Corporation), zh reworded.
- `src/notifications/ToastViewport.tsx` — `fitToasts` / `layoutToastViewport` (hide toasts that do not fit a short window: full height for one toast, 0.618 × for several) ported from `layoutContainer` / `computeMaxDimensions` in `src/vs/workbench/browser/parts/notifications/notificationsToasts.ts`.
- `src/notifications/NotificationsProvider.tsx` — not dismissing a toast while no app window has focus and restarting its full timeout on focus, ported from `purgeNotification` (`hideAfterTimeout`) in `src/vs/workbench/browser/parts/notifications/notificationsToasts.ts`; only errors with actions stay sticky (`isSticky`), ported from `NotificationViewItem.sticky` in `src/vs/workbench/common/notifications.ts`.
- `src/panels/Terminal/terminal-hotkeys.ts` — the default send-sequence key bindings (`SEND_SEQUENCE_BINDINGS`, used by `terminalSendSequenceForKey`) ported from the `registerSendSequenceKeybinding` calls in `src/vs/workbench/contrib/terminalContrib/sendSequence/browser/terminal.sendSequence.contribution.ts` (shell-type, win32-input-mode and accessibility-mode bindings and Ctrl+Alt+G omitted).
- `src/plugins/settings/installed-plugin-order.ts` — installed-plugin list order (running first, then display name; newly added items inserted after their predecessor without re-sorting the shown list) ported from `filterInstalledExtensions` (default sort) and `mergeAddedExtensions` in `src/vs/workbench/contrib/extensions/browser/extensionsViews.ts`.
- `src/lib/mouse-wheel-zoom.ts` — `hasMouseWheelZoomModifiers` ported from `_hasMouseWheelZoomModifiers` in `src/vs/workbench/contrib/terminalContrib/zoom/browser/terminal.zoom.contribution.ts`.
- `src/panels/Editor/codemirror-cursor.ts` — cursor widths per `editor.cursorStyle` / `editor.cursorWidth` from `src/vs/editor/browser/viewParts/viewCursors/viewCursor.ts`; `smooth` / `phase` / `expand` keyframes from `viewCursors.css` in the same folder (re-timed to one full cycle).
- `src/panels/Editor/reveal-near-top.ts` — the `NearTopIfOutsideViewport` scroll target (no scroll when the box is inside the viewport; otherwise a gap of max(5 lines, 20% of the viewport) above it without pushing its end out; top-aligned when taller than the viewport) ported from `_computeScrollTopToRevealRange` (`src/vs/editor/browser/viewParts/viewLines/viewLines.ts`).
- `src/panels/Editor/recently-closed-editors.ts` — recently closed editor batches (editors closed within the same synchronous turn share a batch id reset on the next microtask; the trailing batch is taken together) ported from `currentRecentlyClosedEditorsBatchId` / `takeLastClosedEditorsBatch` (`src/vs/workbench/services/history/browser/historyService.ts`).
- `src/panels/Editor/codemirror-stable-viewport.ts` — keeping the top visible line across wrapping / font changes ported from `_captureStableViewport` / `StableViewport.recoverViewportStart` (`src/vs/editor/common/viewModel/viewModelImpl.ts`).
- `src/panels/Editor/code-editor-theme.ts` — fold-control visibility (`opacity` 0 with a 0.5s transition, shown while the margin is hovered or the region is collapsed) from `src/vs/editor/contrib/folding/browser/folding.css`.
- `src/shell/screencast/screencast-store.ts` — screencast-mode keyboard overlay state (when to clear, the 20-key limit) ported from `ToggleScreencastModeAction` in `src/vs/workbench/browser/actions/developerActions.ts`.
- `src/shell/screencast/screencast-keys.ts` — which keys / command titles the screencast-mode overlay shows, ported from the `onKeyDown` handler of the same action.
- `src/shell/screencast/screencast.css` — `.screencast-keyboard` / `.screencast-mouse` styles ported from `src/vs/workbench/browser/actions/media/actions.css` (colors replaced by theme tokens).
- `src/panels/Editor/vscode-language-config.ts` — language file associations (`extensions` / `filenames` / `filenamePatterns` / `firstLine`) from `extensions/*/package.json`, and `comments` / `brackets` / `folding` / `autoClosingPairs` / `surroundingPairs` / `autoCloseBefore` / `indentationRules` data from `extensions/*/language-configuration.json` (subset); the default `autoCloseBefore` from `CharacterPairSupport` (`src/vs/editor/common/languages/supports/characterPair.ts`); the path / first-line matching order ported from `getAssociationByPath` / `getAssociationByFirstline` (`src/vs/editor/common/services/languagesAssociations.ts`).
- `src/panels/Editor/codemirror-shift-command.ts` — indent / outdent lines (tab-stop alignment, skipping empty lines in multi-line selections, cursor / selection-start placement) ported from `ShiftCommand` (`src/vs/editor/common/commands/shiftCommand.ts`), with `nextRenderTabStop` / `prevRenderTabStop` from `src/vs/editor/common/core/cursorColumns.ts`.
- `src/panels/Editor/codemirror-text-commands.ts` — add cursor above / below (`addCursorUp` / `addCursorDown` in `src/vs/editor/common/cursor/cursorMoveCommands.ts`, `translateUp` / `translateDown` / `vertical` in `src/vs/editor/common/cursor/cursorMoveOperations.ts`), with `visibleColumnFromColumn` / `columnFromVisibleColumn` from `src/vs/editor/common/core/cursorColumns.ts` and `isEmojiImprecise` from `src/vs/base/common/strings.ts`; revealing folds that hide any selection start, then revealing the primary cursor in the center if it is outside the viewport (`FoldingController.revealCursor` / `reveal` in `src/vs/editor/contrib/folding/browser/folding.ts`); insert line below (`lineInsertAfter` in `src/vs/editor/common/cursor/cursorTypeEditOperations.ts`); delete lines (`DeleteLinesAction` in `src/vs/editor/contrib/linesOperations/browser/linesOperations.ts`); go to bracket (`jumpToBracket` in `src/vs/editor/contrib/bracketMatching/browser/bracketMatching.ts`, with the `matchBracket` / `findEnclosingBrackets` / `findNextBracket` rules of `src/vs/editor/common/model/bracketPairsTextModelPart/bracketPairsImpl.ts`).
- `src/panels/Editor/codemirror-comment-commands.ts` — toggling line / block comments per selection, with a later selection skipping a first line the previous selection ends on (`CommentLineAction` / `BlockCommentAction` in `src/vs/editor/contrib/comment/browser/comment.ts`); adding / removing line comments within one selection — whitespace being only spaces and tabs, whitespace-only lines skipped unless all lines are, insertion points aligned at the minimum visible column rounded down to the indent size (`_analyzeLines`, `_normalizeInsertionPoint`, `_createRemoveLineCommentsOperations`, `_createAddLineCommentsOperations` in `lineCommentCommand.ts`), matching the comment token with ASCII letters case-insensitive (`_haystackHasNeedleAtOffset` in `blockCommentCommand.ts`); the cursor placement when Toggle Line Comment falls back to block comments (`_executeBlockComment` / `computeCursorState` in `lineCommentCommand.ts`) and after adding an empty block comment (`computeCursorState` in `blockCommentCommand.ts`).
- `src/panels/Editor/codemirror-transpose.ts` — transpose letters (`TransposeLettersAction` in `src/vs/editor/contrib/caretOperations/browser/transpose.ts`, with `leftPosition` / `rightPosition` from `MoveOperations` in `src/vs/editor/common/cursor/cursorMoveOperations.ts`), dropping the later cursor when transposed ranges overlap (`CommandExecutor._getLoserCursorMap` in `src/vs/editor/common/cursor/cursor.ts`, via `codemirror-clipboard.ts`).
- `src/panels/Editor/codemirror-undo-stops.ts` — undo stops between typing / deleting left / deleting right and before multi-line deletes, with Enter and auto-closing typed as typing that always stops before (`shouldPushStackElementBetween`, `EnterOperation`, `AutoClosingOpenCharTypeOperation` in `src/vs/editor/common/cursor/cursorTypeEditOperations.ts`, `deleteLeft` / `deleteRight` in `src/vs/editor/common/cursor/cursorDeleteOperations.ts`).
- `src/panels/Editor/save-as.ts` (`copyImageTabTo`) and `electron/main/ipc/fs/move-copy.ts` (`copyFileReplacing`) — Save As for image previews (copy the file byte-for-byte, replacing the confirmed target; nothing to do when the target is the file itself) ported from `saveMediaFileAs` (`src/vs/workbench/contrib/mediaPreview/browser/mediaPreviewSaveAs.ts`); deleting a read-only target before copying follows `doMoveCopy` overwrite (`src/vs/platform/files/common/fileService.ts`).
- `electron/main/ipc/fs/atomic-write.ts` (`mkdirpWithin`) — recreating missing parent folders before saving (stat up to the first existing ancestor, then mkdir downwards, tolerating folders created concurrently) ported from `writeFile` / `mkdirp` (`src/vs/platform/files/common/fileService.ts`).
- `src/panels/Editor/ImageViewer.tsx` — reloading a changed image in place (decode the new image before it replaces the shown one; keep the previous image when the file can't be read) ported from `ImageViewer.setSource` (`src/vs/workbench/contrib/mediaPreview/browser/imageViewer.ts`) and `ImagePreviewEditor._reloadImage` (`imagePreviewEditor.ts`); sizing a zoomed image by its larger natural dimension only (the other follows from the aspect ratio, since a very thin SVG's rounded smaller dimension may be 0) ported from `getLargerDimension` / `_getBaseSize` / `_getNumericScale` (`imageViewer.ts`).
- `src/panels/Editor/codemirror-column-select.ts` — column selection by mouse (skipping short lines, anchor / head columns, line order and primary cursor) ported from `ColumnSelection.columnSelect` (`src/vs/editor/common/cursor/cursorColumnSelection.ts`), the start point (the primary cursor's selection start) from `ColumnSelect` (`src/vs/editor/browser/coreCommands.ts`) and `Cursor.getCursorColumnSelectData` (`src/vs/editor/common/cursor/cursor.ts`), with visible columns from `visibleColumnFromColumn` / `columnFromVisibleColumn` (`src/vs/editor/common/core/cursorColumns.ts`, via `codemirror-text-commands.ts`).
- `src/panels/Editor/codemirror-clipboard.ts` — dropping the later cursor's edit when cut edits overlap ported from `CommandExecutor._getLoserCursorMap` (`src/vs/editor/common/cursor/cursor.ts`).
- `src/panels/Editor/codemirror-multi-cursor-limit.ts` — capping the number of cursors (truncating to the limit, keeping the primary and existing cursors first) and the one-time "limited to N" notice ported from `CursorsController.setStates` (`src/vs/editor/common/cursor/cursor.ts`) and the `reachedMaxCursorCount` notification of `CodeEditorWidget` (`src/vs/editor/browser/widget/codeEditor/codeEditorWidget.ts`).
- `src/panels/Editor/codemirror-drag-drop-guard.ts` — not moving / copying dragged text dropped onto the dragged selection (copy only at its start / end) ported from `DragAndDropController._onEditorMouseDrop` (`src/vs/editor/contrib/dnd/browser/dnd.ts`).
- `src/panels/Editor/milkdown-drag-drop-guard.ts` — the same rule for text dragged within the Markdown editing view (ProseMirror `handleDrop`), ported from `DragAndDropController._onEditorMouseDrop` (`src/vs/editor/contrib/dnd/browser/dnd.ts`).
- `src/panels/Editor/codemirror-cursor-undo.ts` — cursor undo / redo stacks ported from `CursorUndoRedoController` (`src/vs/editor/contrib/cursorUndo/browser/cursorUndo.ts`).
- `src/panels/Editor/codemirror-word-operations.ts` — word movement / selection / deletion (`cursorWordLeft`, `cursorWordEndRight`, `deleteWordLeft`, `deleteWordRight`: `_findPreviousWordOnLine`, `_findNextWordOnLine`, `moveWordLeft`, `moveWordRight`, `deleteWordLeft`, `deleteWordRight` and the whitespace heuristics) ported from `src/vs/editor/common/cursor/cursorWordOperations.ts`, with the character classes of `src/vs/editor/common/core/wordCharacterClassifier.ts` and `USUAL_WORD_SEPARATORS` from `src/vs/editor/common/core/wordHelper.ts`; double-click word selection and word-select drag (`WordOperations.word`, with the anchor rule of `SingleCursorState._computeSelection` in `src/vs/editor/common/cursorCommon.ts` and the double-click branch of `src/vs/editor/browser/view/viewController.ts`) and the word at a position (`WordOperations.getWordAtPosition`) ported from the same file.
- `src/panels/Editor/codemirror-core-editing-keys.ts` — mac Ctrl+O inserting an auto-indented line break with the cursor kept in place, and Shift+Backspace / mac Ctrl+H / Ctrl+Backspace bound like Backspace (`LineBreakInsert` / `DeleteLeft` keybindings in `src/vs/editor/browser/coreCommands.ts`, `EnterOperation.lineBreakInsert` in `src/vs/editor/common/cursor/cursorTypeEditOperations.ts`).
- `src/panels/Editor/codemirror-line-operations.ts` — move lines keeping selections already on the first / last line in place (`MoveLinesCommand` in `src/vs/editor/contrib/linesOperations/browser/moveLinesCommand.ts`); copy lines per selection, skipping selections that would copy the same line, with selections that never grow at the insertion (`CopyLinesCommand` in `copyLinesCommand.ts`, `AbstractCopyLinesAction` in `linesOperations.ts`); delete all left / right with merged ranges (`AbstractDeleteAllToBoundaryAction`, `DeleteAllLeftAction` / `DeleteAllRightAction` `_getRangesToDelete` in `linesOperations.ts`).
- `src/panels/Editor/codemirror-language-commands.ts` (`FORMAT_DIFF_LIMIT`) — applying a format edit as is, without computing smaller edits, when its original or new text is longer than 100000 characters, ported from `EditorWorker._diffLimit` / `$computeMoreMinimalEdits` (`src/vs/editor/common/services/editorWebWorker.ts`).
- `src/panels/Editor/codemirror-smart-select.ts` — expand / shrink selection candidates ported from `provideSelectionRanges` and `SelectionRanges` (`src/vs/editor/contrib/smartSelect/browser/smartSelect.ts`), `WordSelectionRangeProvider` (`wordSelections.ts`) and `BracketSelectionRangeProvider` (`bracketSelections.ts`), with `DEFAULT_WORD_REGEXP` from `src/vs/editor/common/core/wordHelper.ts`.
- `src/panels/Editor/codemirror-selection-match.ts` — not drawing the selection highlight while the find widget shows the same matches (`findShowsSameMatches`) ported from `SelectionHighlighter._createState` (`src/vs/editor/contrib/multicursor/browser/multicursor.ts`).
- `src/panels/Editor/codemirror-occurrence-commands.ts` — Add Selection to Next Find Match expanding only the empty selections to words when the selections hold different text ported from `MultiCursorSelectionController.addSelectionToNextFindMatch` / `_expandEmptyToWord` (`src/vs/editor/contrib/multicursor/browser/multicursor.ts`).
- `src/panels/Editor/codemirror-auto-closing.ts` — when typing over a selection surrounds it (`SurroundSelectionOperation._isSurroundSelectionType`, `isQuote`) ported from `src/vs/editor/common/cursor/cursorTypeEditOperations.ts` and `src/vs/editor/common/cursorCommon.ts`.
- `src/panels/Editor/codemirror-language-config.ts` — indentation folding (`computeIndentLevel`, the region / off-side rules of `computeRanges`) ported from `src/vs/editor/common/model/utils.ts` and `src/vs/editor/contrib/folding/browser/indentRangeProvider.ts`; indenting the new line after an open bracket on Enter (the default-bracket `IndentOutdent` / `Indent` rules of `OnEnterSupport`, ignoring brackets in string / comment / regex tokens) ported from `src/vs/editor/common/languages/supports/onEnter.ts` and `src/vs/editor/common/languages/supports/indentationLineProcessor.ts`; re-indenting a closing bracket typed after only whitespace to the line of its matching open bracket (`InterceptorElectricCharOperation` in `src/vs/editor/common/cursor/cursorTypeEditOperations.ts`, `BracketElectricCharacterSupport.onElectricCharacter` in `src/vs/editor/common/languages/supports/electricCharacter.ts`).
- `src/panels/Editor/codemirror-editor-guides.ts` — the number of indent guides per line (`getLinesIndentGuides`: rounding the indent up to the indent size; whitespace-only lines from the nearest content lines above / below, with the off-side rule, `_getIndentLevelForWhitespaceLine`) ported from `src/vs/editor/common/model/guidesTextModelPart.ts`.
- `src/panels/Editor/codemirror-diff-language.ts` — diff / patch highlighting rules ported from `extensions/diff/syntaxes/diff.tmLanguage.json` (itself converted from textmate/diff.tmbundle, see below); the `.diff` / `.patch` / `.rej` association from `extensions/diff/package.json`; the file-header color (`--md-syntax-diff-header` in `src/styles/theme.css`) from the `meta.diff.header` rule of `extensions/theme-defaults/themes/light_vs.json` / `dark_vs.json` / `hc_light.json` (high-contrast dark uses Continuo's keyword color instead).
- `src/panels/Editor/codemirror-log-language.ts` — log-file highlighting rules ported from `extensions/log/syntaxes/log.tmLanguage.json` (itself converted from vscode-logfile-highlighter, see below); the `.log` / `*.log.?` file association from `extensions/log/package.json`.
- `src/panels/Editor/css-color.ts` — `guessColorPresentation` (how a picked color is written back, chosen by the original text's prefix) ported from `src/vs/editor/contrib/colorPicker/browser/colorPickerModel.ts`; alpha rounding from `RGBA` (`src/vs/base/common/color.ts`).
- `src/panels/Editor/codemirror-merge-conflict.ts` — inline merge-conflict support ported from `extensions/merge-conflict/src/`: conflict ranges (`scanItemTolMergeConflictDescriptor`) and `mayHaveAddedConflict` (`mergeConflictParser.ts`), accept semantics (`applyEdit` / `replaceRangeWithContent`, `documentMergeConflict.ts`), cursor / next / previous lookup (`findConflictContainingSelection` / `findConflictForNavigation`, `commandHandler.ts`) and its reveal (`revealRange(range, Default)` → the Simple branch of `_computeScrollTopToRevealRange`, `src/vs/editor/browser/viewParts/viewLines/viewLines.ts`), the conflict-free fast path (`documentTracker.ts`), decoration layout (`mergeDecorator.ts`) and CodeLens actions (`codelensProvider.ts`); command ids and English strings from `package.json` / `package.nls.json`. Merge-conflict colors (`--md-merge-*` in `src/styles/theme.css`) from the `merge.*` defaults in `src/vs/platform/theme/common/colors/editorColors.ts` (content transparency lowered for contrast).
- `src/shell/dock/explorer-editor-drop.ts` — `tabBarDropIndex` (drop index on an editor tab bar: left / right half of a tab, after the last tab elsewhere) ported from `getTabDragOverLocation` and the tab `onDrop` target index in `src/vs/workbench/browser/parts/editor/multiEditorTabsControl.ts`; dropped files placed from that index in order as in `EditorGroupView.openEditors` (`editorGroupView.ts`).
- `src/shell/dock/group-split-sizing.ts` — sizes when a group is added or removed (`workbench.editor.splitSizing` `auto`: distribute when the row was evenly sized, otherwise split the reference view in half / give the removed size to the previous neighbor, the next one for the first view) ported from `Sizing.Auto` and `areViewsDistributed` in `src/vs/base/browser/ui/splitview/splitview.ts` and `Grid.removeView` in `src/vs/base/browser/ui/grid/grid.ts`; expanding an activated group that is at its minimum size (with `restoreMinimizedGroup` in `src/shell/dock/group-sizes.ts`) ported from `EditorPart.doRestoreGroup` (`src/vs/workbench/browser/parts/editor/editorPart.ts`).
- `src/shell/dock/group-sizes.ts` — double-clicking a sash (restore the preferred size of the view before, then after the sash, otherwise distribute the row) ported from `Grid.onDidSashReset` (`src/vs/base/browser/ui/grid/grid.ts`), with the preferred sizes of `SidebarPart` / `PanelPart` (`preferredWidth` / `preferredHeight`) and the view on the other side of the sash absorbing the difference (the `LayoutPriority.High` editor part in `SplitView.resizeView`, `src/vs/base/browser/ui/splitview/splitview.ts`); toggling an editor group between expanded and even sizes among the editor groups only ported from `EditorPart.toggleExpandGroup` / `arrangeGroups` (`src/vs/workbench/browser/parts/editor/editorPart.ts`).
- `src/plugins/registries/SettingItemRegistry.ts` (`coerceSettingValue`) — normalizing settings values of the wrong type (the string `'false'` as false, other values by truthiness; numeric strings parsed, unparsable values falling back to the default) ported from `boolean`, `clampedInt` and `EditorFloatOption.float` (`src/vs/editor/common/config/editorOptions.ts`).
- `electron/main/lib/git-command.ts` — on macOS, running `xcode-select -p` before using `/usr/bin/git` and treating git as unavailable when the command line developer tools are not installed, ported from `findGitDarwin` (`extensions/git/src/git.ts`).

## vscode-markdown-languageservice (microsoft/vscode-markdown-languageservice) · MIT License

Code ported from <https://github.com/microsoft/vscode-markdown-languageservice> (the Markdown language service behind VS Code's markdown-language-features, © Microsoft Corporation). Full license text: [MIT License text (vscode-markdown-languageservice)](#mit-license-text-vscode-markdown-languageservice).

- `src/panels/Editor/codemirror-markdown-path-completion.ts` — link path completion contexts (`#linkStartPattern`, `#definitionPattern`, `#getAnchorContext`, `#refLooksLikeUrl`) and insert-text escaping (`#getPathInsertText`) ported from `src/languageFeatures/pathCompletions.ts`; `hasBalancedParens` / `escapeForAngleBracketLink` from `src/util/mdLinks.ts`.

## vscode-css-languageservice (microsoft/vscode-css-languageservice) · MIT License

Code and data ported from <https://github.com/microsoft/vscode-css-languageservice> (the CSS language service behind VS Code's css-language-features, © Microsoft). Full license text: [MIT License text (vscode-css-languageservice)](#mit-license-text-vscode-css-languageservice).

- `src/panels/Editor/css-color.ts` — the named-color table `colors`, `colorFromHex`, `getNumericValue` / `getAngle`, the `rgb` / `rgba` / `hsl` / `hsla` / `hwb` branches of `getColorValue`, and `colorFromHSL` / `hslFromColor` / `colorFromHWB` / `hwbFromColor` from `src/languageFacts/colors.ts`; the rgb / hex / hsl / hwb labels of `getColorPresentations` from `src/services/cssNavigation.ts`.

## vscode-emmet-helper (microsoft/vscode-emmet-helper) · MIT License

Code and data ported or copied from <https://github.com/microsoft/vscode-emmet-helper> (© Microsoft), the helper library behind VS Code's built-in Emmet extension. Full license text: [MIT License text (vscode-emmet-helper)](#mit-license-text-vscode-emmet-helper).

- `src/panels/Editor/emmet-abbreviation.ts` — `isAbbreviationValid`, `isExpandedTextNoise`, the expanded-abbreviation item and stylesheet filters of `doComplete`, and the VS Code defaults of `getExpandOptions` ported from `src/emmetHelper.ts`; the `this.` / `[…]` noise rule from `extensions/emmet/src/defaultCompletionProvider.ts` in microsoft/vscode.
- `src/panels/Editor/emmet-data.ts` — `htmlData.tags` and `cssData.properties` copied from `src/data.ts`.

The Emmet engine itself is the `emmet` npm package (MIT, © Sergey Chikuyonok), bundled from `node_modules`.

## CodeMirror (codemirror/search) · MIT License

Code copied from <https://github.com/codemirror/search> (`@codemirror/search`, © Marijn Haverbeke and others) where the package does not export it. Full license text: [MIT License text (CodeMirror)](#mit-license-text-codemirror).

- `src/panels/Editor/codemirror-find.ts` — `announceMatch` and the replacement-string handling (`unquote` + regexp `getReplacement`) copied from `src/search.ts`; `lastMatchIn` ported from `RegExpQuery.prevMatchInRange` in the same file.
- `src/panels/Editor/codemirror-selection-match.ts` — the selection / word-at-cursor match highlighter (`matchHighlighter`, `insideWordBoundaries`, `defaultTheme`) ported from `src/selection-match.ts`, with candidates found by an escaped Unicode regexp instead of the NFKD-normalizing `SearchCursor`.
- `src/panels/Editor/literal-search.ts` — `LiteralQuery` (the search-state query implementation for non-regex queries: `nextMatch`, `prevMatchInRange`, `prevMatch`, `matchAll`, `highlight`) ported from `RegExpQuery` in `src/search.ts`, using a document-chunk literal cursor and document-based whole-word checks; the highlight margin is at least the search string's length. `literalHighlightRanges` / `literalSearchHighlighter` (highlighting for non-regex queries) are ported from `searchHighlighter` in `src/search.ts`, merging visible ranges whose gap is below twice that margin so scan windows never overlap.

`scripts/vite-codemirror-close-brackets.ts` rewrites the `bracketState` field of the installed `@codemirror/autocomplete` bundle (<https://github.com/codemirror/autocomplete>, `src/closebrackets.ts`, © Marijn Haverbeke and others) at build time so that closed-bracket records are kept for the lines of all cursors, not only the main one, and so that `deleteBracketPair` only deletes a pair whose closing character the extension inserted itself. Same license.

## CodeMirror (codemirror/language) · MIT License

Code ported from <https://github.com/codemirror/language> (`@codemirror/language`, © Marijn Haverbeke and others). Full license text: [MIT License text (CodeMirror)](#mit-license-text-codemirror).

- `src/panels/Editor/codemirror-bracket-matching.ts` — the bracket-matching highlighter (`bracketMatching`'s view plugin, `bracketDeco`, `matchBrackets`, `matchMarkedBrackets`, `matchPlainBrackets`, `matchingNodes`, `findHandle`, `defaultRenderMatch`) ported from `src/matchbrackets.ts`, with the leftward sibling walk replaced by one forward pass over the parent's children.

## CodeMirror (codemirror/commands) · MIT License

Code copied from <https://github.com/codemirror/commands> (`@codemirror/commands`, © Marijn Haverbeke and others). Full license text: [MIT License text (CodeMirror)](#mit-license-text-codemirror).

- `src/panels/Editor/codemirror-word-operations.ts` — `skipAtomic` copied from `src/commands.ts`.
- `src/panels/Editor/codemirror-line-operations.ts` — `selectedLineBlocks` copied and `moveLine` ported from `src/commands.ts` (blocks already on the first / last line keep their selections).
- `src/panels/Editor/codemirror-vertical-move.ts` — `cursorByLine`, `pageInfo` and `cursorByPage` ported from `src/commands.ts` (a non-empty selection first collapses to its end / start, then moves).

## CodeMirror (codemirror/view) · MIT License

Code ported from <https://github.com/codemirror/view> (`@codemirror/view`, © Marijn Haverbeke and others). Full license text: [MIT License text (CodeMirror)](#mit-license-text-codemirror).

- `src/panels/Editor/codemirror-column-select.ts` — the column-selection mouse style (`rectangleSelectionStyle`, `getPos`, `absoluteColumn`) ported from `src/rectangular-selection.ts`.
- `src/panels/Editor/codemirror-active-line-gutter.ts` — the active line gutter marker (`activeLineGutterMarker`, `activeLineGutterHighlighter`) ported from `src/gutter.ts`, changed to mark only the main cursor's line.
- `src/panels/Editor/codemirror-word-operations.ts` — the structure of the double-click mouse style (`doubleClickWordSelect`: start position / selection mapping, extend / add-range handling) ported from `basicMouseSelection` in `src/input.ts`.

## codemirror-indentation-markers (replit/codemirror-indentation-markers) · MIT License

Code ported from <https://github.com/replit/codemirror-indentation-markers> (`@replit/codemirror-indentation-markers` 6.5.3, Copyright (c) 2022 Replit). Full license text: [MIT License text (codemirror-indentation-markers)](#mit-license-text-codemirror-indentation-markers).

- `src/panels/Editor/codemirror-editor-guides.ts` — the active-block highlight (`IndentationMap.findAndSetActiveLines`, `src/map.ts`), the guide drawing (`makeBackgroundCSS`, `createGradient`, the view plugin `IndentMarkersClass` and the theme `indentTheme`, `src/index.ts`), with the per-line guide count replaced by VSCode's (see above).

## vscode-logfile-highlighter · MIT License

The log-file grammar that VSCode ships (`extensions/log/syntaxes/log.tmLanguage.json`) is converted from <https://github.com/emilast/vscode-logfile-highlighter> (Copyright (c) 2015 emilast); its rules are ported in `src/panels/Editor/codemirror-log-language.ts`. Full license text: [MIT License text (vscode-logfile-highlighter)](#mit-license-text-vscode-logfile-highlighter).

## textmate/diff.tmbundle · TextMate Bundle License

The diff grammar that VSCode ships (`extensions/diff/syntaxes/diff.tmLanguage.json`) is converted from <https://github.com/textmate/diff.tmbundle> (Copyright (c) textmate-diff.tmbundle project authors); its rules are ported in `src/panels/Editor/codemirror-diff-language.ts`. License (as listed in VSCode's ThirdPartyNotices):

```
Permission to copy, use, modify, sell and distribute this
software is granted. This software is provided "as is" without
express or implied warranty, and with no claim as to its
suitability for any purpose.
```

## Milkdown (Milkdown/milkdown) · MIT License

`scripts/vite-milkdown-link-href.ts` rewrites parts of the installed Milkdown bundles at build time, © Mirone. Full license text: [MIT License text (Milkdown)](#mit-license-text-milkdown). The upstream fixes it once ported (Milkdown/milkdown#2524, #2522) ship in 7.23.1 and are no longer rewritten.

Ported (input-rule patterns and options of `@milkdown/preset-commonmark` 7.23.1 `emphasisStarInputRule` / `emphasisUnderscoreInputRule` / `strongInputRule` / `inlineCodeInputRule` and `@milkdown/preset-gfm` 7.23.1 `strikethroughInputRule`, © Mirone):

- `src/panels/Editor/milkdown-mark-input-rules.ts`

Ported (inline math input-rule pattern and options of `@milkdown/crepe` 7.23.1 `mathInlineRegex` / `mathInlineInputRule`, © Mirone):

- `src/panels/Editor/milkdown-math.ts`

Ported (CodeMirror → ProseMirror change forwarding of `@milkdown/components` 7.23.1 code-block `CodeMirrorBlock.forwardUpdate`, © Mirone):

- `src/panels/Editor/milkdown-code-block-options.ts`

## micromark (micromark/micromark) · MIT License

Unreleased upstream fixes ported (as build-time rewrites of the installed 4.0.x `lib/initialize/document.js`, default and `development` builds) in `scripts/vite-milkdown-link-href.ts`: indented code does not count as an interruptible paragraph — from micromark/micromark#228 (fixes micromark/micromark#272); content after a container opened on the same line no longer interrupts a paragraph — from micromark/micromark#253 (fixes micromark/micromark#252), © Titus Wormer. Full license text: [MIT License text (micromark)](#mit-license-text-micromark).

## micromark-extension-gfm-footnote (micromark/micromark-extension-gfm-footnote) · MIT License

Ported (GFM footnote definition start `[^label]:` and its 4-column continuation rule, from `micromark-extension-gfm-footnote` 2.1.0 `dev/lib/syntax.js` `tokenizeDefinitionStart` / `tokenizeDefinitionContinuation` / `tokenizeIndent`, as a lezer block extension; https://github.com/micromark/micromark-extension-gfm-footnote), Copyright (c) 2021 Titus Wormer <tituswormer@gmail.com>, under the same MIT terms as [MIT License text (micromark)](#mit-license-text-micromark):

- `src/panels/Editor/markdown-fragment.ts`

## vscode-js-debug · MIT License

- Downloaded at build time by `scripts/fetch-debug-adapter.mjs` (pinned version, SHA-256 verified) and bundled into packaged apps as `js-debug/`, which ships with its own `LICENSE`.
- © Microsoft Corporation — <https://github.com/microsoft/vscode-js-debug>

## Node.js (nodejs/node) · MIT License

- `electron/shared/normalize-source-path.ts` — `normalizeString`, `posix.normalize` and `win32.normalize` ported from `lib/path.js` (v24.19.0), so the renderer (which has no `node:path`) and the main process normalize debug source paths with one shared function.
- Copyright Joyent, Inc. and other Node contributors — <https://github.com/nodejs/node>

```
Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the
following conditions:

The above copyright notice and this permission notice shall be included
in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## xterm.js (xtermjs/xterm.js) · MIT License

- `src/panels/Terminal/terminal-file-links.ts` — the URL character classes of `strictUrlRegex` (`addons/addon-web-links/src/WebLinksAddon.ts`), so path fragments inside a URL that the web links addon underlines are not offered as file links.
- Copyright (c) 2017, The xterm.js authors — <https://github.com/xtermjs/xterm.js>

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## MIT License text (Aceternity UI)

```
MIT License

Copyright (c) Aceternity / Manu Arora

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MIT License text (Visual Studio Code)

```
MIT License

Copyright (c) 2015 - present Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MIT License text (vscode-markdown-languageservice)

```
MIT License

Copyright (c) Microsoft Corporation.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MIT License text (vscode-css-languageservice)

```
The MIT License (MIT)

Copyright (c) Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MIT License text (CodeMirror)

```
MIT License

Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## MIT License text (vscode-emmet-helper)

```
The MIT License (MIT)

Copyright (c) Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MIT License text (Milkdown)

```
The MIT License (MIT)

Copyright (c) 2020-present Mirone

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MIT License text (micromark)

```
(The MIT License)

Copyright (c) Titus Wormer <tituswormer@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
'Software'), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED 'AS IS', WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

## MIT License text (codemirror-indentation-markers)

```
MIT License

Copyright (c) 2022 Replit

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MIT License text (vscode-logfile-highlighter)

```
The MIT License (MIT)

Copyright (c) 2015 emilast

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
