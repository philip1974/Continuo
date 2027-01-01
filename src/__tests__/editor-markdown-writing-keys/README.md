# editor-markdown-writing-keys

行为契约:**Markdown 编辑模式(Milkdown)里的常用写作按键与主流编辑器一致**。

## 背景(第四十七轮审计 B7 / B9)

- 选中 "documentation" 粘贴 `https://example.com/docs` → 选中文字被替换成 `<https://example.com/docs>`(源码模式则正确生成
  `[documentation](url)`);⌘K 无反应(mac 上当时落到全局「清除终端」,活动面板不是终端时 no-op;第 147 轮起「清除终端」只在终端获焦时
  由按键触发)。
- 表格最后一格按 Tab:Crepe 的缩进插件(size 4)接住表格导航没处理的 Tab,在格内插 4 个空格。

参照:VSCode `markdown.editor.pasteUrlAsFormattedLink`;Typora / Obsidian 的 ⌘K;VSCode / Typora / Notion 表格末格 Tab 新起一行。

## 行为

- 选中文字(同一段内、不在代码里)后粘贴的纯文本是单个 URL(`http(s)://` / `ftp://` / `file://` / `mailto:`,两端空白忽略、
  中间无空白)→ 给选区加链接,选中的文字保留,光标收到链接末尾,接着输入的文字不替换链接文字、也不并进链接(VSCode 粘贴成格式化链接
  后光标在插入内容末尾)。没有选区、不是单个 URL、选区在代码块 / 行内代码里、剪贴板带文件 → 照常粘贴。
- ⌘K(Windows / Linux:Ctrl+K)→ 打开 Crepe 链接编辑框:光标在链接文字内部或选区整个落在链接里 → 编辑该链接(框里是原地址,
  范围是整个链接);否则给选区加链接(没有选区 → 确认后插入地址本身作链接文字)。确认后光标在链接末尾,接着输入不并进链接
  (第四十八轮审计 A6:此前选区停在链接文字上,一打字就替换掉链接文字)。按键由编辑器处理(preventDefault),
  全局快捷键让行;焦点在终端里时 ⌘K 仍是「清除终端」。焦点在其它地方(资源管理器、代码编辑器等)时 ⌘K 不清屏:「清除终端」只在
  终端获焦时由按键触发(第 147 轮,同 VSCode `when: terminalFocus`,见 `terminal-vscode-parity` 第 2 条)。
- 表格里 Tab → 下一格(选中格内文字);最后一格 → 表格末尾加一行(对齐方式随表头列)并进入其首格。⇧Tab → 上一格;首格 → 不动。
  表格外的 Tab:列表项里缩进;无法缩进处不插空格(第七十二轮审计 B3,见 `milkdown-list-keys`)。表格外的 ⇧Tab 对称:列表项里反缩进,
  其余位置不动且按键被吞掉,焦点不离开编辑区(第七十三轮审计 A6;离开编辑区用 F6 / ⇧F6,VSCode focusNextPart 同)。表格里的回车 / 粘贴 / 行列快捷键
  见 `milkdown-table-editing`。
- 回车拆段落在空白前(第五十二轮审计 A2:`… BETA tail` 在 `BETA` 后回车,新段保存成 `&#x20;tail`)→ 新段段首的空格 / 制表符去掉,
  编辑器显示与保存一致;与回车同一步撤销。段落、列表项、引用块都一样;CommonMark 段首空白只含空格 / 制表符,全角空格(U+3000)保留;
  代码块里不动;拆点在块首不算(新块是原来的整块)。空格后回车:前一段段尾空格照旧(Markdown 段尾空白本不显示)。
  拆点落在行内代码里(第五十三轮审计 4:`` Para `co de` x `` 在 `co` 后回车,原先保存成 `` `de` ``,改了代码)→ 不删:代码里的空格是内容,
  保存成 `` ` de` `` 重新打开仍是「 de」。强调 / 加粗 / 链接 / 删除线里的段首空格照删:实测序列化把它移到标记外、落在段首
  (` *ph* x`),重新打开即被 CommonMark 丢弃,不删则编辑器显示与保存不一致。
  参照:CommonMark「段落的原始内容去掉首尾空格 / 制表符」;Typora / Obsidian 拆段后新段不以空白开头。
- 回车时选区跨块(第九十二轮审计 A 组 3:选中从标题开头到含表格的列表项里的文字按回车,prosemirror-commands splitBlock 删选区后
  按删除前的位置把块改回段落,那个位置已不是原块 → `RangeError: Invalid content for node type paragraph`,按键无反应)→ 只在
  splitBlock 会抛错时先删掉选区,再按收起的光标照常回车(拆段 / 拆列表项);一次撤销回到原样。不抛错的跨块选区照旧。
  删除与回车合成一个事务(第九十三轮审计 A 组 2:分两次派发、两处改动不相邻 —— 如删空的列表项被回车移出列表 —— 时
  prosemirror-history 分成两组,要按两次 ⌘Z);结果与「先删选区、再回车」相同。
