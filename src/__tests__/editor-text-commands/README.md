# 常用编辑器(CodeMirror)命令进命令注册表

对齐 VSCode 的文本编辑命令(命令 id、英文标题、mac 默认键与 VSCode 一致)。此前这些键只在 CodeMirror 键表里:快捷键页看不到、
不能改键 / 解绑,命令面板搜 comment / select / fold 为空;⌘L(VSCode 选中整行)无反应(CodeMirror 是 ⌃L),⇧⌘Enter(在上方插入行)
在编辑器里执行的是「切换终端缩放」。

1. **命令**(三语标题,与 VSCode 英文标题一致;Windows / Linux 取 VSCode Windows 默认键;附加默认键同 VSCode secondary):

   | id | 标题 | mac | Windows / Linux |
   |---|---|---|---|
   | `editor.action.commentLine` | Toggle Line Comment | ⌘/ | Ctrl+/ |
   | `editor.action.blockComment` | Toggle Block Comment | ⇧⌥A | Shift+Alt+A |
   | `editor.action.moveLinesUpAction` / `moveLinesDownAction` | Move Line Up / Down | ⌥↑ / ⌥↓ | Alt+↑ / Alt+↓ |
   | `editor.action.copyLinesUpAction` / `copyLinesDownAction` | Copy Line Up / Down | ⇧⌥↑ / ⇧⌥↓ | Shift+Alt+↑ / ↓ |
   | `editor.action.deleteLines` | Delete Line | ⇧⌘K | Ctrl+Shift+K |
   | `editor.action.insertLineAfter` / `insertLineBefore` | Insert Line Below / Above | ⌘Enter / ⇧⌘Enter | Ctrl+Enter / Ctrl+Shift+Enter |
   | `editor.action.indentLines` / `outdentLines` | Indent Line / Outdent Line | ⌘] / ⌘[ | Ctrl+] / Ctrl+[ |
   | `editor.action.addSelectionToNextFindMatch` | Add Selection to Next Find Match | ⌘D | Ctrl+D |
   | `editor.action.selectHighlights` | Select All Occurrences of Find Match | ⇧⌘L | Ctrl+Shift+L |
   | `editor.action.changeAll` | Change All Occurrences(同 selectHighlights 实现;编辑器右键菜单第一项) | ⌘F2 | Ctrl+F2 |
   | `editor.action.insertCursorAbove` / `insertCursorBelow` | Add Cursor Above / Below | ⌥⌘↑ / ⌥⌘↓ | Ctrl+Alt+↑ / ↓ |
   | `expandLineSelection` | Expand Line Selection | ⌘L | Ctrl+L |
   | `editor.fold` / `editor.unfold` | Fold / Unfold | ⌥⌘[ / ⌥⌘] | Ctrl+Shift+[ / ] |
   | `editor.foldAll` / `editor.unfoldAll` | Fold All / Unfold All | 无(VSCode 为 ⌘K 和弦,项目不支持和弦) | 无 |
   | `editor.action.jumpToBracket` | Go to Bracket | ⇧⌘\ | Ctrl+Shift+\ |
   | `cursorUndo` | Cursor Undo | ⌘U | Ctrl+U |
   | `cursorRedo` | Cursor Redo | 无(同 VSCode;CodeMirror 的 ⇧⌘U / Alt+U 去掉,⇧⌘U 归显示输出) | 无 |
   | 触发建议 / 扩展·收缩选区 / 格式化 / 重命名 / 转到定义 / 快速修复 / 下一个问题 | 见 `editor-language-commands` | | |
   | `actions.find` / `editor.action.startFindReplaceAction` | Find / Replace | ⌘F / ⌥⌘F | Ctrl+F / Ctrl+H |
   | `editor.action.nextMatchFindAction` / `previousMatchFindAction` | Find Next / Find Previous | ⌘G / ⇧⌘G(另有 F3 / ⇧F3) | F3 / ⇧F3 |

   查找类命令(菜单 编辑 → 查找 / 替换,见 `app-menu-bar`)条件为 `editorFocus`(查找面板里同样生效),键同样从 CodeMirror 键表
   去掉、经注册表分发,详见 `editor-find-keybindings`。

   全部进命令面板与快捷键页:可改键、解绑,改后旧键失效、新键生效。
2. **作用目标**:触发窗口里获焦的文本编辑器(焦点在带文本编辑器标记的 `.cm-editor` 里,含其查找面板)—— 包括编辑器组之外的
   冲突比较两侧与搜索编辑器结果(`textCommandTarget`;VSCode 差异编辑器两侧、搜索编辑器都是完整编辑器,第 207 轮 B 组:此前这些
   视图没有标记,键从 CodeMirror 键表去掉后全部无效);焦点不在文本编辑器里 → 触发窗口编辑器组(`visibleCommandEditorGroupId`)的
   活动文本编辑器(CodeMirror 视图;活动 tab 是搜索编辑器 → 其结果区,第 262 轮 A1,VSCode `SearchEditor.getControl()`),组被冲突比较 / 设置页等编辑器区面板挡住 → 不作用(不动看不见的文件)。没有文本编辑器(无 tab、
   图片、Markdown 编辑 / 预览模式)→ 静默不做任何事。从命令面板执行后焦点回到该编辑器。
   只读视图(冲突比较左侧、搜索编辑器结果)不执行编辑类命令(注释 / 移行 / 复制行 / 删行 / 插入行 / 缩进 / 触发建议 / 格式化 /
   重命名 / 快速修复 / Emmet;VSCode 这些命令的 precondition 含 `EditorContextKeys.writable`;「替换」同样不执行,VSCode
   `StartFindReplaceAction` 只读时返回 false),查找 / 选择 / 折叠 / 光标类照常。
   这些视图不带 Markdown 源码标记(⇧⌘V 切换预览等 `markdownEditorFocus` 命令作用于编辑器组的文件,不从这里触发)。
3. **按键路由**:这些键从 CodeMirror 键表里去掉,统一走命令注册表的全局分发(改键 / 解绑才生效)。命令带上下文条件
   `when: 'editorTextFocus'`(对齐 VSCode `editorTextFocus`):只有按键落在代码编辑器(CodeEditor)的正文里才执行 ——
   - 终端、搜索框、查找面板输入框、其它输入框里不执行(⌘/、⌥↑ 等照常交给它们);
   - Milkdown 代码块里的 CodeMirror 不受影响(不是 CodeEditor);
   - 输入法组字中不执行;
   - CodeMirror 自己已处理的键(如补全弹窗里的方向键)不再执行(既有规则:编辑器已 preventDefault 的不分发);
   - popout 子窗里的编辑器同样生效(只作用于该子窗的编辑器)。
4. **同键不同上下文**(⇧⌘Enter):`editor.action.insertLineBefore`(editorTextFocus)与「切换终端缩放」(无条件)共用 ⇧⌘Enter ——
   编辑器正文获焦时在上方插入行,其它地方(终端)照旧切换缩放。分发表同一层内带条件的绑定排在无条件绑定之前;
   快捷键页的「冲突」只在后者被前者**完全**压过时标注(前者无条件,或两者条件相同),所以这一对不算冲突,
   注册表也不为它告警;改键弹窗则同 VSCode 列出全部同键命令(不论条件),保存后谁响应由说明交代(第 279 轮 B1)。

5. **折叠 / 展开**(对齐 VSCode `editor.fold` / `editor.unfold`):折叠包住光标的最内层可折叠区域 —— 光标在区域任意一行(首行、
   中间、`}` 所在末行)都有效,不只在区域首行;最内层已折叠 → 折叠外一层;多光标各自折叠(同一区域只折一次);不在任何区域里 → 不动。
   展开:光标在折叠占位所在行即展开(多光标各自)。有选区时折叠 / 展开都按选区**起始行**(上端,不论拖选方向;VSCode
   `getSelectedLines` 取 `startLineNumber`,展开 = `setCollapseStateLevelsDown(model, false, 1, 起始行)` 只展开起始行处那一层):
   从 if 块里往下选到 function b,⌥⌘[ 折叠 if 而不是 function b;从已折叠的 function b 首行往下选,⌥⌘] 展开 function b,
   起始行所在区域没折叠则不展开终点处的折叠(此前两者都按 head,即拖选终点)。
   **全部折叠**(VSCode `editor.foldAll` = `setCollapseStateLevelsDown(model, true)`)折叠**所有层级**的区域(按文档行遍历,
   已折叠内容里的区域照样折):展开外层后内层仍是折着的;已折叠的不重复加。此前用 CodeMirror 的 `foldAll`,只折最外层,展开类后
   里面的方法全是展开的。大文档的语法树一次(约 200ms 预算)解析不完时,在后续宏任务里分片(每片约 50ms)接着解析,解析完**一次**
   全部折完(VSCode 同样等折叠区域整篇算完才折;此前只折已解析的前约 100KB),期间界面照常响应;等待期间再按全部折叠重新开始,
   全部展开则取消它;等待期间切走 tab(视图销毁)→「待全部折叠」随编辑器状态存进视图状态缓存,切回来重挂的视图接着解析并全部折完
   (VSCode 的折叠计算挂在 model 上,切走编辑器不取消;此前这次全部折叠被静默丢弃)。区域超过 **5000** 个(VSCode `editor.foldingMaximumRegions` 默认值)按 VSCode 截断:按嵌套层级从外到内整层
   保留,装不下的那一层按文档顺序取前面的(此前 4.8 万个区域一次加折叠,主线程冻结约 9 秒)。**全部展开**去掉所有层级的折叠
  (VSCode `editor.unfoldAll` 同)。
   编辑后折叠的首行不再是从折叠起点开始的可折叠区域 → 展开(VSCode `FoldingModel.update` 每次改动后重算区域;第 85 轮):
   折叠首行行尾回车 / ⌘Enter(此前折叠被推到新插入的空行上,函数体藏在空行后)、首行注释掉、删掉 `{`。首行上不影响区域的编辑
   (改名、在 `{` 后的折叠起点上打字 —— 新文字留在占位符前)折叠保留;首行仍可折叠但区域变了(标题改级别)→ 换成新区域仍折着;
   没挂语言的纯文本(缩进折叠)同样处理(第 86 轮)。一条显示行上接着几个折叠(`if {…} else {…}`)时,展开取从光标所在文档行开始的那个(光标在 `} else {` 上
   展开 else;此前展开的是前面的 if)。
   **选区不藏进折叠**(VSCode `HiddenRangeModel.adjustSelections`,每次隐藏区域变化都调整):任何加折叠的操作(折叠 / 全部折叠 /
   点击折叠栏 / 恢复折叠)之后,每个选区的 anchor 与 head **各自**检查,落在折叠内容里的那一端移到包住它的最外层折叠起点(首行行尾),
   另一端不动;多光标各自处理。此前只检查 head(并把整个选区换成光标):anchor 留在折叠里,打字会改掉看不见的代码。
   **选区落进折叠即展开**(VSCode `FoldingController.revealCursor`):选区一变,**任何**选区(不只主光标)的起点(anchor)落在折叠
   内容里 → 展开包住它的所有层级折叠,别的折叠不动;只有 head 在折叠里不展开(VSCode 只看 `selectionStartLineNumber`)。⌥⌘↓ /
   ⌘D / ⇧⌘L / ⌥ 单击 / 查找全选等加出来的选区都经过这里。此前只在主光标落进折叠时展开(CodeMirror foldState):⌥⌘↓ 把新光标加进
   折叠区,折叠仍在,打字改到看不见的代码。一次遍历起点所跨范围内的折叠、二分判断有无起点(每个折叠只访问一次):1 万个折叠 ×
   2 万个选区一次事务约 10ms(此前逐个起点查折叠集再线性去重,按平方增长,同规模约 10 秒)。
   折叠终点就是被藏起的行的行尾(Markdown 节、缩进折叠整行藏起)时，落在终点上的起点同样算在折叠内容里(展开;加折叠时移到折叠起点)。
   此前转到行 `:N:99` / 后退落到节末行行尾时不展开，打字改到看不见的行。括号折叠终点在 `}` 前、那一行看得见，终点上不算。CodeMirror 把终点画在首行占位符之后，光标停在那里看着在首行，行命令却作用于藏起的末行(VSCode 隐藏区域按整行，光标停不到隐藏行):折叠首行上按 End / ⌘→ / ⌃E(每个光标)、单击占位符右侧(主光标)落到终点时换到首行行尾、折叠不动。其它到达终点的选区不改(⌘A 照样选到文末、查找命中照原样),按隐藏处理展开:⌘↓ / ⌘End、光标撤销、程序化跳转(转到行、后退、搜索结果、⌘P 文件:行)、查找、加出来的非主光标;→ / ← 进入折叠内容同样展开(CodeMirror 按字符移动)。此前 End 后光标留在终点,⌘C / ⌘X / ⌥↑↓ / ⇧⌘K 作用于藏起的末行;折叠到文末的节首行按 End 被展开。加折叠时只有本次新加的折叠的终点算隐藏(折叠首行按 End 停在终点后再折叠别处，光标不动)。
   **展开后主光标不在视口内 → 滚到视口中央**(VSCode `revealCursor` 展开后 `reveal(selections[0].getPosition())` =
   `revealPositionInCenterIfOutsideViewport`;`revealCursorAfterUnfold`):选区变化使折叠展开(主光标由 CodeMirror foldState、
   其余由上条展开)后,等事务自带的滚动执行完(CodeMirror 在测量读写之后才滚,故排到下一帧)再判断;已在视口内不滚。事务自带的
   滚动按折叠时的布局算,展开后光标可能落到视口外(合并冲突「下一个」目标在折叠内,第 172 轮 A1-1)。

6. **命令语义对齐 VSCode**(CodeMirror 原命令在这些点上不同):
   - **切换块注释**(⇧⌥A)无选区时插入 `/*  */`,光标落在两个空格之间(`f|oo` → `f/* | */oo`;VSCode `blockCommentCommand.ts`
     computeCursorState),此前光标留在注释前。有选区时照旧包住选区 / 去掉注释。
   - **光标 / 选区在已有块注释里切换注释 → 去掉它**:⇧⌥A 照 VSCode `blockCommentCommand.ts` `_createOperationsForBlockComment`(首行在选区
     起点处或之前找开始符号、末行在终点处或之后找结束符号,两者之间没有结束符号)、只有块注释的语言里 ⌘/ 照 `lineCommentCommand.ts`
     `_attemptRemoveBlockComment`(行内已有一段注释,不必占满整行)。`/* a|bc */` ⇧⌥A → `abc`、CSS `/* a */ b` ⌘/ → `a b`;此前交给
     CodeMirror 只认紧贴选区两端的符号,其余再套一层(`/* a/*  */bc */`),内层 `*/` 把外层提前结束成语法错误。找不到再照 CodeMirror。
     ⌘/ 的选区止于下一行行首时终点先挪到上一行行尾(VSCode `setEndPosition`),不去掉下一行(没选中)的注释。
   - **多选区切换注释各自判断**(⌘/ 与 ⇧⌥A;VSCode `CommentLineAction` / `BlockCommentAction` 为每个选区各建一个注释命令):
     `// a⏎x⏎b` 第 1、3 行各一光标 ⌘/ → `a⏎x⏎// b`(此前所有选区合起来判断「有一行没注释就全加」→ `// // a⏎x⏎// b`);
     ⇧⌥A 去注释后选中原注释里的内容(VSCode `computeCursorState`:`/* a|bc */` → 选中 `abc`;此前光标留在原处)。
     `/* a */ b` 选中 `/* a */` 与 `b` ⇧⌥A → `a /* b */`(此前 `/* a */ /* b */`);只有块注释的语言(CSS / HTML)的 ⌘/ 同样逐行各自切换。
     后一个选区的首行就是前一个选区的末行时,该行归前一个选区(VSCode `ignoreFirstLine`),同一行的多个光标只切换一次。单个选区的
     加 / 去细节不变(同 CodeMirror:共同缩进、空行只在单行时加、去掉符号后一个空格)。Markdown 代码块(Crepe 自带键表)的 ⌘/ / ⇧⌥A
     同样换成这两个命令。与 VSCode 的差异:同一行归谁按文档顺序(VSCode 按选区创建顺序)。
   - **mac ⌃T 对调字符**(VSCode `editor.action.transposeLetters`):在行尾对调光标前两个字符,光标留在行尾(`ab|⏎cd|⏎` → `ba|⏎dc|⏎`;
     此前 CodeMirror transposeChars 把末字符与换行对调 → `a⏎bc⏎d`);行中间对调光标两侧字符、光标右移一格,行首(非第 1 行)对调换行
     与首字符(同前);文档末尾同行尾(`ab|` → `ba|`,同前:此前 CodeMirror 不处理、落到系统 ⌃T);有选区的跳过;文档开头、第 1 行
     只有一个字符时的行尾不动(按键照样吃掉)。代码编辑器与 Markdown 代码块同。多光标的对调范围重叠时靠后的光标落败:不改、被去掉
     (VSCode `CommandExecutor._getLoserCursorMap`):`abcd⏎` 光标 2、4 → `acb|d⏎`(此前 `acbdc⏎`),`ab⏎` 光标 1、2 → `ba|⏎`(此前
     `baba⏎`),`abcd` 光标 1、2 → `ba|cd`(此前 `bacbd`);只相接不重叠的各自对调。与 VSCode 的差异:胜负按文档顺序(VSCode 按光标
     创建顺序,主光标最先)。
   - **mac ⌃O 插入换行**(VSCode `lineBreakInsert` = `EnterOperation._enter(keepPosition = true)`;第 333 轮审计 B 组):同回车自动
     缩进、`{|}` 之间展开成三行,光标留在原处(`    foo|bar` → `    foo|⏎    bar`,`function f() {|}` → `function f() {|⏎  ⏎}`;
     此前 CodeMirror Emacs 键表 splitLine 只插裸换行);多光标各自、有选区替换选区光标在起点;一步撤销。代码编辑器与 Markdown 代码块同
     (`codemirror-core-editing-keys.ts`)。与 VSCode 的差异:复用 insertNewlineAndIndent,光标前只有空白时同回车删掉这些空白;
     Markdown 文件不续写列表标记。
   - **在上方插入行**(⇧⌘Enter;VSCode `cursorTypeEditOperations.lineInsertBefore`):第 1 行 → 在行首插一个无缩进的空行
     (多个光标同在第 1 行 → 各插一行、每个光标各占一个新空行,不并成一个);
     其余行 → 等于在上一行行尾回车,新行缩进按语言规则算(与回车自动缩进同一算法,算不出时沿用上一行缩进)——
     `function f() {⏎    foo();⏎}` 光标在 `}` 行 → 新行缩进 4 格。此前沿用光标所在行的缩进(`}` 行上方落在第 0 列)。
   - **在下方插入行**(⌘Enter;VSCode `cursorTypeEditOperations.lineInsertAfter`):每个选区在**光标端**所在行(反向选区即起点
     所在行)的行尾回车,新行缩进按语言规则,光标落到新行;**不删任何内容**。此前用 CodeMirror 的 insertBlankLine:回车点改到选区
     末行行尾,却按选区首行判断「光标前全是空白」把起点提到首行行首,选中的正文被整段替换掉(空行 ⇧↓ ⇧→ ⇧→ ⌘Enter 删掉
     `foo();`;`    ⏎foo();⏎bar();` 选 2→12 只剩一个换行)。Markdown 源码模式同一命令。
   - **删除行**(⇧⌘K;VSCode `DeleteLinesAction`):各选区所跨的行(选区止于下一行行首不含该行;相邻 / 重叠的合并)整行删掉,
     光标留在删除处那一行的**原来的列**(按字符数,超出行长取行尾):删末行 `abcdef⏎x|y` → `a|bcdef`(此前落到上一行行尾);
     多光标按删除后的行号各自保留列。文档为空不动。
   - **转到括号**(⇧⌘\;VSCode `BracketMatchingController.jumpToBracket`):每个选区取起点 —— 贴着一对括号(左右都贴着取右边那个)
     → 落在**另一个括号的起点**(`f|(a, b)` → `f(a, b|)`;`f(a, b|)` / `f(a, b)|` → `f|(a`;`(|)` → `|()`);不贴着括号 →
     包住它的最内层括号对的右括号起点(`{ x|; }` → `{ x; |}`);不在任何括号里 → 其后第一个括号的起点;都没有 → 收成起点处的光标。
     此前 CodeMirror 的 cursorMatchingBracket 落在括号外侧(`f(a, b)|`)且不贴着括号时不动。非代码区间里的括号不算(VSCode
     `ignoreBracketsInToken`:String / Comment / RegEx;与扩展选区共用 `codemirror-non-code.ts`,见 `editor-language-commands`):
     字符串、注释、正则、带引号的键(JSON `{"f(": 1|, "g)": 2}` → 外层 `}`)、Markdown 行内代码(`` a (b `)` c|d) e `` → 最后的 `)`);
     按语法节点实例判断(YAML 带引号的标量作键 / 作值高亮规则不同,结果与先打开哪个文档无关);旧式模式同样适用;模板字符串 `${}`
     里的代码照常算:`x = "(" + y + ")";` 光标在第一个字符串的 `(` 后不跳到另一个字符串的 `)`,`g(); // (⏎(y)` 的「其后第一个括号」
     是第二行的 `(`。光标前后各 10 万字符内一次线性扫描、用栈配对(右括号配最近的同类左括号,其间没配上的左括号作废 —— 即 VSCode
     括号 AST(文档 ≤ 500 万字符时用它)的规则:`x( [ ) ]` 里 `(` 与 `)` 成对、`[` 未闭合,贴着 `[` 跳到 `)`;VSCode 超过 500 万字符
     才退回按同类计数的旧算法;VSCode 有时间上限),10 万字符最坏情况 < 50ms CPU 时间(含 YAML 这类高亮规则看上下文的语言)
     (此前每个括号各调一次 matchBrackets,`(a` × 5 万冻结约 45 秒)。
   - **按行加块注释的符号按行首的语言取一次**(VSCode `_executeBlockComment`;第 82 轮):JSX 子节点里以 `{表达式}` 开头的行 ⌘/ →
     `{/* … */}`(此前在首个非空白字符处重取到 JS 的 `/* */`,成了会渲染出来的文字,再按一次又套一层)。行首取不到注释符
     (lang-vue 模板里缩进行的行首空白、文字 / 插值行)时退到该行首个非空白处、再沿外层语法节点取(此前 ⌘/ 无反应)。
     JSX 开标签里的行(多行标签的属性行、`{...展开}` 行)是 JS → `//`(VSCode `meta.tag.attributes` 映射回 javascriptreact;
     `{/* */}` 在属性位置是语法错误)。`.vue` 里没挂解析器的外语言块(`<template lang="pug">`、`<i18n>` 里的 JSON)
     不沿外层取 HTML 注释符,照旧不动。
   - **开闭符号相同的块注释**(Python 三引号)⇧⌥A:首末行内没有包住选区的注释就加,不交给 CodeMirror blockUncomment(它跨换行找
     紧邻的符号:选中夹在两个三引号字符串之间的行,前后两个字符串的引号连同换行被删)。按选区起点是不是在代码里判断(不在字符串 / 注释里 → 加;
     同一行两个字符串之间的代码同样);选区在字符串里(上次加的注释)照旧去掉(空光标 / 选中一两个字符 ⇧⌥A 两次还原)。
   - **切换行注释**(⌘/)在只有块注释的语言(CSS / HTML 等)按行加块注释时,空光标落点照 VSCode
     `LineCommentCommand._executeBlockComment` / `computeCursorState`:光标正好在开始符号插入处(行首 / 缩进后)→ 落到「开始符号 +
     空格」之后(`|a {}` → `/* |a {} */`);在行尾 → 留在结束符号前(`/* a {}| */`);空行 / 只有空白的行 → 两个空格之间
     (`/* | */`、`<!-- | -->`)。此前光标都留在插入的符号之前。有选区照旧(选区不含加上的符号);有行注释的语言不变。
     与 VSCode 的差异:只有空白的行光标不在行尾时 VSCode 也把光标右移「开始符号 + 1」列(落进符号中间),这里不移。
   - **切换行注释的缩进与空白行**(⌘/;VSCode `LineCommentCommand._analyzeLines` / `_normalizeInsertionPoint`):只把空格和 tab
     当缩进(全角空格 / NBSP 是正文:`　中文` → `// 　中文`,`　// 中文` 不算已注释、再加一层);加注释的插入点取各行缩进的最小
     **可见列**(tab 跳到下一个缩进单位倍数),向下取整到缩进单位的倍数,再换算回每行的位置 —— `\tfoo();⏎    bar();` 全选 →
     `\t// foo();⏎    // bar();`、4 空格文档两行都缩进 6 → `//` 插在第 4 列;只有空白的行跳过,选区内全是这样的行时都加注释
     (`  ⏎⏎  ` → `//   ⏎// ⏎//   `)。判断已注释时 ASCII 字母不分大小写(VSCode `_haystackHasNeedleAtOffset`):`.bat` 的
     `@rem foo` ⌘/ → `foo`、`@rem foo⏎@REM bar` 全选 → `foo⏎bar`(此前区分大小写,再加一层 `@REM`)。此前按 `\s` 认缩进、按字符数取最小缩进、全空白行的多行选区不动。只有块注释的语言按行加块注释时
     起点同样只跳过空格 / tab。⇧⌥A 的块注释仍照 CodeMirror(注释符旁的空白按 `\s` 判断,与 VSCode 只认空格的细节不同)。
   - **上移 / 下移行**(⌥↑ / ⌥↓;VSCode `MoveLinesCommand`):已在首行(上移)/ 末行(下移)的选区**原地保留**,其余照常移动,
     主选区不变 —— 主光标 l3、副光标 l1 按 ⌥↑ → `l1 l3 l2`,l1 的光标还在。此前用 CodeMirror 的 moveLine:边界块跳过却不放回其选区,
     主光标不在边界时抛错、在边界时丢掉该光标。下移按选区终点所在行判末行(终点在末行行首也算;VSCode `endLineNumber === lineCount`):
     ⌘L 选中末行后 ⌥↓ 不动(此前与结尾空行对调、文件丢了结尾换行)。相邻选区所在行仍合成一块移动(同 CodeMirror);不按语言规则重新缩进(刻意差异)。
     移动的块或与它交换的行和已折叠区域相交时展开这些折叠(VSCode 按行重算折叠区域;此前折叠只按位置映射，移来的行被画进占位符
     `function b() {…const z = 1;`,或折叠挂到不再是首行的 `}` 上)。
     Markdown 代码块(basicSetup + markdownCodeBlockTheme)的 ⌥↑ / ⌥↓ / ⇧⌥↑ / ⇧⌥↓ 同样是这组移动 / 复制行命令(第 329 轮 B 组;此前
     仍是 Crepe 自带的 CodeMirror 原版:`aaa/bbb/ccc` 主光标第 3 行、⌥ 单击第 1 行后 ⌥↑ 抛 TypeError,主光标第 1 行时第 1 行光标丢失);
     代码块内全在首行 ⌥↑ / 全在末行 ⌥↓ 时不改文档、光标原地,并吞掉按键(`preventDefault`;第 330 轮:此前命令返回 false,
     按键落到浏览器 mac 原生按段落移动,光标移出代码块到前 / 后段落,同代码编辑器与 VSCode 原地不动)。
   - **执行后滚到光标**(第 329 轮 B 组):⌘L 选中行、⌘/ / ⇧⌥A 切换注释、⌘] / ⌘[ 缩进的事务都带 scrollIntoView(滚到主选区光标端;
     VSCode `ExpandLineSelectionAction` 后 `revealAllCursors`、编辑命令 `_executeEdit` 光标状态变化即 revealAll;移动 / 复制 / 删除 /
     插入行、⌃T 本就如此)—— 连按 ⌘L 扩到视口外时跟着滚,光标滚出视口后按 ⌘/ 滚回被改的行。
   - **向上 / 向下复制行**(⇧⌥↑ / ⇧⌥↓;VSCode `CopyLinesCommand` / `AbstractCopyLinesAction`):**逐选区**复制 —— 相邻两行各一个
     光标 ⇧⌥↓ → `l1 l1 l2 l2 l3`(此前相邻行合成一块整段复制);起点与前一个选区终点同行的只复制一次(主选区优先)。止于下一行行首的
     多行选区不含该行;选区不随插入增长:⌘L 选中 l2 后连按 ⇧⌥↑ 两次 → 3 个 l2,选区始终是原来那一行(此前选区把副本一起包进去,
     连按成倍增长)。向上复制光标留在上面那份,向下复制落在下面那份(空行同)。
     与 VSCode 的差异:VSCode 去重只在冲突时更新比较对象(不同行之后同一行的多个光标会把该行复制多次),这里逐个与前一个胜出的选区比较。
   - **⌘⌫ / ⌘⌦**(mac;VSCode `deleteAllLeft` / `deleteAllRight`,其它平台无默认键,仍不绑定):按**逻辑行**(自动换行时也删到
     第 1 列 / 行尾,此前按视觉行);⌘⌫ 有选区删从选区首行**行首**到选区末尾(选中 `world` → 空行;此前只删选区),空光标删到行首、
     在行首删掉上一行的换行;⌘⌦ 有选区只删选区,空光标删到行尾、在行尾删掉换行。多光标的删除范围重叠 / 相接的合并,光标落在各自
     删除处。前后断开撤销(其它编辑,见 `editor-undo-stops`)。
     Markdown 代码块(basicSetup + markdownCodeBlockTheme)的 ⌘⌫ / ⌘⌦ 同样是这对命令(第 329 轮;此前仍是 Crepe 自带的 CodeMirror
     原版 `deleteLineBoundaryBackward` / `Forward`:代码块里选中 `world` 按 ⌘⌫ 只删选区得 `hello `,代码编辑器得空行)。
   - **缩进 / 减少缩进**(⌘] / ⌘[,Tab / ⇧Tab 同)按 VSCode ShiftCommand,见 `editor-indentation`。
   - **在上方 / 下方添加光标**(⌥⌘↑ / ⌥⌘↓):新光标追加在后,**主光标仍是原光标**(VSCode `addCursorUp` / `addCursorDown`)
     —— Esc 回到原光标、状态栏显示原光标位置;滚动跟随最上 / 最下的光标(VSCode revealTopMostCursor / revealBottomMostCursor)。
     每个选区的锚点与光标**各平移一行**(VSCode `translateUp` / `translateDown`):有选区时新选区形状不变(第 2 行选中 `bc`
     ⌥⌘↑ → 第 1 行同列也选中 `bc`),此前只在光标端建一个空光标。按**逻辑行**(VSCode insertCursorAbove / Below 默认
     `logicalLine = true`;自动换行的长行不按视觉行走)、同一**可见列**(tab 到 tab stop,全角字符(VSCode `isFullWidthCharacter`,
     含 U+FFE0–FFE6 全角符号 `￥` 等)/ 表情占 2 列),短行记住剩余列
     (连按穿过短行仍回到原列,VSCode leftoverVisibleColumns;与普通 ↑ / ↓ 共用:先 ↑ 到短行再 ⌥⌘↑ 回到原列,新光标带上目标列,
     接着按 ↑ 也不丢);首 / 末行不再加,重合的选区合并。
     ⌥ 单击添加光标同样不改主光标(见 `editor-mouse-multicursor`)。⌘D 加的匹配照旧为主选区;新匹配在视口外时滚到**视口中央**、
     视口内不滚(第 323 轮 B 组;VSCode `_applySessionResult` → `revealRangeInCenterIfOutsideViewport`,按匹配范围本身判断,同查找跳转
     的 `revealMatch`;此前就近滚动,新匹配贴在视口底边)。⇧⌘L / ⌘F2 不滚动(VSCode `selectAll` 同)。
   - **光标撤销 / 重做**(⌘U / cursorRedo;VSCode `cursorUndo.ts`):只还原光标 / 选区与当时的滚动位置,**从不改文字**。选区每变一次
     记下变化前的选区(与栈顶相同不重复记,最多 50 条,记新的清空重做栈);**文档一有修改两个栈都清空** —— 打字后 ⌘U 不做事。
     此前用 CodeMirror 的 undoSelection:撤销栈顶是文字修改时连刚打的字一起撤掉。栈跟着编辑器视图(切 tab 重挂清空;VSCode 换 model 清空)。
   - **⌘D / ⇧⌘L 的大小写与整词**(VSCode `multicursor.ts` MultiCursorSession.create / getSelectionSearchOptions,
     `editor.selectedTextMatchMode` 默认 `findOptions`):从**空光标**开始(⌘D 先选中光标处单词起的这一串 ⌘D,以及空光标 ⇧⌘L / ⌘F2)
     **整词 + 区分大小写**;从**已有选区**开始(用户选中的文字,含恰好是整词的选区)按**查找控件**的「区分大小写 / 全字匹配」
     (⌥⌘C / ⌥⌘W,默认都关:`Foo foo FOO` 选中 `Foo` ⌘D ×2 → 三个都选中)。⌘D 选词后选区被其它操作改过(哪怕重新选中同一个词)
     或文档改过 → 会话结束,之后按查找控件选项;编辑区失焦也结束会话(VSCode onDidBlurEditorText)。空光标 ⇧⌘L 同样开会话
     (VSCode selectAll 经 `_beginSessionIfNeeded`):`foo Foo foobar foo` 光标在首个 foo ⇧⌘L → 两个 foo,再 ⌘D 不加 `Foo`。
     多选区文字比较同样按大小写选项。此前一律区分大小写、选区恰为整词时只认整词,
     空光标 ⇧⌘L 不限整词(`foo` 会选中 `foobar` 里的 foo)。
   - **⌘D 到尾绕回**:从头扫到最后一个选区的起点(终点恰在起点的匹配也算;VSCode `_getNextMatch` 绕回同):`x--` 选中第二个 `-`
     ⌘D → 加上第一个。此前上界是起点 − 1(照搬 @codemirror/search findNextOccurrence),这种匹配永远加不上。
     按原文匹配、不做 Unicode 规范化(VSCode 同;同 ⌘F,见 `editor-find-widget`):选中 `e` 时 ⌘D / ⇧⌘L 不选 `é`、选中 `か` 不选 `が`
     (此前 CodeMirror 的 SearchCursor 按 NFKD 比较会选中整个 `é`)。不区分大小写按 Unicode 大小写折叠(VSCode
     `TextModel.findNextMatch` 的 `/…/giu`,见 `editor-find-widget`):选中 `κοσ` ⇧⌘L 也选中 `ΚΟΣΜΟΣ` 里的 `ΚΟΣ`,选中 `ΟΔΟΣ`
     ⌘D 加出第二处 `ΟΔΟΣ`,选中 `ſ` ⌘D 加 `s`(此前 SearchCursor 整段小写:词尾 Σ 变 ς,找不到)。多选区文字是否相同仍按整段
     `toLowerCase` 比(VSCode `modelRangesContainSameText` 同)。选中 ≥ 32K 字时:区分大小写或文字没有大小写之分 → 照常(indexOf);
     否则正则过大无法匹配 → 不动、不抛错(此前抛 `Regular expression too large`)。Markdown 代码块(Crepe 自带 basicSetup)里的
     ⌘D / ⇧⌘L 同样是这组命令(此前是 CodeMirror 原命令,按 NFKD:代码块 `xfe café yfe` 选 `fe` ⌘D 加 `fé`),没有结果时也不落到原命令。
     与 VSCode 的差异:查找控件开着且为正则时 VSCode 的 ⇧⌘L 改用查找框的正则搜索,这里仍按选区文字字面量搜索。
   - **多选区 / 多光标时的 ⇧⌘L / ⌘F2 与 ⌘D**(VSCode `multicursor.ts` MultiCursorSelectionController.selectAll /
     addSelectionToNextFindMatch / `_expandEmptyToWord`):⇧⌘L / ⌘F2 不论有几个选区、各选区文字是否相同,都按**主选区**文字
     (主选区为空 → 其所在单词;不在单词上 → 不动)选中全部匹配,主选区仍是原位置那一个:`foo x foo y foo z foo` ⌘D 选中两个
     foo 后 ⇧⌘L → 4 个;`foo x⏎foo y⏎foo z` ⌥⌘↓ 两行空光标 ⇧⌘L → 3 个。多个光标不是「单个空光标」会话,按查找控件选项
     (默认不区分大小写、不限整词)。此前多选区时 ⇧⌘L 无反应(沿用 CodeMirror selectSelectionMatches)。⌘D 在空光标与非空选区
     混合时只把空光标扩成所在单词、非空选区不变、不搜索(`foo bar⏎baz qux` 选中 `foo bar`、`baz` 里放空光标 ⌘D →
     `foo bar`、`baz`);此前经 CodeMirror selectWord 把所有选区都换成头部单词(`bar`、`baz`)。
   - **⇧⌘L / ⌘F2 在「在选区中查找」开着时只在范围内选**(VSCode `MultiCursorSession.selectAll(findState.searchScope)`):查找面板
     ⌥⌘L 把范围定为第 2、3 行后,编辑区 ⇧⌘L 只选这两行里的匹配(此前扫全篇);范围内没有匹配 → 选区不变;关掉范围(或关闭查找面板,
     范围随之清掉)后照旧选全篇。规范见 `editor-find-widget/find-seed-scope-case.spec.tsx`。

7. **⌘D / ⇧⌘L 在大文档里不卡**(添加下一个匹配 / 选择所有匹配;⌘F2 同后者):搜索按块分片,与 ⌘F 匹配计数同一时间片(8ms)——
   按键当下先扫一个时间片,小文档就此扫完,行为与 CodeMirror 原命令逐项相同(同一结果、同一事务:整词、绕回、跳过已选、滚到新匹配、
   超过 1000 个匹配不做);扫不完的在后续宏任务里接着扫,期间界面照常响应。⇧⌘L / ⌘F2 光标在词内时直接用光标处单词开始扫描,
   不先单独选中该词(结果同原命令「选词 + 选择所有匹配」;超过 1000 个时只选中该词)。扫描期间**用户的任何操作作废扫描**:点击、
   方向键 / 选择类按键、输入、删除、撤销 / 重做、拖放(事务 userEvent 为 select / input / delete / undo / redo / move)以及按 Esc(单个
   光标时 Esc 不派发事务,按键本身即作废)—— 结果不会迟到改写用户之后的选区、接着打字改掉屏幕外多处(VSCode 这两条命令同步执行,
   扫完前用户无从操作);套用前再核对选区与扫描认定的一致。非用户事务只有文档变化影响它:改动都在已扫过的部分之后(日志在末尾
   持续追加)→ 接着扫,结果含新内容里的匹配;⇧⌘L 改到已扫过的部分 → 对新文档重扫;⌘D 改到选区或其之前 → 作废。非用户事务的
   选区变化、只带 effect 的事务(大文档后台解析、外部追加时光标跟随末尾)不作废 ⇧⌘L;⌘D 扫完时选区已变则不加选区。
   同一命令在同一文档与选区下重复按不重复开扫描。此前对不再出现的词在 8.7 MB 日志里一次扫整篇,卡约 0.5s;大文档里 ⇧⌘L 先派发
   的选词事务会让后台扫描当场作废,只剩选中的那个词。

8. **有选区时 ↓ / ↑ / PageDown / PageUp 照常移动**(第 323 轮 B 组;`codemirror-vertical-move.ts`,VSCode
   `MoveOperations.moveDown` / `moveUp`:有选区且不扩选时以选区终点 / 起点为基准移动,PageDown / PageUp 同一路径、移一页):选区
   (含反向选区、多行选区)按 ↓ / PageDown 从**选区终点**、按 ↑ / PageUp 从**选区起点**移一行 / 一页,光标落在那里;此前沿用
   CodeMirror `cursorByLine` / `cursorByPage`,有选区时只收成光标不移动(第 10 行选中按 ↓ 仍在第 10 行、PageDown 要按两次)。mac
   ⌃N / ⌃P / ⌃V / ⌃↓ / ⌃↑ 同一组命令。多光标逐个处理(空光标照常移动);收到选区头部那一端时沿用其 goal column(⇧↓ 选出的选区再按 ↓
   列不漂移)。⇧ 扩选版本不变;←/→ 有选区只收起不移动(VSCode 与 CodeMirror 相同,不改)。Markdown 代码块(Crepe 自带键表,
   到代码块首末行时把光标移出代码块)不在此列。
   自动换行下端点正好在折行点时从端点**所在视觉行**移动(第 324 轮;VSCode 在视图坐标里从选区终点 / 起点各移一个视图行):第 1 视觉行
   中间单击 ⇧End 再按 ↓ 落到第 2 视觉行(同无选区 End 再 ↓),拖选整条第 2 视觉行(正向 / 反向)按 ↑ / ↓ 落到第 1 / 第 3 视觉行,
   PageDown / PageUp 同理;此前收成光标时侧向丢失,↓ / ↑ 跳过一整条视觉行。端点是头部时用它自己的侧向,是锚点时终点按上一视觉行行尾、
   起点按下一视觉行行首(锚点所在视觉行不记录,刻意差异:从下一视觉行行首拖到上一视觉行的反向选区,终点仍按上一视觉行行尾)。
   鼠标拖选出的选区不沿用 goal column(CodeMirror `basicMouseSelection` 把侧向误存成 goal column,沿用会让拖选后 ↓ 落到下一行行首),
   改按端点位置重算:第 10 行拖选第 0–8 列按 ↓ 落到第 11 行第 8 列。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/editor-text-commands.ts` | 命令表(id / 标题 / 默认键)、命令 spec、取目标视图并执行 |
| `src/panels/Editor/codemirror-text-commands.ts` | 命令 id → CodeMirror 命令(引擎 chunk,CodeEditor 挂载时登记);在上方插入行等补充命令 |
| `src/panels/Editor/codemirror-basic-setup.ts` | 从 basicSetup 键表去掉改由注册表分发的键 |
| `src/panels/Editor/codemirror-occurrence-commands.ts` | ⌘D / ⇧⌘L 的分片搜索版本(语义同 @codemirror/search,大小写 / 整词按 VSCode) |
| `src/panels/Editor/codemirror-shift-command.ts` | 缩进 / 减少缩进(VSCode ShiftCommand 移植) |
| `src/panels/Editor/codemirror-line-operations.ts` | 上移 / 下移行、向上 / 向下复制行、⌘⌫ / ⌘⌦(VSCode linesOperations 移植) |
| `src/panels/Editor/codemirror-cursor-undo.ts` | 光标撤销 / 重做栈(VSCode CursorUndoRedoController 移植) |
| `src/panels/Editor/codemirror-vertical-move.ts` | 有选区时 ↓ / ↑ / PageDown / PageUp 从选区终点 / 起点移动(CodeMirror cursorByLine / cursorByPage 移植) |
| `src/panels/Editor/codemirror-comment-commands.ts` | 逐选区切换行注释 / 块注释(VSCode CommentLineAction / BlockCommentAction 移植)、代码块键表替换 |
| `src/panels/Editor/codemirror-transpose.ts` | mac ⌃T 对调字符(VSCode TransposeLettersAction 移植)、代码块键表替换 |
| `src/panels/Editor/codemirror-core-editing-keys.ts` | mac ⌃O 同回车缩进且光标不动(VSCode lineBreakInsert)、⇧⌫ / ⌃H / ⌃⌫ 同 ⌫(代码编辑器与代码块共用) |
| `src/lib/editor-text-focus.ts` | `editorTextFocus` 判定(按键是否落在 CodeEditor 正文) |
| `src/plugins/command-palette/useCommandHotkeys.ts` | 分发 / 冲突判定按 `when` 过滤与排序 |

## 规范

- `text-commands-registry.spec.ts`:命令 id / 标题 / 默认键、命令面板可搜到、改键 / 解绑
- `text-commands-dispatch.spec.ts`:`editorTextFocus` 分发(编辑器 / 终端 / 输入框 / Milkdown 代码块 / 组字)、⇧⌘Enter 区分、冲突不误报
- `text-commands-run.spec.ts`:作用于活动编辑器组的视图、各命令效果(块注释光标、在上方插入行的缩进、光标撤销不改文字、
  加光标不改主光标、加光标平移整个选区 / 按可见列 / 记住剩余列)、无编辑器静默、CodeMirror 键表去掉这些键;⌘D 经注册表走分片搜索
- `text-commands-vscode-edits.spec.ts`:在下方插入行(选区跨行不删正文、反向选区 / 多光标、块内缩进)、删除行保留原列(末行 /
  中间行 / 列超出 / 多光标 / 跨行选区 / 空文档)、转到括号(贴着左 / 右括号、空括号对、外层右括号、其后第一个括号、无括号收成光标、
  多光标、字符串 / 注释里的括号不算、YAML 键 / 值按实例判断(先后两个文档)、JSON 带引号的键 / Markdown 行内代码里的括号不算、
  不同类括号交错 `x( [ ) ]`、模板字符串 `${}`、旧式模式、10 万字符最坏情况 CPU 时间(含 10 万字符 YAML))、CSS / HTML 切换行注释的光标落点(行首 / 行尾 / 空行 / 再按去掉)、
  切换行注释的缩进与空白行(混合缩进按可见列、最小缩进向下取整到缩进单位、全角空格 / NBSP 不算缩进、全空白行选区都加、有非空白行时
  跳过空白行与去注释、`.bat` `@rem` 不分大小写认作已注释、CSS 按行块注释的起点)、上移 / 下移行时边界选区原地保留(主光标在 / 不在边界、主选区下标)、复制行(⌘L 后连按 ⇧⌥↑ 选区不增长 / ⇧⌥↓、相邻行逐选区、同一行去重、
  空行、止于行首的跨行选区、行尾光标)、mac ⌘⌫ / ⌘⌦ 键表命令(有选区从行首删、行首删换行、多光标合并、自动换行按逻辑行、⌘⌦ 有选区只删选区)、
  多选区切换注释各自判断(⌘/ 第 1、3 行、首行是前一选区末行归前一选区、同一行两个光标只切换一次、CSS 逐行块注释与光标落点、⇧⌥A
  一去一加、两个空光标各插 `/*  */`)、mac ⌃T 键表命令(行尾对调前两个字符、多光标、行中间 / 行首、有选区不动、文档开头 / 第 1 行单字符
  行尾不动、文档末尾同行尾)、Markdown 代码块(basicSetup + markdownCodeBlockTheme)⌘/ 与 ⌃T 用同一组命令;mac ⌃O 键表命令(带缩进、
  `{|}` 展开、光标不动、一步撤销、多光标、有选区、代码块同);⌘L / ⌘/ / ⇧⌥A / ⌘] / ⌘[
  的事务带 scrollIntoView;Markdown 代码块 ⌥↑ / ⌥↓ 多光标(主光标不在 / 在边界、边界光标原地、主选区下标)、全在边界仍吞键与 ⇧⌥↑ / ⇧⌥↓ 选区不增长、
  mac ⌘⌫ / ⌘⌦ 与代码编辑器同一对命令(选中 `world` ⌘⌫ 得空行)
- e2e `tests/e2e/editor-fold-enclosing.spec.ts`:光标在 if 块内折叠 if、再折外层、⌥⌘] 展开;从 if 块往下选到 bar() 折叠 if、
  再展开起点处的 if(终点所在行无折叠),已折叠首行整行有底色
- e2e `tests/e2e/editor-text-commands.spec.ts`:⌘Enter 从空行选到下一行中间不删正文、打字后马上退格 / ⇧⌘K 的撤销粒度
  (见 `editor-undo-stops`)、⌘U 打字后不撤字、⌥⌘↓ / ⌥ 单击加光标后 Esc 回原光标、有选区 ⌥⌘↓ 平移整个选区、
  行首全角空格 ⌘] / ⌘[ 不删它、⌘/ 混合缩进(tab 与 4 空格)全选按可见列对齐插入、选中 `Foo` ⌘D 不区分大小写、⌥⌘↓ 把光标加进折叠区即展开(键入落在看得见的行)、
  主光标在末行 ⌥ 单击首行加光标后 ⌥↑(首行光标保留)、选中 `world` ⌘⌫ 得空行(mac)、⌘D 两个 foo 后 ⇧⌘L / ⌘F2 选中全部 4 个、
  ⌥⌘↓ 两行空光标 ⇧⌘L 选中 3 个、⌘D 在非空选区与空光标混合时只扩空光标、⌘/ 多光标一去一加、⇧⌥A 两个选区一去一加、
  mac ⌃T 两行行尾各一光标、Markdown 代码块里 ⌘/ 多光标与 ⌃T 行尾、200 行文档 ⌘L 连按 80 次光标端可见、光标滚出视口后 ⌘/ 与 ⇧⌥A
  滚回、Markdown 代码块里 ⌥↑ 两种多光标(不抛错、边界光标原地、主光标不变、键入落在两处)、Markdown 代码块首行 ⌥↑ / 末行 ⌥↓
  光标原地且焦点仍在代码块(键入落在代码块)、Markdown 代码块里选中 `world`
  ⌘⌫ 得空行与 ⌘⌦ 删到行尾(mac)、mac ⌃O 带缩进且 `{|}` 展开(光标不动)
- `text-commands-fold.spec.ts`:折叠包住光标的最内层区域(嵌套 / 首末行 / 多光标 / 光标不藏)、展开占位行、有选区时折叠 / 展开按起始行(两种拖选方向、起始行区域未折叠不展开终点处、Ctrl+Shift+] 按键)、全部折叠所有层级(展开外层内层仍折叠 / 不重复加 / 光标移到最外层折叠起点)与全部展开;选区两端各自不藏进折叠(全部折叠 / 折叠 / 直接加折叠的事务;anchor 或 head 在内、两端在不同折叠、多光标、端点在折叠边界不动、打字只改看得见的选区);任何选区起点落进折叠即展开(⌥⌘↓、非主选区展开所有层级、只有 head 在内不展开、1 万折叠 × 2 万选区一次事务不按平方);展开后主光标在视口外才居中滚动(在视口内 / 未展开不滚)(挂载后 `forceParsing` 解析完语法树再测:首次解析只有约 20ms 预算,高负载下 `foldable()` 为 null)
- `vertical-move-selection.spec.ts`:有选区 ↓ 落到终点下一行、反向选区 ↓ / ↑、PageDown / PageUp 一次翻页、多光标逐个、goal column、
  ⇧ 扩选与 ←/→ 照旧、无选区不变、折行点端点交给 moveVertically 的侧向(头部 -1 / 1 保留、锚点终点 -1 / 起点 1、翻页同、空光标原样)、
  拖选误存的 goal column 不沿用;e2e `tests/e2e/editor-cursor-reveal.spec.ts`(真实布局:选区 ↓、鼠标拖选后 ↓、PageDown 一次翻页、
  ⇧↓ 照旧扩选、自动换行下 ⇧End 后 ↓ / 拖选整条视觉行后 ↑ ↓ / ⇧End 后 PageDown 与无选区相同、⌘D 视口外匹配居中、单击半露底部行后完整可见)
- `text-commands-fold-large.spec.ts`:解析预算压到 2ms 模拟大文档:全部折叠分片续解析后一次折完、等待期间全部展开取消、等待期间视图销毁后用缓存的状态重挂接着折完(全部展开过的不再折);区域超过 5000 按层级截断(`limitFoldingRegions` 纯函数另测)
- `occurrence-commands-sliced.spec.ts`:小文档与不分片的参照实现(CodeMirror 原命令的语义 + VSCode 大小写 / 整词选项,整篇一次搜)随机对照逐项相同(固定种子各 100 轮,参照实现直接在 `{ state, dispatch }` 上跑、分片版本复用一个视图;参照实现按 VSCode 的转义 `u`
正则(`/…/giu`)整篇匹配;随机文档含大小写字母与 Σ / σ / ς / ſ / s;另有手写的跨块边界 / 连按 ⌘D 用例);大小写 / 整词:选中后 ⌘D / ⇧⌘L 不区分大小写不限整词、查找控件选项生效、空光标起整词 + 区分大小写、会话被选区改动 / 失焦结束、空光标 ⇧⌘L 后接 ⌘D 仍在会话;多选区 / 多光标:⇧⌘L 按主选区文字(空则所在单词,按查找控件选项)选全部、主选区不变、主光标不在单词上不动,⌘D 空光标与非空选区混合只扩空光标(随机对照的参照实现同样按此;空光标取词与整词边界按 VSCode wordSeparators,见 `editor-word-navigation`);大文档按键当下只扫一个时间片、之后扫完套用;⇧⌘L 空光标不先选词、扫描期间非用户的选区 / effect 不作废、用户点击 / Esc / ↓ / 输入 / 撤销作废(⌘D 同)、末尾追加接着扫、改到扫过部分重扫;⌘D 末尾追加照样找到、改到选区前作废;选中 ≥ 32K 字(数字照常找到、含字母不抛错不动);Markdown 代码块(basicSetup + markdownCodeBlockTheme)Ctrl+D / Ctrl+Shift+L 用同一组命令(不加 `fé`,没找到也不落到原命令);⌘D 新匹配在视口外(含未渲染)居中、视口内就近。e2e:`tests/e2e/editor-find-large-file.spec.ts` 扫描期间用户操作作废的用例用慢时钟(每读一次 `performance.now()` 前进 20ms)保证操作落在扫描期间,并有「不操作」对照;`tests/e2e/markdown-find.spec.ts` 代码块 ⌘D / ⇧⌘L
- `add-cursor-leftover-reset.spec.ts`(边界审计第 296 轮):⌥⌘↑ / ⌥⌘↓ 记住的剩余可见列(按选区对象记 + 写进 goalColumn)在 ⌘U 恢复的
  选区、⌘D 扩词 / 加匹配后原样保留的光标上仍在,下一次加光标落到行尾 → ⌘U / ⌘D 设出的光标不带目标列、换新选区对象(VSCode
  setSelections → fromModelSelections,leftoverVisibleColumns 为 0)。
- `fold-body-edit-region-end.spec.ts`(边界审计第 297 轮):折叠内容里的改动让区域终点变了(删掉末行缩进),折叠仍按旧区间藏着已回到
  顶层的行 → 改动落在折叠内容里的折叠同样重算:区域变了换成新区间(VSCode FoldingRegions.sanitizeAndMerge 起始行相同取新区域)。
  去掉目标列时 assoc / bidiLevel 照留(第 297 轮复审:换行折行点上光标归属不变)。
- `transpose-skipped-selection-surrogate.spec.ts`(边界审计第 298 轮):⌃T 多选区时没对调的选区照原偏移保留,对调把代理对挪到其端点
  上 → 选区切开 emoji(之后删除 / 输入留下孤立代理);端点退到代理对之前(VSCode validatePosition)。
- `fold-body-many-edits-checks-once.spec.ts`(边界审计第 298 轮,第 297 轮修复引入的退化):全部替换上万处落在同一个大折叠里时逐处重算
  该折叠的区域(2 万行 0.9 秒)→ 每个折叠一次事务只核对一次。
- `block-comment-selection-spans-two-comments.spec.ts`(边界审计第 299 轮):⇧⌥A 选区从一段块注释的开始符号到另一段的结束符号,交给
  CodeMirror blockUncomment 当成一段去掉两端(`/* a */ b /* c */` → `a */ b /* c`)→ 两个符号之间有结束符号时包住选区加一层(VSCode
  force to add)。`css-line-comment-whitespace-first-line.spec.ts`(同轮):只有块注释的语言 ⌘/ 有选区、首行全是空白时 `/*` 加在行首
  (VSCode getLineFirstNonWhitespaceColumn 给 0;空光标仍在行尾)。
- 第 300 轮:`css-line-comment-newline-only-selection.spec.ts`(上一条的回归):⌘/ 只选了空白行行尾的换行(止于下一行行首)按截过的选区
  算空,注释加在行尾(VSCode 先 setEndPosition 截到上一行行尾再走空选区分支)。`block-comment-multi-cursor-overlapping-edits.spec.ts`(既有):
  ⇧⌥A 多选区时加注释的插入点落进另一选区要删的符号里两者混合应用 → 纯插入按零宽区间判重叠,落败选区的改动全部丢掉(VSCode
  _getLoserCursorMap)。
- 第 301 轮:`block-comment-multi-cursor-fallback-overlap.spec.ts`(既有):⇧⌥A 交给 CodeMirror 的选区不判重叠,插入与另一选区的删除混合
  应用 → 所有选区按文档顺序逐个并入、统一判重叠;`block-comment-multi-cursor-loser-selection.spec.ts`(上轮修复带出):落败选区按改动映射
  保留、与胜出选区并成一段 → 落败选区去掉(VSCode CommandExecutor 按 loser map 移除光标)。
- 第 302 轮(既有):`block-comment-multi-cursor-adjacent-insert-cursor.spec.ts`:⇧⌥A 空光标加的 `/*  */` 与另一选区去注释的删除首尾相接,
  改动集并成一处后认不出插入,空光标映射到删除点与前一选区并掉 → 按选区记下插入点,光标落在新注释两个空格之间;
  `block-comment-vue-template-text.spec.ts`:.vue 模板文字上 ⇧⌥A 交给 CodeMirror(只在选区起点取语言数据,那里没有)不动 → 已按外层节点
  取到符号时照 VSCode 加一层。
- 第 303 轮(上一条的回归):`block-comment-vue-foreign-block-first-line.spec.ts`:.vue pug 模板 / `<i18n>` 与开始标签同一行的代码,按行首
  (标签的 `<`)取到 HTML 符号,⇧⌥A 套上 `<!-- -->` → 外语言顶层块的判断先于按行首取。
- `line-break-insert-cursor-stays-on-line.spec.ts`(边界审计第 304 轮):mac ⌃O 光标前的空白连同换行被替换时光标按 assoc -1 映射到插入内容
  末尾(跑到下一行 / 第三行)→ 改动止于 / 跨过光标时落在替换处(原行)。
- `jump-to-bracket-template-interpolation.spec.ts`(边界审计第 305 轮):转到括号把模板字符串插值的 `${` 当成单个 `{`(落在 `$` 与 `{` 之间、
  光标在 `$` 前不算贴着)→ `${` 是一个两字符括号(VSCode JS / TS brackets ["${", "}"]),贴着的括号按范围含两端、起点最大的优先。
- `line-break-insert-multi-cursor-same-whitespace.spec.ts`(边界审计第 305 轮,上一条的回归):同一段行首空白里的几个光标 ⌃O 后并成一个
  (改动并成一处、都落到起点)→ 第 k 个光标落在插入内容第 k 个换行前。
- 第 307 轮(既有):`ctrl-k-folded-line-keeps-hidden-lines.spec.ts`:mac ⌃K 仍是 Emacs 键表 deleteToLineEnd(按视觉块行尾),折叠首行上连折叠里
  藏着的行一起删 → 换成 deleteAllRight(VSCode DeleteAllRightAction 主键 WinCtrl+K);`delete-lines-same-line-cursors-primary-column.spec.ts`:
  ⇧⌘K 同一行几个光标合并后取最左那个的列 → 主选区排最前再稳定排序,取主光标的列(VSCode getSelections 主选区在先)。

- ⇧⌘L / ⌘F2 选中全部匹配后,主选区是第一个与原选区相交(含相接)的匹配(VSCode MultiCursorSelectionController.selectAll intersectRanges),不只认起点相同:`aa aaa aa` 选中 [4,6] → 主选区 [3,5]。(边界审计第 309 轮,`select-highlights-primary-intersecting-match.spec.ts`)

- ⌥⌘↑ / ⌥⌘↓ 加出的光标全部并回已有光标(位置不变、只是合并丢了目标列)→ 视为没变化:不派发、⌘U 不多记一步(VSCode 光标状态相同不发事件);⌘U 栈判「选区变没变」也只比位置。(边界审计第 309 轮,`add-cursor-merged-no-op-cursor-undo.spec.ts`)

- 退格删 emoji 按 VSCode strings.getLeftDeleteOffset:跳过肤色修饰符 / FE0F / 20E3 后是 emoji 基字符 → 删到它并连带前面一个 ZWJ,否则只删一个码点。`👍🏽|` 整个删掉,ZWJ 家庭 `👨‍👩‍👧|` 只删最后一个成员得 `👨‍👩|`,`é` 只删附加符。(边界审计第 310 轮,`backspace-emoji-component.spec.ts`,补丁项目)

- 撤销 / 重做(history 事务带 filter: false,折叠过滤器不运行)同样展开起点被恢复进折叠内容的非主光标、丢掉首行已不可折叠的折叠(VSCode revealCursor / FoldingModel.update 对撤销同样生效);改动在折叠之外也可能让其首行失效(前面的块注释少了 `*/`、行首插入 `/*`),从第一处改动所在行起的折叠都核对。(边界审计第 311 轮,`fold-undo-reveals-hidden-cursors.spec.ts`、`fold-undo-drops-stale-fold.spec.ts`、`fold-edit-elsewhere-drops-stale-fold.spec.ts`)

- 撤销 / 重做后区间变了的折叠只展开、不换成新区间折着(撤销事务不经 foldSelectionGuard,恢复的选区会整个藏进新折叠;VSCode 终点变了即展开);终点在第一处改动上一行行尾的折叠也核对(下一行删掉 `# ` 并入上一节:区域变长 → 展开 / 换区间)。(边界审计第 312 轮,`fold-undo-moved-fold-hides-selection.spec.ts`、`fold-edit-after-fold-end-updates-region.spec.ts`)

- 折叠核对起点越过第一处改动前的空白行:节尾隔空行(`## A⏎a⏎⏎# B`,Markdown 区域不含节尾空行)时删掉 `# ` 并入上一节,`## A` 的折叠同样展开 / 换区间。(边界审计第 313 轮,`fold-edit-two-lines-after-fold-end-updates-region.spec.ts`)

- 折叠核对往前越过空白行最多 1000 行(过滤器在事务里同步执行,成千上万空行时每键逐行回走会卡住输入)。(边界审计第 314 轮,`fold-edit-after-many-blank-lines-stays-fast.spec.ts`)

- 改动之后不与改动行相交的折叠每次只核对最近 200 个(过滤器在事务里同步执行;VSCode 的区域重算在输入之后异步):几万个折叠时在最前面打字不卡;与改动行相交的折叠全部核对。(边界审计第 315 轮,`fold-edit-before-many-folds-stays-fast.spec.ts`)

- 上条改为按位置窗口:每处改动都核对与改动行相交、或终点在其前一行(越过空白行)行尾的折叠;改动之后只核对到最后一处改动后 1000 行(between 先走完外层再走嵌套的内层,按个数截断会漏掉紧挨改动的内层折叠;多光标时第二处改动前一行的折叠同样核对)。(边界审计第 316 轮,`fold-nested-inner-fold-next-to-edit-updates-region.spec.ts`、`fold-multi-cursor-second-edit-after-fold-end-updates-region.spec.ts`)

- 折叠核对窗口按文档顺序合并:回走不越过已核对到的位置、重叠部分不再走 —— 首尾两个光标打字只走两段窗口,上万个光标同时清空各行不按光标数 × 1000 行回走。(边界审计第 317 轮,`fold-multi-cursor-top-and-bottom-stays-fast.spec.ts`、`fold-many-cursors-clearing-lines-stays-fast.spec.ts`)

- 转到括号(⇧⌘\)只认光标处语言 brackets 里的括号:HTML / XML 正文的 `[ ]`、JSON 的 `( )` 不算(嵌入的 <script> 等按默认 `()[]{}`)。(边界审计第 323 轮,`jump-to-bracket-html-square-brackets.spec.ts`)

- ⌥⌘↑ / ⌥⌘↓ 加光标:原光标与它平移出的新光标交错排,合并时下标小的留下;留下者选区没变 → 剩余可见列照旧,并成更大的选区 → 剩余列清零(VSCode cursorCollection.normalize / fromModelSelection),下一次加光标落在 VSCode 同一列。(边界审计第 326 轮,`add-cursor-merged-leftover-owner.spec.ts`)

- 第 326 轮加光标剩余列归属的自修回归(交错排让贴在选区起点的光标不再并入、相邻选区上的候选被误算、主光标不优先)→ 选区仍按「原光标 + 新光标」创建(合并同前),只按 CodeMirror 归一化的同一分组、在 VSCode 结果数组(主光标那一对最前、其余交错)里下标最小者定剩余列归属。(边界审计第 327 轮,`add-cursor-touching-selection-start-merges.spec.ts`、`add-cursor-adjacent-merge-keeps-leftover.spec.ts`、`add-cursor-primary-wins-merge.spec.ts`)

- 加光标记下各选区在 VSCode 光标数组里的先后(CodeMirror 按位置排序会丢),下一次加光标按它排非主原光标的下标,合并时留下的候选同 VSCode。(边界审计第 328 轮,`add-cursor-merge-keeps-vscode-array-order.spec.ts`)

- 加光标时一组里并进了不同的选区(如空光标贴着选区终点并入),即使并集等于留下者的选区,剩余列也清零;只有完全相同的选区合并才保留(VSCode _mergeCursorsIfNecessary 对并集 fromModelSelection)。(边界审计第 329 轮,`add-cursor-merge-into-selection-resets-leftover.spec.ts`)

- 从非空选区开始的 ⌘D 记成会话(搜索串 + 加完后的文档 / 选区):选区与文档没变时接着用这个搜索串找下一个,不再要求各选区文字整段折叠后相同(VSCode 只在没有会话时 modelRangesContainSameText;`ΚΟΣ` 能匹配 `κοσ`、`s` 能匹配 `ſ`,折叠后却不等,之前第二次 ⌘D 不做事)。(边界审计第 330 轮,`add-next-match-case-fold-continues.spec.ts`)

- 加光标的合并分组改按 VSCode normalize(起点再终点排序,两者有一个为空时相接也并):落在两个选区相接处的空光标并进前一个,不再让后一个被误判「并进了不同选区」而清零剩余列;新光标全并回、没有可见变化时不派发,但照样把这次的剩余列与数组顺序记到当前选区上(VSCode setStates 照常 normalize)。(边界审计第 330 轮,`add-cursor-boundary-cursor-merges-into-previous-selection.spec.ts`、`add-cursor-no-visible-change-updates-leftover.spec.ts`)

- 加光标记下的剩余列 / 数组顺序连同当时的文档一起记:撤销历史会把同一个选区对象恢复回来,文档已不同 → 失效(VSCode 撤销时 fromModelSelections 重设光标、剩余列清零)。(边界审计第 331 轮,`add-cursor-leftover-reset-after-undo.spec.ts`)

- 从非空选区开始的 ⌘D 会话按选区对象判断,查找控件大小写 / 整词选项变化、编辑区失焦即结束(VSCode MultiCursorSession;之前按值相等、不看选项与失焦,⌘U 再 ⇧⌘U 后或打开区分大小写后仍沿用旧搜索串)。(边界审计第 331 轮,`add-next-match-session-ends.spec.ts`)

- 加光标:撤销把带目标列的旧选区对象恢复回来时,剩余列为 0,不从目标列重新折算(VSCode 撤销 fromModelSelections)。(边界审计第 332 轮,`add-cursor-leftover-reset-after-undo-goal-column.spec.ts`)

- ⌘D 会话期间查找控件的大小写 / 整词选项只要变过(切过去再切回来也算)即结束(VSCode onFindReplaceStateChange)。(边界审计第 332 轮,`add-next-match-session-ends-on-option-toggle-back.spec.ts`)

- ⇧⌥A 加块注释后选区一律正向(反向选区不再保留方向);整段删掉紧挨选区的空块注释(只有一处删除)时选区收拢到删除处(VSCode BlockCommentCommand.computeCursorState)。(边界审计第 332 轮,`block-comment-backward-selection-direction.spec.ts`、`block-comment-remove-empty-comment-selection.spec.ts`)

- 撤销 / 重做恢复出的选区(CodeMirror 历史连同目标列原样恢复)⌥⌘↑↓ 时剩余列为 0,即使它从没加过光标、只带普通 ↑↓ 记下的目标列(VSCode 撤销后 fromModelSelections)。(边界审计第 333 轮,`add-cursor-goal-column-reset-after-undo.spec.ts`)

- ⇧⌥A 去掉只夹一个空格的 `/* */`:两侧算进符号的空格是同一个,只删两个符号、留下并选中这个空格(VSCode 内侧范围归一后非空,走两处删除);`/**/`、`/*  */` 仍整段删掉。(边界审计第 333 轮,`block-comment-remove-single-space-comment.spec.ts`)

- 去掉前面 / 后面有文字的 `/* */`(⇧⌥A 与只有块注释的语言里 ⌘/):照 VSCode 把「符号连同一个空格」向外删两处(`a /* */ b` → `a b`、`a { } /* */` → `a { } `);向外多删的字符只在它是空格时删,`x/* */y` → `x y`(VSCode 会连 x、y 一起删,刻意不照搬)。(边界审计第 334 轮,`block-comment-remove-single-space-comment-after-text.spec.ts`)

- ⌦ 删光标后整个字形簇(VSCode deleteRight → strings.nextCharLength 按 UAX #29):天城文 `कि`、泰文 `กำ`、谚文组合字母 `각` 不再被拆开只删第一个码点(构建期补丁 continuoRightDeleteOffset 取 Intl.Segmenter 的第一个字形簇,不短于 CodeMirror findClusterBreak)。(边界审计第 336 轮,`delete-right-grapheme-cluster.spec.ts`)

- ⌦ 的字形簇不跨「virama + 辅音」(Unicode 15.1 GB9c 印度文连写,ICU 74+ 的 Intl.Segmenter 算一簇;VSCode 不实现):`क्षx` 文首 ⌦ 留下 `षx`(第 336 轮修法会整个删掉)。(边界审计第 337 轮,`delete-right-indic-conjunct.spec.ts`)

- 光标按字形簇移动:→ / ← / ⇧→ 等不再停在元音附标、前置字符、谚文组合字母组成的字形簇中间(`क|ि`、`ก|ำ`),与 ⌦ 一致(VSCode strings.nextCharLength / prevCharLength 的 GB6–8、GB9a、GB9b;不实现 GB9c 印度文连写)。构建期补丁 `scripts/vite-find-cluster-break.ts` 改 @marijn/find-cluster-break(CodeMirror 的字形簇边界)。(边界审计第 337 轮,`cursor-right-grapheme-cluster.spec.ts`)

- 字形簇补丁收紧(第 337 轮 find-cluster-break 补丁的回归 / 不全):SpacingMark 去掉 UAX #29 排除的 Mc(缅文 `ါ` `ာ` `း` 等,`ကာ` 文首 → 停在 1);控制字符(tab 等)两侧总断开(GB4 / GB5 先于 GB9a / GB9b,`\u0600\t` ⌦ 只删前置字符);⌦ 不再另用 Intl.Segmenter,直接用修补后的 findClusterBreak,与 → 一致、不按 GB9c 连写缅文 / 高棉文 / 巴厘文叠写。(边界审计第 338 轮,`cursor-myanmar-spacing-mark-exception.spec.ts`、`delete-right-cluster-control-break.spec.ts`、`delete-right-brahmic-linker.spec.ts`)

- 字形簇补丁的 Control 不只 Cc:Zl、Zp 与 ZWNJ / ZWJ / 前置连写标记之外的 Cf(零宽空格、BOM、软连字符、方向控制等)两侧也总断开(GB4 / GB5);`؀​` ⌦ 只删 `؀`。(边界审计第 339 轮,`delete-right-cluster-format-control-break.spec.ts`)

- 标签字符 U+E0020–E007F 虽是 Cf,GCB 为 Extend,不算 Control(第 339 轮修补的回归):`a\u{E0067}ि` 仍是一簇。(边界审计第 340 轮,`cursor-tag-character-spacing-mark.spec.ts`)

- ⌃T 多光标:只在文档开头跳过(VSCode:第 1 行 column 1,或该行只有一个码元且光标在其后);第 1 行只有一个多码元字形簇(`👍`)时行尾光标照样推一个原样替换参与重叠胜负 —— 与第 2 行行首光标重叠时后者落败,文档不变。(边界审计第 341 轮,`transpose-first-line-single-cluster-loser.spec.ts`)

- 控制字符后紧跟组合字符 / 标签字符 / ZWJ、ZWJ 后紧跟控制字符,在两者之间断开(GB4 / GB5 先于 GB9;上游 find-cluster-break 先判 Extend / ZWJ 不断开,`\t\u0301` 曾是一簇)。ZWJ 之后跟普通字符仍按上游不断开(既有行为)。(边界审计第 341 轮,`control-then-extend-break.spec.ts`)

- Markdown 代码块的 ⇧⌘K 也用代码编辑器的删除行(VSCode DeleteLinesAction:光标留在原来的列;此前是 CodeMirror deleteLine,删末行落到上一行行尾)。`deleteLines` 挪到 codemirror-line-operations,经 replaceBasicSetupLineKeys 接管代码块键表。(边界审计第 342 轮,`markdown-code-block-delete-lines-keeps-column.spec.ts`)

- 字形簇跨两个 bidi 段(阿拉伯文前置字符 `؀` 是 AN,后接欧洲数字 / 拉丁字母是 L)时,→ / ← / ⇧→ 越过整簇(VSCode 按逻辑顺序走),与 ⌦ 一致;此前 CodeMirror moveVisually 把落点夹到段端,停在 `؀|1` 中间。构建期补丁 `scripts/vite-codemirror-view.ts`:簇越出当前段、落在逻辑上紧挨的同方向相邻段里才越过,方向不同的段之间照旧。(边界审计第 344 轮,`cursor-prepend-across-bidi-level.spec.ts`)

- 字形簇跨三段以上(如 L 类前置字符 U+110BD + `؀` + `1`,层级 0 / 2 / 0)同样一次越过:moveVisually 补丁沿逻辑顺序连续、方向相同的相邻段一路找到落点所在段(第 344 轮补丁只看紧挨的一段,→ 仍停在簇中间且与 ← 不互逆)。(边界审计第 345 轮,`cursor-prepend-cluster-three-bidi-spans.spec.ts`)

- 多光标 ⌥⌘[:选区按位置升序,下面的光标往上找到上一个光标所在行时直接接上它的结果,总代价与行数同阶(VSCode getAllRegionsAtLine 二分查找;此前每个光标各自逐行往上找,1000 个光标在 2 万行 JSON 里约 11 秒)。(边界审计第 347 轮,`fold-many-cursors-big-region-stays-fast.spec.ts`)

- 多光标 ⇧⌘\(转到括号):各光标前后各 10 万字符的并集里扫一次括号并配对,再按位置一遍扫过求各光标的落点(贴着的括号查表、包住的最内层对用栈、其后第一个括号顺扫);此前每个光标各扫一遍窗口,1000 个光标在 2 万行里约 10 秒。(边界审计第 348 轮,`jump-to-bracket-many-cursors-stays-fast.spec.ts`)

- 多光标 ⌥⌘[ 光标超过 32 个时改为从文档开头往下扫一遍(栈里放已开始未结束的区域,各光标取栈里起点最靠后、延伸到该行且未折叠的):光标在兄弟小区域间交替时第 347 轮的「接上上一个光标」仍要越过前面的兄弟往上找,1000 光标 1 万行约 3 秒。光标少时仍逐个往上找(不必从文档开头读起)。(边界审计第 348 轮,`fold-many-cursors-sibling-regions-stays-fast.spec.ts`)

- 多光标 ⇧⌘\ 只把窗口(前后各 10 万字符)相互重叠的光标归成一簇共用一次扫描;第 348 轮取全部光标窗口的并集,首尾各一个光标就扫整个文件(1000 万字符约 1.2 秒,此前约 14ms)。(边界审计第 349 轮,`jump-to-bracket-far-apart-cursors-stays-fast.spec.ts`)

- 多光标 ⌥⌘[ 先逐个往上找,光标超过 32 个时给逐行查的次数设预算(2 × 光标所跨行数 + 2 万),用完才改为从文档开头往下扫一遍 —— 第 348 轮超过 32 个光标一律从第 1 行扫起,光标都在大文件末尾时比逐个找慢几十倍(60 万行末尾 40 个光标约 670ms,此前约 3ms)。(边界审计第 349 轮,`fold-many-cursors-near-end-of-large-file-stays-fast.spec.ts`)

- ⌥⌘[ 逐个往上找的预算对任何光标数都生效(第 349 轮只在光标超过 32 个时设预算):20 万行文件末尾 16 个小块、块内与块后各一个光标共 32 个时,块后的光标每个都要越过前面所有兄弟往上找,约 1.6 秒(33 个光标约 120ms)。(边界审计第 350 轮,`fold-32-cursors-between-sibling-blocks-stays-fast.spec.ts`)
