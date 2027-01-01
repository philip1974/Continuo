# workspace-search — 工作区文本搜索视图(在文件中查找 ⇧⌘F)

对齐 VSCode Search 视图(`workbench.view.search` / `workbench.action.findInFiles`,ripgrep 搜索服务):在当前窗口工作区根下
按文本 / 正则搜索,结果按文件分组,点击打开并定位。替换(Replace All)不做(见末节)。

## 行为契约

1. **入口**(`search-command.spec.ts`):命令 `workbench.action.findInFiles`「在文件中查找」(三语),默认键 `mod+shift+f`
   (mac ⇧⌘F,Windows / Linux Ctrl+Shift+F,同 VSCode),不与其它命令默认键冲突;出现在命令面板。执行 = 打开(或激活已有的)
   单例 dock 面板 `search`(落点见 1a),并把焦点交给查询框、全选已有内容。带入的查询与选项都与当前相同 → 不重搜(VSCode InputBox 的 value
   setter 值相同不触发变更),结果树的折叠、已移除的匹配、活动行保留(`search-view.spec.tsx`)。焦点在编辑器且有**单行**非空选区 → 选区文本带入查询框(VSCode `search.seedWithNearestWord` 关闭时
   的默认:只带选区);多行选区 / 无选区 → 保留上次查询。CodeMirror 编辑器按 state 的主选区取**文档文本**(VSCode
   `getSelectionTextFromEditor` 从 model 取):不可见字符原样带入(不是显示占位 `•`),选区跨折叠按实际行数判断(折叠行的
   显示文字 `…` 不带入,跨多行 → 不带入);Milkdown 正文(富文本,无对应文本 model)取聚焦时的 DOM 选区文字。「使用正则表达式」开着时带入的选区按字面转义(VSCode
   `SearchView.updateTextFromSelection` → `escapeRegExpCharacters`,与字面量查询同一字符集),仍只匹配选中的那段文字;
   新建搜索编辑器的入口不转义(VSCode 同)。焦点在编辑器查找控件的**查找框**(CodeMirror 查找面板 / Markdown 查找条;第 150 轮,
   VSCode `SearchView.updateTextFromFindWidgetOrSelection` → `updateTextFromFindWidget`)时不取编辑器选区(那是边输入边跳转
   留下的匹配文字):查找框里只有光标(`search.seedWithNearestWord` 默认关)或查找词为空 → 不带入、保留上次查询;查找框里有
   选中文字(如 ⌘A)→ 带入查找控件的查找词(不转义)并同步区分大小写 / 全字匹配 / 正则三个开关。替换框不算查找框(VSCode
   `isFindInputFocused` 只认查找框)→ 照常取编辑器选区;新建搜索编辑器只取编辑器选区(VSCode `openNewSearchEditor` 同)。
   以上「焦点」都按**触发命令的窗口**判断(第 151 轮;`getCommandDocument`,VSCode 取获焦窗口的活动编辑器 /
   `dom.getActiveWindow()`):popout 子窗获焦时经菜单 / 按键触发 → 带入子窗编辑器选区,不读主窗残留焦点所在的查找框、不改
   搜索视图的三个开关;新建搜索编辑器命令同,视图标题栏「打开新的搜索编辑器」按钮按按钮所在窗口。e2e:`popout-picker.spec.ts`。
   面板也出现在 dock「⋯」菜单里(注册的面板类型)。
1a. **面板落点**(`search-panel-placement.spec.ts`;VSCode:搜索是侧栏视图,`openView` 打开在它所在的视图容器 —— 默认侧栏,
   用户拖到别处后在那里;编辑器永远不进侧栏):
   - **新建**(没有 search 面板)→ 主窗 dock 网格**最左侧的独立组**(全高,相当于 VSCode 侧栏位置;多个编辑器组 / 其它组时
     也在它们全部的左侧),初始宽 `SIDEBAR_DEFAULT_WIDTH`(280,同资源管理器侧栏默认宽);不再落进活动组与编辑器叠在一起
     (此前单组时点结果后组切回编辑器 tab,结果列表被盖住)。入口一致:命令 / ⇧⌘F、「查看 > 搜索」、组右上「⋯」→ 搜索
     (含 popout 子窗里的「⋯」)、资源管理器「在文件夹中查找」、调用该命令的其它入口;从 popout 子窗触发也建在主窗并激活主窗。
     「独立」指不与编辑器 / 其它面板混在同组:主窗网格里**已有侧栏组**(如运行和调试已开)→ 搜索作为 tab 加进该组(同调试打开时
     加入已有搜索组,`sidePanelAddPosition`;VSCode 侧栏一次显示一个视图),不另起一列侧栏组(第 171 轮 A1-3)。
   - **已存在**(在任何组、浮动组或 popout 子窗)→ 只在其所在窗口激活并聚焦,不挪动;用户拖到别处的位置随 dock 布局持久化,
     重启后照旧,不被挪回。关闭后再打开(没有面板)→ 重新放回最左侧。
   - **侧栏组只放侧栏面板**:活动组是只含 search 面板的组时,从主窗入口新建的其它面板(补建编辑器面板 / 主窗没有编辑器组时
     新建的编辑器组、设置、输出、插件面板、没有终端可参照的新终端)不落进它 —— 改落主窗最近使用的其它组;主窗没有其它组 →
     在它右侧新建一组。点结果打开的文件落在编辑器组,搜索结果保持可见。用户经该组「⋯」菜单显式加入的面板照旧落在该组。
   - 「重置布局」:search 面板回到最左侧独立组(见 dock-reset-layout);搜索与调试都在时放回同一个侧栏组,
     重置前在前台的仍在前台(VSCode 重置不换侧栏正显示的视图;第 172 轮 A1-2:此前按面板顺序搜索总在前台,活动栏按下状态随之变)。
   - **侧栏组保持自身宽度**(第五十二轮审计 A3 / B;VSCode 侧栏 `LayoutPriority.Low`、最小宽 170,窗口变窄时编辑区先缩到 220):
     主网格里全高的只含侧栏面板的组,在它旁边新建组(主窗只剩它时新开文件 / 终端)、窗口缩放、资源管理器侧栏开关后宽度不变,
     由其它组吸收;窗口窄到编辑区不足 220 时它才缩,最窄 170(组最小宽约束)。用户拖分隔条 / 双击等分改的宽被记住。恢复的布局比存盘时窄
     (dockview 整张网格按比例缩到容器宽)时按存盘时的宽(`sidePanelWidthsInLayout`)校正,放大后回到原宽(此前把缩过的宽当作用户
     设的宽记下,每次恢复到窄窗口永久缩一截);存盘宽只用于恢复后的第一次校正(此后变成全高的组不被旧的存盘宽盖掉拖好的宽)。dockview 6
     网格按比例布局、无每视图优先级,由 `keepSidePanelWidth` 在布局变化后校正(此前被劈成一半宽并随窗口按比例缩放,最窄到 100,
     选项按钮被裁掉)。查询框一行在窄宽下选项按钮(Aa / ab / .* / 详细信息)换到下一行靠右,不被裁;最窄 170 时按钮组一行仍放不下
     (含后加的「打开新的搜索编辑器」共 8 个)→ 按钮组自身再换行靠右,所有按钮都整个在面板内(第 270 轮 B2:此前该按钮超出面板 22px,
     Tab 能聚焦到看不见的按钮;`tests/e2e/search-panel-placement.spec.ts`)。
     侧栏组被关掉(活动栏「搜索」/「运行和调试」再点收起、关掉最后一个侧栏面板)时记下它的宽(会话内,搜索与调试共用 —— VSCode
     侧栏是一个 part,收起再展开保持宽度,各视图共用其宽),再新建侧栏组用它、夹到 [170, dock 宽 − 220](`sidePanelInitialWidth`;
     第 170 轮 B3:此前总按 280 新建)。重置布局放回 280,并忘掉记住的宽(`forgetClosedSidePanelWidth`):侧栏组关着时重置,
     再打开也是 280(第 171 轮 A1-2)。e2e `window-min-size-layout`
