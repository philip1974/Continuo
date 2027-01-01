# 编辑器查找控件:计数 / 无结果、快捷键、历史、强制颜色(对齐 VSCode findWidget)

行为契约:**编辑器 ⌘F 查找面板显示「当前 / 总数」与「无结果」(标红 + 读屏播报),支持 VSCode 的替换 / 选项切换快捷键与
查找框 ↑ / ↓ 历史;强制颜色下当前匹配、其它匹配与选区可区分。** CodeEditor(代码文件 + Markdown 源码模式)与 Markdown
编辑模式代码块(Crepe 的 CodeMirror)同样生效;终端查找不受影响(各自的键位只挂在 CodeMirror 上)。

## 行为

- **计数**:查找框右侧 `role=status` 计数区。查找词非空时:主选区正落在某个匹配上 →「3 / 154」;否则只显示总数
  「154 个匹配」(单复数,同终端查找)。只数到 1000 个即停(大文档不整篇遍历),显示「1000+」。查询 / 选项 / 文档 / 选区变化
  随之更新,文案不变不写 DOM(不重复播报)。
- **大文档计数不阻塞按键**(VSCode findModel:装饰延迟更新、`MATCHES_LIMIT` 内用装饰跳转):计数按块分片扫描,按键里同步只扫
  一个分片(时间上限 8ms);扫不完的在后续宏任务里每片同样上限继续。期间查询刚变 → 显示已数到的部分「12+ 个匹配」/「3 / 12+」,
  一个都没数到显示「…」(不标红、不报「无结果」);数完换成准确计数。大文档(上次一个分片没扫完)编辑时不在按键里重数:已数到
  的匹配随编辑移动(当前序号照常),约 100ms 无编辑后(VSCode `_updateDecorationsScheduler` 同为 100ms)重数,数完再换。小文档
  一个分片就扫完,行为同前(当场更新)。分片结果与整篇一个 cursor 扫出的匹配序列一致(块边界:正则 / 全字匹配按行对齐,跨块
  匹配靠块尾重叠区接住;例外:跨行正则 + 全字匹配时 CodeMirror 自身在第一个不满足全字的匹配处就停,分片会数得更全)。
- **输入即提交**(VSCode findInput 在 input 事件即更新查找状态):查找框 / 替换框在 `input` 事件提交查询 —— 菜单 / 右键粘贴、
  剪切、删除、拖入文字、`insertText`、输入法鼠标选词、表情 / 听写等不触发按键的输入同样生效(默认面板只在 keyup / change 时提交)。
  输入法组字中(compositionstart → compositionend)不提交(input 与 keyup 都不提交),compositionend 后提交。替换 / 全部替换 /
  回车 / 按钮执行前先读取框里的当前值,不会写入旧文本。
- **非正则按字面量**(VSCode `TextModelSearch` 非正则先 `escapeRegExpCharacters`;`findModel._getReplacePattern` 非正则为
  `ReplacePattern.fromStaticValue`):查找框里的 `\n` / `\t` / `\\` 是普通字符(`C:\temp` 能查到,`\n` 不匹配换行);⌘F 带入
  含反斜杠的选区原样显示(不加倍);非正则替换文本原样插入。正则模式下替换文本仍解析 `\n` / `\t` / `\\`;`\r` 不是转义、原样插入
  反斜杠 + r(VSCode `parseReplaceString` 只认这三个,第 328 轮前按 CodeMirror 转成回车)。反斜杠后的其它字符两个都原样：`\$1` 是字面 `\$1`(不引用捕获组，保留大小写照常生效;此前先去转义再展开 `$`,成了反斜杠 + 捕获组)。`$` 后跟其它字符(不是 `$` `&` 数字)同样两个都原样,后一个不当转义:`$\n` 是字面 `$\n`。
- **按原文匹配,不做 Unicode 规范化**(VSCode `TextModelSearch` 按原文匹配;与 CodeMirror 默认不同,照 VSCode):`e` 不匹配 `é`、
  `n` 不匹配 `ñ`、`u` 不匹配 `ü`、`か` 不匹配 `が`、`A` 不匹配全角 `Ａ`,预组合 `é` 与 `e` + U+0301 互不匹配;`e` 匹配
  `e` + U+0301 里的 `e`(VSCode 同)。计数 / 高亮 / 回车 / ⌘G / 替换 / 全部替换 /
  ⌥Enter / ⇧⌘L 与 ⌘D / 编辑区 ⇧⌘L(occurrence)、选区 / 光标处单词高亮一致。以前 @codemirror/search 的 SearchCursor 按 NFKD 比较,
  全部替换 `café e` 查 `e` 会得到 `cafX X`(整个 é 被替换)。
