# 转到符号(⇧⌘O,Quick Open `@`)与侧栏「大纲」视图

对齐 VSCode `workbench.action.gotoSymbol`(GotoSymbolQuickAccessProvider,Quick Open 前缀 `@`,`@:` 按类别分组)、Markdown 的
documentSymbolProvider(`vscode-markdown-languageservice` 的 tableOfContents / documentSymbols)与 `outline` 视图(资源管理器视图容器里
文件树下方的可折叠分区)。此前 ⇧⌘O 无反应、⌘P 不认 `@`,长 Markdown 只能靠滚动 / 查找定位章节。

1. **Markdown 文档符号 = 标题**(`markdown-symbols.ts`,复用锚点链接的源码标题解析 `markdownHeadings`(lezer),按源码文本):
   - ATX(`#`…`######`,含结尾 `###`)与 setext(`===` / `---`)标题,含引用 / 列表项里的;围栏 / 缩进代码块里的 `#`、文首 YAML
     frontmatter(其 `---` 不当 setext)不是标题;行号按原文(frontmatter 抹成空白而不删除);CRLF 与单独的 `\r`(只用 CR 的老文件、混合换行)同样按行计，行号与编辑器一致;
   - **与编辑 / 预览(micromark)的已知分歧在源码侧补齐**(第 312 轮 B1、第 313 轮 A1;`markdown-fragment` `SOURCE_EXTENSIONS`):
     GFM 表格的表体行照 micromark gfm-table —— 紧接一行 `---` 不是 setext 标题(lezer 1.6–1.8 把整张表当标题;micromark /
     markdown-it / GitHub 是表格 + 分隔线),`===` 是表格行(此前被切出成段落,其后再有表格行 + `---` 就成了假标题),相对缩进
     ≥ 4 的行与懒续行(不在表格所在的引用 / 列表项里)结束表格(该行另起块:缩进代码 / 容器外的段落;此前被吞成表格行,
     `| a |` `|---|` `    ---` `x` `---` 里的 `## x` 消失);`$$` 公式块(remark-math 规则:开栏 ≥ 2 个 `$`、meta 不含 `$`,可打断段落,
     闭栏不短于开栏,未闭合到容器末尾)里的 `# x` 不是标题(VSCode 内置 markdown-math 同);frontmatter 判定与预览 /
     编辑模式安全检查同一个 `findYamlFrontmatter`(栏行须正好是 `---`;此前源码侧容许行末空格 / `...` 收尾,预览里多出标题);
     随机差分(源码 vs micromark 标题级别序列,6 万篇随机片段)不一致数 2495 → 1518(剩余主要是 lezer 不让表格打断首行带 `|`
     的段落等其它分歧);
   - **GFM 脚注定义**(第 348 轮 B;同在 `SOURCE_EXTENSIONS`,判定移植自 micromark-extension-gfm-footnote 2.1.0):定义是容器块 ——
     `[^x]:`(标签非空、无空白 / `[`,≤ 999 字符)后的同行内容与比所在容器多缩进 4 列的续行(空行不结束)属于定义,其中的 ATX /
     setext 是标题(Milkdown 的 footnote_definition 里是 heading 节点,大纲按序号对应);未缩进的下一行是懒续行(不能当 setext
     下划线)或另起块;可打断段落;同行为空时下一行续行不接成空段落的下划线。此前 lezer 按段落处理:`[^1]: note` + `---` 成了
     假标题,`[^1]: # Note` 漏掉标题,编辑 / 预览模式下标题级别序列对不上、大纲与 ⇧⌘O 整篇不跳(`milkdownHeadingsMatch` 的安全
     退路)。源码模式同样不再把 `[^1]: x` + `---` 高亮成标题,标签按链接定义标签着色。`footnote-headings.spec.ts`(真实 Crepe
     的标题 = 源码侧标题;含脚注片段的随机差分对照 micromark,FUZZ_N / FUZZ_SEED 可调)、`source-mode-structure.spec.ts`;
   - **源码模式(CodeMirror)用同一套补丁**(第 313 轮 A1;`SOURCE_MODE_MARKDOWN_EXTENSIONS`,基底仍是 CommonMark):标题高亮与
     「标题节」折叠(lang-markdown headerIndent 按语法树的标题)与大纲一致 —— 表格后的 `---`、`$$` 里的 `# x` 不再高亮成标题、
     没有标题节折叠(此前表头行的折叠收起到下一个同级标题,`$$` 里 `# x` 的折叠连闭栏与正文一起收起;VSCode 折叠与目录同一份
     markdown-it 结果)。GFM 表格只取结构不取高亮(表头不按标题、`|` 不着色,同此前按段落显示、同 VSCode 内置 Markdown 语法),
     表格按块折叠、公式块不折叠(VSCode 折叠表格、不折叠公式块;第 339 轮前公式块同段落可折叠);`$$` 块内容不再按 Markdown 着色(VSCode 内置
     markdown-math 把它当公式着色,这里不着色)。`source-mode-structure.spec.ts`;
   - 名称 = `'#' × 级别 + ' ' + 纯文本`(VSCode 同);纯文本 = 渲染后的文字(去掉强调 / 行内代码反引号 / 链接地址 / 转义符,图片不计;GFM 裸链接 `https://…` / `www.…` / 邮箱是文字，HTML 注释不计 —— 此前裸链接被当成链接地址丢掉),与锚点链接共用 `markdownHeadings`;引用 / 列表里的
     setext 标题不含各行的容器前缀(`>`、列表缩进;第 314 轮:lezer 的下划线行不带容器标记节点,此前 `> y` / `> ===` 名称为
     `# y >`、`> > y` / `> > ===` 的 slug 为 `y-`;micromark / VSCode 为 `y`);空标题也收(与编辑 / 预览视图的标题节点按序号对应);
   - 嵌套:更深的标题挂到前面最近的更浅标题下;节范围 = 标题行到下一个级别 ≤ 它的标题的前一行(没有则到文末);
   - 某行所在的节 = 不晚于该行的最后一个标题(第一个标题之前 → 无);
   - 解析器按需加载(不进启动包),结果按文本缓存(大纲与选择器共用);1 万行 / 1000 个标题解析在几十毫秒内;
     大纲在编辑时防抖 150ms 重解析(期间沿用上次结果),换 tab 立即解析。
   - **大文档:编辑后增量重解析**(同 CodeMirror 编辑时的 lezer 增量解析):记住上次解析的文本与语法树,新文本按公共前缀 / 后缀
     得出改动范围,从改动所在顶层块的**前一个块**起重解析、其余复用旧树(前一个块的边界可能取决于后两行 —— 段落后接 GFM 表格,
     超出 lezer 自身留的一行余量);收集标题时只下钻能包含标题的块(文档 / 引用 / 列表 / 列表项)。结果与整篇重新解析一致
     (随机编辑序列差分测试)。实测 9.2 MB(约 3.4 万节)大纲展开时每次停顿后主线程长任务约 1.1 s → 约 100 ms(收起大纲时
     编辑器自身约 70 ms);源码 / 编辑 / 预览三种模式共用这条路径(大纲按 tab 的 Markdown 文本解析)。VSCode 的大纲在语言服务
     进程里算,不占界面线程,这里在界面线程上靠增量把单次耗时压到与编辑器自身同一量级。
   - **保留的语法树的内存策略**:lezer 语法树约为文档大小的 20–90 倍(9.1 MB 文档约 280 MB),整篇解析本来就要临时分配这么多,
     增量只是把它多留一会儿,所以只为**一个文档**(按路径)留一份,且只在需要时留:大纲带文档路径解析才保留(`@` 选择器的一次性
     解析不保留、也不动大纲留的那份);换到别的文档时先放下旧树再解析(不拿别的文档的树做基础、峰值不叠两棵);大纲收起 / 卸载、
     活动编辑器换成别的文档 / 非 Markdown、tab 关闭时放下;空闲 30 s 没有新的解析也放下(之后第一次停顿整篇重解析一次)。
     结果缓存(最近 4 份文本)每个文档只留最新一版文本(编辑中旧版本的整篇文本不堆积),文档已不在任何 tab(关当前显示的、在后台关、
     关闭其他 / 已保存、在别的组关;大纲展开或收起都一样)→ 大纲为它缓存的文本与符号随即丢掉(还开着的留着,切回不重解析;`@`
     选择器不带文档身份的一次性结果只按最近 4 份淘汰;实测 8.8 MB / 7.5 万节的文档在大纲显示别的文档时中键关掉,堆增量 21.0 →
     10.4 MB)。实测(e2e,CDP `Runtime.getHeapUsage` + 主动 GC,9.1 MB / 5 万节):
     大纲展开 317 MB(增量前后相同);编辑 3 次后 373 → 347 MB;⌘W 关 tab 后 355 → 55 MB(不展开大纲时关 tab 后为 48 MB);
     再打开小文档 86 → 48 MB;大纲展开空闲 31 s 后 54 MB(空闲后第一次停顿长任务约 1.0 s,之后每次停顿约 70–170 ms,与修改前相同)。
     `markdown-symbols.spec.ts`「保留的语法树(内存)」、`outline-view.spec.tsx`「换文档 / … / 卸载后,不再保留上一篇的语法树」「大纲显示 B 时在后台关掉 A…」。