2. **查询**(`search-query.spec.ts`):查询框 + 三个开关「使用正则表达式 / 区分大小写 / 全词匹配」(`aria-pressed`,成组)。
   字面量按字面匹配(元字符转义,同 VSCode `escapeRegExpCharacters`:不转义 `-` / `/`,`u` 模式下多余转义是语法错误);全词按 VSCode
   `createRegExp` 规则在首 / 尾是单词字符时加 `\b`;不区分大小写加 `i`;总带 `u`(VSCode `createRegExp` 的 `unicode`,与编辑器查找框
   `gmu` 同):`\p{Script=Han}` 等 Unicode 属性类可用,`.` 匹配整个码点。`^` / `$` 按行成立(逐行匹配;整篇预检另加 `m`,含否定环视
   `(?!` / `(?<!` 时不预检 —— 整篇里行尾的换行符会让它在单独一行里成立的命中被漏掉)(`search-regex-lines.spec.ts`,第八十四轮审计 B)。
   正则模式下非法正则 → 不发起搜索,查询框 `aria-invalid`、提示「正则表达式无效」(`regexSyntaxError`,错误信息作 title)。
   查询长度截到 `MAX_SEARCH_QUERY_LEN`(`clampSearchQuery`)。
3. **包含 / 排除的文件**(`search-query.spec.ts`):「切换搜索详细信息」按钮(`aria-expanded`)展开两个 glob 输入,逗号分隔;
   语义同 VSCode(`queryBuilder.parseSearchPaths`):搜索路径 —— `./` / `../` 开头或绝对路径 —— 按工作区根解析、锚定在根下
   (`./src`、`/abs/to/workspace/src`、`../<根目录名>/src` 等价;根外的路径不匹配任何文件:VSCode 会改搜那个目录,本视图只搜工作区根,
   故包含根外路径 → 无结果,排除根外路径 → 不起作用);其余在任意层级匹配(`src` ≡ `**/src` 与 `**/src/**`,`*.ts` ≡ `**/*.ts`),
   以 `.` 开头的是扩展名简写(`.ts` ≡ `*.ts`);支持 `*` `**` `?` `{a,b}` `[...]`(编译不了的项如写反的范围 `[z-a]` 永不匹配，不让整次搜索失败);路径分隔符统一按 `/`、大小写不敏感。包含为空 =
   全部;排除优先于包含。刻意差异:工作区内的绝对路径用作**排除**时同样生效(VSCode 只在它等于工作区根时生效,源码 TODO);`~` 不展开。