- **不区分大小写按 Unicode 大小写折叠**(VSCode `textModelSearch.ts` `parseSearchRequest`:非正则同样
  `createRegExp(escape(查找词), { unicode: true })`,不区分大小写即 `/…/giu`、区分 `/…/gu`;正则模式本就带 `u`,不变):逐字按
  简单大小写折叠比较 —— `ΚΟΣΜΟΣ` 查 `κοσ`、`ΟΔΟΣ` 查 `ΟΔΟΣ` / `οδος`、`ς` 查 `σ`、`ſ` 查 `s`、`µ` 查 `μ`、`ϐ` 查 `β`、`ϑ` 查 `θ`
  都能找到;土耳其 `İ` / `ı` 与 `i` 互不匹配,`ß` 只匹配 `ß` / `ẞ`(不展开成 `ss`),同 VSCode。此前 SearchCursor 把查找词整段
  `toLowerCase`(词尾 Σ 变 ς)、文档逐字符小写,大写希腊词连自身都找不到;`ſ` / `µ` / `ϐ` 等兼容字符也找不到。
  实现:非正则查询是 `LiteralSearchQuery`(`literal-search.ts`;字段 / 复选框同普通查询,匹配走转义后的 `u` 正则,
  @codemirror/search 内部的高亮 / findNext / 替换经同一实现,替换文本仍按字面量);全字匹配、在选区中查找、分片计数照旧。
  区分大小写或查找词没有大小写之分时用 indexOf(VSCode `canUseSimpleSearch` / simpleSearch,结果相同);只能走正则而正则构建 /
  编译失败(V8 正则源码约 32K 字起首次匹配抛 `Regular expression too large`)→ 查询无效,面板显示无结果、命令不动(VSCode
  `parseSearchRequest` 构建失败返回 null)。此前查找词 ≥ 32K 字时查找补强与高亮插件抛错停用,直到关 tab。
  字面量匹配不再借 @codemirror/search 的 RegExpCursor:它按转义后的源码猜是否跨行(查找词含 `\n` / `\s` / `\W` / `\D` / `\r`
  / `[^` 字样即当跨行),其跨行 cursor 遇过滤函数拒掉的匹配后不再往后找 —— `nl.c` 三行 `printf("\n");` 查 `\n` 在选区中查找
  第 2–3 行得 0(应 2)、全字匹配漏结果。全字匹配按文档实际字符判断边界:未数完时 ⌘G / 回车绕回扫 [0, 光标) 不再把截断处当词边界
  (`foo|bar` 全字查 `foo` 不选中 `foobar` 的 `foo`,findNext / findPrevious 同,VSCode 同)。高亮在可见范围两侧多扫
  max(250, 查找词长度),起点在可见范围之前的长匹配也高亮;间隙小于两倍余量的可见范围(折叠两侧)合并成一段扫描,各段扫描窗口
  不相交 —— 查找词超过 500 字且有折叠时高亮不再乱序抛错(插件停用、之后不再显示高亮)、不画重叠高亮。正则模式仍用 @codemirror/search(升到 6.7.3:修了跨行正则遇过滤函数
  漏结果,正则 `\);\n` 在选区中查找同样不漏)。
- **输入时跳到匹配**(VSCode `editor.find.findOnType` / `cursorMoveOnType` 默认开):查找词变化(输入、粘贴、↑ / ↓ 历史)时选中
  起点之后的第一个匹配(到尾绕回;恰在起点的空匹配跳过),匹配本身在视口外时滚到视口中央(VSCode
  `revealRangeInCenterIfOutsideViewport`,按匹配范围判断:自动换行的长段落里已可见的匹配不滚;回车 / ⌘G / 替换后选中下一个同样)。
  起点 = 打开面板 / 再次「查找」时的光标(VSCode `FindDecorations.startPosition`),此后只随用户移动光标(键盘 / 鼠标)与文档修改
  更新 —— 回车跳到别处后继续输入仍从起点找。替换 / 全部替换不按光标改起点(VSCode 替换期间 `_ignoreModelContentChanged`):
  单个替换后起点 = 被替换处起点 + 替换文本长度(VSCode `replace()` 的 `setStartPosition`),全部替换保持原行列。大文档计数未扫完时
  这次跳转延后到扫完再做;期间任何用户导航 / 选择 / 编辑(含回车 / ⌘G / ⌥Enter / 替换)都作废它,扫完不会把选区拉回。
  空查找词 / 无匹配 / 组字中不移动;替换框输入不移动;切换选项不移动。Esc 关闭后选区留在匹配处。
- **面板关着时查找下一个 / 上一个**(VSCode `MatchFindAction`:控件未开先 `start`,`FindStartFocusAction.NoFocusChange`):
  ⌘G / ⇧⌘G / F3 先显示查找面板(焦点留在原处,不进查找框;查找词为空时按 'single' 带入选区 / 光标处单词,否则保留原查找词),
  再跳到下一个 / 上一个。面板开着但没落到新匹配(查找词为空等)时同样先带入再跳。查找词为空 / 非法正则时不动、不抢焦点。
