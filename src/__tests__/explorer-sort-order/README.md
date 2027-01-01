# 资源管理器排序方式(explorer-sort-order)

行为契约:**设置 `explorer.sortOrder`(资源管理器设置页「排序方式」)决定文件树里同一目录下子项的先后;改了即重排已加载的目录。**

对齐 VSCode `explorer.sortOrder`(`files.contribution.ts`)与 `FileSorter.compare`(`explorerViewer.ts`):

| 取值 | 先后 |
|---|---|
| `default`(默认) | 目录在前,同类按名字自然序(`compareFileNames`:数字段按数值、大小写混排) |
| `mixed` | 不分目录 / 文件,按名字 |
| `filesFirst` | 文件在前,同类按名字 |
| `type` | 目录在前(目录间按名字);文件按扩展名分组(扩展名不分大小写、数字段按数值;点文件算无扩展名),同扩展名按名字 |
| `modified` | 目录在前;同类按修改时间,最近的在前,同时间按名字 |

- 排序在 renderer 侧做(列子项的 loader 与目录刷新共用 `prepareTreeEntries`:先按「显示隐藏文件」过滤再排序),键盘导航 /
  全选 / 范围选与渲染一致。listDir 自身的顺序固定为 `default`(见 `explorer-natural-sort`);`default` 同样在 renderer 按它的 collator 核对、不对就重排 ——
  main 与 renderer 的默认语言可以不同(从 Finder 启动时 main 是 en-US),否则 CJK 名字顺序随排序方式 / 启动方式变(VSCode 所有排序都在 renderer 做)。
- 未知取值(手改设置文件)按 `default`。
- 单一真相源:排序不在 `explorer.store`(原预留的 `sort` 字段已删);`explorer.json` 窗口段仍写 `sort` 保留位默认值(旧版本读盘要求有),
  读盘时忽略。
- 与 VSCode 的差异:无文件嵌套 → 不提供 `foldersNestsFiles`;不提供 `explorer.sortOrderLexicographicOptions` /
  `explorer.sortOrderReverse`;`modified` 下缺修改时间的项排在最后(VSCode 原式在一方缺失时比较不自洽)。
  `modified` 下仅内容变化(保存已有文件是原地写,watcher 只报内容变化)也重读该目录重排(VSCode explorerService:Modified 时
  UPDATED 也刷新);其它排序方式仍跳过以省 listDir。此前保存后顺序与修改时间都停在旧值。

## 规范

- `explorer-sort-order.spec.ts`:各取值的比较、扩展名比较、设置项(id / 取值 / 默认 / 三语文案)、归一
- `folder-tree-sort-order.spec.tsx`:FolderTree 按设置排序;切换设置后已加载目录重排
- e2e:`tests/e2e/explorer-sort-order.spec.ts`

- 很多文件夹展开时切换排序方式(以及显示隐藏文件、侧栏重新显示时逐个刷新已加载的目录):每个目录读回后 updateCachedChildrenIds 都重建整棵树,1000 个展开的文件夹约 12.6 秒。FolderTree 把「还在 refreshParent 里读的目录数」登记给树(setPendingDirReadsProbe),还有别的在读时重建与库加载一样合并(16ms 时间窗,最后一个读回时同步重建)。(边界审计第 355 轮,`folder-tree-sort-order-many-expanded-linear.spec.tsx`)
