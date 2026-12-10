# 鼠标多光标修饰键对齐 VSCode(⌥ 单击添加光标)

此前代码编辑器沿用 CodeMirror 默认:⌘(Windows / Linux Ctrl)单击添加光标,⌥ 拖动 / ⌥ 单击是列选择 —— 已有多个光标时 ⌥ 单击
会清掉其它光标(被当成单点列选择)。VSCode `editor.multiCursorModifier` 默认 `alt`,与之相反。

1. **⌥ 单击添加光标**(Windows / Linux Alt 单击):在单击处新增一个光标,保留已有光标 / 选区;⌥ 拖动添加一段新选区
   (VSCode `_createCursor` / `_lastCursorMoveToSelect`)。只按 ⌥,同时按 ⇧ / ⌘ / Ctrl 时不算。新光标追加在后,**主光标仍是
   原光标**(VSCode 同:Esc 回到原光标、状态栏显示原光标位置;CodeMirror 把新加的设为主选区)。
2. **⌘ / Ctrl 单击不添加光标**:普通单击(移动光标);留给打开链接 —— Markdown 源码模式里 ⌘ 单击链接跳转(`markdown-anchor-links`)
   不受影响(VSCode 中 ⌘ 单击 = 转到定义 / 打开链接)。
3. **列选择 = ⇧⌥ 拖动**(Windows / Linux Shift+Alt 拖动,VSCode multiCursorModifier=alt 时的列选择);只按 ⌥ 拖动不再是列选择。
   VSCode 的中键拖动列选择不做(Linux 中键是粘贴主选区)。
4. **不再显示十字光标**:CodeMirror 按住 ⌥ 时显示的十字光标是其列选择的提示,VSCode 没有 → 去掉。
5. 不加 `editor.multiCursorModifier` 设置(VSCode 可改为 ctrlCmd):先对齐默认,需要时再加。
6. **列选择的范围照 VSCode `ColumnSelection.columnSelect`**(`codemirror-column-select.ts`;CodeMirror `rectangularSelection`
   给范围内每行都加选区、短行加在行尾,主选区是最后一行):列宽 > 0 时跳过两列都超出行尾的短行,全部被跳过 → 各行行尾一个光标;
   竖直拖(列宽 0)不跳过,短行光标落在行尾。**起点是已有主光标的锚点,不是按下处**(VSCode multiCursorModifier=alt 时 ⇧⌥ 按下 /
   拖动都走 `_columnSelect(doColumnSelect=true)`,`ColumnSelect` 取 `getCursorColumnSelectData()`:无列选择时是主光标
   `selectionStart`,紧接上次列选择时是那次的起点 —— 那次的主选区锚点就在该起点,结果相同):第 2 行第 2 列有光标时 ⇧⌥ 单击第 5 行
   第 5 列 → 行 2–5 各选列 2→5;连续 ⇧⌥ 单击 / 拖动都从首次列选的起点拉。紧接行号栏选行(行模式,`selectionStart` 是进入行
   整行)时起点是**进入行行首**(`selectionStart.getStartPosition()`,复用行号选行记录的起点区间):行号从第 3 行上拖到第 2 行
   (锚点在第 4 行行首)后 ⇧⌥ 单击第 5 行第 3 列 → 行 3–5 列 0→3。刻意差异:双击选词(`editor-word-navigation`)/ 三击选行后**向上**拖,
   锚点在词尾 / 行尾且没有记录进入区间,起点仍取锚点(VSCode 取词首 / 行首);不拖或向下拖时锚点即词首 / 行首,结果相同。(VSCode 以按下处为起点的是中键拖动 / 开着
   `editor.columnSelection` 的普通拖动,这里都没有。)每行锚点在起点列、头在鼠标所在列;主光标是起点行(从右下往左上拖,Esc
   留下最下面一行的选区)。列按 VSCode `CursorColumns` 的可见列算:全角 / 表情占 2 列,列落在 tab / 宽字符中间取较近一侧
   (CodeMirror `countColumn` / `findColumn` 宽字符算 1 列、tab 中间取 tab 之后 → 中文行、tab 缩进行会被当短行跳过)。按视图行
   处理:行首被折叠隐藏的行跳过(VSCode 视图行里没有它们),选区不进折叠、折叠不被展开;CodeMirror 花括号折叠把 `}` 所在行接在
   折叠首行之后显示,该行行首同样隐藏 → 也跳过(VSCode 的 `}` 自成一行,会加选区)。
7. **文本拖放落在被拖选区上不执行**(`codemirror-drag-drop-guard.ts`,VSCode `DragAndDropController._onEditorMouseDrop`):从本编辑器
   拖起选中文字,放回选区内部或首尾边 → 不移动(CodeMirror 原先照常执行:选区塌缩、多一步撤销),选区保持;按住复制修饰键
   (mac ⌥,其它 Ctrl)放在选区内部也不执行(原先复制进自己中间),放在首 / 尾边 → 复制到选区旁。只管本编辑器拖起的文本,
   文件拖放与从别的编辑器拖来的文本不受影响。

8. **Markdown 编辑模式代码块同样**(第 266 轮 B 组):Crepe 代码块扩展列表里的 basicSetup 换成同一套多光标鼠标配置
   (`withCodeBlockBasicSetup`,`codemirror-basic-setup.ts`),此前 ⌥ 单击不加光标(列选择)、⌘ 单击加光标。