4. **main 端搜索**(`search-engine.spec.ts` / `search-ipc.spec.ts`):
   - 范围:只搜**发送窗口**的工作区根(main 按发送方窗口的登记取根)。renderer 带上它当前的根,只用于比对:未登记 / 与登记
     根不符(换根时搜索早于 `window:notify-root` 到达,或从「未打开文件夹」首次打开)→ `SEARCH_START_STALE`,不搜 —— 否则会搜
     上一个文件夹,或一直报「工作区根目录错误」。renderer 收到 STALE 隔 `SEARCH_STALE_RETRY_MS` 用同一 searchId 重发(至多
     `SEARCH_STALE_RETRY_MAX` 次,用尽 → 工作区根目录错误),期间状态「正在搜索…」(与 git:status 的 STALE 同一约定)。
   - 文件枚举复用 fs:list-dir 的 walker(不限深度 `LIST_DIR_UNLIMITED_DEPTH`,同 ripgrep;**跟随符号链接** —— VSCode `search.followSymlinks`
     默认开、ripgrep `--follow`:链接到的文件与目录照常搜,含指向工作区外的;结果路径是链接路径,不是真实路径;循环检测同 ripgrep
     (walkdir `check_loop`):链接目标(realpath)已在遍历栈上 → 不下钻,互相指向的链接各走一圈后停住;刻意差异:目标是当前目录的真实
     祖先(如指向 `/`)也直接不下钻(walkdir 会先把该祖先整棵走一遍),防一个链接把整个磁盘扫进来;悬空链接跳过;文件数上限
     (`SEARCH_MAX_FILES`)先给工作区自身的文件:整棵真实树枚举完再下钻链接目录,只用剩余名额(同 Quick Open,见 quick-open README)。资源管理器 / Quick Open
     的扫描不受影响),排除表与 Quick Open 同一来源
     (`SEARCH_DEFAULT_EXCLUDE` = VSCode `files.exclude` + `search.exclude` 默认:`.git` / `.svn` / `.hg` / `CVS` / `.DS_Store` /
     `Thumbs.db` / `node_modules` / `bower_components`;`dist` / `out` / `build` 等构建目录**不**硬排除,被跟踪的照常搜,生成物靠
     `.gitignore`);非普通文件(FIFO / 设备)、> 64 MiB(`SEARCH_MAX_FILE_BYTES` = 编辑器能打开的上限,按磁盘字节;VSCode /
     ripgrep 无上限)、含 NUL 的文件(二进制)跳过。> 1 MiB(`SEARCH_WHOLE_READ_BYTES`)的文件按块流式读、只匹配完整行(半行并入
     下一块,行号接着数,命中数到每文件上限即停读),内存不随文件大小增长;编码 / 二进制判定同整读(开头 8 KiB 判二进制,后部出现 NUL
     或非法编码 → 整文件跳过)。编码(`search-bom-encoding.spec.ts`;
     VSCode 默认 `files.encoding=utf8` 时 ripgrep 按 BOM 嗅探):带 BOM 的 UTF-8 / UTF-16 LE / BE 按 BOM 可逆解码后搜(与编辑器打开
     同一解码实现),BOM 不计入列号 —— 行 / 列 / 预览与编辑器里(内容不含 BOM)一致,点击打开时 tab 自动识别为同一编码;BOM 后字节
     不可逆(奇数字节的 UTF-16、非法 UTF-8)的跳过;无 BOM 的须是合法 UTF-8,GBK 等(及无 BOM 的 UTF-16)不猜编码、跳过;遵从工作区内的
     `.gitignore` / `.ignore`(VSCode `search.useIgnoreFiles`,见 `search-ignore-files`)。文件数上限 `SEARCH_MAX_FILES`,超出标记 `filesLimitHit`;包含 / 排除在
     枚举时生效(VSCode 把 glob 交给 ripgrep 遍历时过滤),上限只计范围内的文件(第 149 轮):被排除的目录整棵不下钻,范围外的
     文件不列出、不占名额;包含只过滤文件、不剪目录(非锚定 glob 可在任意深度命中)。
     因过大跳过的文件计数(`done.skippedLargeCount`)并报告路径(`done.skippedLargePaths`,至多
     `SEARCH_SKIPPED_LARGE_REPORT_MAX` 个;其它原因的跳过不计 —— 过大的二进制(无 BOM、开头 8 KiB 含 NUL,ripgrep / git 同口径)
     先判二进制、静默跳过,同 VSCode),供视图提示「已跳过 N 个大文件」。
   - 逐行匹配(`\r\n` / `\r` / `\n`,同编辑器 CodeMirror / VSCode TextModel:只用 `\r` 换行的文件行号、列号、预览与编辑器一致,
     已打开编辑器的内存搜索、搜索编辑器结果行、大文件流式分块同一拆行 `search-line-break`;第 278 轮。VSCode 未打开文件走 ripgrep
     只认 `\n`,这里不分已打开与否,保持 Continuo 内部一致),每个命中一条结果:行号 / 列号 1 起(列按 UTF-16,与编辑器定位一致)、命中长度、预览行
     (`search-preview.spec.ts`,VSCode `Match.preview`:命中前文 `lcut(before, 26, '…')` —— 去前导空白,超过
     `SEARCH_PREVIEW_LEAD`(26)个字符时在「保留至少 26 个字符」的最后一个词边界处截掉并加「…」;无词边界的长前文(整行 CJK /
     base64,截后仍超 `SEARCH_PREVIEW_BEFORE_MAX`)按码点硬截到末 26 个字符;前文 + 命中 + 后文总长封顶 `SEARCH_PREVIEW_MAX`;
     截点不拆代理对)。零长度命中跳过。每文件最多 `SEARCH_MAX_RESULTS_PER_FILE`(1000)条(文件标记 `truncated`),
     总计最多 `SEARCH_MAX_RESULTS`(20000,= VSCode `search.maxResults` 默认)条(`limitHit`,停止搜索)。
   - 流式分批:命中文件攒批推送(`SEARCH_BATCH_MS` / 文件数),大工作区先出的结果先显示。
   - **结果次序**(VSCode `search.sortOrder: default` → `searchCompare.ts` 的 `comparePaths`):按相对路径逐级比较,同一目录下文件
     先于子目录,目录段按小写码元、末段按文件名比较器 —— 同一目录的结果相邻,与搜索编辑器(`compareSearchPaths`,同一实现)一致。
     引擎按此次序读文件与推送;视图把每批(及已打开编辑器的内存结果、编辑后插回的文件)按同一比较器归并到各自位置,不按到达先后
     堆在末尾(此前 walker 的「每层目录优先 + 文件名」重排把同名文件排在一起、同一目录的结果被打散)。
   - 执行在 worker 线程(VSCode 把 ripgrep 放在独立进程):用户正则的灾难性回溯不卡主进程;取消 = 终止 worker。
   - IPC:`search:start`(searchId + 查询)、`search:cancel`、推送 `search:event`(`files` / `done` / `error`,带 searchId)。
     同一 webContents 新查询取消旧查询;窗口关闭 / 重载 → 取消。入参 zod `.strict()` 限长(pattern / glob / searchId)。
     preload 对推送做形态守卫(畸形丢弃)。
