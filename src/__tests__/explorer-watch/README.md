# explorer-watch (M-Explorer Step 6)

行为契约:**fs.watch 增量更新**。外部修改(Finder/编辑器/git checkout)目录内容时,
Explorer 自动反映,不需手动刷新。

## 架构

```
┌─ main 进程 ────────────────────────────────────────┐
│ watcherPool(MAX 64,LRU)                          │
│   start(path):fs.watch(path, recursive*)           │
│     → onChange → webContents.send(fs:dir-changed)  │
│   stop(path):最后一个引用释放时 watcher.close()    │
│ fs:watch / fs:unwatch IPC handlers(走 safeHandle)  │
└─ preload ──────────────────────────────────────────┘
│ coApi.fs.watchDir / unwatchDir                     │
│ coApi.fs.onDirChanged(cb) → unsubscribe            │
└─ renderer ─────────────────────────────────────────┘
│ useFsWatcher(expandedPaths, onChange):             │
│   diff(prev, next) → 调 watchDir/unwatchDir        │
│   onDirChanged → debouncePerPath(100ms) → onChange │
│ FolderTree 把 onChange = (path) =>                  │
│   tree.getItemInstance(path).invalidateChildrenIds │
```

## 决策(Step 6 草案确认)

1. **watch 粒度**:展开即 watch,折叠即 unwatch(VSCode 风,大 monorepo 不爆 watcher)
2. **change 时 UX**:静默刷新树
3. **debounce**:同一 path 100ms 合并多事件(连续事件最长等 1s 必触发一次)
4. **chokidar fallback**:不加。*macOS / Windows 用 recursive watch;Linux 的 fs.watch 不支持 recursive,按目录 non-recursive 监听

## 模块拆分

| 文件 | 职责 |
|---|---|
| `electron/main/ipc/fs/watch.ts` | createWatcherPool 工厂 — 纯函数(creator 注入便于测)|
| `electron/main/ipc/fs.ipc.ts` | 加 watch / unwatch handler + 真 fs.watch + webContents.send |
| `electron/shared/fs-channels.ts` | 加 WATCH / UNWATCH / DIR_CHANGED |
| `electron/preload/index.ts` | `fs.watchDir / unwatchDir / onDirChanged`(renderer 经 `coApi.fs.*` 调用) |
| `src/panels/Explorer/fs-watch-helpers.ts` | diffSets / makeDebouncePerPath 纯函数 |
| `src/panels/Explorer/hooks/useFsWatcher.ts` | React hook 编排 |
| `src/panels/Explorer/FolderTree.tsx` | 接 useFsWatcher,onChange → invalidate |

## BDD 覆盖

### `watch-pool.spec.ts`(主进程纯函数)
- watch(path) 调 creator 一次
- 重复 watch 同 path 共享 watcher(creator 不再调),按引用次数 unwatch
- unwatch(path) 调 watcher.close
- has(path) 反映状态
- size() 计数正确
- 满 MAX_WATCHERS=64 时 watch 新 path → LRU 踢最早(close + 释放槽位)
- `isPinned` 为真的路径(生产 = 任一窗口当前 workspace root)不参与驱逐,踢最旧的非钉住项;全部钉住时退回踢最旧者
  (LRU 驱逐不调 onLost、持有者不会重装,root 被踢会让外部修改同步静默失效;也不改成驱逐走 onLost,否则重装循环抖动)
- unwatch 不存在的 path → 无操作不抛

### `fs-watch-helpers.spec.ts`(渲染端纯函数)
- diffSets(prev, next) 返回 { added, removed }
- diffSets 空集合边界
- makeDebouncePerPath(100, fn):同一 path 短时间内多次 → 只调最后一次
- makeDebouncePerPath:不同 path 互不影响
- cancel() 清掉所有 pending timer

## 不在本主题验证

- 真实 fs.watch 触发 OS 事件(留手动 / E2E)
- ipcMain 事件跨进程到达 renderer(留 E2E)
- React hook 集成行为(useFsWatcher 是薄壳,逻辑都在 helpers,留 E2E)
- 多窗口 / popout 场景下 watcher 与 webContents 关联(留 popout 里程碑)

