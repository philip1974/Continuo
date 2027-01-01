# 编辑器剪贴板(复制 / 剪切 / 粘贴,对齐 VSCode)

代码编辑器(CodeEditor、冲突比较;Markdown 源码模式同)与 Markdown 编辑模式(Milkdown)的复制粘贴语义。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/codemirror-clipboard.ts` | CodeMirror copy / cut / paste 处理:整行复制、编辑器元数据、多光标分配、撤销断点 |
| `src/panels/Editor/copy-html.ts` | 带语法高亮的 HTML(格式照 VSCode getRichTextToCopy / tokenizeLineToHTML) |
| `src/panels/Editor/codemirror-basic-setup.ts` | 把上面的处理装进 basicSetup(读设置 `editor.copyWithSyntaxHighlighting`) |
| `src/panels/Editor/milkdown-paste.ts` | Milkdown 粘贴撤销断点、代码编辑器来的内容按 Markdown 解析、网页 HTML 的图片 title / 代码块语言 / 代码末尾换行 / `<s>` `<strike>` 删除线 / GitHub 任务列表勾选、首块非段落时按块插入 |
| `src/panels/Editor/milkdown-writing-keys.ts` | Milkdown 复制的纯文本(预览为渲染文字、单元格为 TSV)、预览 ⌘A 只选预览、编辑模式无焦点时截下剪贴板事件 |
| `src/panels/Editor/MilkdownEditor.tsx` | 代码块「复制」按钮改走缓存的剪贴板(捕获阶段截下 click) |

## 行为

### 1. 无选区复制 / 剪切整行(VSCode `editor.emptySelectionClipboard` 默认开)(`clipboard-copy-paste.spec.ts`)

- 全部光标都没有选区:⌘C / ⌘X 复制光标所在整行,剪贴板文本**带行尾换行**(外部应用粘贴得到完整一行);多个光标在不同行 →
  各行依次相接(同一行只取一次)。VSCode 多光标时各行再用换行拼接(外部粘贴多出空行),刻意不照搬
- 同时写编辑器元数据(DataTransfer 自定义类型 `application/x-continuo-editor`,JSON:`version` / `linewise` / `multicursorText` /
  `mode`;对应 VSCode `vscode-editor-data`)。Chromium 把自定义类型放进系统剪贴板,另一个窗口(渲染进程)粘贴同样读得到
- 全部为非空选区:复制各选区(多段用换行拼接,`multicursorText` 带各段)
- 上面说的「换行」都是文档行尾(`codemirror-line-ending` 的 `documentLineBreak`;VSCode `getPlainTextToCopy` 用模型 EOL):CRLF 文件
  复制得 `\r\n`(选区内的行、整行段末尾、段间都是),LF 文件得 `\n`(第二百九十轮 B 组;此前固定 `\n`)
- 空光标与非空选区混合(VSCode `getPlainTextToCopy` / `DeleteOperations.cut`):按选区顺序,空光标取所在整行(带换行;与上一个
  选区同一行则跳过)、非空取选区,`multicursorText` 带各段;拼接同上 —— 整行段后直接相接,其余段间加换行(VSCode 各段一律再用
  换行拼接,刻意不照搬,与全空光标一致)。元数据不算整行(`linewise: false`)。剪切时空光标删整行(范围同下)、非空删选区,
  删除范围重叠时丢掉序号(选区顺序)较大的那个、不合并(VSCode `_getLoserCursorMap`;剪贴板仍含全部段)—— 例:光标在 l2 行首
  + 选中 `l2x|yz` 到 `l4a|bc`,剪切后 `l1\nl3\nl4abc\n`(只删 l2 整行)。例:`alpha\nbeta\ngamma\n` 光标在 `al|pha`、选中 `beta` → 复制 `alpha\nbeta`(段 `alpha\n` / `beta`),
  剪切后 `\ngamma\n`
- 剪切整行的删除范围照 VSCode `DeleteOperations.cut`:非末行删到下一行行首;末行(且不止一行)连同前一个换行删掉;只有一行 →
  删掉该行内容(行本身留下)。光标落在删除处
- 只读编辑器:复制照常,剪切只复制不删除

### 2. 粘贴(`clipboard-copy-paste.spec.ts`)

- 元数据标明整行且光标都无选区 → 整行插到各光标所在行**上方**,光标随原位置下移一行(VSCode `pasteOnNewLine` +
  `ReplaceCommandThatPreservesSelection`);同一行的多个光标只插一次
- 多光标:元数据的段数 = 光标数 → 逐个分配;否则(非整行)剪贴板文本去掉末尾一个换行后行数 = 光标数 → 按行分配
  (VSCode `multiCursorPaste` 默认 spread);否则每个光标都粘贴全文
  - 整行段分配到同一行上的几个光标:各段按光标顺序拼在该行上方一起插入(此前只插第一个光标的段,其余静默丢弃)
- 外部内容(无元数据)→ 替换选区,行为同前
- 粘贴、剪切各自成为一次撤销,前后都断开(`isolateHistory: full`;VSCode 粘贴 / 剪切前后各压撤销停止点):粘贴后 500ms 内接着
  输入,撤销只撤掉输入
- 只有文件 / 图片(无文本)的粘贴交给后面的处理(Markdown 源码模式粘贴图片,见 `markdown-image-paste`)

### 3. 复制带语法高亮的 HTML(VSCode `editor.copyWithSyntaxHighlighting` 默认开)(`clipboard-copy-html.spec.ts`)

- 复制 / 剪切时另写 `text/html`:外层 `<div style="color; background-color; font-family; font-weight; font-size(px);
  line-height(px); white-space: pre;">`,每行 `<div><span style="color: …;">…</span></div>`,空行 `<br>`;未高亮文字用外层前景色