2. **命令**:`workbench.action.gotoSymbol`,三语标题「转到编辑器中的符号…」,默认键 `mod+shift+o`(mac ⇧⌘O,其它 Ctrl+Shift+O),
   经命令注册表接入快捷键页(可改键 / 解绑)、命令面板、菜单「转到 → 转到编辑器中的符号…」;执行 → 打开 Quick Open 并预填 `@`
   (命令面板开着则关掉);popout 子窗里按键 → 选择器画在该子窗,目标是该子窗的编辑器组。
   另有 `outline.focus`「资源管理器: 聚焦到大纲视图」(VSCode 同,无默认键):显示侧栏、展开大纲分区、焦点进大纲树。
   大纲获焦后离开,⌘0 / F6 / ⇧F6 回到侧栏 → 回到大纲树(VSCode lastFocusedPane;收起后回退文件树,见 `keyboard-focus-parity` 第 10 条);
   回来时大纲还在解析 → 焦点先落到解析中的树(`aria-busy`),获焦即发出下述聚焦请求,解析完聚焦树(第 273 轮 A1);
   新文档确定无内容(没有标题)/ 解析失败 → 树被空状态替换、卸载,焦点仍在它上面或已随卸载落 body 时回退文件树(同「确定无内容 →
   文件树」,第 274 轮 A1),焦点已被移走则不动。
   大纲收起(默认)/ 侧栏隐藏时同样聚焦(VSCode `viewsService.openView(id, true)`):已兑现到的请求序号记在 store(`focusHandled`,
   同搜索面板),展开后新挂载的正文兑现尚未兑现的请求,解析中先等结果;手动收起再展开、重挂载不重复聚焦。
   请求是一次性的(第 137 轮 A1;第 138 轮去掉超时;第 139 轮 A2 改回失败不聚焦。VSCode `outlinePane.focus()` =
   `_editorControlChangePromise.then(() => { super.focus(); this._tree?.domFocus(); })`,无超时):在本次请求对应的解析结束时兑现
   一次 —— 解析完 → 焦点进树(没有行则过滤框);解析失败、活动编辑器提供不了大纲(非 Markdown / 没有标题)、解析中换文档 →
   作废、焦点不动,之后新文档解析完也不抢焦点。依据(VSCode main):建不出大纲(无编辑器 / `createOutline` 失败 / 换编辑器
   取消旧大纲)时 `_tree` 为 undefined,`domFocus` 无目标;文档没有符号时树在 `.outline-pane.message` 下 `display:none`,
   `domFocus` 落不上;`super.focus()` = `ViewPane.focus` → `this.element.focus()`,而 `.pane` 元素没有 tabindex(`paneview.ts`
   只给 header 设 `tabindex=0`)→ 不获焦。所以大纲分区本身不可聚焦。不设超时:大文档首次解析约 175ms/MB,数秒后才完成照样
   聚焦。解析中收起大纲、隐藏侧栏(⌘B)→ 作废,之后手动展开 / 显示侧栏 / 解析完都不抢焦点(⌘B 显示侧栏不抢焦点;VSCode 此时
   树在收起 / 隐藏的视图里,`domFocus` 同样落不上)。解析失败(该文档还没有结果)显示「活动编辑器无法提供大纲信息。」,不永远停在
   解析中;编辑后重解析失败沿用上次结果。