## 同 tick 同路径合并广播(性能审计 #1)

macOS/Win 每个展开目录各有一个 recursive watcher,一次变更会被根及每个已展开祖先的 watcher
各回调一次,且 `resolveWatchChangedPath` 算出的 changedPath 与报告的祖先无关(都是同一个绝对目录)。
生产回调经 `queueDirChangedBroadcast`(`createSameTickPathCoalescer`)入队:同一 tick 内同一路径
只向每个窗口发一次 `fs:dir-changed`,不同路径按首次出现顺序各发一次,延迟一个 `setImmediate`。

未采用「祖先已 recursive 覆盖则不建子 watcher」:watcher 回调无 filename(Win
ReadDirectoryChangesW 缓冲溢出 / 旧 macOS)时只广播 watcher 根路径 —— 子目录不再有自己的 watcher
就收不到自身路径的刷新,invalidation 行为不一致;另需在祖先 unwatch / LRU 驱逐 / error 驱逐时
级联重建或 watch-lost 通知被覆盖的子路径,风险大于收益。

## dir-changed 跳过从未加载子项的目录(`folder-tree-dir-changed-unloaded.spec.tsx`)

macOS/Win 根目录 recursive watcher 对任意深度变更都上报其所在目录,包括 `.git` / `node_modules` /
构建产物等 listDir 默认排除、树上不显示的目录。headless-tree 的 `getItemInstance` 对未知 id 现建临时
实例,`invalidateChildrenIds` 仍会 listDir + 写缓存 + rebuildTree。`refreshParent` 因此在目录非 root
且 `dataRef.childrenIds[path]` 未定义(子项从未加载)时直接跳过:

- 树上不显示 / 已显示但从未展开过的目录变更 → 不触发 listDir
- root 变更 → 照常刷新
- 已加载的目录(展开中,或已折叠但子项仍缓存)变更 → 照常刷新

`useExternalFileSync` 等其它 `onDirChanged` 订阅者不经 `refreshParent`,不受影响。

未做:刷新后清理已消失子项的 `itemData` / 被删子目录的 `childrenIds`。焦点 / 选中等状态可能仍引用
被删 id,`getFocusedItem` 对其返回现建实例,而本树未配 `createLoadingItemData` → 清掉 itemData 后
`isItemFolder` 读 `null.isDirectory` 抛错;保留缓存是这些陈旧引用安全的前提。

## 外部替换已加载的目录(`folder-tree-dir-replaced.spec.tsx`,e2e `explorer-watch-dir-replace.spec.ts`)

外部工具在磁盘上整个换掉一个已展开的目录(`rm -rf src/lib && mkdir src/lib && …`、`mv lib2 src/lib` 覆盖、
`git checkout` 切分支使目录整体换掉):watcher 事件落在**父目录**、文件名是被替换的目录(父目录列表不变,
`refreshParent` 比对后什么都不做);`mv` 覆盖时被替换目录下没有任何子项事件;macOS 对被替换目录自身的事件还会被合并成
「仅内容变化」(changeOnly)。此前该目录子项缓存永不刷新,一直显示旧子项。

- dir-changed 点名的子项(`path/name`)是**已加载子项的目录**(`childrenIds` 有缓存,展开中或已折叠)→ 重读该目录,
  不论 changeOnly(经同一 100ms debounce 与 `refreshParent`,列表不变不 rebuild)
- 点名文件的 changeOnly 仍丢弃(文件内容变化不重读目录);点名从未加载的目录不读;文件名未知(目录级事件)只刷新该目录本身
- 参考 VSCode `explorerService` onFileChangesScheduler / `doesFileEventAffect`:已解析目录(或其子项)被删除即刷新(VSCode
  整树 refresh,这里只重读被点名的目录)
- Linux inotify 每个展开目录一个非递归 watcher:父目录的 watcher 同样收到点名被替换目录的 IN_DELETE / IN_CREATE,按名字
  失效即可,不需要比对 inode
