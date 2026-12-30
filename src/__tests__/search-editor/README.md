# search-editor — 搜索编辑器(`.code-search`)

对齐 VSCode Search Editor(`src/vs/workbench/contrib/searchEditor/`:`searchEditor.ts`、`searchEditorSerialization.ts`、
`searchEditorInput.ts`、`searchEditorActions.ts`、`searchEditor.contribution.ts`;结果跳转 / 着色来自内置扩展 `extensions/search-result`):
在编辑器 tab 里做整页搜索,上方查询区、下方只读的结果文本,可存成 `.code-search` 文件,与 VSCode 互相打开。

## 行为契约

1. **文件格式**(`serialization.spec.ts`,与 VSCode 逐字一致;样例取自 VSCode 仓库 `.vscode/searches/ts36031.code-search`):
   - 头部:`# Query: <查询>`(`\` → `\\`、换行 → `\n`)、有区分大小写 / 全词 / 正则 / 关闭「使用排除设置与忽略文件」时
     `# Flags: CaseSensitive WordMatch RegExp OpenEditors IgnoreExcludeSettings`(只有 OpenEditors 时不写这一行,VSCode 同)、
     `# Including:` / `# Excluding:`(非空才写)、`# ContextLines: N`(非 0 才写),以空行结束。读回:头部到第一个空行为止,
     未知 / 不合格的行忽略;查询里出现未转义的 `\` → 报错(VSCode「All backslashes in Query string must be escaped」)。
   - 结果:摘要行「N results - M files」(单数「1 result」/「1 file」;无命中「No Results」;结果被截断另起一行 VSCode 的提示),
     空行,然后每个文件一块:`相对路径:`,命中行 `  <行号>: <文本>`、上下文行 `  <行号>  <文本>`,行号按该文件**最后一个命中**的
     位数右对齐;同一行多个命中只写一次;不相邻的行之间空一行;最后一个命中之后的上下文行不补齐、不空行(VSCode 原样);块后空一行。
     文件按 VSCode 默认排序(`comparePaths`:逐级比较,同一目录下文件先于子目录)。
     无标题与工作区根外的已打开编辑器同搜索视图参与搜索(第 348 轮 A1;VSCode 搜索编辑器同走 `getLocalResults`,包含 / 排除用
     同一 `compileOutsideRootFilter`,见 `workspace-search` 第 6 条;此前只搜工作区下,「在编辑器中打开」比搜索视图少这些条目),
     排在工作区结果之后(VSCode 序列化遍历 `folderMatches()`,「其他文件」在后),之间同样按路径;文件行路径按 VSCode
     `getUriLabel(uri, { relative: true })`:根外文件 = 绝对路径,无标题 = `/Untitled-N`(`view.spec.tsx`)。排序键与搜索视图
     相同(`/` 分隔的 relPath,不是标签):Windows 根外标签 `C:\a\z.txt` 与搜索视图同序(第 349 轮 A1a,此前按标签排,`\` 路径
     被当成一个文件名;VSCode 两者共用 `searchMatchComparer`)。
   - 存盘文本 = 头部 + 空行 + 结果;VSCode 存的样例读入后再写出逐字相同。
2. **结果行**(`result-lines.spec.ts`,main worker 与已打开编辑器的内存搜索共用):查询带 `contextLines`(0..20)时每个命中文件
   附带结果行:命中行整行(超长时照抄 VSCode `TextSearchMatch` 单行预览:每个命中前留 200 字符、取到命中起点后 1000 字符,
   跳过的部分写成 `⟪ N characters skipped ⟫`,最后一个命中窗口之后丢弃)与命中前后各 N 行上下文(超过 1000 字符截断并加
   省略标记;命中行不重复算作上下文)。大文件流式分块匹配时跨块的上下文与整篇匹配结果相同。拆行与搜索视图同为
   `\r\n` / `\r` / `\n`(只用 `\r` 换行的文件同样按行收集,第 278 轮)。
3. **后端**(`backend.spec.ts`):与搜索视图同一搜索服务与选项;`search:start` 新增可选 `query.contextLines`(0..20,超出拒绝)与
   `slot`(单飞槽位):每个搜索编辑器一个槽位,新查询只取消同槽位的旧查询 —— 搜索编辑器搜索不打断搜索视图,反之亦然;
   每个窗口至多 8 个在途搜索,超出取消最早的;取消 / 窗口离开照旧终止对应 worker。
   大文件(超过整读上限,按块流式匹配)边读边收集结果行,与整读结果相同。`*.code-search` 文件(VSCode `search.exclude` 默认
   `**/*.code-search`)不进在文件中查找 / 搜索编辑器的结果,「使用排除设置与忽略文件」关闭时照常搜。
4. **跳转与高亮**(`navigation.spec.ts`,照 search-result 扩展):结果文本里某一处 → 文件位置:文件行 → 打开该文件;结果行 →
   源文件该行,列 = 点在正文里的偏移(跨过省略标记加上被跳过的字符数),点在行号前缀上按偏移当列(VSCode 同);路径相对工作区根,
   绝对路径原样,`/Untitled-N`(`\Untitled-N`)→ 无标题 `untitled:Untitled-N`(VSCode `relativePathToUri`),切到该 tab 并定位
   (`openUntitledInEditor`,同搜索视图结果)。手写的 `/Untitled-0` / `/Untitled-01` / `/Untitled-`(VSCode 正则 `\d*` 同认作
   无标题,但不可能是已打开的无标题)同已关闭的无标题提示「未找到 Untitled-0」(第 349 轮 A1a,此前按路径打开弹「路径无效」并露出
   `untitled:Untitled-0`;`view.spec.tsx`)。
   命中高亮按头部的查询在命中行正文上重算(上下文行、省略标记里的不算;存的文件重新打开也有高亮)。F4 / ⇧F4:光标之后 / 之前的
   下一个命中(到头循环)。
5. **打开与标题**(`open.spec.tsx`):
   - 命令「搜索编辑器: 新建搜索编辑器」`search.action.openNewEditor`(编辑器单行选区带入查询;按触发命令的窗口取焦点,popout 子窗触发取子窗编辑器选区,第 151 轮)、「搜索编辑器: 在编辑器中打开结果」
     `search.action.openInEditor`(带上搜索视图的查询、正则 / 大小写 / 全词、包含 / 排除、「使用排除设置与忽略文件」;查询为空不打开),
     三语,出现在命令面板。搜索视图:标题栏按钮「打开新的搜索编辑器」(带上视图选项、不带查询)、结果计数后的「在编辑器中打开」链接,
     查询框 / 结果树里 ⌘Enter(Windows / Linux Alt+Enter,VSCode 同)。
   - 新建的是未保存的搜索编辑器 tab(`untitled:Search-N`,常驻),上下文行数取设置 `search.searchEditor.defaultNumberOfContextLines`
     (默认 1);有查询就立即搜索。打开 `.code-search` 文件即为搜索编辑器。
   - tab 标题:未保存 →「Search: 查询」(zh「搜索：查询」、ko「검색: 查询」)(查询去首尾空白,≥ 12 个字符截成 9 个 + `...`;无查询 →「搜索」),随查询更新;
     `.code-search` 文件 →「搜索: 文件名」(去扩展名)。
   - 未保存的搜索编辑器搜索后保持未修改(VSCode 同:关闭不提示;Continuo 无热退出,关窗 / 重启后不恢复);⌘S 走另存为,
     建议文件名 = 查询里非 `\w 空格 - _` 的字符换成 `_`(空 → `Search`)+ `.code-search`;存好后 tab 换成该文件。
     `.code-search` 文件搜索后结果变了即为已修改,关闭照常确认,⌘S 存回;作为普通文件 tab 随会话恢复。
     「还原文件」:未保存的清空结果、查询保留、不脏、不读盘(VSCode `SearchEditorInput.revert` 无 `backingUri`;第 327 轮 B 组,
     此前报「"untitled:Search-1" 还原失败」);`.code-search` 文件照常按磁盘还原(见 `editor-revert-file`)。还原后查询框保持
     当前输入(清空了的仍为空、改了还没搜的不变回上次搜完的查询),挂起的输入去抖照常按当前输入搜(VSCode 只清结果、配置与
     `runSearchDelayer` 不动;第 328 轮 A1,此前表单按上次搜完的头部重置、去抖再按旧查询把结果填回;`view.spec.tsx`)。
   - F4 / ⇧F4:活动编辑器是搜索编辑器时在其结果间跳转(选中命中、读屏播报「Matched … at … in file …」),否则照旧作用于搜索视图。
     popout 子窗里也分发(`POPOUT_HOTKEY_COMMAND_IDS`;第 330 轮 B2,此前子窗按 F4 无反应):看该子窗的编辑器组
     (`commandEditorGroupId`,不是全局活动组);子窗里不是搜索编辑器 → 无操作(刻意差异:搜索视图在主窗,子窗分发的命令不在主窗
     画东西;VSCode 会在主窗露出搜索视图)。只限热键分发(`getDispatchingDocument`):子窗命令面板 / 插件调用等不在分发中,子窗获焦
     也照旧作用于活动编辑器组的搜索编辑器或搜索视图(第 331 轮 A1,此前退回获焦子窗而无操作)。`open.spec.tsx`
6. **视图**(`view.spec.tsx`):查询框 + Aa / ab / .*(⌥⌘C/W/R)、上下文行开关(`aria-pressed`,⌥⌘L / Alt+L)与行数框(改为非 0 即打开开关;
   ⌥= / ⌥- 增减)、「切换搜索详细信息」展开包含 / 排除;输入去抖 300ms 搜索、Enter 立即、改选项 / 上下文行立即;非法正则不搜并标红;错误行(非法正则 /
   无工作区 / 搜索失败)只静态显示(不带 role / aria-live —— 外层条件渲染,与内容同次出现的 live region 多数读屏不播),消息变化时
   经常驻播报区(`src/lib/announce.ts`)assertive 播一次(VSCode InputBox 校验消息 → aria.alert;同一消息不重播,每次搜索失败再播);
   搜索完成才写入结果(期间又改了输入 / 展开详细信息 → 丢弃)。每次发起搜索先取消本视图在途的搜索(VSCode `doRunSearch` 先
   `cancelSearch` 再判断查询):搜索中清空查询 / 改成非法正则 → 在途搜索取消,进度条与 `aria-busy` 消失;在途搜索结束时结果被丢弃
   (配置已变)也停止忙碌状态(VSCode 进度在 finally 停止);被新搜索取代的旧搜索迟到结束不影响新搜索的忙碌状态(e2e
   `search-editor-busy-cancel`:灾难回溯正则 `(a+)+b` 走真实搜索 worker)。双击结果按 `search.searchEditor.doubleClickBehaviour`(默认 goToLocation:在本组打开
   并定位;openLocationToSide:侧边;selectWord:只选词),⌘ / Ctrl 单击同转到位置;结果里 Esc → 查询框。有查询而结果为空时显示
   「运行搜索」。读屏:查询区各控件有名称,结果区名为「搜索编辑器结果」,搜索中 `aria-busy`。
   结果区是代码编辑器(VSCode SearchEditor 继承 AbstractTextCodeEditor):跟随 `editor.wordWrap`(运行时变化即时生效)、
   `editor.lineHeight`、`editor.scrollBeyondLastLine`(默认开,可滚过最后一行;运行时变化即时生效,e2e
   `search-editor-scroll-beyond-last-line`)、字号 / 字体族与字体缩放、`editor.cursorStyle` / `cursorWidth` / `cursorBlinking`
   (同代码编辑器,默认 2px 竖线;此前结果区是 CodeMirror 默认 1px)与 `editor.tabSize`(制表符宽度;此前总按 4 列),这两类运行时
   变化即时生效(第 265 轮 B 组,e2e `search-editor-cursor-tab-size`);不显示行号 gutter(VSCode search-result 扩展的语言默认
   `[search-result]: editor.lineNumbers: off`,结果行自带行号前缀)。光标处单词的其它出现处高亮(`editor.occurrencesHighlight`;
   VSCode SearchEditor 的结果编辑器带 WordHighlighterContribution)与缩进参考线(`editor.guides.indentation`)同代码编辑器 /
   冲突比较(`codemirror-editor-guides`),设置变化即时生效(第 266 轮 A1)。结果区内建文案(⌘F 查找面板等)与名称随界面语言即时
   切换(同代码编辑器;已打开的查找面板保持原文,关闭重开即新语言;第 266 轮 B 组)。tab 移到新窗口 / 收回时结果视图按所在文档
   重绑 root(同代码编辑器的 `registerEditorRootRebind`,见 `editor-popout-root`):此前子窗里点结果落错行、无获焦态
   (第 266 轮 B 组;`view.spec.tsx`、e2e `search-editor-popout-locale`)。
   结果区是文本编辑器(`textCommandTarget`,第 207 轮 B 组):⌘F / ⌘G / ⌘D / ⌘L / ⇧⌘L / 折叠等文本命令经命令注册表作用于获焦的
   结果区(此前这些键已从 CodeMirror 键表去掉而结果区没有文本编辑器标记,⌘G / ⌘D 等无效);只读 → 注释 / 移行等编辑类命令不执行
   (见 `editor-text-commands` 契约 2)。⌃G 转到行同样作用于获焦的结果区(见 `editor-goto-line`,第 208 轮 A1);焦点不在结果区
   (查询框、点状态栏位置项、命令面板)时命令目标同样取活动搜索编辑器的结果区(第 262 轮 A1,VSCode `SearchEditor.getControl()`;
   `view.spec.tsx`、e2e `search-editor.spec.ts`);编辑器组被同 dock 组的终端挡住时 ⌃G 同样作用于结果区,Enter 先露出编辑器组
   (第 270 轮 A1,同 `editor-goto-line` 第 3 条;此前提示「请先打开文本编辑器」)。
7. **状态栏**(第二百六十一轮 B 组;VSCode 状态栏取搜索编辑器的结果代码编辑器):光标位置「行 X，列 Y」按结果区登记(随选区变化,
   卸载移除;`view.spec.tsx`);行 / 词 / 字符统计按结果区文本(不含 `# Query` 头部);不显示编码项(VSCode `SearchEditorInput` 不支持
   编码)与行尾项(结果区只读,VSCode `onEOLChange` 对只读编辑器不显示;存盘固定 `\n`,此前改成 CRLF 会使 tab 变脏、存盘又悄悄写回 LF);
   更改编码 / 行尾、缩进命令对搜索编辑器不执行(`editor-text-encoding/statusbar-encoding.spec.tsx`、
   `editor-indentation/indentation-statusbar-commands.spec.tsx`;e2e `search-editor.spec.ts`)。缩进项不显示(结果区不确定文档缩进)。
- 上限(`run-search-limits.spec.ts`):单个文件超过每文件上限被截断(main 标 `truncated`)→ 同样显示「结果被截断」(此前计数偏少且
  无提示);超长查询 / 包含 / 排除(粘贴、打开 VSCode 存的 `.code-search`)同搜索视图在存储值上截到 1024(正则校验、头部、保存的文件与实际搜索用同一个值;截断后
  非法的正则同样不搜、查询框标红),此前整次被拒成「请求无效」。
  总数截到上限时,被截掉的命中行不再当作上下文行列出。

## 与 VSCode 的刻意差异

- 结果只读(VSCode 可编辑结果、⇧⌘⌫ 删除文件块);不做 Peek、单击行为(`singleClickBehaviour`)、`reusePriorSearchConfiguration`、
  `focusResultsOnSearch`、「仅在打开的编辑器中搜索」(`OpenEditors` 标志只读写往返)、notebook 选项、「再次搜索」⇧⌘R、在侧边新建。
- 上下文行数上限 20、上下文行超过 1000 字符截断(VSCode 不限)。
- 「在编辑器中打开结果」总是按视图的查询重新搜索(VSCode 默认上下文行数为 0 时直接拷贝视图结果)。
- 已修改判定按内容比较(VSCode 文件型搜索编辑器每次搜索后都算已修改)。
- 无热退出:未保存的搜索编辑器不跨重启恢复。
- 结果里的无标题 `/Untitled-N` 已关闭(如存成 `.code-search` 后重新打开)→ 提示「未找到」(VSCode 按该名新建一个空的无标题编辑器);
  同编号的无标题后来新建了则跳到它(VSCode 同按名称)。根外文件路径不缩写 `~`(VSCode 非 Windows 写 `~/…`;同 tab 悬停提示口径),
  读回 `~/…` 仍不支持。

- 槽位超上限被挤掉的搜索收到一个 `error` 终止事件(边界审计第 110 轮;此前没有任何事件,那一处界面一直停在「搜索中」)。同槽位替换 / 显式取消仍静默。

- 搜索期间换了文件夹 → 旧根的结果丢弃(边界审计第 123 轮;否则点结果按新根解析相对路径,打开新根下的同名文件或报不存在)。

- 打开 `.code-search` 文件时的命中高亮(第 150–152 轮定稿):文件头里的查询是文件内容(工作区可控),重算在界面线程、单次匹配不可中断。**正则查询只在「本会话里用户实际跑过同一查询」之后才重算高亮**(按查询记、不分标签:另存为 / 改名换标签 id 不丢;重新运行而结果与原内容逐字相同时也恢复 —— 第 153 轮);从磁盘打开(含会话恢复)的正则搜索结果先不高亮,结果文本照常显示,重新运行搜索后恢复。字面量查询打开即高亮。此前两轮用静态判定(嵌套量词、量词个数 × 行长估步数)区分危险正则:既让 `(\w+)\s*=\s*(\w+)` 这类常见正则在普通代码行上失去高亮,又漏掉 `a*a*b` × 长行等写法,已全部撤掉。

- 正则高亮重算的上限(第 154 轮):常见正则(`\s+$`、`\s*=\s*`)在不命中的长行上也按行长平方回溯(2 万字符 ≈ 0.7 秒,20 万 ≈ 70 秒),而「跑过才算」按查询记、不分标签 —— 用户跑过的查询 + 磁盘上同查询的超长结果行即可卡住界面。正则查询下正文超过 500 字符的结果行不重算高亮(第 155 轮从 2000 降到 500:`.*\s+$` 这类按行长三次方回溯,2000 字符一行就 4.6 秒;更高次的正则仍压不住,同步正则无法中断,彻底解决需把重算挪出界面线程,未做),整次重算超过 250ms 后其余行不算;字面量查询不受限。取舍:自己跑出的超长命中行在正则查询下不高亮。
- `linux-nfd-filename-open.spec.ts`(边界审计第 262 轮):Linux 上文件名是 NFD 时,搜索编辑器点结果打开的是磁盘上的那个文件(relPath 不再
  归一成 NFC 后按根拼出不存在的路径)。

- 未保存的搜索编辑器 tab 标题随每次查询变化更新(标题由 EditorHeader 计算后作为 prop 传给 memo 的 tab 项;第 353 轮 memo 后只在脏标记翻转那次更新)。(边界审计第 354 轮,`search-editor-tab-title-follows-every-query-change.spec.tsx`)