- **查找下一个 / 上一个用已数到的匹配**:计数已完整(未封顶、查询与文档未变)时,查找框回车 / ⇧回车、面板「下一个 / 上一个」
  按钮、`editor.action.nextMatchFindAction` / `previousMatchFindAction`(⌘G / ⇧⌘G / F3)直接跳到已数到的匹配(从选区往后 / 往前,
  到头绕回;读屏播报与滚动同 CodeMirror),不再整篇重新搜索;计数未完成 / 封顶 1000+ 时搜索(文本查询沿用 CodeMirror 的
  findNext / findPrevious)。查找框里只有无修饰回车 / ⇧回车跳转(VSCode 查找框的 Enter / ⇧Enter 绑定);带 ⌥ / ⌃ / ⌘ 的回车先交
  面板键表(⌥Enter 选中所有匹配、⌘⌥Enter 全部替换),其余(⌘Enter、Ctrl+Enter、⇧⌘Enter…)什么也不做(第 329 轮前落到 CodeMirror
  自己的 findNext / findPrevious:不记历史、正则空匹配停在原地)。
- **空匹配逐个前进**(VSCode `_moveToNextMatch` / `_moveToPrevMatch`):正则可匹配空串(`^`、`$`、`x*`、`\b`)时,下一个匹配恰是
  选区终点处的空匹配 → 从下一位置再找(上一个对称:跳过选区起点处的空匹配),回车 / ⇧回车 / 按钮 / ⌘G 逐个走、到头绕回,不停在
  原地;计数完整或封顶都一样。
- **替换一次一步**(VSCode `findModel.replace()`):面板「替换」按钮与替换框回车 —— 选区恰是起点不早于选区起点的第一个匹配 →
  替换它并选中替换结尾之后的下一个匹配;否则只选中那个匹配(第一次按 = 选中)。替换结果仍匹配(不区分大小写 `id`→`ID`)也从替换
  结尾之后继续,不卡在同一处;`^` 替换为 `> ` 一次一行。一次替换一个撤销步;正则 `$1` / `$&` / `$0` / `$$`、`\n` / `\t` 转义按
  VSCode `replacePattern.ts` 的 `parseReplaceString`(只在正则模式):`$0` 同 `$&` 是整个匹配,其后的数字是普通字符(`$01` = 整个
  匹配 + `1`;第 328 轮前 `$0` 原样留下);后顾断言 + 跨行正则(`(?<==)([^,]+)`)单步替换同样展开捕获组(按整篇文档取,此前把
  未展开的 `$1` 写进文档);计数分片期间同样一次一步。`\u` `\l` `\U` `\L` 改写下一个 `$n` / `$&` 的大小写
  (首字符 / 整个;本身不输出,第 81 轮前原样写进文档)。替换后的下一个匹配按替换后的文档重找(VSCode `research(true)`):替换掉
  最后一个匹配后光标停在替换出的文字之后(此前绕回去选中它),替换后才出现的匹配(`^a` 替换为空)接着选中。
  「全部替换」逐个匹配算替换文本、一个撤销步(`^` 每行一次)。
  查找词为空 / 正则无效时替换、全部替换(按钮、替换框回车、⌘⌥Enter)什么也不做,焦点留在原处(VSCode 无匹配时不动;第 328 轮前
  退回 CodeMirror 的 replaceNext / replaceAll,焦点被拉进查找框并全选)。
- **⌘F 带入查找词**(VSCode `editor.find.seedSearchStringFromSelection` 默认 `always`,`getSelectionSearchString` 的 single
  模式):焦点不在查找框时打开查找面板 —— 主选区为空 → 带入光标处单词(光标挨着单词即可,词首 / 词尾都算);单行非空选区 → 带入
  选中文本;跨行选区或不挨着单词 → 不带入,保留原查找词。正则模式下带入的文本转义元字符(`escapeRegExpCharacters`)。焦点已在
  查找框时再按只全选。「替换」(⌥⌘F / Ctrl+H)只带入非空单行选区(VSCode StartFindReplaceAction);焦点:查找框已获焦、或主选区
  非空且在一行内 → 聚焦并全选替换框,否则(空选区、跨行选区)聚焦并全选查找框(同 VSCode;第 328 轮前一律进替换框)。Markdown
  代码块的 ⌘F / Ctrl+H(mac ⌥⌘F)同样。
  不提供 never / selection 设置(Continuo 无 `editor.find.*` 设置项,只实现默认 always)。
- **在选区中查找**(VSCode `toggleFindInSelection`,mac ⌥⌘L,Windows / Linux Alt+L;查找框后「全部」按钮之后的 ≡ toggle):开启时
  范围取当前各个非空选区(多选区各成一段);跨行选区止于下一行行首的退回上一行行尾,再扩成整行,单行选区只限定选中部分;没有
  非空选区开不了。范围按整行显示淡灰底(`.cm-findScope`,VSCode `editor.findRangeHighlightBackground`;HC 改 contrastActiveBorder
  40% 边框),随编辑移动。淡灰底是 background-image 覆盖层,叠在合并冲突块 / 差异行 / 调试执行行底色之上,两种颜色都可见
  (见 code-editor-theme)。计数 / 高亮 / 回车 / ⌘G / 替换 / 全部替换 / 选中所有匹配都只看范围内的匹配(经查询的 `test`);编辑区的
  ⇧⌘L / ⌘F2(按选区文字选全部)同样只选范围内的(VSCode `MultiCursorSession.selectAll(searchScope)`;此前扫全篇);改查找词、
  切选项后仍限定。再按关闭;关闭面板(Esc / ×)清掉范围,重新打开查全文。`editor.find.autoFindInSelection` 取 VSCode 默认 never
  (⌘F 不自动开启)。
