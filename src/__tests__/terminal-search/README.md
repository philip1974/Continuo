# terminal-search

## Scope

BDD coverage for issue #38: integrated terminal search with xterm search addon wiring, search bar UI, keyboard interception, panel scoping, cleanup, and race guards.

## Scenarios

- S1 `Cmd/Ctrl+F` opens search for the active terminal without writing `f` / `^F` to the PTY.
- S1b 搜索条已打开时再次 open(`Cmd/Ctrl+F` / 命令面板):`focusRequest` 递增,输入框重新获得焦点并全选已有搜索词(VSCode 行为),不让后续输入与回车落进 shell(`search-bar.spec.tsx` / `search-debounce.spec.ts` S14)。
- S1c 打开查找条(`Cmd/Ctrl+F` / 命令面板)时终端有单行选区 → 选区文字作查找词并立即高亮(`findPrevious` 增量,不等防抖),输入框全选该词(VSCode `TerminalFindWidget.reveal()`:`hasSelection() && !selection.includes('\n')`);多行选区 / 无选区 → 不预填,查找条已打开时保留原查找词(关闭会清空查找词,见 S6)(`find-visible-keys.spec.tsx`)。正则模式下预填的选区不是合法正则 → 照常预填并显示「正则表达式无效」,终端选区保留(见 S11)。
- S1d `Cmd/Ctrl+F`(`terminal.search.toggle`)的键只在焦点在终端面板里时分发:终端正文或其查找条(`when: terminalViewFocus`,终端面板根带 `data-co-terminal-view`;VSCode `workbench.action.terminal.focusFind` 的 `when: or(terminalFindFocus, terminalFocusInAny)`)。活动面板是终端、焦点在资源管理器树 / 搜索视图输入框 / 设置页等处时 ⌘F 不打开终端查找、不抢焦点、不预填选区,按键落到该处原有处理(编辑器里仍是编辑器查找;其它地方无操作)。焦点在查找条的输入框 / 按钮上时 ⌘F 照常重新聚焦并全选查找框;命令面板执行不受限,作用于活动终端;popout 子窗同样按按键所在子窗的终端面板判定(`find-focus-when.spec.ts`、`find-focus-view-attr.spec.tsx`;e2e `tests/e2e/terminal-find-focus-when.spec.ts`)。
- S2 Typing a query calls `findNext` with decorations and updates match count from `onDidChangeResults`.
- S2b `SearchAddon` 以显式 `highlightLimit = TERMINAL_SEARCH_HIGHLIGHT_LIMIT`(1000)构造,结果收集到上限即停:计数达上限时总数显示「1000+」;当前匹配不在已收集结果内(`resultIndex = -1`)时只显示总数(`match_total`),不显示「0 / 1000」。
- S2c 输入搜索词 / 切换选项时从底部(最近输出)向上增量搜索(VSCode `TerminalFindWidget._onInputChanged`:`findPrevious` + `incremental: true`),先落最近的匹配,视口不被拉到回滚区顶部;当前匹配仍符合新词时原地保留。兄弟包 `applyTerminalSearchEffect` 用 `findNext`(从顶部往下),在 Continuo 包装层(`terminal-search-state.ts`)覆盖这两种动作,不改兄弟仓库(`incremental-from-bottom.spec.tsx`)。
- S3 Empty query clears decorations and resets result state.
- S4 Enter navigates to next match; Shift+Enter navigates to previous match.
- S4c 终端搜索条 Enter 向上(更早的输出,`prev`)、Shift+Enter 向下(`next`),对齐 VSCode 终端查找(`findPrevious` 绑 Enter、`findNext` 绑 Shift+Enter;输入后已落在最近的匹配,Enter 继续往更早处找,不绕回缓冲顶部)。由 `enterFindsPrevious` 开启,终端面板传入;Markdown 查找复用本搜索条时缺省仍 Enter 向下(`incremental-from-bottom.spec.tsx`)。
- S4a 只认无修饰 Enter / ⇧Enter(VSCode `SimpleFindWidget`):⌘ / ⌃ / ⌥ / ⇧⌘ 回车不跳转、不记历史(终端与 Markdown 查找同;
  此前各跳一次)。
