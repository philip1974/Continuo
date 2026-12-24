# terminal-file-links — 终端输出里的文件路径可 ⌘ + 单击打开并定位

对齐 VSCode `TerminalLocalLinkDetector` + `TerminalLinkResolver`(本地文件链接)。

## 行为契约

1. **识别**(`parseTerminalFileLinks`,纯函数):相对 / 绝对路径(`src/a.ts`、`./x`、`../x`、`/abs/x`、`~/x`、Windows
   `C:\x`)与 VSCode `terminalLinkParsing` 的全部行列后缀(`lineAndColumnRegexClauses`):`:339`、`:339:12`、`:339.12`、
   `#339`、` 339`、`, 339`、`"foo",339`、`"foo", line 339`(Python traceback)、`: line 339`(bash `./run.sh: line 3:`)、
   ` on line 339`、`, col 12` / `, column 12` / `, character 12`、`lines 339-341`、`(339)` / `(339,12)` / `(339, 12)` /
   `(339:12)` 及 `[]` 形态;空格也认不间断空格。先找后缀再向前取路径,路径前的引号算进链接(不算进路径),多重引号只留与后缀
   首字符相同的那个;后缀后紧跟 `/`(端口号、git diff `1/`)不算;路径含左括号时括号之后的部分也作候选。无后缀的路径再补上
   与之不重叠的;无后缀路径不含 VSCode `ExcludedPathCharactersClause` 的 `? ! * &`(`Did you mean src/a.ts?` 只认
   `src/a.ts`);git diff 文件头 `--- a/x`、`+++ b/x`(前缀 `[abciow12]/`)与 `diff --git a/x b/x` 去掉两字符前缀
   (同 VSCode `detectPathsNoSuffix`)。裸文件名须带以字母开头的扩展名(`long.ts:300`),排除 `3.14` / `1999` 一类;`:行号` 后缀前的无扩展名文件名(`Makefile:12`、`Dockerfile:5`,以字母开头)也是候选(VSCode `detectLinksViaSuffix` 不要求扩展名);中文全角句读与引号(`。` `，` `：` `；` `“”` 等)不属于路径(`file://` 与 URL 同);全角括号 / `～` / `…` 可在文件名中间(`报告（终版）.md`),只剥掉两端的左括号、末尾的省略号与多出来的右括号(`（src/a.ts）`;与句末的点交替剥，`（src/a.ts.）`),中文字紧贴包住路径的全角括号 / 书名号(`修改了（src/a.ts）和（src/b.ts）`、`修改了（src/报告（终版）.md）`、`见「src/a.ts:3」`)按同类括号配对取括号之间(之间像路径、右括号之后不接路径字符;没有配对的取括号之后);`｀` 不属于路径;URL(`://`)与冒号后的片段
   (`foo:bar`)不算(URL 交给 WebLinksAddon):起点落在 URL 内的片段(查询串 `?next=src/x.ts&y=b/c.ts`)不算,URL 范围按
   WebLinksAddon `strictUrlRegex` 的字符集(在空白 `"` `'` `)` `>` 等处结束,末字符不能是 `,` `.` `]` 等;scheme 放宽为任意
   `scheme://`),所以紧贴 URL 之后的路径照常识别(`{"url":"https://x.com","file":"src/a.ts"}`、`[https://x.com](src/a.ts)`、
   `<https://x.com>,src/a.ts`);`file://` URI(Node ESM 栈帧 `at file:///…/esm.mjs:3:7`、报错头 `file:///…:3`,有无后缀都认)按 VSCode `URI.parse` → `fsPath`
   (同 Node `fileURLToPath`)转成本地路径再解析:主机须为空或 `localhost`,百分号解码(`%20` → 空格),`file:///C:/…` → `C:/…`,
   含 `%2F` / `%5C` 或非法编码的不算,链接范围含 `file://` 前缀;`file://` 路径里的 `& ! *` 照常算进路径(`pathToFileURL` 不编码它们,
   VSCode 的 `ExcludedPathCharactersClause` 只用于无后缀本地路径);无行号时去掉句末的 `.`;带行列后缀时路径末尾的 `.` `"` `'` `[` `]` 逐个剥掉另作候选(VSCode `specialEndCharRegex`;第 93 轮:`Updated src/a.ts. 12 lines`、`"src/a.ts", 3` 此前没有链接);行号 0 视为无行号。每行最多 10 个候选(按悬停行上的候选算，像路径的优先、`web:8080` 一类无扩展名的裸词只填剩余名额),软换行的长逻辑行只取悬停行前后
   各 ceil(500 / 列数) 行识别(VSCode `maxLineContext`;此前整条超过 2000 字符就整条不扫，任何一行都不出链接),取出的文本超过 2000 字符不扫描。行尾 / 列尾(`-789`、`341.789`)识别但不用(只定位到起点)。