- **保留大小写**(VSCode `togglePreserveCase`,mac ⌥⌘P,Windows / Linux Alt+P;替换框后的 AB toggle,只读文档无):替换 / 全部替换
  按被替换文本改写替换文本(`buildReplaceStringWithCasePreserved`):全大写 → 全大写、全小写 → 全小写、首字母大写 → 首字母大写、
  首字母小写 → 首字母小写;匹配与替换文本含同样段数的 `-` 或 `_`(只含其一)时逐段套用。正则替换文本引用 `$&` / `$0` / `$n` 时不改写
  (VSCode 只对静态替换文本生效)。开关在同一编辑器内跨面板开关保留,组内换 tab 随其它选项共享(见「组内换 tab」)。
- **组内换 tab**(VSCode `findController.onDidChangeModel`:每组一个编辑器控件,换 tab 只换模型;部件显示着就以
  `FindStartFocusAction.NoFocusChange`、不从选区带入的方式重新显示;选项按 `StorageScope.WORKSPACE` 存、换模型时读回):
  同一编辑器组里查找面板开着时切到别的 tab(切换 / 关闭当前 tab 后换到下一个 / Markdown 切回源码模式),新文件上面板照样显示,
  查找框 / 替换框带上原来的词,焦点不进查找框(原先在编辑器仍在编辑器);面板关着则换过去也不显示 —— 即使那个 tab 自己上次
  卸载时面板开着。区分大小写 / 全字 / 正则 / 保留大小写在**窗口内**所有代码编辑器间共享(内存,不落盘;VSCode 按工作区持久化,
  属刻意简化),新视图挂载时套用。换文件清掉在选区中查找的范围(VSCode `searchScope: null`)。只用于属于编辑器组的
  CodeEditor(代码文件 + Markdown 源码模式);Markdown 编辑模式(Milkdown 自己的查找条)与其代码块不参与。各组各自记录。
  编辑器组关闭(含收拢回单组)时丢弃该组记下的状态(同视图状态,`dropEditorViewStatesOfGroups`;VSCode 组的代码编辑器控件连同
  查找状态一起销毁):组 id 按最小空号复用,第 236 轮前关掉组 2 再拆分出的新 `editor:2` 会凭空弹出带旧查找词的面板。
  同一窗口换文件夹(切换到别的文件夹 / 关闭文件夹 / 从无文件夹打开;同一文件夹不算)时丢弃所有组记下的面板开关与查找词 / 替换词
  (VSCode 换文件夹重载窗口,部件关闭、查找词为空;Continuo 不重载,组 id 如 `editor:1` 不变,第 237 轮前新文件夹的文件会带出上一个
  文件夹的查找面板与查找词),窗口内共享的四个选项保留(`workspace.store` 的 `setRoot`)。同一文件夹换写法(大小写不敏感卷上只差
  大小写、软链)不算换文件夹:以 main 快照切换回复的 `sameFolder` 为准放回(见 `workspace-snapshot`)。仍开着、不随换文件夹关闭的视图(如未保存的
  新文件)其自身面板不动。
  实现:`groupFindSync` / `restoreGroupFind`(`codemirror-find.ts`),按组状态存在 `editor-view-state-cache.ts` 的 `groupFindStates`。
- **Tab 顺序**(VSCode `findWidget.ts` 的 Tab / ⇧Tab 处理):查找框 Tab → 替换框(只读文档无替换框 → 区分大小写);替换框 Tab →
  区分大小写、⇧Tab → 查找框;区分大小写 ⇧Tab → 替换框(有时);正则 Tab → 保留大小写(有替换框时)。其余按 DOM 顺序;带 ⌥ / ⌃ / ⌘
  的不处理。
- **选中所有匹配 / 全部替换**:⌥Enter(VSCode `editor.action.selectAllMatches`,查找面板开着时编辑区与面板里都生效;面板「全部」
  按钮同)把范围内全部匹配(含正则空匹配)选成多个选区,原选区恰是某个匹配时它作主选区,焦点回到编辑区,面板保持打开;
  超过上限(同编辑区 ⇧⌘L 与多光标数量上限 1000;CodeMirror selectMatches 最多 1001 个,第 287 轮起统一为最多 1000 个)不选、选区不动,键仍算已处理
  (VSCode 不封顶;第 286 轮前 Continuo 也不封顶,但 CodeMirror 多光标输入经 changeByRange 是 O(n²),6250 个光标输入一个字符
  冻结 3.5–4s、4.4 万个超过 5 分钟。查找框 ⇧⌘L 同此上限。e2e:`tests/e2e/editor-find-large-file.spec.ts`);
  查找框 / 替换框里 ⇧⌘L(Windows / Linux Ctrl+Shift+L;VSCode 查找控件拥有查找条件时的 selectHighlights)按查找条件选中,焦点
  留在面板,与原选区相交的匹配作主选区。⌘⌥Enter / Ctrl+Alt+Enter(VSCode `editor.action.replaceAll`)全部替换,同「全部替换」
  按钮。mac 上替换框获焦时 ⌘Enter 同样全部替换(VSCode `ReplaceAllAction` 的 mac 绑定;Windows / Linux 无此键)。替换框里带
  ⌥ / ⌃ / ⌘ 的其它回车(如 Ctrl+Enter)什么也不做(VSCode 在多行替换框里插入换行,这里是单行输入框;第 328 轮前这些键与 ⌘Enter
  落到 CodeMirror 自己的 replaceNext,一次一处且不按保留大小写)。按钮 tooltip 带键位。面板关着时这些键不处理。