5. **视图**(`search-view.spec.tsx`):
   - 输入后去抖 `SEARCH_DEBOUNCE_MS`(300ms,同 VSCode `search.searchOnTypeDebouncePeriod`)自动搜索,Enter 立即搜索;
     新查询发起前取消在途查询,迟到的旧 searchId 事件丢弃;查询清空 → 取消并清空结果。
   - 结果树 `role=tree`:文件行 `treeitem`(`aria-level=1`、`aria-expanded`;文件名 + 相对目录 + 匹配数徽标,超长时目录先收缩、
     再截断文件名,徽标始终可见),可折叠;
     匹配行 `treeitem`(`aria-level=2`;预览文本用 UI 比例字体(VSCode `.linematch` 不设等宽字体),一行放不下时先截后文、
     再从左侧截前文(省略号在左),命中词在默认侧栏宽度下始终可见(e2e `search-preview-visible`);命中用 `<mark>` 高亮 —— 复用 Quick Open 的 `PICKER_MATCH_CLASS_NAME`,
     `--md-list-highlight`,强制颜色下改下划线)。虚拟化渲染,`aria-activedescendant` 只指向已挂载行。
   - 键盘:查询框 ⌘↓(Windows / Linux Ctrl+↓,VSCode `search.action.focusNextInputBox`)进入结果树(详情展开时依次经过包含 / 排除框,见 5b;↓ 是翻历史);树内 ↑ / ↓ 移动、Home / End、PageDown / PageUp(先到可视区末 / 首行,再按可视行数翻页,不循环;VSCode `list.focusPageDown/Up`,共用 `src/lib/list-page-nav.ts`)、→ 展开 / 进入首个匹配、← 折叠 / 回到文件行、Enter
     常驻打开当前匹配并聚焦编辑器(VSCode `list.select`)、Space 以预览方式打开、焦点留在结果树(`list.toggleExpand` →
     `selectElement(retainCurrentFocus)`)(文件行:两者都切换折叠);F4 / ⇧F4 下一个 / 上一个结果并以预览方式打开(VSCode pinned=false,见 editor-preview-tab;
     `search-command.spec.ts`,第 278 轮:有结果时先显示搜索视图但不夺焦 —— VSCode `focusNextSearchResult` 的
     `openSearchView(viewsService)` 不传 focus —— 被同组调试视图遮住 / 已关掉也露出来;搜索视图被拖进活动编辑器组所在的 dock
     组时不切过去,匹配随即在那里打开;无结果无操作,VSCode precondition `HasSearchResults`),经常驻播报区
     (`src/lib/announce.ts`)polite 播报该匹配行的读屏名称(VSCode `selectNextMatch` 的 `aria.status(getAriaLabel)`)。匹配行读屏名称
     =「“{行预览}” at column {列} found {命中文本}」(VSCode `SearchAccessibilityProvider` 的 `searchResultAria`,en 引号按本项目
     catalog 风格用弯引号,zh / ko 取 VSCode 语言包;不含行号,同 VSCode)。打开 = `editor.openFile(path, { line, column, length })`
     (公共 API,打开失败统一提示):选中匹配范围(列 / 长度为 UTF-16,与 worker 同一单位;结果过时、行号超出文件当前行数 →
     夹到文档范围 `clampToDocument`,同搜索编辑器与 ⌘P「文件:行」,第 278 轮);Markdown 编辑 / 预览模式同样定位并选中
     (见 `search-open-markdown`)。鼠标(VSCode `ResourceNavigator`):单击匹配行以预览方式打开、定位并选中,**焦点留在结果树**
     (`onPointer` 的 `preserveFocus`,可连续点 / 用方向键继续浏览);双击常驻并聚焦编辑器(`onMouseDblClick`);⌘ / ⌃ / ⌥ 单击
     同样方式打开到侧边编辑器组(`sideBySide`;单击时活动编辑器组不变,同资源管理器 ⌥ 单击);单击文件行切换折叠。
   - 滚动(`search-tree-reveal.spec.tsx`,e2e `search-tree-scroll`;第 149 轮):活动行只在用户导航(键盘、F4 / ⇧F4、单击 /
     右键的行)与面板挂载时滚入视图;结果模型变化(编辑后实时重算、流式结果插到前面、移除)使活动行序号移动时**不滚动**,用户
     滚开的位置保持(VSCode 只在用户导航时 reveal)。指针按下(左键 / 右键)引起的获焦不设默认活动行 —— 单击 / 右键作用于
     指针下的行,树不跳回顶部;键盘获焦(Tab / ⌘↓)没有活动行时选中第一行。指针获焦后没有活动行时(第 150 轮):Enter /
     Space / → / ← 消费按键但不作用于任何行(不折叠 / 打开屏幕外的第一行、不滚动;VSCode `list.select` / `toggleExpand` /
     `expand` / `collapse` 无焦点项时不做事);↑ / ↓ / Home 聚焦第一行、End 最后一行(VSCode `focusNext` / `focusPrevious`
     无焦点项时从第一项起)。
   - 移除键(边界审计第 100 轮):焦点在结果树时 `Delete`(mac `⌘⌫`)移除活动行,与右键「移除」同一动作(VSCode `search.action.remove`);带其它修饰键不动(`search-view.spec.tsx`)。
   - 选中样式(第 197 轮 B2):结果树获焦(或右键菜单开着,含 Esc 关闭后到焦点回树之间,不闪一帧非活动)时活动行 accent 底 + 竖条;失焦(如单击匹配后焦点进编辑器)时非活动
     选中色 `bg-hover`、无竖条(VSCode list.inactiveSelectionBackground,focusOutline 只在 `:focus` 下;`picker-row`
     `treeRowClassName`,见 `explorer-tree` README「行的选中 / 焦点样式」)。
   - 状态行(静态文本 `data-search-status`,不是 live region —— 流式期间的中间计数不播;VSCode 消息元素同样不是 live region):
     状态进入结束态(完成 / 取消 / 失败)或非法正则 / 无文件夹时,经常驻播报区播一次当时的状态行文案(完成 / 取消 / 无文件夹 polite,
     失败 / 非法正则 assertive;VSCode `onSearchComplete` 的 `aria.status`、InputBox 错误消息 `aria.alert`);之后结果被移除等计数变化
     不播,面板挂载不播。刻意差异:完成时播的是状态行文案(含截断 / 跳过等附加句),不另设 VSCode `ariaSearchResultsStatus`
     「Search returned N results in M files」;F4 播报写入主窗播报区(搜索视图在 popout 子窗时同搜索编辑器 F4,不改投子窗)。文案:搜索中「正在搜索…」/「{files} 个文件中有 {results} 个结果」(三语单复数)/
     「未找到结果」/ 截断提示「结果过多,只显示了一部分。请缩小搜索范围」/ 文件数上限提示 / 「已跳过 N 个超过 64 MiB 的文件」
     (三语单复数)/ 失败原因(本地化)。文件数上限与跳过大文件的提示在「未找到结果」时同样显示。「未找到结果」只在搜索**结束时**
     就没有结果时显示;结果之后被全部移除(右键移除、编辑到无匹配、文件删除)只显示「0 个文件中有 0 个结果」,不出排除项提示与入口
     (VSCode 无结果消息只在 `onSearchComplete` 给出,之后 `updateSearchResultCount` 只更新计数)。
     未打开文件夹 → 不发起搜索;搜索视图一直显示「尚未打开文件夹。」+「打开文件夹」按钮(VSCode `SearchView.showSearchWithoutFolderMessage`:
     空工作台下视图创建即显示,不等先搜一次;按钮执行打开文件夹命令,用词同资源管理器。VSCode 无文件夹时只搜已打开的文件,Continuo 不搜。
     BDD: `search-no-folder.spec.tsx`)。
   - 换工作区(⌘O 切文件夹 / 打开最近 / 关闭文件夹;VSCode `SearchView.onDidChangeFolderLocation` → 按新位置重搜):已搜过
     (含「尚未打开文件夹」提示)→ 旧结果与 setRoot 同步作废(下一帧就不显示上一个文件夹的结果,面板没打开时同样作废),按当前
     查询对新根重搜;关闭文件夹 → 提示尚未打开文件夹。还没搜过 → 不搜(见 8)。切到的文件夹有快照(`workspace-snapshot`):
     文件夹之间切换 → 搜索输入按快照恢复(快照省略 = 默认:清空输入与历史),恢复的查询与重搜所用的不同 → 按恢复的查询重搜,
     恢复为空 → 取消在途搜索并清空结果(输入框与结果一致);从「尚未打开文件夹」打开文件夹 → 不应用快照的查询与选项,保留当前查询
     并在新根重搜,但输入框历史(工作区作用域)仍按快照恢复(省略 = 清空)(`workspace-snapshot/in-window-switch.spec.ts`;e2e `search-workspace-switch.spec.ts`)。
   - 设计系统:design `Input` / `IconButton`,语义 token;亮暗主题、窄宽(输入与开关在窄面板内换行不溢出)。
