# 查找文件引用(反向链接)

行为契约:**对一篇 Markdown(或一张图片)执行「查找文件引用」(资源管理器 / 编辑器 tab 右键、命令面板),列出工作区里所有链接到它的
位置(行内链接、图片、引用定义,含带 `#锚点` 的);选中一条跳到那篇笔记的那一行那一列。** 没有引用 → 提示;没打开文件夹 → 提示。

## VSCode 参照

- `extensions/markdown-language-features/src/languageFeatures/fileReferences.ts`:命令 `markdown.findAllFileReferences`(「Find File
  References」),参数 = 资源(缺省 = 活动编辑器的文档);`withProgress`(窗口进度「Finding file references」)后
  `editor.action.showReferences`,临时把 `references.preferredLocation` 设为 `view` → 结果在「引用」视图。
- `package.json` 菜单:`explorer/context`(group `4_search`)、`editor/title/context`、`commandPalette`,`when` 都是
  `resourceLangId` / `editorLangId` 为 markdown(及 prompt / instructions 等)。
- `vscode-markdown-languageservice` `src/languageFeatures/references.ts`:`getReferencesToFileInWorkspace` → `#findLinksToFile`:工作区所有
  链接里 `href.kind === Internal` 且 `looksLikePathToResource`(路径相同,或路径 + Markdown 扩展名相同)的;**排除**以 `#` 开头且就在该
  文件里的(隐式自引用);位置 = 链接的路径部分。链接来自 `MdLinkComputer`(行内链接 / 图片 / 引用定义 / 自动链接 / HTML `src`/`href`;
  代码里的不算),解析同点击跳转(相对文档、`/` = 工作区文件夹、percent 解码)。底层对任意资源都可用,菜单只对 Markdown 显示。

## 行为

1. **入口**:资源管理器里右键单个 Markdown / 图片文件 →「查找文件引用」(紧随「在侧边打开 / 在 Finder 中显示」组的单独一组,VSCode 4_search;多选、文件夹不显示);编辑器 tab
   右键(Markdown / 图片 tab;无标题文件不显示);命令面板「Markdown: 查找文件引用」只在活动编辑器是 Markdown / 图片时列出,作用于它。
2. **范围**:工作区里所有 Markdown(与 Quick Open 同一扫描,索引缓存见 markdown-workspace-index;已打开的标签用编辑器里的内容)。
3. **算作引用**:`[文字](目标)`、`![alt](目标)`、`[id]: 目标`,目标按链接规则解析后指向该文件:相对(`./`、`../`)、`/` 开头 = 工作区
   文件夹、percent 编码(`with%20space/my%20note.md`)、尖括号(`<with space/my note.md>`;尖括号里有转义 `\<` `\>` 的 —— 路径补全给含 `<` `>` 的文件名插入的写法 —— lezer 认不出，按段落 / 标题 / 表格单元格文字兜底，段落开头连着的几条定义都算，同源码模式 ⌘ 单击)、带 `#锚点`、省略扩展名(`notes/note-001` →
   `note-001.md`)。不算:代码块 / 行内代码里的、外链、`#锚点` 写在该文件自己里的、指向别的文件的。
4. **结果**:打开引用列表(与「转到定义」多结果同一个列表:每行 = 链接所在行的预览 + `文件:行` + 目录;输入框提示「「名称」的引用」,
   可过滤);扫描期间列表显示「正在查找文件引用…」;↑↓ / Enter / 单击跳到链接处(行、列;记导航来处,⌃- 退回);Esc 关闭。扫描期间关掉列表
   → 放弃这次结果。即使只有一条也列出(VSCode 引用视图同)。
5. **没有引用**:关闭列表,提示「未找到「名称」的引用」;没打开文件夹 → 提示先打开文件夹。

## 刻意差异

- 结果显示在引用选择器里,不是 VSCode 的「引用」侧栏视图(本项目没有该视图)。
- 图片(`png` / `jpg` / `gif` / `svg` …)也提供该命令(VSCode 菜单只对 Markdown;底层同样支持)。
- HTML `<img src>` / `<a href>` 与自动链接 `<…>` 不算(只认 Markdown 链接语法)。
- 省略扩展名只认补 `.md`(与点击跳转的回退同一规则);VSCode 认所有 Markdown 扩展名。

## 规范

- `file-references.spec.ts`
- `linux-unicode-distinct-targets.spec.ts`(边界审计第 263 轮):Linux 上只差规范化的两个文件,查一个的引用不列出指向另一个的链接。

- 引用列表的预览行截断时不切开代理对。(边界审计第 384 轮,`link-preview-surrogate`)