3. **`@` 模式**(⇧⌘O 预填,或在 ⌘P 里键入 `@`):
   - 目标 = 触发窗口编辑器组的活动编辑器;**三种 Markdown 模式都可跳**:源码(CodeMirror,按源码行)、编辑 / 预览(Milkdown,
     按标题序号经 `markdown-outline-registry` 的视图句柄);编辑 / 预览先核对视图里标题的级别序列与源码标题一致
     (`headingLevels`),对不上(其余解析分歧,如确认后在编辑模式打开带 frontmatter 的文档;或视图与源码暂未同步)→ 不定位、
     不标当前节(宁可不跳也不跳到别的标题;大纲同,第 312 轮 B1);
   - 列表 = 标题(文档顺序;每行 `## 名称` + 上级标题名;首行右侧「符号（N）」;`@:` 首行「字符串（N）」—— Markdown 标题只有一类);
     `@` 后的文字模糊过滤符号名(`## 标题`,同 VSCode 按 symbol.name:`@##` 按级别筛、`@## inst` 命中 `## Install`;命中字符高亮;同分按文档顺序);**多段查询**(空格分隔)照 VSCode `gotoSymbolQuickAccess`
     doGetSymbolPicks:整串能匹配符号名照整串(如「change log」),否则第一段匹配符号名、其余各段都要匹配上级标题名
     (`@install linux` 只命中 `# Linux` 下的 Install),上级名的分数加到符号分数上排序,上级名命中字符同样高亮(第 181 轮 B2);
   - 空查询:初始选中光标所在的节,编辑器不动;**移动选中项 → 编辑器跟随预览**(标题居中,焦点留在输入框,不记导航)。
     预览**不移动光标**(VSCode `gotoSymbolQuickAccess` onDidChangeActive 只 `revealRangeInCenter` + `rangeHighlight` 整行装饰):
     源码模式整节(标题行到节末)加 `.cm-rangeHighlight` 整行淡底(只给视口内的行加;HC 下 1px dotted contrastActiveBorder,
     强制颜色下 dotted CanvasText),光标不进折叠区 → 折叠的节不会被展开;选择器关闭(Esc / Enter / 删掉 `@`)即清掉高亮,
     模块加载中才落地的预览作废(第 160 轮 B1);
   - **Enter / 单击** → 关闭、定位到标题(源码 / 编辑:光标到标题开头),**总是居中**(VSCode gotoLocation 的
     `revealRangeInCenter`,标题看得见也居中;源码与 Milkdown 两种模式一致,第 160 轮 B4),焦点交给编辑器;源码模式记导航历史
     「原位置 → 标题」(后退回到原处);Milkdown 视图只记文件(既有行为:导航栈不记 Milkdown 光标);
   - **Esc** / 删掉 `@` → 回到打开前的光标与滚动位置(预览未动光标 / 折叠,视图原样);预览后改成 `:` 再 Esc 也回到打开前
     (`@` / `:` 共用本次 Quick Open 打开前记下的滚动位置);
   - 提示(VSCode 同款):没有文本编辑器「若要转到符号，请先打开包含符号信息的文本编辑器。」;非 Markdown(本项目无语言服务)
     「活动文本编辑器不提供符号信息。」;没有标题「没有编辑器符号」;无匹配「没有匹配的编辑器符号」。