- 回车拆任务项(第一百三十五轮审计 B2:`- [x] done` 末尾回车输 fresh,保存成 `- [x] fresh`;prosemirror-schema-list splitListItem
  拆出的新项复制原项属性,嵌套的空项回车移到外层时 Milkdown 给它外层项的属性)→ 拆出的新任务项未勾选(`- [ ] fresh`),原项不变;
  光标在项中间拆分,后半成未勾选的新项;光标在有内容的项的项首,内容随光标留在下面那项(仍勾选),上方的新空项未勾选;非任务项
  拆出的仍是非任务项;跨块选区「先删选区再回车」同样。与拆分同一事务、一次撤销。参照:Typora / Obsidian / GitHub 新任务项未勾选
  (上游 Milkdown#2499 提及)。只在光标所在各层列表项里有已勾选项时接管回车,其余照旧交给 Milkdown 的列表项键位。
- 引用里首个段落的段首退格(第 214 轮 B3:`para` + `> quoted` 在 quoted 段首退格得到 `paraquoted`,文首引用退格无反应;Milkdown core
  把 Backspace 换成 joinTextblockBackward,没有 ProseMirror joinBackward 的提升分支)→ 把这段提升出引用(`para\n\nquoted`;文首
  `> quoted` → `quoted`;多段引用只提升首段,其余仍在引用里;嵌套引用提升一层),光标留在段首,一次撤销回到原样。参照:ProseMirror
  默认 Backspace(joinBackward → lift)、Typora。切点前也是引用时(`> a` + `> b`,第 215 轮 A1-4)同 ProseMirror joinBackward 合并两个
  引用(`> a\n>\n> b`),不提升;只有切点后的块也是引用才合并,切点后是脚注定义等(`> a` + `[^1]: > note`,第 216 轮 A1-1)照常
  提升(`[^1]: note`),不把整个脚注定义并进上一个引用。其余照旧:引用非首段段首并进上一段、列表项首段段首由 Milkdown 提升列表项、
  引用里的标题先降级;刚由输入规则(`> `)变成引用时撤销输入规则(恢复 `> ` 文字,见下条)。
- 两个同种列表之间的空段落上退格(第 81 轮:回车两次退出列表、列表拆成两段后退格反悔)→ 删掉空段落并把两个列表并回一个,光标落到
  前一个列表末尾。此前只删空段落,留下相邻的两个列表:净改动为零,保存却把后半段标记改成 `4)` / `*`(相邻列表须换标记),再加项
  编号重复。不同种的列表之间、有字的段落照旧。规范在 `editor-milkdown-structure-writeback/structure-writeback.spec.tsx`。
- 块级输入规则后紧接退格(第 336 轮 B1:`## ` 退格成一级标题、`# ` / `- ` / `1. ` 退格丢掉原字符、列表第二项 `[ ] ` 退格并进上一项、
  文末 `> ` 退格丢掉 `>`)→ 撤销输入规则、恢复原字符(`## ` 退格后打 k 得段落「## k」,保存时转义),同 ProseMirror / Milkdown core 的
  Backspace 链首 undoInputRule —— Milkdown 的标题降级、列表项提升键位排在它前面,改由写作按键最先执行。文末输入规则后 trailing
  插件补空段落、列表项节点视图(Milkdown list-item-block)挂载后下一帧把选区原样再设一次,都曾清掉可撤销状态:插件只在文末插入块、
  或文档不变且选区与之前相同的事务之后把可撤销状态设回。行内规则(`**bo**` 等)本就如此。
- `[文字](地址)` 链接边界处键入(第 336 轮 B2:`see [lnk](https://u.com) end` 在 lnk 末尾打 X 得 `[lnkX](…)`,段末打 ` more` 并进链接;
  上游 linkSchema 是 inclusive 的)→ 光标落在链接末尾(或段首链接的开头)时存储 mark 去掉该链接,接着键入 / 输入法组字 / 粘贴纯文本
  不并进链接(ProseMirror inclusive: false 的规则;prosemirror-schema-basic、Obsidian、Typora 同)。链接文字中间键入仍在链接里;
  自动链接(文字 = 地址)末尾键入仍随之延长(见 `editor-markdown-autolink-edit`)。删掉链接最后一个字后再打字同样不在链接里
  (同 inclusive: false)。
- 点击 / 双击后紧接着按键(第一百轮审计 B 组)→ 按键作用在点击后的新光标 / 选区:浏览器先改 DOM 选区、稍后才派发
  selectionchange,主线程忙(大文档、慢机器)时 keydown 排在它前面;此前 prosemirror-view 1.42 只在 selectionchange 里读回
  DOM 选区,双击 gamma 后 Backspace 删掉先前选中的 alpha、单击 A 段后回车拆的是 B 段、⌘B 加粗旧选区。现由 prosemirror-view
  ≥1.43 在处理按键前先读回 DOM 选区与变更(上游「Make sure DOM selection changes and mutations are read before a key is
  handled」;overrides 固定 ≥1.44.0,含 1.43 鼠标选区改由库处理后的回归修复)。源码模式(CodeMirror)本就如此。
  点击获焦后 200ms 内按 Home / ⌘↑ 回到文首 → 光标留在文首(1.43 去掉了「点击后不当作获焦重置」的排除,光标被退回点击处、
  随后的 → 跳进下一段;鼠标抬起后清掉获焦时间恢复 1.42 语义,见 `milkdown-click-focus-guard.ts`)。
- 只读预览里以上都不处理。

## 刻意差异 / 未改

- 文首是围栏代码块(含 ```` ```math ```` / `$$` 公式块、mermaid)时,无法用键盘把光标移到它前面插入内容(第 214 轮 B 组登记):
  Milkdown 代码块节点视图的 `maybeEscape` 在首行按 ↑ / ← 用 `TextSelection.near` 找前一个文本位置,不支持 gap cursor,文首没有可去的
  位置。需要时在源码模式里插入。

## Specs

| File | 覆盖 |
|---|---|
| `writing-keys.spec.tsx` | 真实 Crepe(jsdom):粘贴 URL 成链接(之后输入不替换 / 不并进链接)/ 照常粘贴的情形 / URL 识别 / 只读;⌘K 新建与编辑链接(确认后输入同上,无选区插入地址)、preventDefault、只读;表格 Tab / ⇧Tab / 末格加行 / 表格外 Tab;回车拆段去掉新段段首空白(段落 / 列表 / 引用 / 全角空格 / 代码块 / 撤销;行内代码里保留、强调 / 链接 / 删除线里照删);跨块选区回车 splitBlock 会抛错时先删选区(不抛错、一次撤销;改动不相邻也一次撤销、结果同先删再回车)、不抛错的照旧;跨块回车模糊测试(不抛错、一次撤销回原样、结果同先删再回车;`FUZZ_SEED` / `FUZZ_N`);回车拆任务项新项未勾选(末尾 / 中间 / 项首 / 嵌套空项移到外层 / 未勾选与非任务项照旧 / 跨块先删再回车、一次撤销);引用首段段首退格提升出引用(上一块是段落 / 文首 / 多段 / 嵌套、撤销;上一块也是引用时合并两个引用(含嵌套)、撤销;切点后是脚注定义时只提升;引用非首段 / 列表项 / 引用里标题照旧;刚由输入规则变成引用时撤销输入规则);块级输入规则(`## ` / `# ` / `- ` / `1. ` / `> ` / 列表项 `[ ] `,文中 / 文末;MilkdownEditor 里等列表项节点视图挂载完再退格)后退格恢复原字符;`[文字](地址)` 链接末尾键入不并进链接(文字中间仍在链接里、自动链接仍延长);MilkdownEditor 接线 |
| `key-after-selection.spec.tsx` | 真实 Crepe(jsdom):只改 DOM 选区(不经 selectionchange)后立刻 Backspace / 回车 / Ctrl+B,作用在新选区;点击获焦后马上回文首不被退回 |
| `tests/e2e/markdown-writing.spec.ts` | 真实 Electron:选中粘贴 URL、⌘K 加链接(之后接着打字不替换链接文字)、表格末格 Tab;已勾选任务项末尾 / 中间回车新项未勾选(磁盘) |
| `tests/e2e/markdown-key-after-click.spec.ts` | 真实 Electron:渲染进程忙等 400ms 期间经主进程发双击 + Backspace / 单击 + 回车 / 双击 + ⌘B,作用在新选区 |

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/milkdown-writing-keys.ts` | ProseMirror 插件(排在所有插件最前):handlePaste + Mod-k / Tab / Shift-Tab / Backspace(撤销输入规则、引用首段提升);appendTransaction 里拆段后去掉新段段首空白(`splitLeadingSpace`)、文末补块后保留输入规则可撤销状态(`keepInputRuleUndo`)、链接边界去掉存储 mark 里的链接(`excludeLinkAtBoundary`) |
| `src/panels/Editor/milkdown-click-focus-guard.ts` | 鼠标抬起时清掉 prosemirror-view 的获焦时间,点击获焦后马上回文首不被当成获焦重置退回 |
| `src/panels/Editor/MilkdownEditor.tsx` | `crepe.editor.use(markdownWritingKeys)` |