- **非法正则**:正则模式下查找词不是合法正则 → 计数区显示「正则表达式无效」(en / zh / ko,`editor.find.invalid_regex`,
  同无结果标红 + `aria-invalid`),`new RegExp` 的错误信息(按 CodeMirror 编译用的 `gmu`)作查找框与计数区的 `title`
  (悬停可见,也是查找框的可访问描述;VSCode 查找框弹出正则错误信息)。改回合法 / 清空即恢复。
- **无结果**:无匹配 → 计数区显示「无结果」(en / zh / ko,`editor.find.no_results`,错误色),查找框
  `aria-invalid="true"` + 错误色描边(同 design Input 校验失败态);改回有匹配或清空即恢复。读屏经计数区 live region 听到
  「无结果」,不再停在上次「当前匹配…」。
- **快捷键**(VSCode,平台差异照搬):
  - 替换:mac ⌥⌘F,Windows / Linux Ctrl+H → 打开查找面板,聚焦替换框或查找框(规则见「⌘F 带入查找词」);只读文档(冲突比较左侧、搜索编辑器结果)不执行、不打开
    面板(VSCode `StartFindReplaceAction` 只读时返回 false,键照样被占用;第二百六十轮 B 组:此前打开查找面板)。代码编辑器里查找 /
    替换 / 查找下一个·上一个的键经命令注册表分发(可改键,见 `editor-find-keybindings`);Markdown 代码块仍在 CodeMirror 键表里。
  - 切换区分大小写 / 全字匹配 / 正则:mac ⌥⌘C / ⌥⌘W / ⌥⌘R,Windows / Linux Alt+C / W / R;面板打开时在查找框与编辑区都生效,
    复选框同步,计数按新选项重算;面板未打开时不处理(按键照常传出)。
- **历史**:查找框里 ↑ 翻到更早的查找词、↓ 回到更新的,越过最新回到空;回车查找与关闭面板时把当前词记入(值等于当前翻到的那条时不记入、
  翻历史的位置保持,VSCode `HistoryInputBox.addToHistory`;终端 / Markdown 查找共用同一 `FindHistory`)。去重、最多 50 条,
  同一窗口内所有编辑器共享(内存,不落盘)。**条目共享、翻历史的位置按查找框独立**(第 150 轮;VSCode 每个 `HistoryInputBox`
  有自己的 `HistoryNavigator`,`addToHistory` 只与本框当前翻到的词比较):每个查找面板 / Markdown 查找条经 `forInput()`
  取自己的导航位置,A 框翻到旧词时 B 框回车记入同一个词照常挪到最新,B 框从最新开始翻。IME 组合中的方向键不处理。
  翻历史取出值后经常驻播报区 polite 播报该值,越过最新清空时播报「已清除输入」(`find.history_cleared_input`;VSCode
  `HistoryInputBox.showPreviousValue / showNextValue` 的 `aria.status`;没取到 —— 已在最旧 / 不在导航中按 ↓ —— 不播)。
  编辑器查找框、终端 / Markdown 查找条、搜索视图查询 / 包含 / 排除框共用 `announceHistoryValue`。
- **输入法组字**:查找框 / 替换框里组字中的按键(`isComposing` 或 `keyCode === 229`)止于面板(捕获阶段 `stopPropagation`,
  不 `preventDefault`):Esc 是取消组字,不关查找条;Enter 是确认候选,不跳下一个、不进历史;方向键选候选,不翻历史;也不冒泡到
  工作台全局热键。组字结束后 Esc / Enter 照常。代码编辑器与 Markdown 代码块同样生效。
- **匹配配色**(第 239 轮):代码编辑器、Markdown 编辑模式(`.co-find-match`)与终端查找取同一组值(`src/theme/find-match-colors.ts`
  的 `FIND_MATCH_CSS`):其它匹配警告色 30% 底 + 60% 描边,当前匹配主色 28% 底 + 主色 1px 实线描边(当前匹配专属描边,对应 VSCode
  `editor.findMatchBorder`;此前代码编辑器的当前匹配沿用其它匹配的警告色描边,与 Markdown 编辑模式不同)。高对比度见 `high-contrast-theme`。