- S4b IME 组合中(`isComposing` / `keyCode 229`)的 Enter / Escape 不跳转、不关闭(属于输入法)。
- S4d 终端查找框输入法组字期间不查找(计数 / 高亮不随拼音中途字母变化),输入框照常显示组字文字;compositionend 时用最终值查一次(VSCode `TerminalFindWidget` 的 `checkImeCompletionState: true`:`SimpleFindWidget` 在 `FindInput.isImeSessionInProgress` 时跳过 `_onInputChanged`,`compositionend` 补发 `onInput`)。由 `checkImeCompletionState` 开启,终端面板传入;Markdown 查找复用本查找条时缺省组字中照常查(VSCode 编辑器查找同)(`search-bar.spec.tsx`;e2e `tests/e2e/terminal-find-ime-composition.spec.ts`)。
- S5 Regex / case-sensitive / whole-word toggles re-run search with updated options.
- S5b 搜索词不变、只切换区分大小写 / 全词 / 正则时,匹配计数与高亮按新选项重建(`60 / 60` ↔ `180 / 180`),不停在旧选项的结果上;当前匹配仍符合新选项时原地保留(增量),不跳到上一个;之后有新输出时 addon 的自动重搜沿用新选项。上游 `@xterm/addon-search` 0.16.0(master / 0.17 beta 同)`findNext` / `findPrevious` 先写 `lastSearchOptions` 再判 `shouldUpdateHighlighting`,`didOptionsChange` 新比新恒为 false;Continuo 包装层 `applyTerminalSearchEffect` 在 `setOptions` 时先 `clearDecorations()`(清缓存词,不动 xterm 选区)规避。与 VSCode 的差异:VSCode `TerminalFindWidget` 切换选项同样直接 `findPrevious`(依赖同一 addon),按源码同受此缺陷影响,Continuo 不跟随(`options-rehighlight.spec.ts` 真实 xterm + SearchAddon;e2e `tests/e2e/terminal-search-options-recount.spec.ts`)。
- S5c 查找条开着、焦点在终端正文(xterm)时 ⌥⌘C / ⌥⌘W / ⌥⌘R(Windows / Linux Alt+C / W / R)同样切换区分大小写 / 全词 / 正则(VSCode `ToggleFind*` 的 `when` 只是 `findVisible`,不要求焦点在查找框;在 commandsToSkipShell 里):不交给 xterm / shell,截住冒泡 —— ⌥⌘C 不再落到全局「复制路径」(`copyFilePath`,`when: !editorFocus`)覆盖剪贴板。VSCode 两者同为 WorkbenchContrib 权重,解析器按命令 id 排序、后者胜出:`workbench.action.terminal.toggleFindCaseSensitive` 排在 `copyFilePath` 之后 → 查找选项胜出,Continuo 同。查找条关着时 ⌥⌘C 照常归复制路径(`find-visible-keys.spec.tsx`;e2e `tests/e2e/terminal-find-visible-keys.spec.ts`)。
- S6 Escape or close hides the search bar, clears decorations, clears query, resets result state, and refocuses the terminal.
- S6b Escape 挂在搜索条根节点:焦点在选项(`.*` / `Aa` / `W`)或跳转(上一个 / 下一个)按钮上时同样关闭并把焦点还给终端;输入框内的 Escape 只关闭一次。
- S6d 查找条开着、焦点在终端正文(xterm)时 Esc / ⇧Esc 同样关闭查找条并清高亮,不发给 shell(VSCode `FindHide`:`Escape` + `Shift+Escape`,`when: focusInAny && findVisible`,在 commandsToSkipShell 里);带 ⌃ / ⌥ / ⌘ 的 Esc、输入法组合中的 Esc 照常交给 xterm;查找条关着时 Esc 照常发给 shell(`find-visible-keys.spec.tsx`;e2e 同上,`cat -v` 核对 shell 未收到 ESC)。
- S6c 上一个 / 下一个 / 关闭按钮是 design `IconButton` + `@/lib/ui-icons` 的 `ChevronUpIcon` / `ChevronDownIcon` / `CloseIcon`(16×16 stroke SVG,`aria-hidden`),不再用 ASCII「^ v x」(字形大小 / 基线与 `.*` / `Aa` / `W` 不齐);可访问名由 `aria-label` 提供(`search-bar.spec.tsx`)。
  悬停提示「名称 (键位)」(VSCode `SimpleFindWidget`:上一个 / 下一个 / 关闭 label 附命令键位):查找条内起作用的 Enter / ⇧Enter / Esc
  (固定,不经快捷键设置,同代码编辑器查找面板)—— 终端「上一个 (Enter)」「下一个 (⇧Enter)」(`enterFindsPrevious`),Markdown
  查找「上一个 (⇧Enter)」「下一个 (Enter)」,两者都「关闭 (Esc)」;关闭按钮名称三语为「关闭 / Close / 닫기」(VSCode `NLS_CLOSE_BTN_LABEL`)。
  可访问名称仍是纯名称。刻意差异:VSCode 终端提示显示 ⌘G / ⇧⌘G(F3)——终端里这两个键未实现,故显示查找条内实际起作用的键。