2. **解析与存在性**(main `terminal:resolve_links` → `resolveTerminalLinkPaths`):`~/` 按 home 展开;绝对路径原样;
   相对路径依次按**该终端当前 cwd**(OSC 7 跟踪,未上报时为 spawn cwd)、本窗口工作区根解析,取第一个存在的。
   **只有存在的普通文件**(`stat.isFile()`)才算链接 —— 目录 / FIFO / 设备 / 不存在 → 不显示链接(不误报,也不会把
   `/dev/zero`、命名管道交给编辑器读而阻塞)。会话只允许本窗口(同其它 terminal IPC),候选个数 ≤ 10、每个 ≤ `PATH_MAX`。
3. **范围(安全)**:与编辑器打开文件一致,不限工作区内(VSCode 同样打开任意本地文件);须用户修饰键单击才打开,
   打开 = 在编辑器标签里显示内容(宿主「打开并定位」`openFileInEditor`,同 Quick Open `文件:行`),不执行任何东西。
   悬停只触发 stat(本机,不外发)。
4. **交互**:xterm link provider —— 只在鼠标悬停到某行时才计算该行链接(不随输出扫描,长输出无额外开销);软换行的
   长路径按逻辑行识别,范围映射回单元格(宽字符占两格;宽字符放不下行尾而提前折行时,xterm 留空的行末格不拼进文本,
   链接不断开,同 VSCode `convertLinkRangeToBuffer` 的 early wrapping)。解析结果按 (cwd, 路径) 缓存 10s(VSCode 同),同一次悬停的候选
   合并成一次 IPC;IPC 失败不缓存、不显示链接。激活修饰键与 URL 链接一致(mac ⌘ + 单击、其它 Ctrl + 单击);悬停提示
   「⌘+单击打开文件」(三语)。打开后定位行列(`openFileInEditor` 的 `line` / `column`,列超出行长落在行尾;行超出行数(输出过时、文件已改短)夹到末行,同 ⌘P,此前光标原地不动);打开失败按
   code 本地化提示,不是 UTF-8 → 编码选择器(`openFileInEditorOrNotify`,同资源管理器打开;见 `editor-text-encoding`)。

## 规范文件

- `parse.spec.ts` — 1(含 file:// URI)
- `resolve-main.spec.ts` — 2 / 3
- `provider.spec.ts` — 4(provider:范围、缓存、激活)
- `wiring.spec.ts` — 4(useTerminal 接线、修饰键、悬停提示、打开定位行列)
- 路径中间的 `[ ] { }` 属于路径，只是不能开头(VSCode ExcludedStartPathCharactersClause / ExcludedPathCharactersClause):无后缀的
  `app/[slug]/page.tsx`、`src/pages/[...slug].tsx` 整条是候选(此前拆成 `app/` 与 `/page.tsx`);末尾没有配对的 `]` `}` 剥掉
  (`[see src/a.ts]` → `src/a.ts`)。
- 带行列后缀时，后缀前的路径从最后一个没有配对的全角左括号之后起:`修改了（src/a.ts:1）和（src/b.ts:2）…` 一行六个都出链接(此前每个后缀
  都生成一个从行首起的垃圾候选，第 6 个被挤出 10 个名额)。剥全角括号边时按个数增减(此前每剥一个字符重数整串，长括号串上悬停卡住
  渲染进程 1s 以上)。
