# 工作区 Markdown 索引(按需扫描 + 缓存 + 文件变化失效)

行为契约:**链接补全、⌘P `#` 工作区符号、查找文件引用共用一份工作区 Markdown 索引:第一次用时扫描文件列表、读取并解析用到的
Markdown(标题与链接),之后复用;磁盘上的文件变了(新建 / 修改 / 删除 / 改名)下次用时读到新的;已打开的标签以编辑器里的内容为准
(含未保存修改)。** 切换工作区丢弃旧的。

## VSCode 参照

- `microsoft/vscode-markdown-languageservice` `src/workspaceCache.ts`(`MdWorkspaceInfoCache`):按文档缓存派生信息(目录 / 链接),
  `workspace.onDidChangeMarkdownDocument` / `onDidCreate` / `onDidDelete` 时作废对应文档;首次 `entries()` / `values()` 时读取工作区
  全部 Markdown。打开的文档用内存内容(`IWorkspace.getOrLoadMarkdownDocument`)。
- `src/languageFeatures/workspaceSymbols.ts` / `references.ts` / `pathCompletions.ts` 各自用这个缓存。

## 行为

1. **文件列表**:与 Quick Open 同一扫描(`walk-files`:工作区扫描排除表 + `search.useIgnoreFiles`),扫一次后缓存;扫描失败不缓存
  (下次重扫);`search.useIgnoreFiles` 变了重扫。
2. **文档**:读取后解析出标题(与大纲 / 锚点同一规则与 slug)与链接(行内链接、图片、引用定义;代码里的不算),缓存到文件变化;读失败
  不缓存;超大文档(> 2,000,000 字符)当作没有标题 / 链接。
3. **已打开的标签**:用编辑器里的内容(含未保存修改),不读盘、不缓存。
4. **失效**:索引建立时为工作区根申请 watcher(与资源管理器 / 外部同步共用);`fs:dir-changed` 带文件名 → 只作废这些文件(改名 / 删除的
   是文件夹时其下文件一并作废);不带文件名 → 作废整个目录下的;有新建 / 删除 / 改名(非仅内容变化)→ 文件列表作废;工作区外的事件忽略;
   watcher 失效(`fs:watch-lost`)→ 全部作废,下次使用时重新申请。
5. **切换 / 关闭工作区**:当即(订阅工作区根的变化,不等下次使用)丢弃旧根的缓存、释放旧根的 watcher;切换前发起、迟到的旧根请求照常给结果,
   但不再缓存、不再为旧根申请 watcher(每个 watch 都有对应的 unwatch)。
6. **并发**:批量读取有界(同时至多 8 个读请求),结果按输入顺序。

## 性能(实测,见 e2e `markdown-workspace-symbols`)

- 每篇约 0.6 KB、3 个标题 + 2 个链接(macOS,打包前的构建,e2e 计时:从输入查询到首条结果出现):
  - 2,000 篇:首次 ⌘P `#`(扫描 + 读取 + 解析)约 350 ms;再次进入(缓存命中)约 25 ms;`#` 模式内改查询约 15 ms;缓存已热时查找文件引用约 85 ms。
  - 5,000 篇:首次约 870 ms;再次约 75 ms;改查询约 13 ms;查找文件引用约 105 ms。

## 刻意差异

- Linux 的根 watcher 不递归(与外部同步同一限制):深层目录的变化可能收不到,重开工作区后恢复。
- 文件列表由扫描得出,与 Quick Open 一样受扫描上限(50,000 个文件)约束。

## 规范

- `workspace-index.spec.ts`

- watcher 申请失败(`watchDir` 返回失败 / 抛出):没有事件能让缓存失效 → 缓存只再用 `WATCH_RETRY_MS`(2 秒),之后的使用丢弃它、重扫并重新申请(边界审计第 104 / 105 轮;此前缓存一直留着。不当即丢弃:watcher 持续失败时逐键补全会每次全量重扫)。

- watcher 申请在途时收到 watch-lost:迟到的成功是多出来的引用,释放掉(边界审计第 121 轮;此前换文件夹只退一次,旧根 watcher 关不掉)。

- watcher 申请在途时换文件夹 / 释放:等应答再决定 —— 成功退一次、失败不退(边界审计第 122 轮;立即退的话,申请失败时减掉的是同窗资源管理器对同一根的引用)。

- 扫描时有目录读不出被跳过的不完整文件列表不长期缓存:只再用 `WATCH_RETRY_MS`,之后的使用重扫(边界审计第 130 轮;目录恢复可读不产生 watcher 事件,此前链接补全 / 工作区符号长期缺这些目录下的文件)。
