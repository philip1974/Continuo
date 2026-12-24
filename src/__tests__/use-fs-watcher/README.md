# useFsWatcher(Explorer 展开路径 ↔ fs.watch)

行为契约:**`useFsWatcher(expandedPaths, onChange)` 同步展开集合到 main 的 fs.watch:
新增展开 → watchDir,折叠 → unwatchDir。订阅 fs:dir-changed 事件,debounce 100ms
后回调 onChange(path)。Hook 卸载时全 unwatch + cancel debouncer。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Explorer/hooks/useFsWatcher.ts` | hook |
| `src/panels/Explorer/fs-watch-helpers.ts` | diffSets / makeDebouncePerPath(已测) |

## 关键行为

### expandedPaths 变化

- new = expandedPaths,prev = 上次同步的集合
- added(new \ prev) → watchDir 各一次
- removed(prev \ new) → unwatchDir 各一次

### 订阅 fs:dir-changed

- 注册一次 onDirChanged,debounce 100ms 后调 onChange
- 同一 path 100ms 内多次只触发一次(由 debouncer 实装,本 hook 仅装上)
- 传入可选 `root`(Explorer 工作区根)时,root 自身及其内部之外的路径在进入 debouncer 前丢弃
  (dir-changed 是全窗口广播,别的窗口工作区的变化不触发本树 invalidation→listDir);路径归属用
  `isSameOrInsidePath`(路径边界 + Windows 大小写不敏感)。不影响其它 onDirChanged 订阅者

### fs:watch-lost(main 因 FSWatcher error 驱逐了本窗持有的 watcher)

- 仅对账本中已安装的 path 生效:移出账本、作废在途尝试,立即调一次 onChange(path) 刷新该目录
- 退避延迟后(首次 2s,同一 path 连续失效逐次翻倍,上限 60s;折叠即复位)若仍展开且未被重装 → 重新 watchDir
- 重装失败(卷仍不可用:watchDir ok:false / reject)→ 继续按同一退避续排重试,直到成功或折叠/卸载
- 续排不区分是谁发起的安装:失效未恢复的 path 在退避期间被折叠(定时器取消、退避清零)后重新展开,若普通 diff
  的首次安装仍失败,同样从 2s 起按退避续排重试直到成功;从未失效的 path 首次安装失败不自动重试(仅等下一次 diff)
- 重装成功 → 再调一次 onChange(path) 并本地分发 `emitWatchRestored(path)`(`src/lib/fs-watch-restored.ts`),
  补断线期间的变化;首次正常安装不分发
- 「失效未恢复」标记按 path 记录:退避期间普通 diff 抢先重装(展开别的目录 / 折叠重开同一 path)成功同样补刷新 +
  分发并清标记(原定时器见已安装即退出);每次失效只分发一次
- 延迟期间折叠 → 不重装;卷持续断开不会形成高频重试
- 折叠(path 不再在 expandedPaths)即清零 lostCount 并取消待重装定时器,不论是否在账本中(lost 已移出账本);
  折叠—重开后的下一次失效从 2s 重新退避

### 卸载

- onDirChanged / onWatchLost unsub,取消待重装定时器
- 当前 prevPathsRef 全部 unwatchDir

### 仅内容变化 / 持续事件(性能)

- dir-changed 带 `changeOnly: true`(main 合并器:该目录本 tick 所有 fs.watch 回调 eventType 均为 'change',无新建/删除/改名)→ 不刷新(目录列表不变);含 rename / 缺 eventType → 照常刷新
- 传入可选 `isLoadedDir`(第 5 个参数;FolderTree = 子项已缓存的目录):事件点名的子项 `path/name` 是已加载目录 → 对它也调
  onChange(同一 debounce),**不论 changeOnly** —— 外部整个替换目录时事件只落在父目录(见 explorer-watch「外部替换已加载的目录」);
  点名文件 / 未加载目录不额外刷新;不传则行为不变
- 同 path 持续事件下 debounce 带 maxWait=1000ms:至多每 1s 刷新一次(纯 trailing 下持续写入永不触发);稀疏事件仍 100ms trailing

- 释放在途的 watch(折叠 / 卸载时那次 watch 还没结果):不立即 unwatch,等结果出来 —— 成功只发一次、失败不发(边界审计第 120 轮)。main 的引用计数按窗口记、同窗各处订阅共享;此前「立即发一次 + 成功后补发一次」在 IPC 保序下多减一次,关掉了同窗另一处订阅(根同步 / 外部同步)的 watcher,它的账本仍记已安装:目录不再刷新、已开文件不再同步外部修改,直到切根。

- 在途的 watch 应答前收到 watch-lost:那次申请属于失效前的账,成功后释放(边界审计第 121 轮;此前退避期间被普通 diff 抢先重装时两次都成功、账本只记一个,main 上多留一个引用)。

- watch 应答带回该路径 watcher 实例的**代际**,unwatch 时带回;main 丢弃针对已被驱逐(失效 / LRU)实例的迟到 unwatch(边界审计第 123 轮)。此前 unwatch 只按「窗口 × 路径」计数,驱逐清账后同窗另一处订阅重建了 watcher,迟到的 unwatch 把它的引用减掉、watcher 被关(目录不刷新 / 已开文件不同步)。文件 watch(父目录池)与 Markdown 工作区索引同样带代际;不带代际(旧形态)= 不校验。
