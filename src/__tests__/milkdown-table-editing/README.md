# milkdown-table-editing

行为契约:**Markdown 编辑模式(Milkdown)里的表格像所见即所得编辑器(Typora / Notion)一样可编辑,任何编辑都不会把表格的行列结构写坏。**

## 背景(第七十二轮审计 B 组:表格与结构化编辑)

- B1(数据):单元格里粘贴多行纯文本 → 编辑器里看着正常,保存时换行写进表格行,重开后拆行错位;粘贴纯文本列表 → 当场拆成两张表;
  粘贴多段 HTML → 多出列;分隔行 `---` 被改成 `-`。源码块退回写法都不过试解析时仍按坏写法写出。
- B2:点击另一个单元格 → 上游(table-block 的 handleClick)在下一帧设成格内整段的节点选区(无可见高亮),接着打字替换整格。
- B4:格内回车 → 上游 ExitTable(绑了 Enter 与 ⌘Enter)跳出表格新建段落。
- B5:宽表格没有自身的横向滚动(样式注释写 `.tableWrapper`,Crepe 实际容器是 `.milkdown-table-block .table-wrapper`),整篇横移;
  Tab 到最后一列时格子在可视区外。
- B6:表格结构操作只能鼠标(按钮只认 pointerdown),读屏读不出按钮(无 aria-label)。
- B9:复制多个单元格,纯文本是一格一段。
- B10(低):粘贴 HTML 表格,每列写成显式左对齐 `:-`(上游 parseDOM 无对齐记成 left,渲染时无对齐也写 `text-align: left`)。

参照:VSCode 无所见即所得表格(源码模式 ⌥↑ / ⌥↓ 移动行是本模块移动行的对照);Typora 表格(⌘Enter 插入行、⇧⌘⌫ 删除行、Tab 加行);
Notion / 电子表格(回车到下一行、复制格子成 TSV);GFM 规范(一格只在一行里,`|---|` 无对齐)。

## 行为

- **格内粘贴**:选区在一个单元格里时,粘贴的纯文本(按 Markdown 解析)/ HTML 压成一段行内内容:段与段、换行处各换成一个空格,列表 /
  标题等块结构扁平化,加粗 / 行内代码等标记保留。粘贴内容里有表格(从表格 / 电子表格复制的格子)→ 照旧按格子粘贴。表格外粘贴不变。
- **序列化保护**:单元格文字里的换行(粘贴以外的来源)保存成空格,表格行不被拆断。被改动的表格写回时列数与对齐未变 → 分隔行沿用原文
  (`---` 不变成 `-`)。所有写法试解析都与当前块不同 → 取块结构不变(块数、类型、表格行列数)的写法;连结构都保不住的被改动表格写回
  原文(安全网语义「宁可这次改动不落盘,不写出把整张表拆断的源码」;其余块仍按原有安全网用原文写法)。
- **点击另一个单元格**(构建期补丁):光标放在点击处(posAtCoords,夹在格内段落里),接着打字插入;拖选 / 句柄 / 格选区不受影响。
- **回车**:到下一行同一列(格末);末行 → 表格末尾加一行(对齐随表头列)并进入同一列;加行与移动同一步撤销。**⌘Enter** 仍是跳出表格
  (表格后新起一段),**⇧Enter** 照旧。
- **行列快捷键**(只在表格里生效;Typora 的 ⌘Enter 插入行与「⌘Enter 跳出表格」冲突 → 插入行改用 ⌥⌘Enter;避开全局键位:
  ⌥⌘← / → 是切换编辑器标签):
  - ⌥⌘Enter:下方插入行;⌥⇧⌘Enter:上方插入行(表头上方不插);光标进新行同列。
  - ⇧⌘⌫:删除所在行(同 Typora;表头、唯一的数据行不删);⌥⇧⌘⌫:删除所在列(唯一的列不删)。
  - ⌥⇧⌘→ / ←:右 / 左插入列,新列无对齐标记(`---`)。
  - ⌥↑ / ⌥↓、⌥⌘↑ / ⌥⌘↓:所在行上移 / 下移(表头不动,数据行不移进表头;一次撤销还原)。见 `milkdown-list-keys`。
  - Windows / Linux 上 ⌘ = Ctrl。
- **句柄 / 按钮**(构建期补丁):对齐、删除、加行 / 列按钮有 aria-label / title(三语),列 / 行句柄 role="button" + aria-label;
  只认 pointerdown 的按钮另接 click(只在 detail = 0,即键盘 Enter / Space 与读屏激活时执行,鼠标点击不重复执行)。
- **复制多个单元格**:纯文本是 TSV(一行一行、格间制表符,格内换行 / 制表符换成空格),HTML 照旧;普通文字选区不变。
- **粘贴网页表格**:没有 text-align / align 的列 → 无对齐(`---`);编辑器渲染无对齐的格不写 text-align(从编辑器复制的表格粘回不变成左对齐)。
- **宽表格**:表格自己横向滚动(`.milkdown-table-block .table-wrapper { overflow-x: auto }`),整篇不再横移;选区换到另一格后
  (Tab / 回车 / 方向键 / 点击)该格在表格横向滚动区里露出来(只动横向)。
- 只读预览里以上按键 / 粘贴都不处理。

## Specs

| File | 覆盖 |
|---|---|
| `table-editing.spec.tsx` | 真实 Crepe(jsdom,MilkdownEditor 同配置):三种格内粘贴(编辑器 / 保存 / 重开行列一致,分隔行原样)、标记保留、含表格的粘贴不压平、表格外粘贴照旧;格内换行的序列化保护与 `withSingleLineCells`;回车下一行 / 末行加行 / 撤销、⌘Enter 跳出;行列快捷键(插入行上 / 下、删除行 / 列的边界、插入列无对齐、移动行 / 表头不动 / 撤销);TSV 复制;HTML 表格对齐、`cellAlignmentFromDom`、渲染不写 text-align;宽表样式与换格露出 |
| `table-block-patches.spec.tsx` | milkdown-patched project(打过补丁的真实 Crepe,经 MilkdownEditor 挂载):点击另一格光标在点击处;按钮 / 句柄名称;detail = 0 的 click 执行、鼠标 click 不重复;补丁锚点守护与接线 |
| `tests/e2e/markdown-table-editing.spec.ts` | 真实 Electron:三种格内粘贴后保存重开表格结构不变;点击另一格打字不替换整格;回车下一行;宽表格横向滚动与 Tab 露出 |

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/milkdown-table-editing.ts` | 格内粘贴压平、回车、行列命令、TSV、换格露出 |
| `src/panels/Editor/milkdown-writing-keys.ts` | 键位与 handlePaste / clipboardTextSerializer / 插件视图接线(排在所有插件最前) |
| `src/panels/Editor/milkdown-markdown-style.ts` | `withSingleLineCells`(序列化前格内换行 → 空格) |
| `src/panels/Editor/milkdown-source-blocks.ts` | 分隔行沿用原文、结构不变优先、表格结构保不住写回原文 |
| `src/panels/Editor/milkdown-paste.ts` | 单元格 parseDOM / toDOM 的对齐(`tableCellAlignmentSchema` / `tableHeaderAlignmentSchema`) |
| `scripts/vite-milkdown-link-href.ts` | table-block 构建期补丁(点击放光标、按钮名称与键盘激活) |
| `src/styles/milkdown-font-override.css` | `.table-wrapper` 横向滚动 |
