# explorer-dropzone (M-Explorer Step 5d)

行为契约:**外部 Finder 拖文件入 Explorer 面板,上传到 workspace**。

只测 `drop-handlers.ts` 与 `atomic-write` 的二进制扩展;
真实 dragover/drop 事件、DropOverlay 渲染留 E2E。

## 决策(草案确认)

1. 二进制走 `Uint8Array` 直接传 IPC(structured clone),`z.instanceof(Uint8Array)` 校验
2. 同名:performDrop 本身仍原子覆盖;是否覆盖由调用方 `dropForeignFilesInto` 写入前探测并询问(替换 / 跳过 / 取消,
   对齐 VSCode `getMultipleFilesOverwriteConfirm`;见 `explorer-batch-transfer/drop-overwrite-confirm.spec.ts`)。此前静默覆盖 = 丢数据
3. drop 落点判定:文件夹 → 进该文件夹;文件 → 进文件父目录;空白 → root
4. UI 反馈:整面板蓝色 overlay + 文字"放下以上传到 X"
5. 多文件支持;**文件夹拖入 skip 并提示**(递归复制 webkitGetAsEntry 留下里程碑)

## 模块

| 文件 | 职责 |
|---|---|
| `electron/main/ipc/fs/atomic-write.ts` | **改**:接 `string \| Uint8Array`,二进制走 fd.writeFile(buffer) |
| `electron/main/ipc/fs.ipc.ts` | 加 `fs:write-binary` handler(z.instanceof(Uint8Array)) |
| `electron/shared/fs-channels.ts` | 加 `WRITE_BINARY` |
| `electron/preload/index.ts` | 加 `fs.writeBinary(path, Uint8Array)`(renderer 经 `coApi.fs.writeBinary`) |
| `src/panels/Explorer/drop-handlers.ts` | 纯函数:resolveDropTarget / partitionDropItems / performDrop |
| `src/panels/Explorer/DropOverlay.tsx` | 蓝色半透明覆盖 + 提示文字 |
| `src/panels/Explorer/FolderTree.tsx` | onDragEnter/Over/Leave/Drop 接入 + hover 行高亮 |

## BDD 覆盖

### `atomic-write-binary`(在既有 fs-adapter 主题追加 1 用例,不新增主题)
- atomicWriteFile(path, Uint8Array) → 文件字节内容正确

### `drop-handlers.spec.ts`(本主题新增,~15 用例)
- `resolveDropTarget(null, root)` → root
- `resolveDropTarget(folder, root)` → folder.path
- `resolveDropTarget(file, root)` → dirname(file.path)
- `partitionDropItems(null)` → 全空
- `partitionDropItems` 仅 file kind 处理(string kind 跳)
- `partitionDropItems` 检测目录 → skippedDirs 收集
- `performDrop([])` → ok, written 空
- `performDrop` 单文件成功 → 调 writeBinary 一次,target=`{dir}/{name}`
- `performDrop` 多文件全成功
- `performDrop` 部分写失败 → ok:false + failed 列出
- `performDrop` file.arrayBuffer() 抛 → failed READ_ERROR
- `performDrop` 不主动跳过同名(覆盖与否已由调用方确认,见决策 2)
- `performDrop` Finder 给的 NFD 名 → 写入名转 NFC(main 端 E274 只收 NFC),不归 FS_BAD_NAME;同名冲突判定(`findDropConflicts`)同样按 NFC 名
- 安全:`fs:write-binary` 落盘**不跟随 leaf 符号链接** —— 同名项是链接(可能指向 workspace 外,如
  `README.md -> ~/.ssh/authorized_keys`)时替换链接本身为普通文件,链接目标不受影响;同名普通文件照旧静默覆盖;
  编辑器保存 `fs:write-file` 仍写穿链接(`drop-write-no-follow.spec.ts`)
- `performDrop` 有界并发读写(在途写入/arrayBuffer ≤ 上界);同目标路径(NFC 折叠;macOS / Windows 另折叠大小写,Linux 大小写敏感不折叠)按输入顺序串行,后项覆盖前项;按目标键分组为 worker 任务,同键链不阻塞后续异键文件;written/failed 按输入顺序汇总

### `folder-tree-row-drop-overlay.spec.tsx`(jsdom + 真实 headless-tree)
- OS 文件 drop 到具体行(库行 onDrop 会 stopPropagation,浏览器 drop 后不派发 dragleave)→ DropOverlay 消失
- drop 到行后再次拖入 → overlay 出现;拖离 → 消失(拖拽计数已归零)
- 拖过目录行后在空白处松手 → 落点为 DropOverlay 显示的该目录(非 root);捕获阶段复位 hoverTarget 前先存落点,
  冒泡阶段读存值 —— 真实浏览器两阶段监听之间有 microtask checkpoint,测试用 at-target flushSync 模拟