- S7 Input blur clears only the active decoration, leaving match highlights intact.
- S8 `isSearchHotkey` recognizes exact platform `mod+f` only. The terminal itself intercepts via
  `isTerminalSearchHotkey` (`src/panels/Terminal/terminal-hotkeys.ts`), which follows the user's effective binding of
  `terminal.search.toggle` (rebound → new key; unbound → Ctrl/Cmd+F reaches the shell).
- S9 Late `onDidChangeResults` events after unmount are ignored.
- S10 Search command scopes to the active terminal panel and does not open hidden or non-terminal panels.
- S11 正则模式下非法正则(`[` / `(` / `\`)不抛错:调用侧预校验,不交给 SearchAddon,清高亮并把结果置为「无匹配」,搜索条照常可用;改回合法正则后照常搜索;xterm 选区不动(之前合法搜索选中的匹配 / ⌘F 预填用的用户选区都保留,同 VSCode:带高亮装饰的 `findPrevious` / `findNext` 先在 `_highlightAllMatches` 里 `RegExp` 抛错,走不到清选区)(`invalid-regex.spec.ts`)。搜索条的计数区不显示「无匹配」而是「正则表达式无效」(`editor.find.invalid_regex`,错误色),输入框 `aria-invalid`,`new RegExp` 抛出的错误信息作输入框与计数区的 `title`(悬停可见,也是输入框的可访问描述;VSCode 查找框弹出正则错误)(`search-bar.spec.tsx` S16)。
- S12 输入搜索词的 `findNext`(同步扫描整段 scrollback)防抖 `TERMINAL_SEARCH_DEBOUNCE_MS`(100ms):输入框状态立即更新,停顿后只按最终词搜一次;Enter/上下跳转/选项切换/失焦先 flush 再执行;关闭/清空/卸载/切 session 取消挂起搜索(`search-debounce.spec.ts`)。
- S13 搜索高亮装饰色运行时取自主题 token,与编辑器 / Markdown 查找同源(`src/theme/find-match-colors.ts`;VSCode `terminal.findMatch*` 默认引用 `editor.findMatch*`):其它匹配 = `--md-warning` 30% 底 / 60% 描边,当前匹配 = `--md-primary` 28% 底 / 主色描边;xterm 装饰底色只收不透明 `#RRGGBB`,故按透明度混合到终端底色(`--md-surface`)后输出 `#rrggbb`(同 VSCode `_updateFindColors` 的 blend)。token 计算值按任意 CSS 颜色写法解析(3 / 4 / 6 / 8 位 hex、`rgb()` 等;生产构建会把 `#000000` 压成 `#000`,此前只认 6 位 → HC 下整组退回暗色兜底);读不到或解析不出时用暗色兜底(暗色色板按同一规则算出)。**高对比度**(第 239 轮,VSCode `terminal.findMatchBackground` / `findMatchHighlightBackground` hcDark 为 null):不铺底,当前 / 其它匹配边框与概览标尺都是 `--md-contrast-active-border`(同 HC 编辑器查找)。主题(resolved)切换后清掉旧高亮,下一次搜索按新主题取色(`theme-decorations.spec.ts`;e2e `tests/e2e/terminal-search-hc-decorations.spec.ts`)。
  - **刻意差异**:HC 浅边框用 contrastActiveBorder `#006bbd`(VSCode 终端 hcLight 写死 `#0F4A85`,编辑器查找为 contrastActiveBorder —— 与 Continuo HC 编辑器查找一致);VSCode hcLight 当前匹配另铺 `#0F4A85` 底,此处不铺(当前匹配已被 xterm 选中,hcLight 选区底即 `#0F4A85`,视觉相同)。HC 编辑器查找为「当前 2px 实线 / 其它 1px 虚线」,终端做不到:@xterm/addon-search 0.16 装饰轮廓固定写成内联 `1px solid`,且不给当前匹配加 `xterm-find-active-result-decoration` 类(`_applyStyles` 恒传 false),当前匹配靠 xterm 选区区分(同 VSCode:终端两种匹配边框同色同线型)。
- S15 窄分栏(对齐 VSCode 查找框 reduced / collapsed-find-widget):搜索条宽度封顶在终端面板内(`max-w-[calc(100%-1rem)]`),输入框随之收窄(保底 `min-w-16`)始终可见,不再整体右对齐溢出后被 dockview `.dv-view{overflow:clip}` 把输入框裁掉;面板 < 24rem 时匹配计数转 `sr-only`(live region 仍播报),< 20rem 时隐藏选项组与上 / 下一个,只剩输入框 + 关闭。容器查询以终端面板根节点 `@container/terminal` 为准(`search-bar.spec.tsx` S15;真机 e2e `tests/e2e/terminal-search-narrow.spec.ts`)。
- S16 搜索条被 Markdown 编辑 / 预览查找复用时的可选项(终端不传,行为不变):`label`(输入框标签与占位文案,编辑器传「查找」)、`history`(查找框 ↑ / ↓ 翻历史,回车与卸载时记入;取出值后 polite 播报该值,清空播报「已清除输入」,见 `editor-find-widget`「历史」);`focusRequest = 0` 表示恢复显示而非用户打开,挂载时不抢焦点(`search-bar.spec.tsx` S16)。

## Manual smoke test checklist

- [ ] Active terminal: press Cmd/Ctrl+F -> search bar opens and no `f` / `^F` appears in the shell.
- [ ] Type a term that exists in scrollback -> matches highlight and counter shows current / total.
- [ ] `seq 1 200000`, type `1999` -> the most recent match (near the bottom) is selected; the viewport is not dragged to the top of scrollback.
- [ ] Press Enter repeatedly -> selection moves up through older matches and wraps.
- [ ] Press Shift+Enter -> selection moves down to the newer match.
- [ ] Toggle regex / match case / whole word -> search reruns and counter updates.
- [ ] Clear the query -> highlights disappear and counter resets.
- [ ] Press Escape -> search bar closes, decorations clear, terminal focus returns.
- [ ] Click `Aa` then press Escape -> search bar closes, terminal focus returns.
- [ ] Type `foo`, click the terminal body, press Cmd/Ctrl+F again -> input refocuses with `foo` selected.
- [ ] Search a term with >1000 matches -> counter shows `n / 1000+` (or `1000+ matches` when the active match is beyond the first 1000).
- [ ] Click close -> search bar closes, decorations clear, terminal focus returns.
- [ ] Pop out a terminal panel -> Cmd/Ctrl+F still opens search in the popout without PTY leakage.
- [ ] With editor active, press Cmd/Ctrl+F -> terminal search does not open for a hidden or inactive terminal.
- [ ] Terminal active, focus the Explorer tree, press Cmd/Ctrl+F -> terminal search does not open; focus stays in the tree.
