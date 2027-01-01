# editor-session-restore(Editor tab session 持久化与恢复)

行为契约:**editor 打开的文件路径列表 + active 路径作为 `explorer.json`
的一部分(字段 `editor`)持久化。重启时从磁盘 read 内容并 `openTab`
恢复。dirty 改动**不持久化**(VSCode hot exit 不在 MVP 范围)。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/lib/persist/explorer-persist.ts` | snapshot/hydrate + `hydrateEditorTabs(snap, fs)` async helper + `initExplorerPersistence(api, extras)` |
| `src/stores/editor.store.ts` | tabs / activeTabId / openTab / switchTab |
| `src/main-app.ts` | 启动时把 `coApi.fs` 注入 `initExplorerPersistence` extras |

## Snapshot 字段(扩展 `ExplorerSnapshot`)

```ts
editor?: {
  openFilePaths: string[];   // 顺序 = useEditorStore.tabs(过滤插件打开的 tab)
  activePath: string | null; // active tab 的 filePath;无 active → null
  mode?: ...;                 // 非默认的 Markdown 模式
  viewStates?: [...];         // 打开中 tab 的视图状态 —— 见 editor-state-restart
}
```

> `editor` 字段为可选 — 旧 `explorer.json` 不含本字段时,hydrate 仅恢复
> workspace / explorer / pinned / layoutUi。

> 不持久化 `content` / `originalContent` / `dirty`:启动时从磁盘读最新
> 内容。意味着关闭前未保存的改动会丢失(MVP 不做 hot exit)。

## 关键行为

### snapshotFromStores · editor 字段

- 起始 tabs=[] → `editor.openFilePaths=[]` + `activePath=null`
- 多个 file tab → openFilePaths **顺序与 store.tabs 一致**
- active 是 file tab → activePath = 该 tab 的 filePath
- activeTabId=null → activePath=null

### hydrateEditorTabs(snap, fs) · async

- snap.editor 缺失 → noop
- snap.editor.openFilePaths=[] → noop
- 多 path → 并发 fs.readFile,**只为 ok 结果** openTab(create with content),保持顺序
- 单个 readFile 失败(文件被删 / 移动)→ 跳过该 path,继续其他
- 全部失败 → tabs 仍为空,activeTabId 不变
- activePath 在已恢复 tabs 内 → `switchTab(activePath)`
- activePath 不在已恢复 tabs 内(读盘失败 = 重启间被删除)→ 激活保存的 MRU(`mruPaths`)中下一个已恢复的 tab;没有 MRU
  记录 → 最后一个已恢复的 tab(默认 MRU 顺序)。MRU 按保存顺序剔除缺失文件后重建(活动居首)。单组与多组(`restoreGroups`)
  同一函数 `restoredActiveTabId`,与 workspace-snapshot 剔除活动文件的口径一致(VSCode 恢复失败的编辑器同样激活 MRU 下一个)
- 恢复用的 openTab / switchTab 均带 `{ requestFocus: false }`:不递增 editorFocusPulse,不抢 Dock 活动面板
- 读盘在途时用户已打开/切换 tab(editorFocusPulse 或 activeTabId 相对恢复开始时变了)且当前有活动 tab → 恢复 tab 仍按顺序追加(`openTab(..., { activate: false })`),**不**切回 activePath,保留用户活动 tab;恢复 tab 照常进入持久化 openFilePaths

### 启动时工作区根不可用(`root-unavailable-hold.spec.ts`)

- 启动恢复时与 tab 读盘并发判定根(`extras.fs.rootAvailable`;缺省视为可用):根不存在 / 不是目录 / 无权限(改名移走、卷没挂、
  原路径换成同名文件、网络盘 / FUSE 挂载点失联)或判定本身失败 → **不恢复 tab**。生产判定 `rootAvailableFromFs`:先
  `fs.stat(根)`,失败(任何原因,含网络盘 / FUSE 失联的 EHOSTDOWN / ETIMEDOUT / ENXIO / ENOTCONN / ESTALE / EIO —— 这些
  errno 映射成 `FS_IO`)算不可用;stat 成功后 `listDir(根)` 报 `FS_NOT_FOUND` / `FS_NOT_DIRECTORY` / `FS_DENIED`(ENOENT /
  ENOTDIR / EACCES / EPERM)也算不可用;根在、只是列不全或列的过程出错(直接子项过多 `FS_DIR_TOO_LARGE`、opendir / readdir
  阶段的 `FS_IO` 等)照常恢复 tab。不可用时本窗段的 `editor`
  原样写回磁盘上的那份(组 / MRU / 预览 / 固定 / 视图状态 / 编码全保留),不把「全部读盘失败」的空会话写回;
  `explorer.expandedPaths`、搜索输入照常是恢复值(资源管理器读不到根时不作废展开状态,见 explorer-root-unavailable)。
  根回来后重启照常恢复。VSCode 根 stat 失败不恢复该文件夹窗口、工作区存储不被改写(`windowsMainService`
  `doGetPathsFromLastSession` → `resolveOpenable` → `doResolveFilePath`)。
- 保留到 root 换成别的(切文件夹 / 关闭文件夹)为止:离开时存的文件夹快照带的是保留的会话;之后本窗段按新文件夹写。
- 刻意差异:本次会话在根不可用期间新开的 tab 不进持久化(保住上次的会话);会话内根回来(资源管理器整树刷新)不自动补恢复
  tab,重启后恢复。
- 多窗口各写各段:只有根不可用的窗口保留旧会话,别的窗口照常(非首窗的根不可用时 main 本就不恢复该窗口,段保留,见
  restore-windows-on-launch)。
- fresh(issue-45 `?fresh=1`)/ 段缺失 / explorer.json 损坏回退不走 tab 恢复,不涉及本规则。
- e2e:`tests/e2e/session-restore-root-unavailable.spec.ts`(改名移走 / 同名文件 / 双窗口一个不可用)。

### initExplorerPersistence(api, extras) · 集成

- `extras.fs` 提供 + snap 含 editor → 先 sync hydrateStores,再 await hydrateEditorTabs
- `extras.fs` 不提供 → editor 段忽略(只 hydrate workspace 等)
- 订阅 `useEditorStore` → 仅 `activeTabId` 或 `chromeVersion` 变化(open/close/rename/switch 等)触发 debounce write;纯正文编辑(updateContent 未翻转 dirty)不调度写
- subscribe 在 hydrate 完成后才 attach:避免 hydrate 写入触发回环 write

## 不在本主题验证

- workspace / explorer / pinned / layoutUi 字段持久化 — `explorer-persist` / `persistence-layer` 持有
- editor.store 内部 reducer(openTab / switchTab)— `editor-store` 持有
- coApi.fs IPC 真实行为 — 由 fs spec 持有

- 恢复时单个文件**瞬时**读不出(IO 错 / 无权限 / 占用 / IPC 异常 —— 不是「找不到」、过大、编码读不出):不恢复成 tab,但连同视图状态 / 编码 / 固定 / 所在组留在持久化里(原位置),下次启动再试(边界审计第 130 轮;此前一次读盘失败就把该 tab 永久从会话里删掉)。只在工作区根不变期间保留;用户自己打开了该文件 → 以打开的为准。「找不到」照旧剔除。
  - 并回时:视图状态 / 编码不超 schema 上限(超出的丢保留的);保留的 tab 独占的组(恢复时因空被丢)连同固定按原组顺序补回;按相邻项回到原位置(前面的 tab 少了也不错位);「用户自己打开了」按平台感知比较(第 131 轮复审)。
  - 已知取舍:保留的 tab 没有界面,一直读不出的文件每次启动重试一次、用户关不掉(到文件确实不存在 / 换文件夹 / 用户自己打开它为止);它上次的活动 / 预览 / MRU 状态不保留。
  - 两次启动之间组的形态变了时(第 132 轮复审):两边都按「组」对齐(单组当成一个组);补回组不超过组数上限(到上限则保留的 tab 只留在顶层列表);结果只剩一个组时固定写在顶层;上次单组、现在多组时回到主组(主组不在则第一个组)并保持固定。
  - 固定也按上次的相邻项插回(不追加到末尾,否则固定 tab 的左右顺序被调换);只有一个组的 `groups` 按单组读(同读回端)(第 133 轮复审)。
  - 结果收成单组时,只在顶层列表里的保留 tab(组数到上限没补回组的)也留着(第 134 轮复审)。
- `close-flush-during-restore.spec.ts`(边界审计第 274 轮):启动恢复的编辑器 tab 还在读盘时(Splash 已放行)关窗 / 退出 →
  立即落盘照常写出用户此间的改动(新开的文件、切到的文件夹;VSCode onWillShutdown 无条件 flush);还没恢复出来的上次会话 tab
  仍留在写出的会话里(同瞬时读不出的 tab)。
- `flush-during-restore-keeps-session-state.spec.ts`(边界审计第 275 轮):读盘途中用户没动过编辑器时关窗 / 退出,写出的就是盘上
  上次的会话原样(活动 tab、预览 tab、MRU、活动组都保留,不写出空的占位组);用户动过编辑器后按当下 store + 还在读的 tab 写。
- `flush-during-restore-store-changed-keeps-session-state.spec.ts`(边界审计第 276 轮):读盘途中写出的会话以盘上上次的会话为底
  (活动 / 预览 / 固定 / MRU / 组照上次的),只叠上用户此间的改动(新开 / 留在窗口里的 tab 追加进所在组、切到的活动 tab、改过的模式);
  组面板挂载(ensureGroup)之类与会话无关的 store 变化不影响结果。