- 进入 / 离开计数不靠严格配对(第 315 轮,同第 164 轮 `tree-config.ts` 做法;VSCode `DragAndDropObserver` 离开即清理):Finder 拖入途中
  滚动树,光标下的行被虚拟列表卸载 → 该行 dragleave 发给已脱离文档的节点、冒泡不到面板,修前计数偏高,离开窗口 / Esc / 放到别处后
  覆盖层一直不消失。现在 dragleave 的 `relatedTarget` 为空(离开窗口 / Esc 取消)或不在资源管理器内 → 直接复位;所在窗口的
  `drop` / `dragend`(冒泡阶段,在本面板捕获阶段读完落点之后)也复位。e2e `tests/e2e/explorer-drag-state.spec.ts`
  「Finder 拖入途中滚动树(光标下的行被卸载)后 …」
- 进入 / 离开计数只认 DOM 上位于面板内的事件(第 316 轮):标题栏「⋯」菜单 DOM 上 portal 到 body、React 树上是资源管理器后代,
  其 dragenter / dragleave 经 React 冒泡到面板,与 dragleave 按 DOM 判 `relatedTarget` 的口径不一致 —— 修前「⋯」菜单开着时拖入,
  经过菜单回到树,菜单的 dragleave 把刚进入的行减回 0,之后覆盖层与落点高亮不再出现。现在来自 portal 的冒泡事件(`target` 不在面板
  DOM 内)不计数。e2e `tests/e2e/explorer-drag-state.spec.ts`「「⋯」菜单开着时 Finder 拖入 …」

### `drop-target-highlight.spec.tsx`(jsdom + 真实 headless-tree;e2e `tests/e2e/explorer-drop-target-highlight.spec.ts`)
落点高亮跟随实际落点(VSCode `explorerViewer.ts` `FileDragAndDrop.onDragOver`:文件目标 `TreeDragOverBubble.Up` 到父文件夹,
文件夹目标 bubble Down → 反馈画在落点文件夹行及其可见子项整块;落点是根 → 整个列表)。修前经过文件行只高亮该文件行。
- Finder 拖入经过子目录里的文件 / 经过文件夹 → 该文件夹行 + 其可见子项高亮
- Finder 拖入经过根下的文件 → 不单独高亮行(落点是根,整面板 DropOverlay 表示)
- 树内拖动经过子目录里的文件 → 父文件夹块高亮;经过根下的文件 → 整个列表高亮(同行的落点样式:`bg-accent/30` + 内嵌 `ring-accent/60`,
  高对比主题下靠轮廓可见;VSCode HC 的 `list.dropBackground` 为 null),不单独高亮该文件行
- 树内拖动经过不能放的行(拖到自身 / 文件夹拖到自己子树)→ 不显示落点反馈,上一个落点的高亮收起;再经过能放的行恢复
  (headless-tree 在 canDrop 为假时不清上一次的 `dragTarget`,FolderTree 记下这个过期落点不画;VSCode `handleDragOver` 对这些情况返回 false)
- 刻意差异:树内拖动经过空白处(落点同样是根)不加整树高亮(维持原样,只修经过行时的反馈)
- 刻意差异:拖回原父文件夹(非复制)仍显示落点反馈、松手不动(VSCode 不显示反馈)—— `tree-config.ts` canDrop 刻意放行此情况
  (拦掉会让库的 `getDragTarget` 递归把落点解析成上一级目录),高亮与 canDrop 一致

### 只在树列表区域接收拖放(第 292 轮 B 组;`non-tree-area-drop.spec.tsx`,jsdom + 真实 headless-tree)
对齐 VSCode `paneview.ts` PaneDraggable(视图标题栏只接收视图面板拖动)与 `explorerViewer.ts` FileDragAndDrop(「拖到根」只在列表本身空白处)。
拖放监听挂在包住标题栏 / 查找条的外层容器上,但只有落点在树列表区域(滚动容器内:树行或树内空白 / 空状态)才接收。
修前放到标题文字 / 查找框按「拖到根目录空白处」处理:弹「将 a.ts 移到工作区根目录?」,勾过「不再询问」则静默移动。
- 树内拖动到标题栏 / 查找框(含按 ⌥ 复制)→ dragover 不 preventDefault(禁止光标),不移动、不复制、不弹确认
- 树内拖动到树内空白处 → 仍按根目录处理(先确认)
- Finder 拖到标题栏 → 不显示「放下以上传」覆盖层、不导入、不 stopPropagation,交给窗口级处理在编辑器里打开(`os-file-drop`
  「放到编辑区以外」同口径;刻意差异:VSCode 工作台 body 级 dragover / drop 只 stop,放到视图标题栏无动作)
