# 转到行 / 列(⌃G,Quick Open `:`)

对齐 VSCode `workbench.action.gotoLine` 与 Quick Open 的 `:` 前缀(GotoLineQuickAccessProvider)。此前 ⌃G 无反应、随后键入的
`300⏎` 写进正文;只有 CodeMirror 自带的 ⌘⌥G 小面板,命令面板搜不到,⌘P 不认 `:行号`。

1. **命令**:`workbench.action.gotoLine`,三语标题「转到行/列…」,默认键 `ctrl+g` —— mac 是 ⌃G(Control,不是 ⌘),
   Windows / Linux 是 Ctrl+G(VSCode 同)。经命令注册表接入快捷键页(改键 / 解绑 / 冲突)、命令面板键位显示、
   `isHotkeyShadowed` / `resolveDisplayHotkey`;Modal / 菜单打开时不分发(全局分发同一规则)。
2. **执行** → 打开 Quick Open 并预填 `:`(命令面板开着则先关掉,两 picker 互斥);光标在 `:` 之后,接着键入的数字进输入框,
   不进编辑器正文。
3. **`:` 模式**(⌃G 预填,或在 ⌘P 里手动键入 `:`):
   - 目标 = 打开 Quick Open 前获焦的文本编辑器视图(编辑器组之外的冲突比较两侧 —— 含只读的磁盘版本 —— 与搜索编辑器结果;
     VSCode 差异编辑器里转到行同样作用于获焦的一侧),否则触发窗口的编辑器组(被冲突比较 / 设置页等编辑器区面板挡住时不算)的
     活动文本编辑器(CodeMirror 视图)—— 与文本命令同一规则(`commandTextTarget`,editor-text-commands);Enter 后焦点回到该视图
     (第 208 轮 A1:此前只看编辑器组,冲突比较 / 搜索编辑器获焦时 ⌃G 无作用);活动 tab 是搜索编辑器而焦点不在结果区(点状态栏
     位置项、查询框里 ⌃G)→ 目标为其结果区(第 262 轮 A1;VSCode getActiveCodeEditor 取 SearchEditor.getControl();此前提示「请先打开
     文本编辑器」);触发窗口的活动面板是冲突比较差异 tab 而焦点不在两侧正文(点状态栏位置项、焦点在工具栏)→ 目标为「你的版本」
     (第 284 轮 B 组;VSCode getCodeEditor 对差异编辑器取修改侧,状态栏位置项显示的也是它);编辑器组被同 dock 组的**终端 / 输出**挡住 → 照常作用于其活动文本编辑器(视图 DOM 摘下也从编辑器状态取),
     Enter 先露出编辑器组再定位,预览期间不露出(与大纲 / ⇧⌘O 同一规则 `isEditorGroupCoveredByEditorArea`;VSCode 转到行作用于
     活动编辑器,与焦点在终端无关;第 269 轮 A1,此前提示「请先打开文本编辑器」、输入行号无反应;活动 tab 是搜索编辑器时同样
     取其结果区并先露出编辑器组,第 270 轮 A1);被冲突比较差异 tab 挡住、而活动面板是终端(终端在同 dock 组最前把差异 tab 也挡住,
     或在别的 dock 组获焦)→ 目标为该差异 tab 的「你的版本」,被挡住时 Enter 先露出差异 tab(第 285 轮 A1;VSCode 焦点在终端时转到行
     作用于差异编辑器修改侧;此前提示「请先打开文本编辑器」);被设置页等编辑器区面板挡住
     (同组终端在更前面也算)→ 提示先打开文本编辑器(`gotoLineTextTarget`);
   - `:N` / `:N:C`(也认 `N,C`、`N#C`;负数行从末尾数,`:-1` = 最后一行)→ 列表只有一行「转到第 N 行。」/「转到第 N 行第 C 个
     字符。」,**实时预览**:目标居中、该行加 `.cm-rangeHighlight` 整行淡底,焦点留在输入框;预览**不移动光标**(VSCode
     `gotoLineQuickAccess` updatePickerAndEditor 只 `revealRangeInCenter` + `rangeHighlight`)—— 光标不进折叠区,折叠不被展开
     (逐键输入经过的中间行号也不会);输入变回无效 → 清掉高亮、回到打开前的滚动位置;选择器关闭即清掉高亮,模块加载中才落地的
     预览作废(第 181 轮 B1:此前预览移光标,折叠 10–30 行后 `:20` Esc 折叠没了、`:150` 回车第 10 行折叠被展开);
   - 行号越界夹到 `[1, 行数]`,列超出行长落在行尾(按产品要求夹取;VSCode 越界时不跳);列落在代理对(emoji)中间时退到它之前(VSCode validatePosition);
   - 只有 `:` / 没有数字 → 提示「当前行:L,字符:C。键入要导航到的行号(介于 1 和 N 之间)。」,不移动;
   - **Enter** → 关闭 Quick Open,光标落到目标、居中,焦点回到编辑器(从命令面板执行也一样);目标在折叠里 → 该折叠展开
     (VSCode gotoLocation `setSelection` 同);
   - **Esc** 取消(或删掉 `:` 回到文件搜索)→ 清掉高亮,滚动位置回到打开前,光标与折叠原样(VSCode:未确认则恢复视图状态);
     从 `@` 预览改成 `:` 再 Esc 同样回到打开 Quick Open 前的位置,不停在 `@` 预览滚到的位置(`@` / `:` 共用本次打开前
     记下的滚动位置;第 182 轮 A1;
     `markdown-outline/goto-symbol-quick-open.spec.tsx`);
   - 没有活动文本编辑器(无 tab、图片、Markdown 编辑 / 预览模式)→ 提示「请先打开文本编辑器，然后再转到行。」,Enter 无动作;
   - 无工作区时同样可用(不显示「请先打开工作区」)。
