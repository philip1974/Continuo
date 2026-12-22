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
- 粘贴网页表格里 GFM 表示不了的(`normalizePastedTables`):只有表头行(只复制了表头)→ 补一行同列数的空数据行(此前解析成空段落,
  什么都没粘进去;粘到格子里时不补 —— 从所在格起覆盖,补出的空行会把原表下一行清空);合并格(rowspan / colspan)→ 展开成网格,
  被占住的位置补空格子(此前下面行的格子左移到错误的列;rowspan 不跨行组 thead / tbody / tfoot,`rowspan="0"` 伸到行组末尾);
  GFM 只有第一行是表头 → 之后各行的 th 换成 td,第一行有 th 时其中的 td 换成 th(多行全是 th、首列是 th 的键值表;此前整张表解析
  不出来 / 被拆开,什么都没粘上);表题 `<caption>` 挪到表前成一段(粘到格子里、或表本身嵌在格子里时丢掉;此前整张表解析不出来)。
- 选中了格子(CellSelection)粘贴:按格覆盖选区(`pasteIntoTableCell` → `pasteGrid`,同 prosemirror-tables 的格子粘贴:表格的格子
  按选区裁剪 / 平铺,不是表格的内容填进各选中格;先按选区平铺再按落到的行定格子类型 —— 选区含表头行时交给 clipCells 平铺会把表头格
  复制进数据行而抛错)。此前落到 Milkdown 剪贴板插件(排在 prosemirror-tables 之前)用切片替换格选区:
  单格什么也不变或被清空、多格清空后在表下另起一张表。

## 背景(第七十三轮审计 A 组)

- A1(数据):格内有一处写不回去(`$|x|$`、跨行行内公式、跨行行内 HTML)→ 整张表写回原文,此后另一格的改动不显示未保存、⌘S 后
  磁盘仍是原文、切模式后消失。根因:格内公式不转义 `|`;`withSingleLineCells` 只处理文字节点。
- A2(数据):往格里粘贴表格 / 分隔线 → 落到默认粘贴,原表从光标处拆成多张。
- A3:⇧⌘⌫ 删最后一行后光标跳出表格(用删除后映射的位置)。
- A4:插入列、或表格改动的同时前后有块移动 → 分隔行写法被换成 remark 的(`:-:` → `:---:`、`---` → `-`)。
- A6:段落里 ⇧Tab 把焦点移出编辑区(见 `editor-markdown-writing-keys`)。

## 背景(第七十四轮审计 A 组)