- `< > &` 转义;Tab 按 tab 宽度从行首累计展开成空格(全角字符按 2 列计),Windows 上空格 / Tab 交替用 `&#160;`(VSCode 同)
- 颜色、字体取编辑器当前计算样式:语法色由高亮类名在编辑器里实测(亮 / 暗 / 高对比度跟随主题)
- 只在**单个**选区时给 HTML(多光标 / 多选区只写纯文本,VSCode 同);无选区整行复制给该行(不含换行)的 HTML
- 纯文本(无语言)不给 HTML;复制的文本 ≥ 65536 字符不给 HTML(VSCode 同阈值)
- 设置「编辑器 → 复制时带语法高亮」(`editor.copyWithSyntaxHighlighting`,默认开,三语)关掉 → 只写纯文本与元数据

### 4. Markdown 编辑模式(`milkdown-paste.spec.ts`)

- 粘贴前后断开撤销(prosemirror-history 默认把 500ms 内相邻改动并成一组):粘贴后紧接着输入,撤销只撤掉输入
- 从代码编辑器复制来的内容(带编辑器元数据)按纯文本当 Markdown 解析,不用随附的高亮 HTML(源码模式复制的 `# 标题`
  粘回编辑模式仍是标题);从代码编辑器 / 其它应用拖来的纯文字同样按 Markdown 解析,见 `src/__tests__/milkdown-drag-drop/`
- 粘贴网页 HTML:图片 `title` 只取 `title` 属性(上游缺省回落到 `alt`);代码块语言依次取 `<pre data-language>` /
  `<pre data-lang>` / `<code data-language>` / `<code data-lang>` / `<code class="language-*">` / `lang-*`(code 或 pre 上),
  只认语言名形状的值(字母数字与 `+ # . - _`,≤ 64),取不到 → 无语言;`<pre>` 代码文本末尾的单个换行去掉(浏览器渲染时末尾换行
  不成空行;此前代码块多一行空行;表格单元格里粘贴同样,见 `src/__tests__/milkdown-table-editing/`),`<br>` 照旧是换行;ProseMirror 复制的(`data-pm-slice`,末尾换行是代码块里真实的空行)原样
- 粘贴网页 HTML 的删除线与任务列表(第 324 轮 B2 / B3):`<s>` / `<strike>` 与 `<del>` 一样是删除线(上游只认 `<del>` 与
  `text-decoration: line-through`;tiptap Strike 三者都认);`li` 开头(前面只有空白)是 `<input type="checkbox">`(GitHub 渲染的
  任务列表)→ 任务项,`checked` 属性决定 `[x]` / `[ ]`,勾选框不进内容(上游只认自己的 `li[data-item-type="task"]`;
  turndown-plugin-gfm / Typora 同)。勾选框包在 `li` 开头的 `<p>`(GitHub 松散任务列表)/ `<label>` 里同样认(此前勾选状态全丢;粘贴后成紧凑列表)。勾选框不在开头的 `li` 照旧是普通项。实现:`strikethroughPasteSchema` /
  `taskListItemPasteSchema`(schema 扩展)
- 粘贴网页 HTML(非 ProseMirror 复制)且首块是代码块 / 标题 / 列表 / 引用 / 表格等非段落块、光标在非空段落里:首块按块插入,不并入
  当前段(段尾 → 插在段后;段中 → 拆段后插在两段之间;段首 → 插在段前);末块不是段落时同样不并入其后的文字。此前 ProseMirror
  把外来切片尽量打开(`Slice.maxOpen`),代码块成了段落正文(`*` 被转义、缩进成 `&#x20;`)、标题文字接在段尾、有序列表首项并入
  当前段(起始编号与子列表嵌套丢失)。首块是段落 / 纯文本 / 行内 HTML 照旧并入当前段;空段里照旧由切片替换空段;列表粘进列表项照旧
  (首项并入当前项、其余成同级项 —— 按块插入会成为当前项的子列表)