- 已知局限:`mv` 覆盖时被替换目录里**更深层**已加载的同名子目录(如 `src/lib/sub` 新旧都有)不随之重读(没有点名它的事件);
  Linux 上被替换目录自身的旧 inotify watcher 不会转到新目录(既有行为,未改)

## 已加载的目录被删除 / 移走(`folder-tree-dir-removed.spec.tsx`,e2e `explorer-watch-dir-removed.spec.ts`)

已加载(展开中,或展开后折叠)的目录被删除 / 移走 / 换成同名文件(外部 `mv`、`rmdir`、`rm -rf`、`git checkout` / `git clean -fd`,
或资源管理器内移到废纸篓):父目录事件点名它、它自己的 watcher、其下子项的事件都会触发对它的刷新,`listDir` 读到「找不到 / 不是目录」。
此前走 invalidate → loader 再读失败 → 弹「无法读取 X:找不到文件」toast(已折叠)/ assertive 播报 + 错误行(展开中)。

- watcher / 刷新触发的读取遇 `FS_NOT_FOUND` / `FS_NOT_DIRECTORY`(根目录除外,见 explorer-root-unavailable)→ 不报错,刷新其父目录;
  父目录读到且不再把它列为目录时,静默作废该路径及其下的子项缓存、展开状态、读取失败记录与在途刷新;不 toast、不播报、无错误行
- 父目录也读不到 → 再往上确认;一直到根都读不到(根所在卷卸载、根被移走:子孙目录的 watcher 先于根报告)→ 不作废任何展开状态,
  只显示根读取失败;挂回后整树刷新,原来展开的子目录照常展开(e2e `explorer-volume-unmount.spec.ts`)。卷挂在固定目录上时卸载后
  挂载点是读得到的空目录,子目录按已删除作废(VSCode 同样只看到目录不在)
- 资源管理器内移到废纸篓 / 永久删除(`onPathsRemoved`)同改名 / 移动一样作废被删路径的缓存子项 → 之后点名它的事件不再读取它
- 其它读取失败(拒绝访问等)与用户展开 / 重试时的读取失败照常经 loader 报告(错误行 + 播报 / 限流 toast)
- 参考 VSCode `explorerService` onDidFilesChange:DELETED 只从父节点摘除(或刷新父节点),不重新解析已删除的目录、不报错

## 侧栏隐藏期间延后刷新(perf,`folder-tree-hidden-defer.spec.tsx`)

- ExplorerSidebar 关闭时文件树保活(隐藏),watcher 不卸载;`ExplorerVisibleContext=false` 期间
  dir-changed 不 invalidate/listDir,只记脏目录(从未加载子项的非 root 目录直接忽略)
- 再次显示时对每个脏目录各刷新一次;显隐本身不触发 unwatchDir / listDir
- 隐藏前的滚动位置在再次显示时恢复

## renderer reload 释放该窗口的 watcher 引用(`fs-watch-release-on-reload.spec.ts`)

- watch 引用按 BrowserWindow id 记账;sender 主框架非同文档导航(reload)即释放该窗口全部引用(与关窗
  `releaseFsWatchersForWindow` 同一 `unwatchByOwner` 路径),新文档重新 watch 后折叠一次即关闭 fs.watch
- 同文档导航(hash / pushState)不释放;其它窗口对同一路径的引用不受影响
- 生产池钉住 workspace root:root 最早 watch、之后再 watch 超过 64 个目录,root 的 fs.watch 不被关闭

## 目录列表不变的刷新不 rebuild(perf,`folder-tree-refresh-skip-unchanged.spec.tsx`)

原子保存(本应用写 `.<name>.continuo.tmp` 再 rename;vim / VSCode 等外部编辑器同理)只产生 rename 事件,
dir-changed 不是 changeOnly → Explorer 刷新所在目录。listDir 便宜,贵的是 headless-tree 整树 rebuild。

- `refreshParent` 先 listDir,与缓存子项比较(`sameTreeChildren`:顺序 + path + name + isDirectory + isSymlink;
  size / mtime / ctime 不显示且按 FileEntry 契约是快照,不比较)→ 完全相同则不 invalidate / 不 rebuild