4. **大纲视图**(侧栏文件树下方的分区,标题栏点击展开 / 折叠,默认折叠;展开状态、跟随光标、排序跨重启保留):
   - **偏好跨窗口**(第 220 轮 B 组):这三项是全局偏好(VSCode `outlineViewState.ts` 按工作区存 `outline/state`;Continuo 存一份
     全局的,多窗口共用):写入只改变动的那一项(先读最新值合并),不覆盖别的窗口改过的其它项;别的窗口的修改经 storage 事件同步进
     本窗口(被别的窗口收起同手动收起,作废未兑现的聚焦请求)。此前整份写回本窗内存:W1 选「按名称排序」后 W2 只展开大纲,排序
     回到位置。`outline-prefs-cross-window.spec.ts`。
   - 跟随活动编辑器组的活动 tab;Markdown → 标题树;其它 / 无编辑器 →「活动编辑器无法提供大纲信息。」;没有标题 →
     “在文档「x.md」中找不到符号”;过滤无匹配 →「没有匹配的符号」;
   - **当前节**:源码 / 编辑按光标、预览按视口顶部;加粗标出;开「跟随光标」(默认)时活动行跟随它(VSCode `outlinePane`
     revealActiveElement → `tree.reveal(item, 0.5)`:`expandTo` 逐级展开折叠的上级并选中当前节;当前节不在可见区时滚到中央,
     看得见不滚;被过滤掉的落在最近的可见祖先)。在当前节、大纲内容变化、打开「跟随光标」时,以及光标位置变化后 150ms 跟随
     (VSCode `documentSymbolsOutline` `onDidChangeCursorPosition` → 150ms → `onDidChange` → revealActiveElement;**同节内移动光标
     也跟随**,第 161 轮 A1 #3):手动折叠当前节的上级后光标不动就不展开回来,光标一动(含同节内)就展开回来并重新选中当前节
     (第 160 轮 B3);
   - **单击** → 编辑器光标到标题开头,焦点留在大纲;**Enter** → 同上并聚焦编辑器;**双击** → 选中整节(标题行到节末;VSCode
     `documentSymbolsOutline.reveal(select)` 选中 `symbol.range`)并聚焦编辑器;**空格** → 有子项的行切换展开 / 折叠(不定位、焦点留在树),叶子定位不移焦点(VSCode `list.toggleExpand`:
     焦点项可折叠且树未设 `disableExpandOnSpacebar` 时 `toggleCollapsed`,否则 `selectElement` 保留焦点打开;大纲只设
     `expandOnlyOnTwistieClick`,只影响 Enter 与点击;第 348 轮 B)。
     滚动照 VSCode 大纲的 `NearTopIfOutsideViewport`:目标在视口内不滚,否则滚到靠上(上方留 max(5 行, 视口 20%),目标比视口高时
     顶对齐;`reveal-near-top.ts`);源码与 Milkdown 两种模式一致(此前源码模式总是居中、Milkdown 视口外居中,第 160 轮 B4);
     源码模式先落光标(进折叠区会展开折叠)、再按展开后的布局判断是否滚动(VSCode 同样先 setSelection 再 reveal;第 161 轮 A1 #1:
     此前按折叠占位行判断为在视口内不滚,展开后标题被推出视口);
   - **键盘**(同搜索结果树):↑↓ / Home / End / PageUp / PageDown 移动,→ 展开(已展开 → 第一个子项),← 折叠(已折叠 / 叶子 →
     上级);过滤框里 ↓ 进树,Esc 清空过滤;
   - **获焦**(同搜索结果树,第 197 轮 B1):键盘获焦(Tab)没有活动行时选中第一行;指针按下(单击行 / 展开箭头)引起的获焦不设
     默认活动行、不滚回顶部 —— 单击的行成为活动行并定位(此前先选中第一行并滚到顶,点击落到别处丢失)。指针获焦后仍没有活动行时
     Enter / 空格 / ← / → 消费但不作用于任何行,↑ / ↓ / Home 到第一行、End 到最后一行;
   - **选中样式**:树获焦时活动行 accent 底 + 竖条,失焦时非活动选中色 `bg-hover`、无竖条(VSCode
     list.inactiveSelectionBackground;同资源管理器 / 搜索结果,见 `explorer-tree` README「行的选中 / 焦点样式」);
   - **读屏**:`role=tree`(名称「大纲」)+ `aria-activedescendant`(活动行常驻渲染,滚轮滚出视口后仍指向它,同资源管理器焦点行);`treeitem` 带 `aria-level` / `aria-expanded`(有子项时)/
     `aria-selected` / `aria-posinset` / `aria-setsize`,可访问名称为标题文字;空状态只静态显示(不带 role / aria-live:
     与内容同次出现的 live region 多数读屏不播;无编辑器 / 无符号同 VSCode outlinePane `_showMessage` 不播报);过滤到无匹配时经常驻
     播报区(`src/lib/announce.ts`)assertive 播一次「没有匹配的符号」(VSCode 树内查找无结果 InputBox.showMessage → aria.alert,
     同一消息继续输入不重播);无匹配期间过滤框 `aria-invalid`(design Input 错误描边;同资源管理器树内查找,VSCode 两者同一
     树查找控件);
   - 标题栏:「全部折叠」(悬停整个大纲分区含树、或焦点在分区内时显示,同 VSCode `paneview.css` `.pane:hover` / `.pane:focus-within`;
     第 301 轮 B 组,`outline-view.spec.tsx`、e2e「大纲:悬停树 / 焦点在树内」);「⋯」菜单:跟随光标(`menuitemcheckbox`)、排序依据:位置 / 名称(`menuitemradio`;按名称 = 同级按
     显示名 `## 标题` 比较,照 VSCode `documentSymbolsTree` compareByName:`Intl.Collator(undefined, { numeric: true })`,数字按数值、
     区分大小写 / 重音,`#` 也参与比较(同级里浅的标题在前),打平按位置;第 312 轮 B2,此前只比文字且不分大小写);过滤框:模糊匹配符号名(`## 标题`,VSCode 大纲 getKeyboardNavigationLabel = symbol.name),保留命中项的上级(标题含 'İ' 等小写化变长的字符照常命中、按原文下标高亮);
   - **过滤期间的树状态**(VSCode `outlinePane`:过滤开始时 `tree.getViewState()` 存下并 `expandAll()`,清空时
     `setInput(input, viewState)` 恢复):开始过滤时全部展开;过滤期间 ← / 点箭头 / 全部折叠 / 跟随光标作用于这份临时状态,
     **当场可见**;清空过滤(Esc / 删光)回到过滤前的折叠与活动行(过滤期间的折叠不带回);过滤中换文档记的是过滤前的状态
     (第 160 轮 B2,此前过滤时强制展开、折叠操作写进持久状态,看不到效果、清空后那一节却被折叠);
   - 侧栏隐藏(保活)时不解析、不监听。
   - **树状态按文档分别记**(VSCode `outlinePane._treeStates`:`LRUCache(10)`,键 `${outlineKind}/${uri}`,换编辑器时
     `_captureViewState` 存、新树 `setInput` 时取回):折叠的节与活动行属于当前文档,换到别的文档时存下、换回时恢复,最多记最近
     10 个文档(更早的回到默认:全部展开、无活动行);同名标题在不同文档互不影响。过滤词换文档即清空、换回也不恢复(VSCode 每个
     编辑器新建一棵树,查找框里的过滤词不带过去,视图状态里也不存它)。`outline-view.spec.tsx`「树状态按文档分别记」。
5. **编辑器组被同 dock 组的面板挡住**(第 268 轮;判定 `isEditorGroupCoveredByEditorArea`,同 ⌃Tab / ⌃-
   与在终端中运行所选文本):
   - 被**设置页 / 欢迎页 / 冲突比较差异 tab**(编辑器区面板)挡住(同组终端在更前面也算):VSCode 里它们是组的活动编辑器 → 大纲显示「活动编辑器无法提供
     大纲信息。」,⇧⌘O / `@` 不列符号、提示「若要转到符号，请先打开包含符号信息的文本编辑器。」(源码 / 编辑 / 预览一样)。此前大纲
     列出后面看不见的文档、点击无反应;`@` 在编辑 / 预览模式列出全部符号但选中无效。重启恢复后(面板 MRU 只有窗口活动面板,如
     另一组的搜索)同样按该 dock 组正显示的面板判(第 269 轮:此前按面板创建顺序判成没挡住,大纲列出看不见的标题);
   - 被**终端 / 输出**(视图,VSCode 面板区的东西)挡住:照常列出;大纲单击 / Enter / 双击、`@` 的 Enter 先露出编辑器组
     (`revealEditorGroupPanel`:激活组面板,不把焦点交给内容)再定位(源码 / 编辑 / 预览)。此前源码模式视图 DOM 被 dockview 摘下,
     大纲点击无反应、`@` 提示先打开编辑器;Milkdown 定位在看不见的组里。`@` 移动选中项的预览不露出(编辑器仍被挡住,预览看不见)。
   - `outline-view.spec.tsx` / `goto-symbol-quick-open.spec.tsx`「编辑器组被同 dock 组的面板挡住」;e2e
     `tests/e2e/markdown-outline.spec.ts`「设置页挡住编辑器组…」「终端挡住编辑器组…」。

## 与 VSCode 的差异

- 换文档时不记 / 不恢复树的滚动位置(VSCode 视图状态含 scrollTop):活动行恢复后会滚到可见处。

- VSCode 的「过滤」是在树上键入弹出的查找框,这里是常驻过滤框。
- 大纲没有「按类别排序」:Markdown 标题只有一个类别,结果等同按位置。
- 大纲与文件树的高度比例固定(展开时约 2:3),不可拖拽调整。
- Milkdown(编辑 / 预览)视图的光标不进后退 / 前进导航栈(既有行为),从大纲 / `@` 跳转在这两种模式只记文件。
- 代码文件没有语言服务,`@` 显示「不提供符号信息」,大纲显示「无法提供大纲信息」。
- `@` 预览在 Milkdown(编辑 / 预览)视图只滚动居中,不画整节高亮(ProseMirror 视图未接装饰;源码模式有高亮);预览不画概览标尺
  (VSCode 另有 overviewRulerRangeHighlight,本项目编辑器无概览标尺)。
- 大纲双击在 Milkdown 视图「视口外才滚到靠上」只按标题元素计算(VSCode 按整节选区框);源码模式按整节。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/markdown-symbols.ts` | 标题(`markdown-fragment` 的 `markdownHeadings`,加 `level` / `keepEmpty`)→ 符号树(按需加载) |
| `src/panels/Editor/markdown-outline-model.ts` | 符号类型、按行找节、加载与缓存 |
| `src/panels/Editor/markdown-outline-registry.ts` | Milkdown 视图的大纲句柄(按标题序号定位 / 当前节 / 快照) |
| `src/panels/Editor/markdown-symbol-navigation.ts` | 符号目标解析、当前节、定位(预览 / 确认 + 导航历史)、取消恢复、清预览高亮 |
| `src/panels/Editor/codemirror-symbol-reveal.ts` | 源码模式定位:预览(居中 + 整节 `.cm-rangeHighlight`,不移光标)/ 确认(光标到标题或选中整节,居中或视口外靠上) |
| `src/panels/Editor/reveal-near-top.ts` | NearTopIfOutsideViewport 的目标滚动位置(移植 VSCode),滚动 / 选择方式的类型 |
| `src/plugins/quick-open/use-goto-symbol.ts` | `@` 模式:过滤、分组标签、初始选中、预览、Enter、Esc、提示 |
| `src/plugins/quick-open/QuickOpenModal.tsx` | `@` 模式列表 / 提示 |
| `src/panels/Editor/editor-commands.ts` | `GOTO_SYMBOL_COMMAND` / `openGotoSymbol` |
| `src/panels/Outline/*` | 大纲视图:行模型、键盘、状态、命令、组件 |
| `src/shell/ExplorerSidebar.tsx` | 侧栏:文件树 + 大纲分区 |
| `src/design/MenuItem.tsx` | 可勾选菜单项(`checked` / `checkKind`) |

## 规范

- `markdown-symbols.spec.ts`:标题解析、大文档增量重解析与差分(第 1 条)
- `source-mode-structure.spec.ts`:源码模式的标题折叠 / 高亮与大纲同一块结构,表格不加高亮(第 1 条)
- `goto-symbol-command.spec.ts`:命令、键位、菜单、popout 分发(第 2 条)
- `goto-symbol-quick-open.spec.tsx`:`@` 模式(源码 / 编辑 / 预览;第 3 条)
- `outline-handle.spec.ts`:Milkdown 视图句柄(当前节 / 定位 / 快照;第 3、4 条)
- `outline-model.spec.ts`:大纲行模型、跟随光标、键盘(第 4 条)
- `outline-view.spec.tsx`:大纲视图(读屏语义、空状态、跟随、单击 / 键盘跳转、过滤、菜单、聚焦命令;第 4 条)
- `outline-focus-request.spec.tsx`:「聚焦到大纲视图」请求的兑现与作废、解析失败的空态(第 2、4 条)

## 符号类选择器的模糊匹配取最优对齐

- 大纲过滤、`@` 转到符号、`#` 工作区符号的打分与高亮走 `src/lib/fuzzy-symbol.ts`(VSCode `scoreFuzzy` 的移植,与 Quick Open 文件搜索同一套):
  在全部对齐里选最高分 —— 连续命中 / 词首优先(VSCode 大纲 `fuzzyScore`、`gotoSymbolQuickAccess` / `symbolsQuickAccess` 的 `scoreFuzzy2`)。
  此前贪心取每个字符最早出现处:`tti` 把 `## Troubleshooting` 排在 `## Settings` 前,`lat` 在 `## Installation` 里高亮第一个 l 加 `at`。
  `outline-model.spec.ts`、`markdown-workspace-symbols/workspace-symbols.spec.tsx`

- 超大叶子块(第 169 轮):连续非空行总长达到 300 万字符的文档(超大表格 / 无空行长文)大纲为空,同编辑器源码模式不挂解析的口径(见 `code-editor-language`)。

- `goto-symbol-stale-doc.spec.tsx`(边界审计第 197 轮):符号列表过时(取符号之后文档变短)→ 确认时夹到此刻文档的末行,不静默原地不动。
- `outline-follow-stale-ordinal.spec.tsx`(边界审计第 220 轮):跟随光标在重解析后不用上一版大纲的当前节序号 —— 光标之前多出标题时
  序号整体后移,此前按旧序号展开了新大纲里另一节的上级(手动折叠的节被打开);当前节序号连同算它的那一版大纲记下,不是这一版的不跟随。
- `outline-current-section-no-flicker-on-reparse.spec.tsx`(边界审计第 221 轮):在当前节内编辑重解析时,当前节高亮不先去掉再加回
  (e7e19a0a0 让大纲一换就把当前节当 -1,每次打字重解析加粗闪一下);改为只让「跟随光标」等这一版的序号,高亮照用上一版的。
- `outline-current-section-stale-ordinal-highlight.spec.tsx`(边界审计第 222 轮):大纲刚换、序号 effect 还没重算的那次渲染里按新大纲现算当前节
  (只读光标 / 视图状态)—— 不高亮上一版序号对应的另一节(a0d69fae6),也不空一帧(e7e19a0a0);跟随同用这个值。
- `outline-incremental-reparse-doc-start.spec.ts`(边界审计第 261 轮):改动止于某个块所在行的行首缩进里(删掉文首 `    # A` 的缩进 → 代码块变标题)
  → 增量重解析到该块结尾,大纲与转到符号与整篇解析一致(VSCode 每次按全文重算)。

- 源码模式的折叠区域照 VSCode markdown 折叠提供程序:多行段落、缩进代码块不是折叠区域(lang-markdown 给所有块都加折叠),⌥⌘[ 在节里的段落上折起包住它的标题节,全部折叠不把每个段落折起来。(边界审计第 337 轮,`markdown-source-fold-regions.spec.ts`)

- 多行链接引用定义(`[a]:` 换行写网址 / 标题)也不是折叠区域(VSCode markdown-it 不为它产生 token)。(边界审计第 338 轮,`markdown-source-fold-link-reference.spec.ts`)

- `$$` 公式块不是折叠区域(VSCode isFoldableToken 不含 math_block)。(边界审计第 339 轮,`markdown-source-fold-math-block.spec.ts`)
