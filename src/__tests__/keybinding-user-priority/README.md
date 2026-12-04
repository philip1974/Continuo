# keybinding-user-priority

快捷键冲突时**用户设置的绑定优先于默认绑定**(对齐 VSCode:keybindings.json 的用户绑定压过扩展 / 内置默认):

- 全局热键分发表(`useCommandHotkeys` 的 `buildCompiledBindings`)先放有用户 override 的命令,再放默认绑定的命令;
  同一层内保持注册顺序。同一按键命中多条时取表中第一条 → 用户刚设的键生效,原默认命令让出。
- `selectShadowedBindings`:与分发同一张表、同一按键签名(修饰键 + 主键别名归一)算出「冲突落败」的命令 → 胜出者。
  保留键 / 解绑 / 未知修饰符的绑定不入表,不参与冲突。
- 设置 › 快捷键列表:冲突落败的行标注「冲突」(三语),悬停提示由哪个命令响应。
- 录键弹窗:
  - 冲突项是按钮,点击关闭弹窗并把列表搜索框设成该快捷键的引号精确查询(`"ctrl+k"`,只列修饰键集合相同的命令,
    同 VSCode「显示相同的键绑定」与右键菜单;第 188 轮)。
  - 有冲突时 Enter 不保存(须看过警告再点「保存」),提示行相应改为「有冲突,点击「保存」确认保存」,不再写 Enter 保存。
  - 冲突说明按保存后的真实结果给出:本命令会胜出 → 按保存实际走的分支(`hotkeyEditOf`)给理由:写覆盖 →「保存后由本命令响应此快捷键
   (用户设置的快捷键优先于默认)」;恢复默认 →「保存后恢复默认,由本命令响应(本命令先注册)」;录到当前生效键不写 →
    「此快捷键已由本命令响应,保存不作更改;上述命令不响应它」。冲突命令也是用户设置且先注册 →
    「保存后仍由「X」响应,请先在那边解绑」。
  - 胜负只按所录按键(`selectHotkeyWinners`)判断:多默认键命令附加键被别的命令压过,与录主键时的说明无关。
  - 冲突列表列出全部同键命令,不论上下文条件(VSCode `DefineKeybindingWidget.printExisting` 按键查全部条目;第 279 轮 B1:
    此前一有条件一无条件的同键命令不列,给「切换状态栏」录 ⌘F 无警告,保存后无条件的用户绑定在编辑器里盖住「查找」);
    胜负按「完全覆盖」(`whenCoveredBy`)判;条件只部分重叠 / 互斥、本命令压不过的
    冲突命令保存后仍在部分上下文响应 → 说明改为「「M」与本命令的生效条件只部分重叠,在部分上下文中仍会响应它」,不写「不再响应」。
  - 冲突命令保存前就不响应(如本命令有一条等于默认键的多余覆盖,录回默认键删覆盖)→「保存后仍由本命令响应此快捷键;上述命令不响应它」。
    仅当本命令保存前确实响应所录按键;本命令保存前也不响应 → 按保存分支(写覆盖 / 恢复默认)说明。
  - 多个条件只部分重叠的冲突命令 → 逐个加引号、按界面语言用连接词连接(`Intl.ListFormat` conjunction:en「“A” and “B”」/
    「“A”, “B”, and “C”」,zh「「A」和「B」」,ko「“A” 및 “B”」)、用复数句式。

### 面板 / 终端与全局分发一张表裁决(`panel-arbitration.spec.tsx`、`terminal-vscode-parity/skip-shell-hotkeys.spec.ts`)

对齐 VSCode(一张 keybinding 表裁决,一键一个动作):`winningCommandFor(event, commands, platform, overrides)` 与全局分发、
「冲突」标注同表同序(`buildCompiledBindings`,同签名第一条胜出)。

- 编辑器面板 `onKeyDown` 只在胜出命令是保存 / 下一个 / 上一个编辑器时就地处理;别的命令占了该键(如新建终端绑到 ⌘S 并胜出)
  → 面板不保存,由全局分发执行那个命令(只执行一次)。编辑器内容已处理的键(`defaultPrevented`,如保存改绑到 ⌘D / ⌘/
  时 CodeMirror 的选中下一处 / 切换注释)面板与全局分发都不再保存。
- 终端只在胜出命令是清屏 / 关闭 / 保存(再按 VSCode 让出规则:关闭 / 保存须带 Meta)或缩放 / 搜索时让出;⌘K 绑给别的命令
  并胜出 → 终端不清屏。命令尚未注册时按约定默认键兜底(`withDefaultCommands`)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/command-palette/useCommandHotkeys.ts` | 分发表排序、`selectShadowedBindings`、`winningCommandFor` / `withDefaultCommands` |
| `src/panels/Editor/EditorPanel.tsx` | 面板 onKeyDown 按胜出命令处理 |
| `src/panels/Terminal/terminal-hotkeys.ts` | 终端让出按胜出命令判定 |
| `src/plugins/command-palette/format-hotkey.ts` | `hotkeyFilterQuery`(按键过滤的搜索串,与列表 haystack 同一形式) |
| `src/plugins/settings/KeybindingsTabContent.tsx` | 「冲突」标注、按快捷键过滤 |
| `src/plugins/keybindings/KeybindingCaptureModal.tsx` | 冲突按钮、提示行、冲突说明 |

e2e:`tests/e2e/hotkey-conflict-first-wins.spec.ts`(用户 override 胜出)、`tests/e2e/keybinding-capture-conflict.spec.ts`。
