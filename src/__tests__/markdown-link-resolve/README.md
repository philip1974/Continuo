# Markdown 链接解析(`resolveLink`)

行为契约:**给一个 markdown 内 link 的 href + 当前文件绝对路径,
判定它该走哪条路径**:打开同 workspace 下另一文件、还是用系统默认
app 打开外链、还是不可解析(返回 null)。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/link-resolve.ts` | 纯函数 `resolveLink(href, currentFilePath)` |
| `src/panels/Editor/MilkdownEditor.tsx` | Cmd/Ctrl+click on `<a>` 时调用方 |
| `src/panels/Editor/EditorPanel.tsx` | 把 resolved target 路由到 followMarkdownFileLink / coApi.shell.openExternal |
| `src/panels/Editor/markdown-link-follow.ts` | 文件链接打开哪个目标(`openLinkedPath`:文件夹 / 补 `.md`)+ 片段定位 |

## 关键行为

### external — 已知 protocol(http/https/mailto/file)

走 system default app(浏览器 / 邮件客户端 / Finder),走 `coApi.shell.openExternal`。

### file — 相对 / 绝对路径

`/` 开头(`/notes/a.md`)**相对工作区文件夹**(VSCode `resolveInternalDocumentLink`):基准 = 包含当前文档的工作区文件夹里最长的
(`workspaceFolderForDocument`;Continuo 一个窗口一个文件夹),文档不在工作区内 → 第一个工作区文件夹,**没打开文件夹 → 不打开**
(VSCode 同:不算链接)。Windows 盘符 `C:\x.md` / UNC 仍是绝对路径。相对(`./x.md` / `../sib/y.md` / `x.md`)以
`currentFilePath` 所在目录为基底拼接。`#section` 后部作为片段(fragment)带上,打开后定位到对应标题 / 行
(见 `markdown-anchor-links`)。纯锚点 `#section` = 当前文档 + 片段。路径部分按 URL 规则做 percent-decode(`my%20notes.md` → `my notes.md`、
`%E4%B8%AD%E6%96%87.md` → `中文.md`);非法的 percent 序列保留原样。`../` `./` 标准 normalize。
**`?查询串` 不属于路径**(VSCode `resolveInternalDocumentLink` 用 `URI.parse` 解析,丢弃 query):`./third.md?plain=1` → `third.md`;
在 percent-decode 之前切,编码的 `%3F` 是文件名的一部分(`what%3F.md` → `what?.md`);`#` 之后的 `?` 属于片段(`a.md#sec?x`)。
尖括号地址 `<./a?b.md>` 由解析器剥掉尖括号后同样按此处理(VSCode 同)。外链(有 scheme)原样。图片 `![q](./q.png?v=1)` 走同一解析
(`resolveMarkdownImageSource`),按 `q.png` 读。e2e:`tests/e2e/markdown-link-targets.spec.ts`(第 296 轮)。
切掉查询串后路径为空:有片段(`?q#标题`)→ 同纯锚点,当前文档 + 片段(VSCode `resolveInternalDocumentLink` 路径为空即当前文档;
预览里同样把标题滚到顶部,e2e 见 `tests/e2e/markdown-anchor-links.spec.ts`,第 297 轮,此前什么都不做);只有查询串(`?q`)/ 片段为空
→ 不是链接(VSCode 解析为当前文档、无片段,点击同样无效果)。

### 打开哪个目标(点击后看磁盘,三种模式同)

照 VSCode `#resolveInternalLinkTarget` + `openDocumentLink`(`openLinkedPath`):

- 目标存在且是文件 → 打开它(无扩展名的同名文件存在时打开它本身)。
- 目标是**文件夹** → 在资源管理器中显示(侧栏隐藏时先显示,逐级展开父目录并选中;VSCode `revealInExplorer`),不报「不是文件」。「不是文件」但不是目录(FIFO / socket / 设备;按 `fs:stat` 的 `isDirectory`)→ 照常提示打开失败，不在资源管理器中显示(VSCode 只在 stat 为 Directory 时 reveal)。
  文件夹在工作区外 / 就是工作区根 → 无操作(同「在资源管理器视图中显示」)。
- 目标不存在 → 试补 `.md`(`tryAppendMarkdownFileExtension`):扩展名为空或不是常见被链接的图片(jpg / jpeg / png / gif / webp / bmp / tiff)
  就补(`note-001` → `note-001.md`、`v1.2` → `v1.2.md`);本身是 Markdown 扩展名(md / markdown / mkd / mdown …)不补。
  补后打开成功 → 片段(`note-001#标题`)在补后的文件里定位;补后也不存在 → 按**原路径**报「打开失败」。
- 其它失败(无权限等)→ 照常提示,不试 `.md`。

### null — 不可解析 / 不安全