- e2e:`tests/e2e/explorer-drop-confirm.spec.ts`「树内拖文件到资源管理器标题栏 / 查找框」、`tests/e2e/os-file-drop.spec.ts`「拖到资源管理器标题栏」

### 右键菜单开着时从 Finder 拖到树(第 139 轮 A2)
- 资源管理器 / 终端 / tab 等 Radix 右键菜单开着时拖入:进入窗口即关闭菜单(`os-file-drop/menu-open-drag.spec.tsx`),
  之后落到文件夹行照常复制进该文件夹,不再落到窗口级 drop(修前:文件在编辑器打开、文件夹直接换掉工作区)。
  e2e `tests/e2e/os-file-drop.spec.ts`「资源管理器右键菜单开着时从 Finder 拖到树的文件夹行」

### 拖动状态(第 163 轮;`stale-drag-state.spec.tsx`,jsdom + 真实 headless-tree;e2e `tests/e2e/explorer-drag-state.spec.ts`)
对齐 VSCode `explorerViewer.ts` FileDragAndDrop(Finder 拖入一律按本次 DataTransfer 走外部导入)与 `listWidget.ts`(拖动开始不改选中)。
实现:`tree-config.ts` `explorerDragStateFeature`。
- 拖动途中源行被虚拟列表卸载(滚走)后取消 / 放到树外:headless-tree 只在 window `dragend` 清 `dnd.draggedItems`,而 dragend
  发给已脱离文档的源行、不冒泡到 window → 修前状态残留,下一次 Finder 拖到文件夹弹「将 X 移到 Y」(关掉确认则静默移动旧文件)。
  现在:(a) dragstart 时在源行元素上直接挂 `dragend`(脱离文档也收得到),window 捕获阶段 `dragend` 照清,window 捕获阶段 `drop`
  (落在树外 / 编辑区等)在本轮各 drop 处理读完后清;(b) dragenter / dragover / drop 带 `Files` 而无本树拖动标记
  (`application/x-continuo-paths`)→ 外部导入,残留的 draggedItems 作废(行 / 树容器的处理在库之前作废,window 捕获阶段兜住面板自身)。
- Finder 拖动经过树、没在树上放下(拖出窗口 / 放到树外或树的空白处 / Esc 取消):库只在行 dragover 写 `dnd` 落点,离开行只清成
  `{}`(对象仍非空)、放到空白处(根)也不清,而库的 ↑ / ↓、`tree-keyboard.ts` 的 PageUp / PageDown、查找模式截住方向键
  都以 `dnd` 非空判断「拖动中」→ 修前之后方向键 / PageDown 全部失效。现在 window 捕获阶段数 dragenter / dragleave(同 VSCode
  `DragAndDropObserver` 计数),归零或 drop / dragend 后等库的行 dragleave 收尾(150ms),仍无拖动进行中、无树内被拖项 → `dnd` 清成
  null;拖动仍在窗口里(移到另一行)不清落点。e2e `tests/e2e/explorer-foreign-drag-keyboard.spec.ts`。
  计数不靠严格配对(第 164 轮):dragleave 的 `relatedTarget` 为空(离开窗口 / Esc 取消,Chromium 拖动事件带 relatedTarget)直接归零
  —— 拖动途中光标下元素被卸载(如右键菜单开着时外部拖入,`menu-surface` 在 dragenter 卸载菜单内容)时,发给已脱离文档的旧目标的
  dragleave 不冒泡到 window,修前计数偏高、离开窗口后归不了零,方向键仍失效。
  已知:只数主窗口 `window` 的事件(与上面各 window 监听同口径),资源管理器在弹出窗口里时不覆盖。
- 拖动开始不改选中(`draggedItemOverwritesSelection: false`):拖未选中的行 → 只拖它本身、原选中集不变;拖选中集里的行 → 拖整个选中集。
  修前库在 dragstart `setSelectedItems([item])`,取消拖动后多选丢失。

## 不在本主题验证

- React DnD 事件实际触发(留 E2E 手动)
- hover 行高亮(留 E2E)
- IPC writeBinary 真跨进程(留 E2E,但 schema 通过 fs-ipc-bridge 风格补)
- 文件夹递归复制(留下里程碑)