- **面板字号固定**(第 240 轮;VSCode `findWidget.css` 固定字号 / 行高 / 高度,不随 `editor.fontSize` 与编辑器缩放):`.cm-panel`
  字号 `--wm-text-md`、行高 `--wm-leading-normal`,不继承编辑器容器字号;关闭按钮(CodeMirror 基础主题 `font: inherit`)随面板固定。
  对全部 CodeMirror 面板生效(查找 / 替换、⇧⌘M 诊断面板;搜索编辑器、保存冲突比较、Markdown 代码块共用该主题)。
  e2e:`tests/e2e/font-settings.spec.ts`(fontSize 13 → 28 时 `.cm-search.cm-panel` 字号 / 行高 / 高度 / 关闭按钮字号不变)
- **面板按钮键盘焦点环**(第 243 轮):替换 / 全部替换 / × 等按钮 2px `--md-focus-ring`(offset 1px),Markdown 代码块同代码编辑器
  (`milkdown-font-override.css` 正文可聚焦元素的 1px 外扩规则排除 `.cm-panel` 内元素)。e2e:`tests/e2e/editor-lint-panel.spec.ts`
  (代码编辑器与 Markdown 代码块的诊断面板 ×、替换面板 replace / replaceAll / × 焦点环均 2px)
- **强制颜色**:`@media (forced-colors: active)` 下当前匹配 `2px solid Highlight`,其它匹配 `1px dashed CanvasText`,选区
  `.cm-selectionBackground` 画 Highlight 轮廓。
