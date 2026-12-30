# Markdown 链接路径 / 标题补全(源码模式)

行为契约:**在 Markdown 源码模式里写链接目标时(`[文字](…`、`![alt](…`、`[id]: …`),键入 `/` `.` `#` 或按 ⌃Space 弹出补全:
当前目录(或已键入的目录)下的文件与文件夹、本文档的标题、另一篇文档的标题;接受后插入相对当前文档的路径(按 Markdown 链接转义),
选中文件夹继续补全下一级。** 设置 `markdown.suggest.paths.enabled`(编辑器 › Markdown,默认开)关掉则不弹。编辑 / 预览模式不做。

## VSCode 参照

- `microsoft/vscode-markdown-languageservice` `src/languageFeatures/pathCompletions.ts`(`MdPathCompletionProvider`):
  - 上下文:`#linkStartPattern`(`[...](` 后,含 `<` 尖括号路径)、`#definitionPattern`(`[id]: `,不含脚注 `[^x]:`)、
    引用式链接 `[...][`、HTML 属性(`<img src="`);`#refLooksLikeUrl`(`http:` 一类)不给。
  - 内容:空目标 → 本文档标题 + 本目录路径;`#…` → 本文档标题;`##…` → 工作区所有 Markdown 的标题(`includeWorkspaceHeaderCompletions`,
    插入 `相对路径#slug`);`路径#…` → 该文档的标题(`openLinkToMarkdownFile`:省略的扩展名补上);其余 → 最后一个 `/` 之前的目录里的
    文件 / 文件夹(`/` 开头 = 工作区文件夹,`#resolveReference`);图片链接只给路径。文件夹项 `名称/` + `editor.action.triggerSuggest`。
  - 插入(`#getPathInsertText`):`%` → `%25`;尖括号路径只转义 `<` `>`(`escapeForAngleBracketLink`);否则括号不配对加反斜杠、空格 → `%20`。
  - 标题项:label `#slug`,detail「Link to '## 标题'」。
- `extensions/markdown-language-features/package.json`:`markdown.suggest.paths.enabled` 默认 `true`;
  `markdown.suggest.paths.includeWorkspaceHeaderCompletions` 默认 `onDoubleHash`(`never` / `onDoubleHash` / `onSingleOrDoubleHash`)。
- `microsoft/vscode-markdown-languageserver` `src/server.ts`:补全 `triggerCharacters: ['.', '/', '#']`;`markdown-language-features` 给
  `[markdown]` 设 `editor.quickSuggestions` 全关 → 只在触发字符 / ⌃Space 时弹出。
- Markdown 没有 HTML 标签补全:`extensions/emmet/package.json` `emmet.excludeLanguages` 默认 `["markdown"]`,HTML 语言服务不服务 Markdown。
- `src/vs/editor/contrib/suggest/browser/suggestModel.ts`:组字中不过滤,`onDidCompositionEnd` → `_onCompositionEnd` 在当前会话上重新过滤
  (没有会话则按快速建议规则触发)。

## 行为

1. **上下文**:光标在 `[t](` / `![t](` / `[t](<` / `[id]: ` 的目标里才给;正文、行内代码以外的普通文字、`[^1]: `、`http:` / `mailto:`
   开头的目标不给。光标后的同一目标文字(`[t](a|bc)` 的 `bc`)保留不动(插入模式)。
2. **触发**:键入 `/`、`.`、`#` 或 ⌃Space(显式)时弹出;直接键入字母不弹(VSCode Markdown 关了自动建议);列表开着时继续键入照常过滤。
   列表开着时用输入法组字:组字结束后列表若没了而光标仍在链接目标里 → 重新弹出(按组字结果过滤);组字前没开 / 已离开链接目标 → 不弹。
   Markdown 源码视图不装 CodeMirror 的 HTML 标签补全:`[x](<` ⌃Space 只有路径与标题。