- 新增 / 删除 / 改名 / 类型变化 / 符号链接标记变化 → 用这次 listDir 结果写缓存并 rebuild 一次(不二次 listDir)
- 外部原子保存:tmp 出现与 rename 落在同一 debounce 窗口 → 最终列表不变,不 rebuild;比较时(可显示的)tmp 仍在 →
  刷新,rename 后再刷新一次
- 缓存与比较都按 `explorer.showHiddenFiles` 过滤后的列表(与 loader 一致,见 explorer-tree「showHidden」):
  未显示隐藏文件时只多出 `.` 开头的 tmp(vim `.swp`、本应用 `.continuo.tmp`)→ 不 rebuild
- 同目录并发刷新只应用最后发起的那次(乱序完成亦然:最早的请求最慢、中间的先完成后再发起新刷新 → 仍只应用最新);比较期间折叠 → 缓存照常更新;卸载 → 在途结果丢弃
- listDir 失败 / 缓存已失效 → 走原 invalidateChildrenIds 路径(原失败告警与清空语义)

- 变更路径解析(`resolveWatchChangedPath` / `resolveWatchChangedFileName`,`electron/main/__tests__/watch-changed-path.test.ts`):
  `\` 只在 Windows 是分隔符;macOS / Linux 上 `a\b.md` 是根下的一个文件 —— 外部改动照常同步到打开的 tab、资源管理器刷新根目录。

- 已不存在的展开路径(第 172 轮):首次安装就返回「找不到 / 不是目录」的展开路径(持久化的展开状态,其父目录折叠着、没加载过所以没被剪除)记为「已知不存在」,之后的 diff 不再重发;它被折叠时忘掉,它的某个祖先新展开时再试一次(父目录加载后它要么被剪除、要么确实回来了)。之前每次展开 / 折叠任何目录都对每个这样的路径各重发一次 watchDir(2000 个陈旧路径 = 每次点击 2000 次 IPC)。其它原因的首次失败仍等下一次 diff 重试。
  - 第 173 轮:祖先判断按父目录链查集合(上一版逐对比较:2000 个已知不存在的路径 × 一次新展开 2000 个目录约 1 秒);根自身不记(没有祖先可触发重试,照旧每次 diff 重试);经别的入口装上、或以别的错误码失败时移出。

- loader 读取在途时到达的刷新请求(第 174 轮):首次展开 / 标题栏「刷新」/ 错误行「重试」由 loader 读取,那次读取可能早于这次变更发出;之前这期间到达的 dir-changed(与应用内新建 / 重命名 / 删除后的刷新)对非根目录被当成「从未加载」跳过、对根目录只是挂到在途的旧读取上 → 迟到的旧列表成为最终内容,要等下一个事件才更新。现在记下、读完后再刷一次(VSCode explorerView 同:刷新在途时到达的事件在其结束后再跑一轮)。
  - 第 174 轮:目录自己被读到(loader 的 listDir 成功)时,若它展开着却没装上 watcher 就补装 —— 它的 watch 返回「找不到」时父目录读盘还在途、其间它才被创建的话,父目录加载出它、它仍展开并显示内容,却因被记为已知不存在而一直没有 watcher。「已知不存在」的记账只对目录树生效(工作区外文件的监视照旧每次 diff 重试);根 `/` 作为新展开的祖先时也命中。
- `folder-tree-dir-replaced-during-load.spec.tsx`(边界审计第 235 轮):目录子项读取在途(「刷新」/ 首次展开)时被外部整个替换(事件只落在父目录、
  点名该目录)→ 也算已加载,经 refreshParent 记下、读完再刷一次,不留下替换前的旧列表。
- `folder-tree-dir-replaced-during-duplicate-load.spec.tsx` / `folder-tree-dir-replaced-during-load-hidden.spec.tsx`(边界审计第 236 轮):
  读取在途按 loader 自己的计数判定(onChildrenLoadStart / onChildrenLoad;headless-tree 首次展开后的重复读取不进 loadingItemChildrens),
  资源管理器隐藏期间读取在途的目录被替换同样记下、显示时再刷,不让替换前发出的读取成为最终内容。