9. **多光标数量上限 1000**(第 287 轮 A1;`codemirror-multi-cursor-limit.ts`,VSCode `CursorsController.setStates` 的
   `editor.multiCursorLimit`):任何事务结果的选区数超过 1000 → 截断为 1000 个,并提示「光标数量已限制为 1000。」(warning toast,
   同一手势只提示一次:拖动中每次移动 / 按住 ⌥⌘↓ 连发都超限时不重复,之后有未超限的选区变化才算新的一次)。在选区层统一兜底,
   所有入口都受约束:⇧⌥ 列选择(单击 / 拖动)、⌥⌘↑ / ↓、⌥ 单击 / 拖动加光标、程序化设置选区;代码编辑器、Markdown 源码模式与
   Markdown 代码块同一套。保留规则照 VSCode「保留光标状态列表前 N 个(追加光标时主光标在首、原有光标在新加的之前;整体替换时
   列表从起始行起)」:事务是追加(事务前的选区都还在,如 ⌥⌘↓、⌥ 单击)→ 事务前的主选区、事务前已有的选区优先,其余按文档顺序离
   事务前主选区近的,且事务前的主选区仍为主(第 288 轮:CodeMirror ⌥ 单击把新光标设为主,截断曾以它为中心丢掉原主光标);整体替换
   (如 ⇧⌥ 列选择覆盖原有选区)→ 从事务后的主选区起按文档顺序就近连续保留(第 288 轮:曾因优先保留事务前已有的选区而断档)。
   → 列选择留起始行起往鼠标方向的 1000 行,⌥⌘↓ / ⌥ 单击在已满时新加的被截掉、主光标不变。查找控件 ⌥Enter /
   「全部」/ 查找框 ⇧⌘L 与编辑区 ⇧⌘L 的「超过上限不选、选区不动」先于截断判断,上限同为最多 1000 个(此前最多 1001 个)。
   刻意差异:VSCode 默认上限 10000、可设置;CodeMirror 多光标输入经 changeByRange(O(n²)),一万个光标输入一个字符仍冻结数秒
   (实测 ⇧⌥ 单击 10001 行后输入 Z 最长帧 8.4s)→ 取 1000、不加设置项。

10. **单击放置光标后最小滚动露出**(第 323 轮 B 组;`revealOnPointerDown`,`codemirror-basic-setup.ts`):单击 / ⇧ 单击 / 双击 /
    三击按下后选区变了 → 主光标就近滚入视口(VSCode `mouseHandler` 按下时 `_dispatchMouse(…, Minimal)` → `MoveTo` 等
    `revealAllCursors`)。此前 CodeMirror 的指针选择不带滚动:点视口底边只露出一半的行,光标落在那里却不滚。⌥ 单击加光标不滚
    (VSCode `CreateCursor` 同);选区没变(点在光标原处、按下开始拖放已有选区)不滚;只管按下这一刻,拖选中仍由 CodeMirror 自动滚动。

## 规范

- `../editor-cursor-options/markdown-code-block-options.spec.ts`:Markdown 代码块(真实 Crepe)⌥ 单击加光标、⌘ / Ctrl 不加、⇧⌥ 才列选择;
  e2e `tests/e2e/markdown-code-block-editor-options.spec.ts`
- `multicursor-modifier.spec.ts`:单击添加选区 / 列选择的修饰键判定、⌥ 单击加光标不改主光标、十字光标不出现、Markdown 链接 ⌘ 单击仍跳转
- `column-select.spec.ts`:列选择跳过短行、全短各行行尾、竖直拖不跳过、反向拖的锚点 / 头 / 主光标;起点是已有光标(⇧⌥ 单击 /
  拖动、有选区取锚点、连续 ⇧⌥ 单击沿用首次起点、行号选行后取进入行行首);中文 / 表情行 2 列、tab 行取较近一侧;拖过折叠跳过隐藏行、折叠保持
- `click-reveal.spec.ts`:单击 / ⇧ 单击改了选区后主光标就近滚入、⌥ 单击加光标 / 右键不滚、选区没变不滚;e2e
  `tests/e2e/editor-cursor-reveal.spec.ts`(单击半露底部行后完整可见)
- `drag-drop-guard.spec.ts`:拖放落在被拖选区内 / 边上不执行、复制只在首尾边执行、选区外照常移动
- `multi-cursor-limit.spec.ts`:⇧⌥ 上 / 下拖超过 1000 行截断(主光标与保留范围)、恰好 1000 不截断、⌥⌘↓ / ⌥ 单击在已满时新光标被截掉、
  真实 ⌥ 单击路径(新选区为主)已满时主光标仍是原光标、列选择整体替换原有选区时连续保留不断档、程序化设置截断、提示每次手势一次、截断后输入只改 1000 处、Markdown 代码块同样截断;e2e `tests/e2e/editor-find-large-file.spec.ts`
  (⇧⌥ 单击 5001 行 → 1000 个光标、有提示、输入不冻结)
- e2e `tests/e2e/editor-text-commands.spec.ts`:⌥ 单击加光标后 Esc 回到原光标;⇧⌥ 拖动后键入短行不变、反向拖 Esc 留起始行;
  ⇧⌥ 单击 / 拖动从已有光标拉出列选区;
  中文行按 2 列选中;拖过折叠后折叠仍在、只在可见行键入
