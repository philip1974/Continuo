# hotkey-menu-suppression(菜单开着时不执行工作台快捷键;菜单失焦即关)

行为契约(对齐 VSCode 上下文菜单:菜单开着时按键由菜单处理、不在背后操作编辑器;菜单失焦即关闭):

- **按键落在打开的菜单里(事件目标在 `[role="menu"]` 内)时,工作台快捷键一律不执行,也不 `preventDefault`**
  (方向键 / Esc / Enter 交给菜单)。菜单包括 Radix 右键菜单(资源管理器 / tab / 终端,portal 到所在文档 body,
  打开即把焦点移入菜单)与自研 DropdownMenu(Explorer / dock 组头部「⋯」)。判定 `isInsideMenu`(`src/lib/menu-focus.ts`)
  不用 `instanceof`,popout 子窗的菜单同样认。
  - 全局分发(`useCommandHotkeys` 主窗 + popout 子窗):右键菜单开着按 ⌘W 不关背后的编辑器,⌘1 / ⌘\ 不执行。
  - 编辑器面板 `onKeyDown`:tab 右键菜单 portal 出去,但 React 事件沿组件树冒泡到面板 → ⌘S 不保存。
  - 搜索视图根 `onKeyDown` / `onKeyDownCapture`(第 257 轮):结果行右键菜单开着 → ⌘Enter(Alt+Enter)不在编辑器中打开结果,
    ⌥⌘C / ⌥⌘W / ⌥⌘R 不切换背后的搜索选项;菜单关闭后照常(规范在 `list-context-menus/search-context-menu.spec.tsx`)。
    同类核查(组件树中右键菜单 / DropdownMenu 的祖先上的键盘处理器):资源管理器树(查找条开着时行菜单里 Esc 不关查找条)与
    编辑器 tab 栏 tablist(菜单里方向键不把焦点移到 tab)经真机探针确认不受影响;设置项 / 快捷键行 / 终端 / 大纲 / 输出 /
    dock tab 的菜单不在任何键盘处理器之下。
  - Quick Open / 命令面板开关键(⌘P / ⌘⇧P):不打开。
  - 应用菜单 accelerator(⌘O 等,renderer 未 preventDefault 时由 main 经 RUN_MENU_COMMAND 回到 renderer):任一文档
    焦点在菜单里 → 不执行。
- **DropdownMenu 失焦即关**:焦点移到菜单与触发按钮(及调用方给的「内部」元素)之外(含 body / 窗口失焦)→ 关闭;
  菜单容器 `tabIndex=-1`,点菜单内空白不算失焦。
- **DropdownMenu 文档级 Esc**:焦点不在菜单里时按 Esc 也关闭;焦点仍在菜单内 → 关闭并还给触发按钮。
- **Radix 右键菜单(资源管理器 / 终端 / tab 与列表行)菜单所在窗口失焦即关**(第 190 轮,VSCode `contextMenuHandler.ts`
  targetWindow BLUR → hideContextView):切到别的应用、别的窗口(含 popout 子窗与主窗之间)→ 菜单关闭(卸载内容,焦点按
  各菜单的关闭规则还原)。监听挂在菜单所在窗口(popout 子窗的菜单监听子窗),菜单关闭即移除;菜单内元素之间移焦不算。
  与外部拖入关闭共用 `src/lib/menu-surface.ts` `useDismissContextMenu`(Radix DismissableLayer 不监听 window blur)。
- **右键菜单 ↑↓ 到头回绕**(VSCode 菜单同;DropdownMenu 本就回绕):末项 ↓ 回到首项、首项 ↑ 到末项(`Menu.Content loop`,
  置灰项跳过)。源码守护:`src` 下每个 Radix `ContextMenu.Content` / `SubContent` 都带 `loop` 并挂 `useDismissContextMenu` 的 ref。

## 模块

| 文件 | 职责 |
|---|---|
| `src/lib/menu-focus.ts` | `isInsideMenu(target)` |
| `src/plugins/command-palette/useCommandHotkeys.ts` | 分发 handler 判菜单 |
| `src/panels/Editor/EditorPanel.tsx` | 面板 onKeyDown 判菜单 |
| `src/panels/Search/SearchPanel.tsx` | 视图根 onKeyDown / onKeyDownCapture 判菜单 |
| `src/plugins/picker/use-picker-toggle-hotkey.ts` | ⌘P / ⌘⇧P 判菜单 |
| `src/shell/menu-commands.ts` | 应用菜单命令判各文档焦点 |
| `src/lib/dropdown-menu.tsx` | 失焦关闭 + 文档级 Esc |
| `src/lib/menu-surface.ts` | `useDismissContextMenu`:右键菜单所在窗口失焦 / 外部拖入即关闭 |

规范:`hotkey-menu-suppression.spec.tsx`(快捷键抑制、DropdownMenu);`context-menu-loop-blur.spec.tsx`(三种右键菜单回绕、
window blur 关闭与监听移除、源码守护)。

e2e:`tests/e2e/hotkey-menu-suppression.spec.ts`(资源管理器右键菜单开着按 ⌘W 不关编辑器;「⋯」菜单开着按 ⌘B 不切侧栏、
焦点留在菜单,Esc 关闭并还焦点;焦点被移走 → 菜单关闭)。
