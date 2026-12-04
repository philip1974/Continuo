# ⌃Tab / ⌃⇧Tab:按组内最近使用顺序切换编辑器

对齐 VSCode `workbench.action.quickOpenPreviousRecentlyUsedEditorInGroup`(⌃Tab)/
`workbench.action.quickOpenLeastRecentlyUsedEditorInGroup`(⌃⇧Tab)的**极简版**:不弹选择器,直接切过去。此前 ⌃Tab 无反应,
上一个 / 下一个编辑器只有按位置的 ⌥⌘← / ⌥⌘→。

1. **命令**:两条命令 id 同 VSCode,三语标题;默认键 `ctrl+tab` / `ctrl+shift+tab`,mac / Windows / Linux 相同(mac 也是 Control)。
   经命令注册表接入快捷键页、命令面板键位显示与冲突判定。
2. **一次导航**:按住修饰键期间连按 ⌃Tab,沿**开始时**组内 MRU 快照依次往后(上一个最近使用 → 再上一个 …,首尾相接),
   **不会**在两个 tab 间来回跳;⌃⇧Tab 往回走,首按直接落到最久未用的 tab。
3. **结束导航**:keyup 时 ⌃ / ⌘ / ⌥ 都已松开、或窗口失焦 → 本次导航结束;下次 ⌃Tab 从新的 MRU 开始(松开后再按一次 =
   回到上一个编辑器,VSCode 同)。期间别处换了活动 tab(点 tab、打开文件)或组内 tab 增删 → 下次按重新开始。
4. **MRU**:导航只把最终落到的 tab 提到组 MRU 最前,途经的 tab 保持原相对顺序(VSCode:在选择器里浏览不改变 MRU)。
   后退 / 前进的导航栈同样只记最后落到的编辑器(BDD: src/__tests__/editor-navigation-history/)。
5. **作用范围**:触发它的窗口的编辑器组(`commandEditorGroupId`;popout 子窗里按作用于子窗的组,两条命令在子窗分发);
   组内 tab < 2 → no-op。编辑器组不是该窗口 dock 的活动面板(焦点在同组终端里)→ 先激活编辑器组面板;切过去的编辑器获焦
   (VSCode:选中后焦点进编辑器,终端里按也一样)。
6. **终端里**:⌃Tab / ⌃⇧Tab 让出(不进 shell),同样切编辑器(VSCode 终端里同)。
7. **冲突比较差异 tab(及设置页等编辑器区面板)挡在编辑器组前面**(第 267 轮):VSCode 差异编辑器是组内编辑器,组 MRU =
   [差异, a.ts, b.ts],⌃Tab 回到 a.ts。这里差异 tab 是同一 dock 组里的另一个面板 → 首按 ⌃Tab 落到被挡住组的**活动 tab**
   (冲突文件,露出并聚焦它),按住 ⌃ 再按沿组 MRU 继续(b.ts …);⌃⇧Tab 首按落到最久未用的。组里只有冲突文件时同样露出它
   (此前沿 MRU 走一步落到 b.ts,只有 a.ts 时无反应)。刻意差异:差异 tab 不在循环里(连按不会回到它)。
   「挡住」按编辑器组面板在**它自己的 dock 组**里判定(`isEditorGroupCoveredByEditorArea`:组面板不是该 dock 组的活动面板,且同
   dock 组里比它更近激活的是编辑器区面板),与窗口活动面板无关(第 268 轮):焦点在同组终端里、终端挡在差异 tab 前 → 同样首按
   露出 a.ts(此前落到 b.ts,只有 a.ts 时无反应、焦点留在终端);只有终端挡着编辑器组 → 不算挡住,照常切到上一个编辑器(第 5 条)。
   dock 组正显示的就是编辑器区面板 → 直接算挡住,不看面板 MRU:重启恢复后 MRU 只收入当时的窗口活动面板(如另一组的搜索),组里
   正显示的差异 tab / 设置页不在其中(第 269 轮:此前按面板创建顺序判成没挡住,⌃Tab 落到 b.ts)。刻意差异:重启前「终端在前、
   差异 tab 在中、编辑器在后」的叠放次序不持久化,重启后只知道终端在最前,按面板创建顺序判定。
   点差异 tab(激活它)→ 它的来源组成为活动编辑器组(VSCode 点差异编辑器激活其所在组;BDD: src/__tests__/editor-groups/),
   多编辑器组时 ⌃Tab 作用于被挡住的那个组,不去动另一个可见组(第 268 轮:此前组 1 从 a.ts 切到 b.ts、组 2 未露出)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/editor-recent-cycle.ts` | 命令常量、导航会话、MRU 改写 |
| `src/panels/Editor/editor-commands.ts` | 命令 spec |
| `src/panels/Terminal/terminal-hotkeys.ts` | 终端让出(`WORKBENCH_RECENT_EDITOR_COMMANDS`) |
| `src/plugins/command-palette/useCommandHotkeys.ts` | popout 子窗分发白名单 |

## 规范

- `editor-recent-cycle.spec.ts`(`covered-editor-group-dock.ts`:差异 tab 挡住编辑器组的 dock 夹具,导航历史规范共用)
- e2e `tests/e2e/conflict-diff-ctrl-tab-back.spec.ts`:差异 tab 上 ⌃Tab → a.ts → b.ts;只有 a.ts 时露出 a.ts;焦点在同组终端里
  ⌃Tab 露出 a.ts;两个编辑器组时点差异 tab 后 ⌃Tab 露出组 2 的 a.ts、组 1 不变