- 切片开口边上的节点内容不合 schema(跨相邻子列表复制)导致默认粘贴抛错时补全后重试,见 `src/__tests__/milkdown-list-integrity/`
- 复制的纯文本(`milkdown-writing-keys` 的 `clipboardTextSerializer`):编辑模式为 Markdown 源码(剪贴板插件序列化);只读预览为
  渲染文字(`renderedPlainText`;无 `**`、链接地址等标记 —— VSCode Markdown 预览是网页,复制得到所见文字):块间空一行;列表
  每项一行(不空行);表格单元格以 Tab 分列、行以换行分隔;脚注定义前一行为所见编号(渲染为 dt / dd);原子节点不丢 —— 图片为 alt、脚注引用为所见编号、行内公式为 `$…$` 源文字
  (浏览器复制 KaTeX 的 htmlAndMathml 输出得到重复且丢上标的文字,取 KaTeX copy-tex 的约定,与「在终端中运行所选文本」同)。
  多个表格单元格两种模式都是 TSV。`text/html` 不变
- 只读预览里 mod+A(mac ⌘A)只选中预览文档(AllSelection,DOM 选区限定在预览根内),不落到浏览器整页全选(混入 编辑 / 源码 / 预览
  按钮等界面文字);随后 ⌘C 走上面的纯文本。VSCode Markdown 预览 ⌘A 只选预览内容。菜单「全选」同,见 `src/__tests__/app-menu-bar/`。
  焦点在代码块工具按钮(复制 / 语言)上同样如此(在预览根上捕获按键:代码块节点视图拦下其内事件);焦点在代码块编辑器里则只全选该块

### 5. Markdown 代码块「复制」按钮(`milkdown-code-copy.spec.tsx`)

- 编辑 / 预览的代码块工具条「复制」写入该代码块内容,经启动时缓存的剪贴板(`getCachedClipboard`,同「复制链接」与应用其它
  复制入口);`MilkdownEditor` 在捕获阶段截下按钮 click,上游 Crepe 的 `navigator.clipboard`(PROD 被 sandboxSweep 清掉)→
  主窗口 `document.execCommand('copy')` 回退不再执行(popout 子窗里那样复制不到且无提示)
- 写入失败:错误 toast「无法复制到剪贴板」(`panels.terminal.ctx.copy_failed`,同其它复制失败)

端到端 `tests/e2e/markdown-preview-copy-focus.spec.ts`:主窗口 / popout 子窗预览里点代码块「复制」剪贴板为代码内容;预览三击段落
⌘C 得到渲染文字,编辑模式仍为 Markdown 源码;三击含行内公式的段落 ⌘C 含 `$…$`;预览 ⌘A ⌘C 为整篇渲染文字、不含界面文字;Tab 到代码块「复制」按钮后 ⌘A ⌘C 同。

### 6. 焦点不在编辑器时不作用于编辑器(`clipboard-copy-paste.spec.ts`、`milkdown-paste.spec.ts`)

焦点移到编辑器 tab / 资源管理器树行 / 「是否保存」Modal 按钮(或点了 `user-select:none` 的元素)后,DOM 选区仍留在编辑区,
Chromium 照样把 copy / cut / paste 派发给它(⌘C / ⌘X / ⌘V 与菜单「编辑 → 剪切 / 复制 / 粘贴」同路)。VSCode 编辑器剪贴板只在
编辑器 `hasTextFocus()` 时执行,否则对焦点元素原生执行(`src/vs/editor/contrib/clipboard/browser/clipboard.ts`)—— 焦点元素不可编辑、
无可复制内容,什么也不发生。

- 判定:事件发生时所在文档(主窗 / popout 子窗)的 `activeElement` 不在编辑区内(CodeMirror 为 `contentDOM`;Milkdown 为编辑根,
  其中代码块的 CodeMirror 与代码块工具条输入框算在内);不看窗口是否获焦
- 代码编辑器(代码文件、Markdown 源码模式、冲突比较、搜索编辑器结果:装了 `editorClipboard` 的 CodeMirror)与 Markdown 编辑模式
  (正文与代码块):阻止该事件 —— 复制 / 剪切不写剪贴板(剪贴板保持原样)、剪切 / 粘贴不改文档
- Markdown 只读预览不拦(预览不可获焦,靠选区复制,见第 4 条)
- 编辑区有焦点时照常(上面各条)

端到端 `tests/e2e/editor-clipboard-unfocused.spec.ts`:代码编辑器选中一行后 tab / 树行获焦,⌘C / ⌘X / ⌘V 与菜单剪切 / 复制 / 粘贴后
剪贴板与文档都不变;脏文件 ⌘W 的「是否保存」Modal 里 ⌘V / 菜单粘贴不改背后的文档;Markdown 编辑模式选中标题文字后 tab / 树行获焦同样不变;
回到编辑器照常复制粘贴。
- `clipboard-cut-same-line-cursor.spec.ts`(边界审计第 301 轮):剪切时与上一个选区同一行的空光标被整个跳过(复制的去重规则用到了剪切上),
  其后末行空光标看不到上一刀已删到本行,连同前一个换行一起删 → 剪贴板文字照旧去重,剪切范围每个空光标照算并更新上一刀
  (VSCode DeleteOperations.cut 的 lastCutRange),重叠的照旧丢掉落败的。
