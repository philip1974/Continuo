# 22-pane-zoom-toggle

行为契约:**iTerm2 风 Shift+Cmd+Enter 把当前 terminal panel 临时撑满 dockview
group 区**。再次触发或切 tab 时复原。PTY / scrollback / 各类 id 完全不动。

> 来源:GitHub [issue #36](https://github.com/philip1974/Continuo/issues/36)
## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Terminal/terminal-hotkeys.ts` | `isTerminalZoomHotkey(event)`:按**生效绑定**(默认 `shift+mod+enter`,经 matchesHotkey 按平台)命中 → customKeyEventHandler `return false` 跳过 xterm 默认;命令注册与之同一来源(`TERMINAL_ZOOM_COMMAND`) |
| `src/shell/dock/terminal-panel-zoom.ts` | `toggleActiveTerminalZoom(api)` guard-first(terminal+grid),只对主 grid terminal 起作用;floating/popout/edge no-op |
| `src/panels/Terminal/terminal-panel-handles.ts` | per-panel 句柄注册表 `{ focus, openSearch }`;exit-maximize 后 DockShell 经 `focusTerminalPanel` 显式 focus 回 xterm(`openSearch` 供终端搜索命令) |
| `src/core-plugins/TerminalPlugin.ts` | 注册 command `terminal.zoom.toggle`(hotkey `TERMINAL_ZOOM_COMMAND.hotkey`) + null api guard |
| `src/panels/Terminal/useTerminal.ts` | 返回 `focus()`(stale-safe via `termRef.current?.focus()`);customKeyEventHandler 头部加 isTerminalZoomHotkey 分支 |
| `src/panels/Terminal/TerminalPanelView.tsx` | mount 时 `registerTerminalPanelHandles(panelId, { focus, openSearch })`(一个 effect);onDidActiveChange 同时 fit + focus |
| `src/shell/dock/DockShell.tsx` | onReady 订阅 `onDidMaximizedGroupChange`,`isMaximized=false` 时调 `focusTerminalPanel(event.group.activePanel.id)` |
| `electron/shared/i18n-locales/{en,zh,ko}.ts` | `commands.terminal.zoom.title` 三套词条 |

## 关键行为

### 命令注册 + 快捷键(T1, T1b)

- `terminal.zoom.toggle` 命令注册,hotkey = `shift+mod+enter`(`mod` 按平台:mac = Cmd,其它 = Ctrl)
- 命令 fn 在 `getDockApi() === null` 时直接 return,**不**把 null 传进 toggle(P0-2 v1)

### Toggle 主路径 — guard-first(T2-T4 + T4e,P1-1 v2)

`toggleActiveTerminalZoom(api)`:
1. `const p = api.activePanel`;`!p` → return
2. `p.contentComponent !== 'terminal'` → return
3. `p.api.location.type !== 'grid'` → return(floating/popout/edge no-op,P1-3 v2)
4. **通过 guard 后才** `api.hasMaximizedGroup() ? exit : maximize(p)`

⚠️ `hasMaximizedGroup` **不**在 guard 之前查 — 否则 active=非 terminal 时也会 exit 别的 group。

### xterm 跳过(T5)

终端让出判定 `isTerminalZoomHotkey(event)`(按生效绑定、按平台):
- ✅ mac:Shift+Cmd+Enter;其它平台:Shift+Ctrl+Enter → 让出
- ❌ mac 上 Shift+Ctrl+Enter / 其它平台 Shift+Win+Enter → 不让出(照常发回车,不被吞)
- ❌ 用户改绑后原默认键 / 解绑 → 不让出;改绑的新键 → 让出
- ❌ isComposing(IME)/ keyup → 不让出
- 让出后由终端直接执行 `terminal.zoom.toggle` 并截住冒泡(`runTerminalZoomFromKey`):不依赖冒泡到 document 的全局分发
  (后者对来自 xterm textarea 且无 ctrl/meta/alt 的绑定放行,改绑为 F2 时会被吞),也不会被执行两次
- 兄弟包 `shouldSkipXtermKey`(不分平台)保留其自身规范,终端不再使用

### Focus 回路(T6, T6b, T6c)

- `registerTerminalPanelHandles(panelId, handles)` + `focusTerminalPanel(panelId)` / `openTerminalSearch(panelId)` CRUD(两者只调各自句柄;同 id 覆盖时旧 disposer 不误删新句柄)
- DockShell `onDidMaximizedGroupChange isMaximized=false` → `focusTerminalPanel(event.group.activePanel.id)`
- isMaximized=**true** 时**不**调 focus(避免进 zoom 时二次 focus,P2-1 v2)
- dispose 后 focus 返回 false、openSearch no-op,均不 throw(P1-2 v2 stale-safe)

### Tab 退出缩放指示(`tab-maximize-indicator.spec.tsx`)

- tab 上的「退出缩放」按钮 / Escape 退出缩放只在**本 tab 当前所在的组**处于最大化时生效(VSCode:最大化状态只属于实际最大化的组)
- 任一组最大化变化、或面板挪到别的组(弹出到子窗 / 拖到别组;dockview 复用 tab 组件不重挂载)时按当前所在组重新求值:
  从最大化的组弹出面板后,主窗退出最大化,子窗 tab 也不再显示该按钮(e2e:`tests/e2e/dock-group-sizes.spec.ts`)

### Layout 序列化(T7b,P1-2 v1 修正方向)

`sanitizePersistedDockLayout(snapshotWithTerminal)` — read-time sanitizer
**剥离** terminal panel 并修补 grid 树(摘空 leaf/branch、回退 activeView/
activeGroup),保留 editor 等非终端布局;仅当无任何非终端 panel 残留时才返回
`null`(走默认)。详见 [`dock-terminal-layout-strip`](../dock-terminal-layout-strip/README.md)。
zoom 状态不写持久化层(主路径已不动 `explorer.json`,持久化由 dockview 内部
`grid.maximizedNode` 管)。

### i18n(T9)

en/zh/ko 三套 `commands.terminal.zoom.title`:
- `Toggle Terminal Zoom` / `切换终端缩放` / `터미널 확대/축소 전환`

### Safeguards(走 hardcode-regression 兜底,T8)

- PTY / scrollback / sessionId / panelId / windowId 全程不动
- explorer.json layout 写入路径不变(zoom 是运行时 visual-only)
- 0 硬编码(catalog + hardcode-regression scanner)
- 0 设计系统违规(本 topic 不动 UI 组件)

## 测试矩阵


