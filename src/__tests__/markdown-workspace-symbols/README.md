# 转到工作区中的符号(⌘P `#`:Markdown 标题)

行为契约:**⌘P 里键入 `#`(或命令「转到工作区中的符号…」),列表换成工作区所有 Markdown 文件的标题(`## 标题` + 所在文件相对路径);
`#` 后键入文字模糊过滤;Enter / 单击打开该文件并跳到标题所在行。** 首次进入要读取并解析 Markdown,期间显示「扫描中…」。

## VSCode 参照

- `src/vs/workbench/contrib/search/browser/symbolsQuickAccess.ts`(`SymbolsQuickAccessProvider`):前缀 `#`;无结果「No matching
  workspace symbols」;行:label = 符号名、description = 容器名 • 相对路径(Markdown 无容器名 → 只有相对路径);查询按符号名模糊打分
  (先整条查询,打不上再拆成「符号 + 容器」两段),按分数、再按名称排序;空查询列出全部;打开 = 资源 + 范围起点
  (`Range.collapseToStart`),⌥ / ⌘(常驻打开时)在侧边打开。
- 命令 `workbench.action.showAllSymbols`「Go to Symbol in Workspace...」:mac ⌘T、Windows / Linux Ctrl+T,打开 Quick Open 预填 `#`。
- `vscode-markdown-languageservice` `src/languageFeatures/workspaceSymbols.ts`(`MdWorkspaceSymbolProvider`):工作区所有 Markdown 的文档
  符号(标题,名称 `## 标题`)展平;`fuzzyContains` 过滤;`MdWorkspaceInfoCache` 缓存,文档变化时失效。

## 行为

1. **进入**:Quick Open 查询以 `#` 开头 → 工作区符号模式;命令「转到工作区中的符号…」(命令面板,类别「查看」)打开 Quick Open 并预填 `#`。
   **没有默认快捷键**:VSCode 的 ⌘T / Ctrl+T 在 Continuo 是新建终端(已登记的刻意差异),可在快捷键设置里自行绑定。
2. **列表**:工作区所有 Markdown(与 Quick Open 同一扫描)的标题;每行 = `## 标题`(命中字符高亮)+ 右侧文件相对工作区的路径;空查询按名称
   排序列出全部;键入后按模糊分数排序(同分保持名称顺序)。带空格时(VSCode `doGetSymbolPicks`):整段能匹配名称就按整段;否则第一段
   匹配名称、其余每一段都要匹配文件的相对路径,分数相加 —— `#重复 alpha` 只列 `projects/alpha.md` 里的「重复」。
3. **扫描**:首次进入时读取并解析所有 Markdown(有界并发,见 markdown-workspace-index),期间显示「扫描中…」;之后复用缓存(文件变化
   时作废);Quick Open 后台重扫出新的文件列表时先沿用上一份结果、算好再换。
4. **打开**:Enter / 单击 → 常驻打开该文件、跳到标题所在行(居中,焦点进编辑器);⌥Enter / ⌘Enter 在侧边打开(同文件模式)。
5. **无结果**:「没有匹配的工作区符号」(没有 Markdown / 没有标题 / 都不匹配 / 没打开文件夹)。
6. **代码文件**:不提供符号(本项目没有代码语言服务,已登记)。

## 规范

- `workspace-symbols.spec.tsx`
- `workspace-symbol-selection-follows-rescan.spec.tsx`(边界审计第 219 轮):`#` 模式下选择器开着时文件列表重扫、新符号插入 →
  已用 ↓ 选中的符号保持(同文件模式 useFollowSelectedItem;此前按下标,高亮移到别的符号,Enter 打开别的文件)。
- `workspace-symbol-follow-after-moved-to-first.spec.tsx`(边界审计第 220 轮):选中项被跟随挪到第一项后仍算「选过的」,再次重排照样跟
  (共享 useFollowSelectedItem 此前只看下标 > 0,挪到第一项后不再跟;文件模式 / 命令面板 / 打开最近同一个 hook)。