- A1(数据):格内输入 `|` 再接空格(`a|b `、` | `)→ 整张表的改动写不出(写回原文、保持未保存并反复提示)。根因:Milkdown 的 text
  处理器对「以空白结尾、不含 `*_\`」的文字原样返回、不转义 `|`,把表格行拆开;且 GFM 忽略格首尾空白,任何写法解析回来都与编辑器里
  带首尾空格的格「不同」。同类:格内紧跟自动链接打 `|`(链接随文字延伸)写成 `<…|…>`,尖括号里的竖线没法转义。
- A2(低):格内粘贴表格扩出新列时新列写成 `:-`(growTable 补的表头格用 schema 默认 `alignment: 'left'`,Milkdown 再把数据行同步成表头的对齐)。
- A3(低):改一行里的一格,同行未改的格被整行重写(格内 `$ … $` 被加转义成 `\$ … \$`)。

## 背景(第九十一轮审计 B 组)

- 选区从表格外跨进表头 / 单元格后删除或输入,表格被拆坏:`para mid` 的「para」后到表头「Va」后按 Backspace → 表头行剩 0 个格,
  保存时整表写回原文并提示「无法保存」、文件保持未保存;之后粘贴抛 `Called contentMatchAt on a node with invalid content`;选区停在
  第一格内再输入时该列对齐被改成 `:--`(默认删除把格拆开重建,重建的格用 schema 默认的 `alignment: 'left'`)。

参照:VSCode 无所见即所得表格(源码模式 ⌥↑ / ⌥↓ 移动行是本模块移动行的对照);Typora 表格(⌘Enter 插入行、⇧⌘⌫ 删除行、Tab 加行);
Notion / 电子表格(回车到下一行、复制格子成 TSV);GFM 规范(一格只在一行里,`|---|` 无对齐)。

## 行为

- **格内粘贴**:选区在一个单元格里时,粘贴的纯文本(按 Markdown 解析)/ HTML 压成一段行内内容:段与段、换行处(含公式 / 行内 HTML
  值里的换行)各换成一个空格,列表 / 标题等块结构扁平化,加粗 / 行内代码等标记保留。表格外粘贴不变。从编辑视图外拖进单元格的纯文字
  同样压成一行(`cellSlice` 共用;见 `src/__tests__/milkdown-drag-drop/`)。压成一行后是无格式的单段文字时与段落里粘贴相同继承落点格式
  (`replaceSelectionWithSlice` 共用,即 `replaceSelectionWith(node, true)`):`| a **boldword** b |` 的 `bold` 后粘贴 / 拖入 `XYZ` →
  `**boldXYZword**`(第 220 轮 A1,此前 `**bold**XYZ**word**`;链接同理);自带格式的(`**x**`)照解析结果插入。
  格内粘贴(含按格子粘贴)的 HTML 同 ProseMirror 自身粘贴依次经过所有插件的 `transformPastedHTML` / `transformPasted`(第 281 轮 A1:
  此前只取第一个返回值,`<pre>` 代码末尾的单个换行没去掉,`c` 后粘贴 `<pre><code>x\n</code></pre><p>y</p>` → `cx  y`(两个空格);
  `data:` / `blob:` 图片也没丢掉,见 `src/__tests__/markdown-image-paste/`)。
- **格内粘贴表格**(A2):粘贴内容里有表格 —— HTML 表格(含 Google Sheets 这类没有表头行的 HTML,按 DOM 的 tr / td·th 取格)、
  Markdown 表格源码文本(也认随附的只是高亮 HTML 的情形)—— 取出各格(每格同样压成一行),从所在格起按格子粘贴(prosemirror-tables
  `handlePaste` / `insertCells`:覆盖,超出原表的行列扩出来),仍是一张表;落在表头行的格是表头格;各列对齐不变,新列无对齐(含 growTable 补出的表头格与空格,第七十四轮 A2:写成 `---`)。
  压平后什么都没有(分隔线 `---`)→ 照字面插入纯文本(Typora 同);没有纯文本(只有 `<hr>`)→ 吞掉,文档不变。
- **格内的 `|`**(A1):GFM 格内竖线须写成 `\|`,行内代码 / 公式里也一样(GitHub 先去掉格内竖线的转义再解析行内内容;
  mdast-util-gfm-table 对行内代码同样处理)。表格单元格里:公式、行内 HTML 解析时 `\|` → `|`(原文 `$\|x\|$` 的值是 `|x|`),
  写出时未转义的 `|` → `\|`;值未变的公式仍原样写回。公式里本来的 `\|`(范数)在表格里无法表示(同 GitHub),写成 `\|`、读回 `|`。
- **格内 `|` 与首尾空白**(第七十四轮 A1):文字里未转义的 `|` 一律写成 `\|`(含以空白结尾的文字);地址含 `|` 的自动链接写成
  `[文字](地址)`(`|` 转义)。比较写法时表格各格首尾的空格 / 制表符不算差别(GFM 忽略格首尾空白,同 Typora / GitHub):格内打的首尾
  空格不写进 Markdown(`a|b ` → `a\|b`),整张表的改动照常保存、不报告写不出。
- **改动的行逐格**(第七十四轮 A3):被改动的行里,与原文同一行同一列(行数未变、列按 `columnMap` 对应)且内容相同的格沿用原文写法,
  只有改了的格按 remark 写(格内 `$ … $`、转义等不被改写)。
- **序列化保护**:单元格里文字 / 行内代码 / 公式 / 行内 HTML 的换行(粘贴以外的来源)保存成空格,表格行不被拆断。被改动的表格写回时
  分隔行沿用原文(`---` 不变成 `-`):列数与对齐未变 → 整行;插入 / 删除列(A4)→ 按表头配列,未变的列逐列沿用,新列 `---`;
  表格改动的同时前后有块移动 / 插入(整段走 remark)→ 同样对上原文里的表格按其写法写(未改的行原样)。列表项 / 引用里(含多层,
  第一百三十五轮审计 B3:此前所在列表项 / 引用整块走 remark,`| --- | :-: |` 写成 `| - | :-: |`、引用里不补空格的未改行被补空格)
  的表格同样:改动的列表项 / 引用按 remark 写时,其中的表格与原文块里的表格按顺序对上(张数相同才对),按原文写法写成不带容器前缀
  的文字(分隔行沿用、未改的行原样、列对齐的表格照样对齐),再由列表项 / 引用加缩进 / `>`;某张表这样写不出(试解析不同)则那张照
  remark,整块仍走下面的安全网(含整块按 remark 写的退路)。所有写法试解析都与当前块
  不同 → 取块结构不变(块数、类型、表格行列数)的写法;连结构都保不住的被改动表格写回原文(不写出把整张表拆断的源码)。
- **写不出的改动不算已保存**(A1 兜底):写回原文时序列化报告 lossy → MilkdownEditor `onUnsavedEdits(true)` → tab 保持未保存
  (`unsavedEdits`:内容与磁盘相同也是脏,保存后仍脏),提示一次(三语)「表格中的部分改动无法保存为 Markdown…」;写不出的改动
  不(全)在表格里(`lossyKind()` 为 `block`)时提示「部分改动无法保存为 Markdown…」,不提表格(第九十二轮审计 A 组 2);编辑器里的内容
  不回滚。改动能写出了 / 视图卸载(改动随之没了)/ 外部重载或还原 → 清除。关窗 / 退出时这样的 tab 进确认框(不算「关闭时会
  自动保存」,见 dirty-close-confirm)。
- **外部内容照样套进视图**(第九十二轮审计 B 组):格里有写不出的改动时,还原 / 外部重载 / 另一编辑器组的内容套用事务跨表格
  边界,此前被兜底 `breaksTable`(filterTransaction)静默拦下,视图停在旧内容、基线却推进(tab 显示干净而与磁盘不一致,之后
  的输入写不回)。套用事务带 `EXTERNAL_DOC_META`(结果是解析出的合法文档)不受兜底拦截;最小替换补齐出的不是目标文档时整篇
  替换;仍被拦下(视图没动)则不推进基线。套上后不再报告写不出。
- **点击另一个单元格**(构建期补丁):光标放在点击处(posAtCoords,夹在格内段落里),接着打字插入;拖选 / 句柄 / 格选区不受影响。
- **回车**:到下一行同一列(格末);末行 → 表格末尾加一行(对齐随表头列)并进入同一列;加行与移动同一步撤销。**⌘Enter** 仍是跳出表格
  (表格后新起一段),**⇧Enter** 照旧。
- **行列快捷键**(只在表格里生效;Typora 的 ⌘Enter 插入行与「⌘Enter 跳出表格」冲突 → 插入行改用 ⌥⌘Enter;避开全局键位:
  ⌥⌘← / → 是切换编辑器标签):
  - ⌥⌘Enter:下方插入行;⌥⇧⌘Enter:上方插入行(表头上方不插);光标进新行同列。
  - ⇧⌘⌫:删除所在行(同 Typora;表头、唯一的数据行不删 —— Milkdown 的表格须至少一行数据);光标进顶上来的下一行同列,删的是
    末行 → 上一行同列(A3)。⌥⇧⌘⌫:删除所在列(唯一的列不删);光标留在同一行的相邻列(删最后一列 → 左侧列)。
  - ⌥⇧⌘→ / ←:右 / 左插入列,新列无对齐标记(`---`)。
  - ⌥↑ / ⌥↓、⌥⌘↑ / ⌥⌘↓:所在行上移 / 下移(表头不动,数据行不移进表头;一次撤销还原)。见 `milkdown-list-keys`。
  - Windows / Linux 上 ⌘ = Ctrl。
- **句柄 / 按钮**(构建期补丁):对齐、删除、加行 / 列按钮有 aria-label / title(三语),列 / 行句柄 role="button" + aria-label;
  只认 pointerdown 的按钮另接 click(只在 detail = 0,即键盘 Enter / Space 与读屏激活时执行,鼠标点击不重复执行)。
- **列表项图标**(list-item-block 构建期补丁,第八十五轮审计):圆点 / 勾选框图标的 DOMPurify 清洗结果按图标字符串缓存,
  长文档挂载时清洗次数不随列表项数增长(上游每个列表项各清洗一遍,约 30ms)。
- **复制多个单元格**:纯文本是 TSV(一行一行、格间制表符,格内换行 / 制表符换成空格),HTML 照旧;普通文字选区不变。
- **粘贴网页表格**:没有 text-align / align 的列 → 无对齐(`---`);编辑器渲染无对齐的格不写 text-align(从编辑器复制的表格粘回不变成左对齐)。
- **宽表格**:表格自己横向滚动(`.milkdown-table-block .table-wrapper { overflow-x: auto }`),整篇不再横移;选区换到另一格后
  (Tab / 回车 / 方向键 / 点击)该格在表格横向滚动区里露出来(只动横向)。
- **跨表格边界的文字选区**(第九十一轮 B):一端在单元格里、两端不在同一格(表格前 → 格、格 → 表格后、跨两张表、同表跨格的文字选区)
  时 Backspace / Delete / 输入 / 粘贴 / 剪切:表格外被选中的文字照常删除(其间整张被选中的表格随之删掉),端点所在表格里只清掉被选中
  格里的文字,行列结构与各格对齐不变(同 prosemirror-tables `deleteCellSelection` 清空格内容而不删格;Word / Google Docs 跨表删除
  同样只清格);光标落在选区起点(格里 / 格外),输入 / 粘贴在那里插入(落在格里的粘贴照格内粘贴处理)。剪切的剪贴板内容同复制。
  两端都在表格外的选区照旧(整张表删掉)。不选「把选区收缩到表格边界」:文字选区停不到表格边界上,收缩会让一部分被选中的文字留着。
  - 兜底:其余入口(拖动移走选区、输入法组字等)改出坏表格(表 / 行 / 格的结构不合 schema、某行 0 个格)的事务不生效(格内容另由序列化安全网处理)。
  - 新建 / 补出的格(fixTables 补格、插入表格)默认无对齐(`---`,不是 `:--`)。
- 只读预览里以上按键 / 粘贴都不处理。

## 刻意差异 / 未改

- 表格单元格里的 `<br>`(GFM 表格格内换行的常见写法)在编辑 / 预览里显示为字面文字 `<br>`,不渲染成换行(第 214 轮 B 组登记):
  Milkdown 把行内 HTML 解析成 html 节点、按原文显示,属其固有渲染;保存时原样写回,往返正确。

## Specs

| File | 覆盖 |
|---|---|
| `table-editing.spec.tsx` | 真实 Crepe(jsdom,MilkdownEditor 同配置):格内打 `a|b ` / ` | ` / ` x | y` / 紧跟自动链接打 `|` 后另一格改动都保存、不报告写不出、`withTrimmedCells`;数据行粘贴扩列新列 `---`;改一格时同行未改的格(`$ … $`、`\*`、行内代码)原样;格内粘贴表格(Sheets 风格 HTML / 普通 HTML / Markdown 源码 / 带高亮 HTML 的源码:覆盖 + 扩行扩列、表头格、对齐)、`---` 与 `<hr>`;格内公式 / 行内 HTML 的 `\|` 往返与换行、另一格改动保存;删行 / 删列后光标;插入 / 删除列与块移动时分隔行沿用、`columnMap`;列表项 / 引用 / 引用里的列表项 / 有序列表项里的引用(列对齐、分隔行不补空格)里的表格加一行与改两格 / 打出 `|`(整项重写;改一格是就地改原文,只作守护):分隔行与未改的行原样、只多出新行、重开一致(B3;第 136 轮审计 B:原用例列对齐且分隔行补空格的写法与 remark 输出相同、改一格走就地改,修复前也通过,已改写);三种格内粘贴(编辑器 / 保存 / 重开行列一致,分隔行原样)、网页 `<pre>` 代码末尾换行在格内只成一个空格、标记保留、格内粗体 / 链接中间粘贴单段纯文字继承落点格式、含表格的粘贴不压平、表格外粘贴照旧;格内换行的序列化保护与 `withSingleLineCells`;回车下一行 / 末行加行 / 撤销、⌘Enter 跳出;行列快捷键(插入行上 / 下、删除行 / 列的边界、插入列无对齐、移动行 / 表头不动 / 撤销);TSV 复制;HTML 表格对齐、`cellAlignmentFromDom`、渲染不写 text-align;宽表样式与换格露出 |
| `cross-table-selection.spec.tsx` | 真实 Crepe:表格前 → 表头(含有对齐的列)、表头 / 数据格 → 表格后、跨两张表、同表跨格 × Backspace / Delete / 输入 / 粘贴 / 剪切:各块内容、表格合乎结构、对齐不变、保存不报告写不出且读回一致、光标在起点、剪切内容;审计场景保存的分隔行与之后粘贴不抛错;跨整张表照旧;兜底(未经入口的跨表删除不生效);新格默认无对齐 |
| `external-apply.spec.tsx` | 真实 MilkdownEditor:格内粘贴写不出的内容 + 末段打字后,还原(reloadEpoch)/ 另一组的 value 照样套进视图、不再报告写不出、之后的输入照常上抛 |
| `tests/e2e/markdown-unsaved-edits-sync.spec.ts` | 真实 Electron:同上前提「还原文件」后视图回到磁盘内容、不脏,再打字保存照常;关窗弹确认框、取消保持打开 |
| `unsaved-edits.spec.tsx` | 写不出的表格改动:序列化写回原文并报告 lossy(`lossyKind` 表格 / 一般结构)、编辑器内容不回滚;MilkdownEditor `onUnsavedEdits`(带 kind;上抛内容未变也回调,卸载回调 false);store `setUnsavedEdits`(内容同磁盘仍脏、保存后仍脏、清除、重载丢弃);`reportUnsavedEdits` 提示一次与三语文案(表格 / 一般) |
| `table-block-patches.spec.tsx` | milkdown-patched project(打过补丁的真实 Crepe,经 MilkdownEditor 挂载):点击另一格光标在点击处;按钮 / 句柄名称;detail = 0 的 click 执行、鼠标 click 不重复;补丁锚点守护与接线 |
| `tests/e2e/markdown-table-editing.spec.ts` | 真实 Electron:格内打 `a|b ` 后另一格打字保存:磁盘 `a\|b`、两处都在、不变脏、无「无法保存」提示;`$|x|$` 格 + 另一格打字保存后两处都在、结构不变;格内粘贴 HTML 表格不拆表、删末行后光标在上一行;选区从段落跨进表头后 Backspace:行列与对齐不变、保存成功、之后粘贴无异常;段落 ⇧Tab 焦点不离开;三种格内粘贴(及网页 `<pre>` 代码末尾换行只成一个空格)后保存重开表格结构不变;点击另一格打字不替换整格;回车下一行;宽表格横向滚动与 Tab 露出;列表项 / 引用里的表格 ⌥⌘Enter 加一行保存后分隔行与未改的行原样(B3) |

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/milkdown-table-editing.ts` | 格内粘贴压平 / 按格粘贴表格、回车、行列命令(删除后光标)、TSV、换格露出、跨表格边界选区的删除 / 输入 / 剪切与坏表格兜底 |
| `src/panels/Editor/milkdown-math.ts` | 格内公式 `\|` 的解析 / 写出(`unescapeTablePipes`) |
| `src/panels/Editor/MilkdownEditor.tsx`、`editor-file-actions.ts`(`reportUnsavedEdits`)、`src/stores/editor.store.ts`(`unsavedEdits`) | 写不出的改动保持未保存并提示 |
| `src/panels/Editor/milkdown-writing-keys.ts` | 键位与 handlePaste / clipboardTextSerializer / 插件视图接线(排在所有插件最前) |
| `src/panels/Editor/milkdown-markdown-style.ts` | 格内文字 / 自动链接的 `|` 转义、`withSingleLineCells`(序列化前格内换行 → 空格,含公式 / 行内代码 / HTML)、格内行内 HTML 的 `\|` |
| `src/panels/Editor/milkdown-source-blocks.ts` | 比较写法时格首尾空白不计(`withTrimmedCells`)、改动的行逐格沿用原文、分隔行沿用原文(逐列 `columnMap`、整段 remark 里的表格、列表项 / 引用里的表格经 `nestedTableTexts` / `writeWithTables`)、结构不变优先、表格结构保不住写回原文并报告 lossy |
| `src/panels/Editor/milkdown-paste.ts` | 单元格 parseDOM / toDOM 的对齐、新格默认无对齐(`tableCellAlignmentSchema` / `tableHeaderAlignmentSchema`) |
| `scripts/vite-milkdown-link-href.ts` | table-block 构建期补丁(点击放光标、按钮名称与键盘激活;行 / 列拖放监听挂句柄所在窗口,见 `milkdown-crepe-overlays`) || `src/styles/milkdown-font-override.css` | `.table-wrapper` 横向滚动 |
