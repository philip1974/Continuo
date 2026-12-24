# 状态栏光标位置「行 X，列 Y」

此前状态栏只有行数 / 词数 / 字符数统计,没有光标位置。对齐 VSCode `status.editor.selection`(editorStatus.ts,右侧,优先级 100.5:
在缩进 / 编码 / 行尾项之前)。

1. **文案**(照抄 VSCode 本地化;zh 的括号按本项目中文排版规范用全角 —— VSCode 原文为半角「 (已选择12)」/「(已选择 9 个字符)」,`i18n-en-zh-ko` 守护;`singleSelection` / `singleSelectionRange` / `multiSelection` / `multiSelectionRange`):
   - 单个光标:`Ln 16, Col 1` /「行 16，列 1」/「줄 16, 열 1」;
   - 单个选区有选中:`Ln 16, Col 1 (12 selected)` /「行 16，列 1（已选择12）」/「줄 16, 열 1(12 선택됨)」;
   - 多个光标:`3 selections` /「3 选择」/「3 선택 항목」;有选中:`3 selections (9 characters selected)` /「3 选择（已选择 9 个字符）」/
     「3 선택 항목(9자 선택됨)」。
2. **行列**取主选区的头(光标所在处);**列是可视列**:tab 跳到下一个制表位(按文档 tabSize,随状态栏缩进项变化),其余每个码点算 1
  (VSCode `CursorColumns.toStatusbarColumn`)。**已选字符数**按码点,换行按文件行尾计(CRLF 算 2;`getCharacterCountInRange`)。孤立的高代理项自己算 1 个,不吞掉后面的字符 / 换行。
3. 随光标移动 / 选区 / 打字 / 改 tab 宽度即时更新;显示主窗编辑器组活动 tab 的视图(同一文件在两个组各自一份)。
   外部只改了行尾(另一组「更改行尾序列」、磁盘重载只换了换行)时视图不派发事务,也按新行尾重算已选字符数 —— 回到该组显示的是
   新行尾下的数(VSCode 激活编辑器时 `updateStatusBar` 无条件重算;单视图外部只改行尾 VSCode 不立即重算,这里一并重算,更准确)。
4. **点击** → 转到行/列(`workbench.action.gotoLine`,同 ⌃G),悬浮提示「Go to Line/Column」/「转到行/列」/「줄/열로 이동」。
5. **只在行编辑器里显示**:代码编辑器、Markdown 源码模式与搜索编辑器结果区(第二百六十一轮 B 组,见 `search-editor/README.md` 契约 7);保存冲突差异 tab 活动时显示「你的版本」的位置(VSCode getCodeEditor 取修改侧;第 284 轮 B 组,见 `editor-save-conflict-compare/` 契约 8);Markdown 编辑 / 预览模式(Milkdown)、图片 tab、终端等非编辑器面板不显示
  (VSCode 的 Markdown 预览同样没有该项)。窄宽时比缩进 / 编码项更晚隐藏(容器 < md;VSCode 优先级 100.5 高于缩进 100.4)。
6. 保留原有的行数 / 词数 / 字符数统计项(本项目既有设计),位置项是新增的独立项。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/editor-selection-status.ts` | 位置 / 可视列 / 选中字符数计算(纯函数)、按「组 + tab」登记的 store、文案 key |
| `src/panels/Editor/CodeEditor.tsx` | 选区 / 内容 / tab 宽度变化时登记,卸载时移除 |
| `src/panels/SearchEditor/SearchEditor.tsx` | 结果区选区 / 内容变化时登记,卸载时移除 |
| `src/shell/StatusBar.tsx` | `EditorSelectionItem` |

## 规范

- `statusbar-selection.spec.tsx`:可视列 / 字符数、三语文案、随编辑器更新、外部只改行尾后重算、点击转到行、Milkdown 不显示
- e2e `tests/e2e/editor-split.spec.ts`:两组同一文件,组 1 改 CRLF 后回到组 2「已选择 N」按 CRLF 计
- e2e `tests/e2e/statusbar-editor-selection.spec.ts`:真实鼠标点击正文 / 拖选后状态栏文案,点击项打开转到行
