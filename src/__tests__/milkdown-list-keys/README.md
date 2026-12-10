# milkdown-list-keys

行为契约:**Markdown 编辑模式(Milkdown)里列表与块的键盘操作与常见编辑器一致,不写出编辑器里看不见的内容。**

## 背景(第七十二轮审计 B 组)

- B3:无法缩进的位置按 Tab → Crepe 的缩进插件(size 4)在光标处插 4 个空格,段首的保存成 `&#x20;   `(重新打开就没了)。
- B7:任务列表勾选框(Crepe ListItem 的 `.label-wrapper`,contenteditable=false 的图标)对读屏和键盘不可用。
- B8:编辑模式 ⌥↑ / ⌥↓ 不能移动列表项 / 块(源码模式 ⌥↑ / ⌥↓ 是移动行)。

参照:VSCode 源码编辑 ⌥↑ / ⌥↓(editor.action.moveLinesUp/DownAction);Typora 的 Tab 只缩进列表(段落 Tab 不插空白);
Notion ⌘Enter 切换待办勾选;WAI-ARIA checkbox 模式(role="checkbox" + aria-checked + 可访问名称)。

## 行为

- **Tab**:表格里见 `milkdown-table-editing` / `editor-markdown-writing-keys`;代码块里照旧(代码缩进)。其余位置:
  列表项里 → 缩进(sink);缩不进去(首项 / 已是最深)→ 不动;段落 / 标题等 → 不动,不插空格(按键仍由编辑器吞掉,焦点不离开编辑区)。
  刻意差异:段中按 Tab 也不再插 4 个空格(Markdown 里段中连续空格渲染时折叠,插了也看不出;Typora 段落 Tab 同样不插)。
- **⌥↑ / ⌥↓**:所在「单位」与上 / 下一个同级兄弟对调,对应源码模式移动行 —— 表格里是所在行(表头不动,数据行不移进表头;另有
  ⌥⌘↑ / ⌥⌘↓ 只在表格里移动行)、列表里是所在列表项(同一列表 / 子列表内,带着子列表,任务勾选保留)、其余是文档顶层或引用里的块
  (段落、标题、整个列表……)。选区跨同级多个单位 → 一起移动;到头不动;光标 / 选区跟着走;一步事务,撤销一次还原;
  未改动的块原样写回(原文块按节点认)。
- **任务勾选**:⌘Enter(Windows / Linux:Ctrl+Enter)在任务列表项里切换勾选(表格里 ⌘Enter 仍是跳出表格,两者按上下文区分);
  光标在任务项(或表格)里的链接文字上时只做这件事,不再同时打开链接(这次按键改了编辑器状态 → 外层「⌘Enter 打开链接」让路;
  不能看 defaultPrevented,可编辑 ProseMirror 对任何 Enter 都 preventDefault);普通段落里的链接 ⌘Enter 照常打开。
  `markdown-link-keyboard/link-keyboard-task-item.spec.tsx`、e2e `markdown-link-targets.spec.ts`);
  勾选框(构建期补丁)role="checkbox"、aria-checked 随状态、可访问名称(三语「任务已完成」);读屏 / 键盘激活(click 且 detail = 0)
  切换;鼠标仍由 pointerdown 切换(不重复)。只读预览:aria-disabled,点击 / 按键都不改文件。普通列表项没有 checkbox 语义。
- **从中间拆开有序列表**(第 324 轮 B4):回车退出列表(空项再按回车)、⇧Tab 提出中间项、在列表中间插入块,把一个有序列表
  拆成两段时,后半段接着前半段编号(起始号 = 前半段起始号 + 前半段项数;Word / Google Docs 同),不复制前半段的起始号
  (prosemirror-transform 拆外层节点时复制原属性:`5. a 6. b 7. c 8. d` 在 b 后连按两次回车曾保存成 `5) c 6) d`,现为
  `7) c 8) d`,c / d 原序号不变;两段相邻同为 `.` 会被读成一个列表,后段换 `)` 是已有规则)。只认同一批事务里由同一原列表
  拆出、起始号仍等于原列表起始号的后段;外部重载 / 撤销重做 / 不进撤销栈的事务不动(撤销把并成一个的两个列表还原时不改后一个的起始号);与拆分同一步撤销。实现:`milkdown-writing-keys`
  的 `continueSplitOrderedLists`(appendTransaction)。
- 只读预览里以上按键都不处理。

## Specs

| File | 覆盖 |
|---|---|
| `list-keys.spec.tsx` | 真实 Crepe(jsdom,MilkdownEditor 同序列化配置):Tab 段首 / 段中 / 标题不插空格、列表首项不动、可缩进项缩进、只读;⌥↑ / ⌥↓ 列表项(带子列表、光标跟随、到头)、子列表 / 任务项、顶层块 / 引用内、多项选区、撤销、只读;⌘Enter 切换任务、普通项 / 段落不处理、只读;有序列表中间回车退出 / ⇧Tab 提出项后后半段接着编号、撤销、非拆分的相邻列表不动 |
| `tests/e2e/markdown-edit-fidelity-r324.spec.ts` | 真实 Electron:有序列表中间连按两次回车后保存,读回文件后半段保持原序号 |
| `../milkdown-table-editing/table-block-patches.spec.tsx` | 勾选框 role / aria-checked / 名称,detail = 0 的 click 切换,只读 aria-disabled 不改 |
| `tests/e2e/markdown-table-editing.spec.ts` | 真实 Electron:段首 Tab 不写 `&#x20;`、⌥↑ 移动列表项、勾选框读屏语义与 ⌘Enter 切换后保存 |

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/milkdown-block-move.ts` | `moveBlock`(⌥↑ / ⌥↓、⌥⌘↑ / ⌥⌘↓)、`toggleTaskItem`(⌘Enter) |
| `src/panels/Editor/milkdown-writing-keys.ts` | 键位接线;`plainTab` |
| `scripts/vite-milkdown-link-href.ts` | list-item-block 构建期补丁(勾选框语义与键盘激活) |
| `src/panels/Editor/MilkdownEditor.tsx` | 勾选框 / 表格按钮文案(listItemBlockConfig / tableBlockConfig) |
