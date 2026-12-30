# Markdown 锚点链接(`#标题` / `other.md#section` / `#L10`)

对齐 VSCode markdown-language-features(vscode-markdown-languageservice 的 `githubSlugifier`、文档链接解析与
`getSelectionFromLocationFragment`)。此前 `[Section 50](#section-50)` 点了不动,`./sub/other.md#section-b` 只打开文件停在开头。

## 行为

1. **哪些点击会跳转**:编辑模式 Cmd/Ctrl+click(及 Cmd/Ctrl+Enter)、预览模式直接点(见 `markdown-link-resolve`);源码模式
   (CodeMirror)Cmd/Ctrl+click 链接 —— `[文字](地址)`、`![alt](地址)`、`<地址>`;引用式链接等无地址的不处理。链接文字是裸链接(`[https://a.com](./b.md)`)时打开的是地址，查找文件引用也只收地址(此前打开 / 收录的是文字里的网址)。没有地址、标签也没有引用定义的 `[https://a.com]` / `![https://a.com]` 点文字里的裸链接照常打开(remark-gfm 当作 `[` + 裸链接 + `]`);标签有定义时是引用式链接，不打开文字里的网址(定义可在长文档末尾：点击时解析到文档末尾再找;标签按 micromark 折叠大小写,`ẞ` ≡ `ss`)。地址去掉尖括号与反斜杠转义
   (`./a\(b.md` → `./a(b.md`、`<./a\<b\>.md>` → `./a<b>.md`,与编辑 / 预览模式同一目标;lezer 认不出带转义尖括号的链接时按所在行的
   `[…](<…>)` 文字兜底,代码里的不算;`[` 前有奇数个反斜杠的是转义的方括号,不算链接;引用定义 `[r]: 地址` 的地址同样去转义、解字符引用,CommonMark 4.7;尖括号里有转义 `\<` `\>` 时 lezer 认不出定义,按文字兜底 —— 只认段落开头连着的几条定义(段落续行不是定义，引用块 / 列表里的照样认;点在行尾 `>` 之后也算)、目标后只跟标题)。源码模式命中链接时
   不再把这次 Cmd/Ctrl+click 当成「添加光标」。源码模式的修饰键按平台区分(VSCode clickLinkGesture,与终端链接共用
   `src/lib/link-activation.ts`):mac 只认 ⌘(Ctrl+单击是右键,不打开链接),其它平台只认 Ctrl。
2. **片段解析**(`resolveLink`):`#片段` = 当前文档 + 片段;`path#片段` = 该文件 + 片段;空片段 `#` 同无片段。
   `?查询串#片段`(切掉查询串后路径为空)同 `#片段`(VSCode `resolveInternalDocumentLink` 同;第 297 轮,此前什么都不做)。
3. **定位**:打开(同一文档不重新打开;跨文件打开失败照常提示)后按标签内容找片段:
   - **Markdown 文件先找标题**:按文档顺序给全部标题(ATX / setext,含引用 / 列表项里的;代码块、文首 YAML frontmatter 里的
     不算)算 slug,与片段(URL 解码后)**不区分大小写**比较;引用 / 列表里的 setext 标题文字不含各行的容器前缀(第 314 轮:
     此前 `> > y` / `> > ===` 带上下划线行的 `> >`,slug 为 `y-`,源码模式 `#y` 跳不到);
     尖括号写法 `[b](<#Hello World>)`(片段含空白)按标题文字找 —— 先 slugify 再比(VSCode `lookByLink` 对尖括号写法用
     `lookupByHeading`);普通写法 `#Hello%20World` 仍只按片段比。
   - **再认行号**:`#L10`、`#L10,5`(第 5 列)、`#10`、`#L10-L20`(取起点)。非 Markdown 文件只认行号。行号超出文档夹到末行(VSCode 由编辑器校正选区;此前光标原地不动)。
   - 源码模式:光标移到目标行(行首或指定列)并居中;编辑 / 预览模式:经 `markdown-reveal-registry` 按源码行定位(视图未就绪时
     就绪后兑现)。
   - **预览模式的同文档 `#片段`**:目标块(标题)顶边滚到滚动容器顶边,目标已在视口内也滚(VSCode 预览 `preview-src/index.ts`
     点击处理对 `#` 开头的链接直接 return,交给浏览器默认片段导航;第 296 轮:此前沿用「视口外才居中」,标题停在视口中部)。
     经 `MarkdownRevealTarget.fragmentNavigation`(`followMarkdownLink` 同文档分支 → `openFileInEditor` → 只读 Milkdown 视图)。
     源码 / 编辑模式、跨文件锚点、搜索结果等其它定位照旧居中。
   - **找不到**:只打开文件(同文档则什么都不做),不报错(VSCode 同)。