5b. **输入框历史与焦点移动**(`search-history-actions.spec.tsx`;VSCode `searchHistoryService` + `HistoryInputBox`、
   `focusNextInputBox` / `focusPreviousInputBox`):查询 / 包含 / 排除各一份历史(复用编辑器查找框的 `FindHistory`:去重、最多
   `SEARCH_HISTORY_MAX` 50 条;↑ 先把当前输入记入再往前翻、到最旧停住,↓ 往回、越过最新回到空;改输入后从最新重新翻;组字中 /
   带修饰键不翻)。记入时机:Enter 立即记入该框;每次发起搜索后 `SEARCH_HISTORY_DELAY_MS`(2s,VSCode `addToSearchHistoryDelayer`)
   把三框当前值各自记入;值等于当前翻到的那条时不记入、翻历史的位置保持(VSCode `HistoryInputBox.addToHistory`:慢速按 ↑
   时翻到的旧词不被挪到最新,↑ 继续往更早翻)。翻到的词照常去抖搜索;取出值后 polite 播报该值,越过最新清空播报「已清除输入」
   (VSCode `HistoryInputBox` 的 `aria.status`,同编辑器查找框)。随窗口段持久化(`search.history`,见 8)。⌘↓:查询 →(详情展开时)包含 → 排除 →
   结果树(没有活动行时选中第一行;无结果不动);⌘↑ 反向(排除 → 包含 → 查询)。包含 / 排除框 Enter 立即搜索。