4. **CodeMirror 键位去冲突**(`codemirror-basic-setup.ts`):去掉 basicSetup 的 `Mod-Alt-g`(自带转到行小面板);`Mod-g` /
   `Shift-Mod-g`(查找下一个 / 上一个)只在 mac 保留(⌘G / ⇧⌘G);Windows / Linux 的 Ctrl+G 不再被 CodeMirror 当查找下一个
   吞掉(VSCode Win/Linux 的查找下一个是 F3 / 查找框内 Enter,F3 / ⇧F3 照旧)。
5. **终端里**:⌃G 不让出,照常进 shell(VSCode commandsToSkipShell 不含 gotoLine)。popout 子窗不分发(Quick Open 画在主窗,
   与 ⌘P 同一规则)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/quick-open/goto-line.ts` | `:` 查询解析、夹取(纯函数) |
| `src/plugins/quick-open/use-goto-line.ts` | 目标解析、实时预览、Enter 跳转、取消恢复、提示文案 |
| `src/plugins/quick-open/QuickOpenModal.tsx` | `:` 模式下的列表 / 提示与 Enter |
| `src/panels/Editor/editor-commands.ts` | `GOTO_LINE_COMMAND`、`openGotoLine` 与命令 spec |
| `src/panels/Editor/codemirror-basic-setup.ts` | 去掉冲突查找键的 basicSetup |
| `src/panels/Editor/scrollToLine.ts` | 跳行(Enter 确认) |
| `src/panels/Editor/markdown-symbol-navigation.ts` / `codemirror-symbol-reveal.ts` | 预览:整行高亮 + 居中(与 `@` 共用 `.cm-rangeHighlight`) |

## 规范

- `goto-line-parse.spec.ts`:解析与夹取
- `goto-line-command.spec.ts`:命令注册、执行、⌃G 分发、终端不让出
- `goto-line-quick-open.spec.tsx`:Quick Open `:` 模式(预览 / Enter / Esc / 越界 / 无编辑器 / 折叠不被预览展开 / 编辑器组被挡住);e2e
  `tests/e2e/goto-line.spec.ts`「终端挡住编辑器组…」、`tests/e2e/search-editor.spec.ts`「终端挡住搜索编辑器…」
- `codemirror-keys.spec.ts`:CodeMirror 键位去冲突
- `goto-line-stale-doc.spec.tsx`(边界审计第 196 轮):`:行号` 开着时文档被外部重载变短 → Enter 按此刻的文档夹取到末行(此前面板关闭、光标原地不动、无提示)。

- 照 VSCode 1.108+ gotoLineQuickAccess parsePosition:数字段按位置取(第 1 段行、第 2 段列;`:,5` / `:x,5` 第 1 段不是数字 → 不跳,`:5:x:7` 列不取 7);行 0 照样跳到第 1 行;列负数从行尾数;列按可视列(tab 按 tabSize 展开,夹到 [1, 可视宽度 + 1] 后换成字符列)。可视列换算挪到纯模块 `src/panels/Editor/visible-columns.ts`(与加光标、列选择共用)。(边界审计第 338 轮,`goto-line-visible-column.spec.tsx`、`goto-line-positional-parts.spec.tsx`)