4. **slug 规则**(GitHub / VSCode `githubSlugifier`):标题的渲染文字(去掉强调、删除线、链接地址、图片、行内 HTML 等标记,
   行内代码留内容,行内公式 `$…$` 不计 —— 同渲染 id 与 VSCode tokenToPlainText;标题大纲文字仍含公式原文,转义 / 实体还原)→ 去首尾空白 → 小写 → 删去字母 / 组合符 / 十进制数字 / `_` / 空格 / `-` 以外的字符
   (标点、符号、emoji)→ 空格换 `-`。中文等 Unicode 字母保留。重复标题第 2 个起加 `-1`、`-2`…(加后缀后仍重名继续递增,同
   github-slugger)。例:`Hello, World! 🎉` → `hello-world-`,`安装 指南` → `安装-指南`,第二个 `FAQ` → `faq-1`。
5. **渲染 id 一致**:编辑 / 预览里标题元素的 `id` 用同一个 slug 函数、同一套重复后缀(替换 Milkdown 默认的「小写 + 空格转 `-`、
   重复加 `-#2`」,自带的同步插件摘除);编辑改名 / 增删标题后,停手 ~250ms 随之重算一次(id 事务不进撤销历史,组字中顺延)。
   只在改动范围触及标题时重算:正文里打字不遍历全文、不派发额外事务(大文档低配机每键开销)。id 只用于渲染出的 DOM,
   `#片段` 跳转按源码行定位,不受这段滞后影响。
   比较的是渲染出的 DOM id:挂载时 toDOM 已按 slug 渲染,只改重复标题(-1 / -2)的节点属性,不整篇改一遍重绘(长文档 Markdown
   编辑模式首次挂载省约 45ms,第八十五轮审计)。
6. **后退 / 前进**:跳转前记下当前位置(源码:光标;编辑:光标所在源码行;预览:顶部可见源码行),目标相距 ≥ 10 行(或换了文件)
   即新记一条,⌃- 回到跳转前的位置;编辑 / 预览模式的记录按源码行,后退时经 `markdown-reveal-registry` 定位回去。
   锚点跳转是带位置打开(VSCode `TextEditorSelectionSource.NAVIGATION`):同文档相距 < 10 行(不同行)同样新记一条,三种模式
   一致(第 290 轮:此前编辑 / 预览模式不带来源,目标替换掉跳转前那条,⌃- 停在目标行;源码模式正常)。目标位置统一由
   `openFileInEditor` 记(来处已在打开前记下,传 `originRecorded`)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/markdown-heading-slug.ts` | `githubSlug` / `createSlugBuilder`(渲染与解析共用) |
| `src/panels/Editor/markdown-fragment.ts` | 源码标题收集(lezer)与 `#片段` → 行 |
| `src/panels/Editor/markdown-heading-id.ts` | Milkdown 标题 id 换成 GitHub slug |
| `src/panels/Editor/markdown-link-follow.ts` | 打开 + 定位 + 导航记录 |
| `src/panels/Editor/codemirror-markdown-links.ts` | 源码模式 Cmd/Ctrl+click 链接 |
| `src/panels/Editor/link-resolve.ts` | href → 文件 + 片段 |
| `src/panels/Editor/navigation-history.ts` | `recordNavigationOrigin`;Markdown 记录按源码行定位回去 |