5c. **视图操作**(`search-history-actions.spec.tsx` / `search-command.spec.ts`;VSCode `searchActionsTopBar`,同 id 与可用条件,
   命令面板只在可用时列出,视图按钮与命令同一 store 动作;按钮在选项按钮旁,design `IconButton`,三语):
   - 「刷新」`search.action.refreshSearchResults`(有查询词时可用):按当前输入重搜,焦点回查询框(不全选);搜索进行满
     `SEARCH_SLOW_DELAY_MS`(2000ms)该位置换成「取消搜索」(VSCode 同:`slowTimer` 2000ms 后进入 SlowSearch,Refresh 隐藏、Cancel 出现;
     第 192 轮:此前与进度条共用 300ms,稍慢的搜索按钮就闪换)。
   - 「清除搜索结果」`search.action.clearSearchResults`(有结果 / 查询词 / 包含 / 排除时可用;VSCode `SearchView.clearSearchResults`):
     取消在途搜索、清空结果与查询词,状态空白;查询词本来就空时连包含 / 排除一起清空(`allSearchFieldsClear`)。按钮随之禁用,焦点交回查询框。
   - 「全部折叠」`search.action.collapseSearchResults` ↔「全部展开」`search.action.expandSearchResults`(同一按钮位,VSCode 按
     `ViewHasSomeCollapsible` 切换):有展开着的文件 → 全部折叠(活动的匹配行回到其文件行);全部折叠着 → 全部展开;无结果时禁用。
6. **已打开编辑器的内存内容**(`search-open-editors.spec.tsx`,`search-engine.spec.ts` 同口径一节;VSCode
   `searchService.getLocalResults`):已打开的文本编辑器(图片标签除外)按编辑器 store 里的当前内容匹配 —— 含未保存
   修改、不受 `SEARCH_MAX_FILE_BYTES` 限制;与 worker 同一匹配实现 `matchSearchText`(逐行、UTF-16 列号、正则 / 大小写 /
   全词、每文件上限);工作区根下的同样受工作区排除表与包含 / 排除 glob 约束。发起搜索时即显示(按结果次序与磁盘结果归并,见 4),main 推来的同一文件
   (相对路径按平台大小写策略比较)结果丢弃 —— 未保存修改删掉的命中不显示。内存 + 磁盘合并后总数仍最多 `SEARCH_MAX_RESULTS`
   (超出截断并标记 `limitHit`)。main 报告的跳过大文件中已打开的不计入提示。只读编辑器 store,不改它。
   - **无标题与工作区外的已打开编辑器**(第 347 轮 B;VSCode `getLocalResults` 遍历所有已打开的文本模型,`untitled` 明确放行;
     `createQueryResourceFilter` 对不在任何搜索文件夹内的资源返回 `!inSearchFolder && included`):同样在内存内容上搜。过滤按资源路径
     (根外文件 = 绝对路径,无标题 = `Untitled-N`):包含框空 → 搜;包含框有 glob → glob 匹配才搜;包含框只有搜索路径(`./` / `../` /
     绝对路径)→ 不搜;排除框的 glob 匹配 → 不搜(排除框里的搜索路径、工作区排除表 node_modules 等只作用于文件夹内,对根外不起作用);
     未保存的搜索编辑器与 `.code-search` 不搜(VSCode 跳过搜索结果语言的模型)。结果排在工作区结果之后(VSCode「其他文件」
     FolderMatchNoRoot 在工作区文件夹之后),之间按路径排序;文件行:无标题显示 tab 名(按界面语言)、无目录,根外文件显示文件名 +
     绝对目录(同 ⌘P 编辑器历史里的工作区外文件,不缩写 `~`);可访问名称 / 悬浮提示用同一显示路径。单击 / Enter / F4 打开:无标题切到
     该 tab 并定位(`openUntitledInEditor`,不读盘),根外文件按绝对路径打开。复制 / 复制路径:无标题为资源名 `Untitled-N`(VSCode
     `getUriLabel`)。计数、移除、随编辑重算(6a)同工作区文件。无标题关闭或另存为(tab 换成磁盘路径)→ 其结果移除并解除绑定(VSCode
     `onUntitledDidDispose`;新位置不自动补搜),根外磁盘文件关闭后结果保留(同 6a)。刻意差异:不显示「其他文件」/ 工作区文件夹分组行
     (本视图结果不按文件夹分组)。搜索编辑器(含「在编辑器中打开」)同样搜它们、同一过滤函数与排序(第 348 轮 A1,见
     `search-editor` 第 1 / 4 条)。
6a. **结果随编辑更新**(`search-live-update.spec.ts`;VSCode `FileMatch.bindModel` / `updateMatchesForModel` /
   `FolderMatch.onFileChange`;第八十四轮审计 B:此前编辑后结果停在旧行列,点击跳错行):当前结果里出现过的文件都绑定;其已打开
   tab 的内容变化(输入、外部重载)→ 防抖 `SEARCH_LIVE_UPDATE_MS`(250ms,VSCode RunOnceScheduler)后按**结果所属的查询**(查询框改了
   但还没搜不影响)在最新内容上重算该文件(同 `matchSearchText`,每文件 / 总数上限),计数随之更新,点击跳到新行列。编辑到 0 个匹配 →
   从列表移除(活动行 / 折叠修正)但仍绑定,改回有匹配时按结果次序插回原位置。活动匹配行按匹配身份跟随(第 347 轮 B;VSCode 结果树
   identityProvider = `Match.id()` = 资源 + range + 命中文本,刷新后按 id 保留焦点 / 选择):同一匹配(行、列、长度、命中文本都不变)
   仍在 → 指向它的新序号(前面新增 / 删掉匹配不错位);它本身被删、或因前文插入 / 删除行列变了 → 没有活动行(VSCode `TraitSpliceable`
   按 id 找不到即失去焦点 / 选择,不改指向别的匹配;F4 从头开始);活动行是文件行不受影响。tab 新打开不重算
   (VSCode bindModel 只订阅);防抖中关闭 tab → 用关闭前的最后内容重算(VSCode `onModelWillDispose`),之后**不回读磁盘**(VSCode 同:
   关闭时丢弃了未保存修改,结果仍是丢弃前的内容,重新搜索即更新)。不在结果里的文件编辑后不加入(VSCode 只有已有 FileMatch 绑定 model)。
   用户「移除」的单个匹配重算后不复活(VSCode `_removedTextMatches`,按 Match.id() = 位置 + 命中文本：同一位置编辑成别的命中文本是另一个匹配，照常显示),整个文件移除后解除绑定。新搜索 / 清除结果 → 旧绑定失效。