3. **空目标**(`[t](` + ⌃Space):本文档的标题(`#slug`,说明 `## 标题`)+ 本文档所在目录的文件夹(`名称/`)与文件。
4. **目录**:`[t](notes/` → `notes` 下一级的文件 / 文件夹;`../` 上一级;`/` 开头 = 工作区文件夹。工作区内的目录由 Quick Open
  同一扫描推出(工作区扫描排除表 + `search.useIgnoreFiles`);工作区外的目录(工作区外的文档、`../` 出了工作区、没打开文件夹)直接读该目录
  (VSCode readDirectory;`fs:list-dir`,同一排除表),读不了 → 不给。
5. **选中文件夹**:插入 `名称/` 并立即继续补全下一级;选中文件:插入文件名。
6. **转义**:名称含空格 → `%20`;含 `%` → `%25`;括号不配对 → 反斜杠;尖括号路径 `<…` 里只转义 `<` `>`、空格原样。
7. **本文档标题**:`[t](#` → 本文档所有标题(slug 与渲染出的标题 id 同一规则,重复加 `-1`)。
8. **另一篇的标题**:`[t](other.md#` → `other.md` 的标题(替换 `#` 之后的部分);`[t](other#` 省略扩展名也认;路径按链接规则解析
  (相对当前文档、`/` = 工作区文件夹、percent 解码);不是 Markdown / 不存在 → 不给。
9. **工作区标题**(`##`):`[t](##` → 本文档标题(插入 `#slug`,排前)+ 其它所有 Markdown 的标题(插入 `相对路径#slug`,说明带路径)。
10. **图片链接**:`![a](` 只给路径,`#` 不给标题。
11. **设置**:`markdown.suggest.paths.enabled` 关 → 不弹;改设置即时生效。
12. **编辑 / 预览模式**:不提供(刻意差异:Milkdown 无补全框架)。

## 刻意差异

- 引用式链接 `[t][…]` 的定义名补全、HTML 属性(`<img src="`)路径补全不做。
- `includeWorkspaceHeaderCompletions` 不做设置,固定为 VSCode 默认 `onDoubleHash`。
- 工作区内的目录内容由工作区文件扫描推出:只含有文件的子文件夹出现(空文件夹不出现;VSCode 直接读目录)。
- 补全项不带图片 / 视频预览(VSCode documentation)。

## 规范

- `path-completion.spec.ts`

## 边界

- 磁盘上 NFD 名的文件夹(mac 上的韩文 / 带重音的名字):候选名与键入的路径是 NFC,目录内容按两侧 NFC 比较后推出 —— 选中这种文件夹后
  继续补全照常列出下一级(边界审计第 104 轮;此前是空列表)。

- 本文档有十几万个标题时 `##` 补全不栈溢出(边界审计第 163 轮):候选逐个加入,不把数组展开成实参。
- 本文档标题候选与索引同口径把关(第 164 轮):`#` / `##` 补全原先直接解析全文,不经长度上限与工作量估算(`*_` × 2 万的 80KB 文档键入 `#` 卡约 6 秒);现在超过 200 万字符、行内工作量超限或块级嵌套过深的文档不给本文档标题候选。
- `linux-nfd-name-insert.spec.ts`(边界审计第 263 轮):Linux 上补全插入磁盘原样的文件 / 文件夹名(不换成 NFC);只差规范化的两个名字
  各自成项。

- macOS 上链接里文件夹大小写与磁盘不同(`[t](Notes/` vs 磁盘 `notes/`):按忽略大小写推目录内容与匹配文件,候选取磁盘原样名(VSCode readDirectory 由文件系统找到同一目录;此前补全为空、`#` 标题补全为 null)。(边界审计第 375 轮,`case-insensitive-folder`)

- 链接写小写、磁盘大写(`[t](notes/` vs `Notes/`):目录之后的部分按段取自磁盘路径本身,不按字符数切(c4cf3d531 曾给出绝对路径首段 `w/` 这种错误候选)。(边界审计第 376 轮,`lowercase-link-uppercase-folder`)

- mac / Linux 上文件名里的 `\` 是普通字符:按段取名只在 Windows(运行时或 Windows 形态路径)把 `\` 当分隔符(04b70477a 曾一律切 `\`,`a\b.md` 被拆成文件夹 `a`)。(边界审计第 377 轮,`backslash-in-file-name`)