- **键位冲突核查**:⌥⌘F / ⌥⌘C / ⌥⌘W / ⌥⌘R / Ctrl+H / Alt+C/W/R 不与工作台命令默认键(useCommandHotkeys 注册的命令、⌘P / ⌘⇧P
  保留键)及应用菜单 accelerator 重合;全局命令按修饰键精确匹配,⌥⌘R 不等于菜单「重新加载」⌘R。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/find-widget-model.ts` | 引擎无关的纯逻辑:`FindHistory` / 窗口共享 `editorFindHistory`、`formatFindCount`、`FIND_MATCH_LIMIT` |
| `src/panels/Editor/codemirror-find.ts` | `codeEditorFind` / `codeMirrorFind` 扩展:默认面板上追加计数(分片 / 防抖)、aria-invalid、↑↓ 历史、用已数到的匹配跳转(`findNextMatch` / `findPreviousMatch`)、空匹配前进、替换一次一步;选项切换键位(`codeMirrorFind` 另带替换键) |
| `src/panels/Editor/literal-search.ts` | 非正则匹配语义(VSCode `/…/giu`):`escapeRegExpCharacters`、`literalCursor`、`LiteralSearchQuery` |
| `src/panels/Editor/find-preserve-case.ts` | `buildReplaceStringWithCasePreserved`(移植自 VSCode `src/vs/base/common/search.ts`) |
| `src/panels/Editor/find-match-scan.ts` | `MatchScan`:按时间预算分块扫描匹配,结果同整篇 cursor |
| `src/panels/Editor/codemirror-text-commands.ts` | 查找下一个 / 上一个命令接 `findNextMatch` / `findPreviousMatch` |
| `src/panels/Editor/CodeEditor.tsx` | 挂 `codeEditorFind` |
| `src/panels/Editor/code-editor-theme.ts` | 计数 / 无结果样式、强制颜色规则;`markdownCodeBlockTheme` 带上 `codeMirrorFind`(Crepe 代码块) |

## Specs

- `editor-find-widget.spec.tsx`
- `find-widget-model.spec.ts`
- `find-match-scan.spec.ts`(分片 vs 整篇 cursor 的随机对照,含 `LiteralSearchQuery` × 希腊文 / ſ / 变音符号)
- `find-replace-step.spec.tsx`(替换一次一步、空匹配逐个前进)
- `find-seed-scope-case.spec.tsx`(⌘F 带入单词、在选区中查找、保留大小写、⌥Enter / ⇧⌘L / ⌘⌥Enter)
- `find-preserve-case.spec.ts`(保留大小写改写规则)
- `find-group-tab-switch.spec.tsx`(组内换 tab:面板开关 / 查找词 / 替换词随组、选项与保留大小写共享、范围清掉、不属于组的视图
  不参与、组关闭后复用同一组 id 不带旧状态、换文件夹 / 关闭文件夹后同 id 组不带旧面板与查找词而选项保留;查找框 / 替换框 / 选项的
  Tab 顺序)
- e2e:`tests/e2e/editor-find-widget.spec.ts` 另含同组 ⌥⌘→ 切 tab(面板仍开、foo、区分大小写开、焦点在编辑器;Esc 后切回不显示)、
  组 2 查找后关掉组 2 再拆分(复用 `editor:2`)不显示查找面板、ws1 查找 secret 后同窗切到 ws2 打开 b.txt 不显示查找面板、`WsOne` 查找 secret 后打开 `wsone` 再打开 b.txt 查找框仍为 secret,与查找框 Tab → 替换框 → 区分大小写
- `find-input-commit.spec.tsx`(input 事件即提交、组字中不提交、非正则字面量、输入时跳到匹配、替换后的起点、大文档待跳转作废、面板关着时 ⌘G)
- `find-exact-match.spec.tsx`(按原文匹配:é / かが / ñ / ü / 全角 / 组合字符;不区分大小写按折叠:Σ / ς / ſ / µ / ϐ / ϑ / İ / ı / ß;
  计数、高亮、替换、全部替换、⌥Enter、全字、在选区中查找、⌘D、⇧⌘L)
- `literal-search.spec.ts`(`literalCursor` / `LiteralSearchQuery` 与 VSCode `/…/giu`、`/…/gu` 逐项相同;放进查找状态后
  getSearchQuery 仍是非正则、findNext 同语义、替换文本按字面量;全字匹配绕回不选非整词;≥ 32K 字查找词:indexOf 可查的照常、
  只能走正则的查询无效且面板 / 高亮不崩;`\n` / `\s` / `[^` 等字样被过滤后照常往后找;真跨行查找词跨块;长匹配高亮余量;
  > 500 字查找词 + 折叠时高亮有序无重叠、插件不抛错)
## 跨行正则在起点的空匹配

跨行正则(含换行、`\n`、`\r`、`\W`,同 VSCode isMultilineRegexSource,见下)走 @codemirror/search 的 MultilineRegExpCursor。它的「紧接上一个匹配的空匹配跳过」在第一次 `next()` 也生效,文档开头的空匹配被漏掉:`^\s*` 全部替换跳过第一行、`^\s*$` 计数少首行空行、⌥Enter / 单步替换同错。VSCode 与 JS 全局替换都算它。构建期补丁(`scripts/vite-codemirror-search.ts`,renderer 构建 / dev 预打包 / codemirror-patched vitest project)改为只在上一个接受的匹配是非空匹配时跳过(被全字 / 选区内查找拒掉的不算,同 VSCode Searcher);分块计数(`MatchScan`)从行首重开游标,自己记住上一个已收匹配是否非空,紧接其后的空匹配同样不收。非空匹配后紧接的空匹配仍跳过(CodeMirror 原语义,已接受的差异)。

- 规范:`multiline-empty-at-start.spec.ts`

- e2e:`tests/e2e/editor-find-input-commit.spec.ts` 另含 ≥ 32K 字查找词(无结果 / 区分大小写 1 / 1 / ⌘D ⇧⌘L 不抛错 / 之后照常)
  与 `\n` 字面量在选区中查找(3 处中选区内 2 处)
- e2e:`tests/e2e/editor-find-input-commit.spec.ts` 另含不区分大小写的希腊文(`ΟΔΟΣ` 查 `ΟΔΟΣ` / `οδος` 计数与 ⌥Enter)
- e2e:`tests/e2e/editor-find-input-commit.spec.ts` 另含按原文匹配的全部替换(`café e`、`かが`)
- e2e:`tests/e2e/editor-find-input-commit.spec.ts`(菜单粘贴 / insertText、组字、`\n` / `C:\temp` / `\t` 字面量、⌘G 重新显示面板)
- e2e:`tests/e2e/editor-find-seed-scope-case.spec.ts`(mac 键位:⌘F 带入单词、⌥⌘L、保留大小写、⌥Enter、⌘⌥Enter、查找框 ⇧⌘L)
- e2e:`tests/e2e/editor-find-large-file.spec.ts`(10 万行文件开查找条输入 / 编辑 / 回车的每键耗时)
- e2e:`tests/e2e/editor-find-replace-step.spec.ts`(替换一次一处、替换结果仍匹配继续前进、`^` 回车逐行、全部替换 `^`)

## 正则模式的全字匹配词边界

- 开着全字匹配时，正则与非正则的词边界同一套(VSCode `wordSeparators`,`isValidMatch`):JS 的 `$`、CSS 的 `-` 是分隔符。
  上游 `@codemirror/search` 的 `regexpCursor` 按光标处语言的 `charCategorizer` 判(语言包 wordChars 把它们当词字符),此前切到正则后
  `$foo foo foo$` 查 `foo` 的计数从 3 变 1。`RegexpSearchQuery.wordCategorizer` + 构建期补丁(`scripts/vite-codemirror-search.ts`
  `wordCategorizer`)让游标改用它。上游 `openSearchPanel` 带选区重开时新建的普通 `SearchQuery` 同样换成 `RegexpSearchQuery`(`findScopeSync` 的形态检查)。
- 规范:`regex-whole-word.spec.ts`(codemirror-patched project)

### 逐行还是整篇匹配(regex-multiline.spec.tsx)

正则只有含换行、`\n`、`\r`、`\W` 时整篇匹配(可跨行),其余逐行匹配,同 VSCode `isMultilineRegexSource`:`\s` / `[^,]` / `\D` 匹配不到换行,
`\s+` 全部替换成空格不合并行，计数 / 高亮 / 查找下一个都逐行。@codemirror/search 另把 `\s` `\D` `[^` 也算跨行，构建期补丁(`multilineSource`)
改成同一判定(`src/panels/Editor/regex-multiline.ts`,codemirror-find 与分块计数共用)。

### 全字 + 空匹配(regex-whole-word.spec.ts)

正则全字匹配时空匹配两侧都不能是单词字符(VSCode `isValidMatch` 的 left / rightIsWordBounday 对空匹配只看前后字符):`\b` 全字在 `ab cd` 里没有匹配，
`^` 全字不算非空行行首。此前空匹配一律算，全部替换把 `ab cd` 写成 `#ab# #cd#`。构建期补丁 `emptyWholeWord` 与 codemirror-find `isWholeWordIn` 同口径。

- 处数很多的全部替换(边界审计第 157 轮):CodeMirror 对一次事务里的每条改动各做一次文本替换,10 万行并成一行 ≈ 16 秒、20 万字符的单行里 10 万处 ≈ 13 秒,界面冻结。1000 处及以上把**同一行里**相邻的改动连同其间的原文合成一条(结果相同,仍是撤销一步);两处之间隔着换行的不合并(第 159 轮:跨行合并会让断点换行、不含匹配的折叠块被展开;慢的本来只是长行上的逐条替换)。合成段在各选区端点与「在选区中查找」各段的端点处断开(第 158 轮):否则多段查找范围被撑成一段(下一次全部替换改到范围外)、光标跳到首个匹配。段内的其它标记(折叠、诊断等)仍只按整段映射。
- 合成段同样在折叠块端点处断开(第 160 轮):否则收尾行上折叠终点退到段首,缩进露在占位符外。
- 合并下限按**整行**的处数算(第 162 轮改;第 161 轮按被断点切开的小段算,1000 个选区把长行切成每段几十处时整行退回逐条,10 万处 ≈ 6 秒);总处数 ≥ 10 万时连普通行也合并。
- 一行里不足 64 处的不合并、照旧逐条提交(第 161 轮):同一文档的其它视图(分屏、后台组)原样套用这批改动,它们的光标 / 折叠端点不在断点里,普通行上的几处合并了那边就漂。已知取舍:把多行并成一行的替换必须合并,另一个视图里落在其中的折叠块会被展开;上万个折叠块 × 上万处替换时折叠集合的映射本身超过 1 秒(CodeMirror 内部,合并与否都如此)。
- 已知取舍(第 163 轮):每行只有 1 处、行数十万级的全部替换不合并(跨行合并会移动断点 / 折叠);再叠加上千个选区或折叠时,选区 / 折叠逐条映射的成本使单次替换与撤销到 1–3 秒(20 万行 × 1 处 + 1000 选区 ≈ 1.9 秒)。删除型替换撤销后,贴着相邻匹配的选区 / 折叠端点可能差 1–2 个字符(逐条提交同样如此)。
- 已知差异(边界审计第 249 轮,暂不对齐):在选区中查找的范围是一行里的一部分时,VSCode 只在选中的那段文字上匹配(范围起点即文字开头:
  `^`、后顾断言、全字边界、重叠匹配的切分都按这段文字算);Continuo 在整篇上匹配再滤掉没完整落在范围内的(`aaaa` 选后三个查 `aa`
  全部替换得 `aaX`,VSCode `aXa`;`aaa` 选 [1,3] 查 `^a` 无结果,VSCode 1 处)。跨行范围扩成整行:不跨行的查找两者一致;跨行正则
  (含 `\n` / `\W` 等可匹配换行的)同属此差异(第 291 轮实测)—— 越过范围终点的匹配 VSCode 截到范围内(`x1\ny1\nz` 选第 1–2 行
  `y1\n?` → `Q` 得 `x1\nQ\nz`,Continuo 不变),从范围之前起头的 VSCode 在范围起点重新匹配(`a\n\nb\nc` 选第 3–4 行 `\n*b` → `Q`
  得 `a\n\nQ\nc`,Continuo 不变)。对齐须让上游 matchAll / nextMatch / prevMatch 与分块计数都按范围截取后匹配(只改全部替换会与计数 /
  高亮 / 查找下一个不一致)。

- 单步替换后选中的下一个匹配取自替换后整篇重算的匹配(VSCode replace() → research(true) → matchAfterPosition):从被替换处之前最后一个匹配的终点往后扫,不从替换结尾直接搜(会切出错位的范围)。`aaaaa` 查 `aa` 替换为 `a`:第二次替换后选中 [2,4],第三次得 `aaa`。(边界审计第 312 轮,`replace-step-next-from-match-list.spec.ts`)

- 单步替换找下一个匹配时,紧接在上一个非空匹配终点的空匹配不算(与计数一致:`aa` 查 `b|a*` 只有 [0,2]):`ba` 查 `b|a*` 替换为 `a` 两次后绕回选中 [0,2],不停在 [2,2]。(边界审计第 313 轮,`replace-step-next-skips-empty-match-at-match-end.spec.ts`)

- 正则替换的组引用 `$` 后最多读两位数字(VSCode parseReplaceString / JS String.replace):`$100` 是第 10 组加字面 `0`,即使有 100 个以上捕获组(此前按最长可用前缀取到第 100 组)。(边界审计第 339 轮,`regex-replace-two-digit-group-ref.spec.ts`)