7. **文件删除 / 改名 / 移动**(`search-path-gone.spec.ts`;VSCode `SearchView.onFilesChanged`:文件删除时移除其匹配,移动 =
   旧路径删除,新位置不自动补搜):订阅编辑器 store 的路径变更通知(`removePaths` / `renamePath` / `markPathsDeleted` —— 资源管理器删除 / 改名 /
   移动 / 撤销;已打开 tab 的外部删除确认,tab 保留并标记已删除),被删除或移走的文件(目录则其下全部,包含判断平台感知大小写、分隔符无关,
   同前缀兄弟目录不受影响)的结果从列表移除,计数、折叠集合、活动行一并修正,不再指向旧路径(点击报「找不到文件」)。
   取舍:外部程序删除**未打开**的结果文件不实时移除(只有已打开 tab 的外部删除经确认后发通知;未打开文件没有
   可复用的「已确认删除」通知,为此逐事件 stat 结果文件成本偏高),点击时照常提示打开失败,重新搜索即更新。
8. **搜索输入跨重启**(`search-input-restart.spec.ts`;VSCode SearchView 视图状态 `query.contentPattern` / `regex` /
   `caseSensitive` / `wholeWords` / `folderIncludes` / `folderExclusions` / `queryDetailsExpanded`):查询词、三个开关、包含 /
   排除、详情展开及三个输入框的历史(`history.pattern / include / exclude`,旧到新,空的不写;VSCode `searchHistoryService`
   存工作区存储)随 explorer.json 的**窗口段**(`windows[].search`,按窗口独立)持久化,写盘时机即窗口段既有的去抖写 / 关窗
   立即落盘(只在这些输入变化时标脏,结果流式更新不触发写);只写非默认项,全默认不写该字段(旧形态不变)。重启只恢复输入,
   **不自动重搜**,结果为空、状态行空白(VSCode 同:恢复后只在用户提交 / 改输入时搜索);恢复后工作区根变化也不触发搜索
   (还没搜过)。查询词上限 `SEARCH_PATTERN_MAX`、glob 上限 `SEARCH_GLOB_MAX`(与 search:start 入参同一常量,运行时输入已截到
   此上限);超限的快照按损坏处理(同其它字段)。旧数据无该字段 → 输入保持空。新开窗口(fresh)/ 别的窗口段不带入。
8a. **进行中的反馈与取消、无结果提示**(`search-progress-cancel.spec.tsx`;VSCode searchView `withProgress({ delay: 300 })`、
   `search.action.cancel`、`SearchView.onSearchComplete`):
   - 搜索进行中(`status === 'searching'`,含已收到第一批结果之后)结果树 `aria-busy="true"`;满 `SEARCH_PROGRESS_DELAY_MS`(300ms)
     视图顶部出现 design `ProgressBar`(`role=progressbar`,名称「正在搜索…」);满 `SEARCH_SLOW_DELAY_MS`(2000ms,VSCode `slowTimer`)
     选项按钮旁的「刷新」换成「取消搜索」(三语,见 5c);很快完成的搜索两者都不出现,完成 / 失败 / 取消后立即消失。
     在途时发起新搜索(改查询 / 选项 / Enter):按钮立即回到「刷新」,从新搜索起满 2000ms 才再换(VSCode `doSearch` 每次
     `state = Searching` + 新 `slowTimer`;store `searchRun` 每次搜索递增作计时键,第 193 轮);已显示的进度条保持不闪(VSCode
     `ProgressBar.show(delay)` 只重排尚未触发的延迟显示,不先隐藏)。
   - 取消(按钮;焦点在结果树时 Esc,VSCode `WorkbenchListFocusContextKey` + Escape):取消在途查询(`search.cancel`),
     已收到的结果保留,状态 `cancelled`,状态行「{计数}。搜索已取消」;还没有结果 →「搜索在找到任何结果前已取消」+ 行内
     「重新搜索」。迟到事件丢弃。不在搜索时 Esc 不被吞。
   - 焦点(VSCode `SearchView.cancelSearch(focus = true)` → `searchWidget.focus()`;「重新搜索」/「在所有文件中重新搜索」
     `triggerQueryChange({ preserveFocus: false })` → `searchWidget.focus(false)`):取消(按钮或结果树上 Esc)后焦点回查询框并全选;
     点「重新搜索」/「在所有文件中重新搜索」后焦点回查询框。被点的按钮随状态卸载,焦点不掉到 body。
   - 无结果(`done` 时 0 个结果;之后被全部移除的不算,见 5 状态行):有包含 / 排除条件 → 主句写明条件(「在「x」中未找到结果(已排除「y」)」等三种)+
     「在所有文件中重新搜索」(清空包含 / 排除后立即重搜);否则「使用排除设置与忽略文件」开着 → 追加「查看设置中配置的排除项
     并检查 gitignore 文件」+「打开设置」(照抄 VSCode `onOpenSettings` 的查询
     `@id:files.exclude,search.exclude,search.useParentIgnoreFiles,search.useGlobalIgnoreFiles,search.useIgnoreFiles` 打开设置,
     只列出相关项 —— 本项目目前只有「使用忽略文件」);开关关着 → 不提示
     (此时已不受排除表与忽略文件影响 —— 与 VSCode 的刻意差异:VSCode 无论开关都提示)。入口是状态行后的行内链接按钮,
     提示句随状态行文案在搜索结束时一并播报(行内链接不播)。