- 空片段 `#`,或纯锚点但 `currentFilePath = null`
- 未知 / 不安全 scheme(如 `javascript:`、`tel:`、自定义 `myapp://`)
- 相对路径但 `currentFilePath = null`(无 base,放弃)
- `/` 开头但没有工作区文件夹
- 空 href
- 解析结果是 UNC 路径(`\\server\share\...`)但当前文档不在**同一 server+share** 下(含本地文档、
  无当前文档、残缺 UNC、设备命名空间 `\\?\` / `\\.\`)。安全:Windows 打开 UNC 会向该主机发起
  SMB/WebDAV 并自动 NTLM 认证,markdown 来源不受信,直接书写的跨主机 UNC 链接会泄露凭据哈希。
  UNC 工作区内(同 server+share)的相对/绝对链接照常打开。

### 大小写与磁盘上不同(`link-case-on-disk.spec.ts`)

macOS 默认文件系统大小写不敏感:`[K](projects/ALPHA.md)`、`[K](Notes/NOTE-001)`(补 `.md` 后)与磁盘上的 `projects/alpha.md` /
`notes/note-001.md` 是同一个文件。照 VSCode uriIdentityService(磁盘文件系统只有 Linux 区分大小写):

- 已开着该文件 → 切到那个标签(不新开、不重读覆盖其中未保存的修改),片段在它里面定位;
- 没开过 → 新标签用**磁盘上的拼写**(标签名、资源管理器选中项、之后的保存与外部同步都按它)。
- 收口在打开文件的公共入口 `openFileByPath`(链接、Quick Open、资源管理器 / 拖放、终端文件链接、搜索结果、转到定义、命令行 /
  最近文件、调试停止位置都经它):main `fs:read-file` 在打开拼写与磁盘上的只差大小写 / Unicode 规范化形式时带 `pathOnDisk`
  (`electron/main/ipc/fs/path-on-disk.ts`:`realpath.native` 相同即已是磁盘拼写;否则逐级 readdir 取每段磁盘上的名字,
  **符号链接段保留链接名本身**,不解开;原样存在的段不改 —— 区分大小写的卷上两个只差大小写的文件各是各的)。
- 位图(图片 tab)读盘只 `fs:stat`:它同样带 `pathOnDisk`,`readEditorFile` 原样交给打开入口 —— 按 `PIC.PNG` 打开磁盘上的
  `pic.png` 同文本文件一样切到已开的标签 / 以磁盘拼写建标签(此前开成两个图片 tab)。
- 只在 macOS 做:Linux 区分大小写;Windows 的路径比较本就忽略大小写(`pathEquals`),不改其拼写。
- **工作区根的写法保留**:路径前几段与本窗口的工作区根忽略大小写 + NFC 相同且确是同一目录(dev + ino)→ 根这段照根的写法,只改写
  根以下的段。资源管理器 / 监视 / 搜索 / 工作区索引给的路径都以根的写法开头,标签与它们按字面比较;用户以 `~/Projects/app` 打开、
  磁盘上是 `projects/App` 时若把根也换成磁盘拼写,资源管理器改名后标签对不上、变成「已删除」(脏内容保存会在旧路径重建文件)。
  VSCode 按 uriIdentityService 忽略大小写比较,同一资源的写法以第一次见到的为准(工作区根先见),效果相同。
- **已开标签的拼写与磁盘上的不同**(外部只改了大小写 `a.txt` → `A.txt`,再双击资源管理器里的 `A.txt`):读盘后按忽略大小写 + NFC
  找已开标签,主进程 `fs:stat` 的 dev + ino 确认是同一文件 → 复用该标签(不新开),路径改成磁盘上的拼写(之后资源管理器改名 /
  删除按它匹配),未保存的修改保留;区分大小写的卷上两个只差大小写的文件 dev + ino 不同,各开各的。dev + ino 相同还须确认
  已开标签的拼写已不在磁盘上(与磁盘拼写不同的每一段,对其父目录列目录看是否原样列出;读不了 → 不合并):区分大小写的卷上
  `a.txt` 与 `A.txt` 互为硬链接时两种拼写同时存在,是两个资源(VSCode 在区分大小写的文件系统上按路径区分资源),各开各的;
  没有 stat / listDir 依赖 → 不合并。刻意差异:VSCode 复用标签但
  保留第一次打开时的写法(标签名仍是 `a.txt`,canonical URI);Continuo 的改名 / 删除 / 监视按路径字面匹配,保留旧写法会在下一次
  资源管理器改名时对不上,故改成磁盘上的拼写。

## 点击链接不把应用窗口带走

Milkdown 视图里的 `<a>`(Markdown 链接、mermaid 图的 `click` 链接)被点击时,**永远不走浏览器默认导航**(否则整个应用窗口被导航到那个 URL):

- Edit 模式:普通点击只定位光标;Cmd/Ctrl+click 才交给 `resolveLink` 打开。链接气泡里显示的地址普通点击即打开。
- Preview 模式(只读):普通点击即打开(只读视图里点链接就是要跳转);Cmd/Ctrl+click 同样打开。
- mermaid 图里的链接是 SVG `<a xlink:href>`,与 HTML `<a href>` 同样处理。
- 中键点链接(Chromium 只发 `auxclick`,默认行为是「后台标签打开」→ 走主进程 windowOpenHandler)与左键同语义:吞掉默认行为,按上面的模式规则交给 `resolveLink`;右键等其它键不当作打开(安全 L1)。
- 主进程另有兜底:`installNavigationGuard` 拦下离开本应用 renderer 入口的主框架导航(见 `popout-contracts`)。

## 链接气泡「复制链接」

Edit 模式链接气泡(Crepe LinkTooltip)的复制图标:点击即把链接地址写入系统剪贴板,写入失败给可见提示(toast)。
打包版(PROD)启动时 `sandboxSweep` 会把 `navigator.clipboard` 置为 undefined,而上游复制处理只在它存在时复制;
因此 `MilkdownEditor` 在外层捕获阶段截下该图标的 `pointerdown`(上游处理器挂在 pointerdown 上),改走
`getCachedClipboard()`,与应用其它复制入口一致。复制的是气泡显示的地址文字(= 链接 mark 的原地址),不是
`<a href>`:上游 `sanitizeLinkHref` 会把白名单外 scheme 的 href 置空(见 `editor-markdown-link-href`)。

- 打开时问主进程「是否同一文件」的期间切换了工作区 → 不在新工作区建出旧根文件的标签(边界审计第 118 轮;读盘后的同一判断在这第二个等待点之后补一次)。