## 规范

- `slug-and-fragment.spec.ts`:slug 规则、重复后缀、源码标题收集、片段解析、源码模式链接地址提取
- `source-link-modifier.spec.ts`:源码模式链接激活修饰键(mac ⌘ / 其它 Ctrl)
- `html-entities.spec.ts`:标题文字 / slug 与链接目标里的 HTML 字符引用按完整 HTML5 实体表解码(`# Caf&eacute;` → Café / `café`,`[x](a&amp;b.md)` → `a&b.md`;转义过的 `\&` 不当实体),同 Milkdown / VSCode markdown-it
- `heading-ids.spec.ts`:真实 Crepe 渲染出的标题 id = 源码解析出的 slug(中文 / 重复 / emoji / 标点 / 行内标记),改名后重算;
  自带同步插件已摘除、正文打字不重算、标题里打字停手后只派发一次且不进撤销历史
- `follow-anchor-link.spec.ts`:同文档 / 跨文件 / 中文 / 重复 / 行号 / 找不到;源码与编辑 / 预览模式定位;后退回原位;
  编辑 / 预览相距 < 10 行也新记、跨文件只记来处与目标两条;同文档锚点带 `fragmentNavigation`、跨文件不带
- `search-open-markdown/markdown-reveal.spec.tsx`:只读预览 + `fragmentNavigation` → 标题顶贴滚动容器顶;非锚点 / 编辑模式在视口内不滚
- e2e `tests/e2e/markdown-anchor-links.spec.ts`:三种模式同文档锚点、跨文件锚点、中文 / 重复标题、后退回原位;
  编辑模式相距 < 10 行的锚点 → ⌃- 回到原行;预览同文档锚点(远处 / 视口内)标题贴滚动容器顶
- `follow-anchor-superseded.spec.ts`(边界审计第 206 轮):带 `#片段` 的跨文件链接,目标读盘在途时用户又点了别的链接 / 切了 tab →
  先点的文件只在后台加入标签,不再定位、不把用户拉回去(与不带片段的链接一致)。

- 源码模式 ⌘ 单击 GFM 裸 `www.` 链接 / 裸邮箱:此前原样返回文字,被当工作区相对路径打开同名本地文件。同 remark-gfm(编辑 / 预览模式)补 `http://` / `mailto:`,只用于裸链接,不碰显式地址。(边界审计第 372 轮,`source-mode-bare-www-email-link`)

- 源码模式真实解析器(CodeEditor 挂的 CommonMark 基底 + SOURCE_MODE_MARKDOWN_EXTENSIONS)此前没有 GFM 裸链接:语法树里无裸 URL 节点,⌘ 单击 `https://…` / `www.…` / 裸邮箱什么都不打开(既有规范用 GFM 基底建状态而假绿)。源码模式扩展加入 GFM Autolink 行内解析;裸链接结尾引号不收进地址(remark-gfm 同)。(边界审计第 373 轮,`source-mode-bare-link-real-parser`、`source-mode-bare-url-real-parser`)

- 裸链接改为点击时只按所在行用 GFM 解析器(markdownSourceParser)找(行长 ≤ 4000;代码 / HTML 里、单独解析成引用定义的不算),不再整篇解析(性能,见 markdown-large-file)。(边界审计第 374 轮)

- 单行解析补上下文:去掉行首缩进 / 引用标记、前面垫一行段落文字 —— 段落续行单独看会成缩进代码(`hello\n    https://…`、列表项内段落、引用里缩进)或引用定义(`para\n[y]: www.a.com`),此前点不开。(边界审计第 375 轮,`source-mode-bare-url-line-context`)

- 只剥引用标记、不剥缩进:缩进 ≥ 4 的续行以 `<div>` / ``` ``` ``` / `~~~` / `<!--` 开头时,剥掉缩进后垫行 `x` 之后成了能打断段落的块,网址点不开(d4cf95e60 漏)。(边界审计第 376 轮,`source-mode-bare-url-indented-block-start`)