9. **未做**:替换 / 全部替换(跨文件写入需确认与可撤销,超出本轮);`.git/info/exclude` 与全局 gitignore;多行正则;搜索编辑器;`search.exclude` 设置(用户自定义排除,目前只有默认表)。

## 规范文件

- `search-query.spec.ts` — 2 / 3(正则构建、glob 语义)
- `search-engine.spec.ts` — 4 的搜索引擎(排除、跳过、大文件流式、限额、预览、分批)
- `search-regex-lines.spec.ts` — 2 的 `^` / `$` 按行、`u` 模式(磁盘与已打开编辑器同口径)
- `search-bom-encoding.spec.ts` — 4 的编码(带 BOM 的 UTF-8 / UTF-16)及 6 的覆盖键对这些文件同样成立
- `search-ipc.spec.ts` — 4 的 IPC / 服务(窗口根、取消、事件转发、schema、preload 守卫)
- `search-view.spec.tsx` — 5
- `search-command.spec.ts` — 1
- `search-panel-placement.spec.ts` — 1a(含侧栏组保持宽度:新建组 / 窗口缩放 / 拖分隔条)
- `search-open-editors.spec.tsx` — 6(及 5 的跳过大文件 / 无结果时的范围提示)
- `search-path-gone.spec.ts` — 7
- `search-input-restart.spec.ts` — 8
- `search-progress-cancel.spec.tsx` — 8a
- `search-history-actions.spec.tsx` — 5b / 5c
- `search-live-update.spec.ts` — 6a
- 命中前文先截到预览封顶长度的窗口再按词边界截(VSCode TextSearchMatch 先按 charsPerLine 截预览窗口):超长单行(压缩代码)里分散的
  命中，预览耗时与行长无关(此前 2MB 一行 200 处命中 3.5 秒，已打开的文件在渲染进程里同步搜，界面卡住);预览不变。

- 「包含 / 排除的文件」里连续的 `**/` 折叠成一个(第 148 轮;语义相同,否则每多一个、不命中的深路径回溯高一次幂)。已知取舍:glob 仍编译成回溯正则,`*a*a*a…` 这类刻意构造的多星号模式对长文件名仍会高次回溯(VSCode 交给 ripgrep 的 globset,线性);主进程侧在 worker 里、可取消,与用户正则的回溯同一取舍。
- `search-file-batch-after-edit.spec.ts`(边界审计第 208 轮):搜索开始后才打开并改过的文件,它的磁盘结果到达后按编辑器内容补算一次
  (此前行列停在磁盘值、点击跳错行,直到再编辑一次)。
- `search-live-update-during-batches.spec.ts`(边界审计第 209 轮):磁盘批次到达不重置已排着的重算定时器 —— 搜索持续出结果期间编辑结果文件,
  仍在 250ms 内按编辑器内容重算。
- `search-file-batch-after-reload.spec.ts`(边界审计第 239 轮):搜索在途时打开的文件,磁盘结果到达前外部重载 / 编辑后保存(tab 不脏但内容已变)
  → 这批结果同样按编辑器内容补算行列(VSCode createMatches 只要 model 存在就按 model 重算,不看是否脏)。
- `linux-unicode-normalization-distinct-results.spec.ts`(边界审计第 262 轮):Linux 上只差 Unicode 规范化的两个文件各自的搜索结果 ——
  已打开一个时另一个的磁盘结果不被丢掉;编辑已打开的那个只重算它自己(relPath 的 NFC 归一只在 macOS;VSCode 按 URI 精确去重)。
- `linux-unicode-normalization-include-exclude.spec.ts`(边界审计第 263 轮):Linux 上包含 / 排除 glob 按原样匹配,NFC 写法的 `café.md`
  不连带包含 / 排除 NFD 写法的另一个文件(两侧 NFC 归一只在 macOS;VSCode Linux 上原样交给 ripgrep)。
- `search-live-update-other-tab-changes.spec.ts`(边界审计第 280 轮):改了结果里的文件后,别的(不在结果里的)已打开 tab 持续变化
  (外部追加写入后重载 / 在别的文件里连续输入)不再把已排好的重算一直往后推 —— 只有结果文件进入待重算才重排定时器(VSCode 每个
  结果文件一个 RunOnceScheduler)。
- `search-live-update-other-result-file-changes.spec.ts`(边界审计第 281 轮,上一条不完整):另一个同样在结果里的文件持续变化也不推迟
  已改文件的重算 —— 每个结果文件一个重算定时器,只由它自己的变化重排。

- 批量删除(资源管理器全选几千项删除)时清理搜索结果:删除路径的比较键建 Set,每个结果文件只查其祖先键(同剪贴板 / 编辑器 tab 的清理;此前结果文件 × 删除路径两两比较,4000 × 4000 约 5 秒)。批量移动见下条。(边界审计第 349 轮,`search-results-many-deleted-paths-stay-fast.spec.ts`)

- 批量移动(逐项发移动事件)时清理搜索结果:删除 / 移走路径的判定统一走 `sameOrInsideAnyOf`(比较键先算好:单个路径直接比前缀,多个建 Set 查祖先键;与逐个 isSameOrInsidePath 完全一致),`someContainmentCandidate` 遇到 `\` 才读 runtime 平台。此前每个移动事件对每个结果做完整比较并读 navigator.platform,4000 项 × 4000 个结果约 3.6 秒。(边界审计第 350 轮,`search-results-many-moved-paths-stay-fast.spec.ts`、`same-or-inside-any-of-matches-pairwise.spec.ts`)
