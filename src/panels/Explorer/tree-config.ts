// headless-tree 配置工厂(Step 4)。
// 纯逻辑层,不依赖 React;UI 组件 import 后传给 useTree。
// fs 通过 deps 注入便于单测,默认调 coApi.fs(由调用方在 deps 注入).

import {
  basename,
  dirname,
  isCaseSensitiveFsRuntime,
  isDestInsideSource,
  renameInputError,
  type RenameInputError,
} from './path-utils';
import { hasFiles } from '@/lib/window-drop'; // 边界(E225,E224 兄弟):共享早停 hasFiles 替代 types.includes('Files')
import { splitPathSegments, stripRootPrefix } from '@/lib/path-cross';
import { hasExplorerDrag, setExplorerDragData } from '@/lib/explorer-drag';
import { isImeComposing } from '@/design/ime';
import {
  asyncDataLoaderFeature,
  dragAndDropFeature,
  expandAllFeature,
  hotkeysCoreFeature,
  renamingFeature,
  selectionFeature,
  type DragTarget,
  type FeatureImplementation,
  type ItemInstance,
  type SetStateFn,
  type TreeConfig,
  type TreeInstance,
} from '@headless-tree/core';
import type { FileEntry, IpcResult } from '@/lib/fs/types';
import { sortExplorerEntries, type ExplorerSortOrder } from './explorer-sort';
import { expandSelectionTo, focusAndAnchor } from './tree-keyboard';

// 仅依赖 listDir 的最小 fs api 形状,便于 spec mock
export interface FsForTree {
  listDir: (
    path: string,
  ) => Promise<IpcResult<ReadonlyArray<FileEntry>>>;
}

export interface CreateTreeConfigDeps {
  root: string;
  fs: FsForTree;
  /**
   * spec 注入断言;默认 console.warn。列子项失败时第三参 = 该目录(调用方据此让根目录失败只走内联提示)。
   */
  onIpcWarn?: (message: string, code: string, childrenOf?: string) => void;
  /**
   * 是否显示 . 开头的项(explorer.showHiddenFiles),每次列子项时读取;缺省全显示。
   * 在 loader 层过滤而非只在渲染时过滤:headless-tree 的 ↑/↓/Home/End、全选、Shift 范围选都基于
   * tree.getItems(),只在渲染时过滤会让焦点 / 选中落到看不见的隐藏项上(键盘 Delete 删掉它)。
   * 切换后由调用方刷新已加载目录。
   */
  showHidden?: () => boolean;
  /** 排序方式(explorer.sortOrder),每次列子项时读取;缺省 default(listDir 原序)。切换后由调用方刷新已加载目录。 */
  sortOrder?: () => ExplorerSortOrder;
  /**
   * 每次 getChildrenWithData 的结果:成功 null,失败 { code, message }。失败时 loader 仍返回 [],
   * 调用方据此区分「读取失败」与「空目录」(FolderTree 用于根目录的失败态 + 重试)。成功时另给原始列表(未按隐藏 / 排序处理)。
   */
  onChildrenLoad?: (
    itemId: string,
    failure: { code: string; message: string } | null,
    entries?: readonly FileEntry[],
  ) => void;
  /**
   * 每次 getChildrenWithData 发出读取前(与随后的 onChildrenLoad 一一对应)。headless-tree 有的读取不进 loadingItemChildrens
   *(首次展开读完、缓存已写入后又读一次),调用方据此判断读取在途。
   */
  onChildrenLoadStart?: (itemId: string) => void;
  /** 用户在 inline rename input 按 Enter 时触发(headless-tree renamingFeature). */
  onRename?: (item: ItemInstance<FileEntry>, newName: string) => void;
  /** 内部多选拖动 → drop 到目标(目录或文件→父目录). 业务侧执行 fs.move. */
  onDropItems?: (
    items: ItemInstance<FileEntry>[],
    destDir: string,
  ) => void;
  /** 外部 OS 文件拖入 row 上 → drop 到目标(目录或文件→父目录). */
  onDropForeign?: (
    dataTransfer: DataTransfer,
    destDir: string,
  ) => void;
  /** 受控展开状态:接 store.expandedPaths 时由 FolderTree 注入。 */
  expandedItems?: string[];
  setExpandedItems?: SetStateFn<string[]>;
  /** 键盘导航焦点跳到虚拟窗口外时滚动到该行(headless-tree updateDomFocus / item.scrollTo 调用)。 */
  scrollToItem?: (item: ItemInstance<FileEntry>) => void;
  /**
   * 该项此刻显示在树里(不在折叠的目录下、未被查找筛掉):拖动的项与键盘 / 右键动作同口径,只取显示中的选中项(见 shownSelectedItems)。
   */
  isItemShown?: (itemId: string) => boolean;
}

/**
 * 显示中的行 id 集合(按行数组引用缓存:同一批行只建一次)。isItemShown 对每个选中项各查一次:逐行线性找按选中数 × 行数增长
 *(全选几千行后拖动卡住数秒,headless-tree 的 getId 不便宜)。
 */
export function shownIdLookup(getItems: () => readonly ItemInstance<FileEntry>[]): (itemId: string) => boolean {
  let cached: { items: readonly ItemInstance<FileEntry>[]; ids: ReadonlySet<string> } | null = null;
  return (itemId) => {
    const items = getItems();
    if (cached?.items !== items) cached = { items, ids: new Set(items.map((it) => it.getId())) };
    return cached.ids.has(itemId);
  };
}

/** createTreeConfig 产出的配置:库的 TreeConfig 加 Continuo 自有字段(功能实现经 tree.getConfig() 读)。 */
export type ExplorerTreeConfig = TreeConfig<FileEntry> & { readonly isItemShown?: (itemId: string) => boolean };

/**
 * 显示中的选中项(VSCode 折叠目录 / 查找筛选后看不见的项不跟着拖动;同 focusedActionTargets、右键 getSelectedPaths):此前按下已选中的
 * 行拖动,看不见的已选项(折叠前选中的子项、被筛掉的项)一起被移动 / 拖出。
 */
function shownSelectedItems(tree: TreeInstance<FileEntry>): ItemInstance<FileEntry>[] {
  const selected = tree.getSelectedItems();
  const isShown = (tree.getConfig() as ExplorerTreeConfig).isItemShown;
  return isShown ? selected.filter((s) => isShown(s.getId())) : selected;
}

const INDENT = 16;

// 窄类型 dataLoader 接口(头部 TreeDataLoader 是两种形态的 union,
// spec 直接访问 getChildrenWithData 时 TS 不会窄化)。
// 单独导出便于 spec 无 cast 测试。
export interface FileTreeDataLoader {
  getItem: (itemId: string) => Promise<FileEntry>;
  getChildrenWithData: (
    itemId: string,
  ) => Promise<FileTreeChild[]>;
}

type FileTreeChild = { id: string; data: FileEntry };
const EMPTY_TREE_CHILDREN: FileTreeChild[] = [];

export function buildTreeChildrenWithData(
  entries: readonly FileEntry[],
): FileTreeChild[] {
  if (entries.length === 0) return EMPTY_TREE_CHILDREN;
  const out = new Array<FileTreeChild>(entries.length);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    out[i] = { id: entry.path, data: entry };
  }
  return out;
}

/**
 * 目录刷新比对(性能):新 listDir 结果与已缓存子项在树显示依赖的字段上是否完全一致 —— 顺序、path(=id)、
 * name(含隐藏判定)、isDirectory、isSymlink。size / mtime / ctime 不比较:行不显示,且按 FileEntry 契约
 * 本就是列目录时的快照。一致则刷新可跳过(原子保存只产生 rename 事件,但目录列表不变)。
 */
export function sameTreeChildren(
  cachedIds: readonly string[],
  cachedData: Readonly<Record<string, FileEntry | undefined>>,
  entries: readonly FileEntry[],
): boolean {
  if (cachedIds.length !== entries.length) return false;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    const old = cachedData[e.path];
    if (
      cachedIds[i] !== e.path ||
      old === undefined ||
      old.name !== e.name ||
      old.isDirectory !== e.isDirectory ||
      !old.isSymlink !== !e.isSymlink
    ) {
      return false;
    }
  }
  return true;
}

/** showHidden=false 时去掉 . 开头的项(无隐藏项时原样返回同一数组)。loader 与不经 loader 的刷新共用。 */
export function filterHiddenEntries(
  entries: readonly FileEntry[],
  showHidden: boolean,
): readonly FileEntry[] {
  if (showHidden || !entries.some((e) => e.name.startsWith('.'))) return entries;
  return entries.filter((e) => !e.name.startsWith('.'));
}

/** 列目录结果 → 树的子项顺序:按 showHidden 过滤后按排序方式排序。loader 与不经 loader 的刷新共用。 */
export function prepareTreeEntries(
  entries: readonly FileEntry[],
  showHidden: boolean,
  sortOrder: ExplorerSortOrder,
): readonly FileEntry[] {
  return sortExplorerEntries(filterHiddenEntries(entries, showHidden), sortOrder);
}

/**
 * path 在 showHidden=false 时是否不可见:相对 root 的任一段以 . 开头(隐藏项本身,或隐藏目录下的项)。
 * root 自身的路径段不计(工作区本身可以在 . 开头的目录里)。
 */
export function isHiddenWithinRoot(root: string, path: string): boolean {
  const rel = stripRootPrefix(root, path);
  for (const seg of splitPathSegments(rel, root)) if (seg.startsWith('.')) return true;
  return false;
}

export function findFileEntryByPath(
  entries: readonly FileEntry[],
  path: string,
): FileEntry | null {
  for (const entry of entries) {
    if (entry.path === path) return entry;
  }
  return null;
}

export function createDataLoader(deps: CreateTreeConfigDeps): FileTreeDataLoader {
  const {
    root,
    fs,
    onIpcWarn = (m, c) => console.warn('[explorer-tree]', m, c),
    onChildrenLoad,
    onChildrenLoadStart,
    showHidden,
    sortOrder,
  } = deps;

  return {
    getItem: async (itemId) => {
      // root 没有父目录,直接构造
      if (itemId === root) {
        return { path: itemId, name: basename(itemId), isDirectory: true };
      }
      // 非 root:从父目录的 listDir 找。getChildrenWithData 一般已 cache,
      // 这里是 cache miss 的兜底路径
      const parent = dirname(itemId);
      try {
        const r = await fs.listDir(parent);
        if (!r.ok) {
          onIpcWarn(`getItem: listDir failed for ${parent}: ${r.message}`, r.code);
        } else {
          const found = findFileEntryByPath(r.data, itemId);
          if (found) return found;
        }
      } catch (err) {
        onIpcWarn(
          `getItem: listDir threw for ${parent}: ${(err as Error).message}`,
          'IPC_HANDLER_ERROR',
        );
      }
      // 兜底:返回最小信息(name 用 basename,假定非目录)
      return { path: itemId, name: basename(itemId), isDirectory: false };
    },

    getChildrenWithData: async (itemId) => {
      onChildrenLoadStart?.(itemId);
      try {
        const r = await fs.listDir(itemId);
        if (!r.ok) {
          onIpcWarn(`listDir failed for ${itemId}: ${r.message}`, r.code, itemId);
          onChildrenLoad?.(itemId, { code: r.code, message: r.message });
          return EMPTY_TREE_CHILDREN;
        }
        onChildrenLoad?.(itemId, null, r.data);
        return buildTreeChildrenWithData(
          prepareTreeEntries(r.data, showHidden?.() ?? true, sortOrder?.() ?? 'default'),
        );
      } catch (err) {
        const message = (err as Error).message;
        onIpcWarn(`listDir threw for ${itemId}: ${message}`, 'IPC_HANDLER_ERROR', itemId);
        onChildrenLoad?.(itemId, { code: 'IPC_HANDLER_ERROR', message });
        return EMPTY_TREE_CHILDREN;
      }
    },
  };
}

/**
 * 提交重命名并退出:库 `completeRenaming` 去掉末尾的 `updateDomFocus`。后者在定时器里抓住当时的焦点项
 * (原项)轮询 500ms 等它挂载,改名成功、父目录刷新后旧 id 永不再出现 → 把焦点重置到首项,盖掉
 * FolderTree 对改名后新项的定位(VSCode:焦点留在改名后的项)。焦点去向由调用方决定。
 */
export function commitRenaming<T>(tree: TreeInstance<T>): void {
  const item = tree.getRenamingItem();
  if (item) tree.getConfig().onRename?.(item, tree.getRenamingValue());
  tree.applySubStateUpdate('renamingItem', null);
}

/**
 * 正在重命名的项按输入值的实时校验(空名 / 同目录重名 / 非法名;见 path-utils.renameInputError)。同目录其它项取树里
 * 已加载的兄弟(重命名的项可见,其父目录必已列出)。行内提示、Enter 拦截、失焦放弃共用。
 */
export function renameErrorFor(item: ItemInstance<FileEntry>, raw: string): RenameInputError | null {
  const siblings: string[] = [];
  for (const child of item.getParent()?.getChildren() ?? []) {
    const name = child.getItemData()?.name;
    if (name !== undefined) siblings.push(name);
  }
  return renameInputError(raw, item.getItemData().name, siblings, !isCaseSensitiveFsRuntime());
}

/**
 * 输入框失焦:输入有效 → 提交(VSCode 失焦即完成重命名);无效 → 放弃,不弹错(VSCode:失焦按 isInputValid 决定)。
 * 都不调库的 abortRenaming / completeRenaming:它们随后的 updateDomFocus 会把焦点从用户刚点的地方拉回树行。
 */
export function finishRenamingOnBlur(tree: TreeInstance<FileEntry>): void {
  const item = tree.getRenamingItem();
  if (item && renameErrorFor(item, tree.getRenamingValue()) !== null) {
    tree.applySubStateUpdate('renamingItem', null);
    return;
  }
  committingOnBlur = true;
  try {
    commitRenaming(tree);
  } finally {
    committingOnBlur = false;
  }
}

let committingOnBlur = false;

/**
 * 正在进行的重命名提交是否由输入框失焦触发(onRename 内同步读取)。失焦 = 用户已把焦点移到别处(点进 / ⌘1 进编辑器、⌘B 隐藏
 * 侧栏):改名成功后只选中新项、不把 DOM 焦点拉回树。不能按提交时的焦点元素判断 —— 失焦期间焦点暂落 body,随后被移到的编辑器
 * 也可能因改名换 id 重挂载而再次落到 body,与「本就在树内」无从区分。
 */
export function isRenameCommittingOnBlur(): boolean {
  return committingOnBlur;
}

/**
 * 「全部展开」不跟随符号链接目录(VSCode 同款:链接目录可手动逐层展开,批量展开不进链接)。链接目录是可展开
 * 文件夹(listDir 浅层按目标类型标 isDirectory),指向上级 / 自身的循环链接若随 expandAll 递归会无穷展开。
 * 覆盖库 item.expandAll:链接项直接跳过。
 */
export const skipSymlinkExpandAllFeature: FeatureImplementation<FileEntry> = {
  key: 'skip-symlink-expand-all',
  deps: ['expand-all'],
  itemInstance: {
    expandAll: async ({ item, prev }, cancelToken) => {
      if (item.getItemData()?.isSymlink) return;
      await prev?.(cancelToken);
    },
  },
};

/** 合并重建的时间窗(约一帧):窗内的 rebuildTree 合成一次,仍逐批显示进度。 */
const REBUILD_COALESCE_MS = 16;

interface RebuildBatch {
  /** 进行中的「全部展开」层数(可重叠)。 */
  depth: number;
  dirty: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** 最近一次 rebuildTree 拿到的库实现(合并后补做时调用)。 */
  prev: (() => void) | undefined;
}
const rebuildBatches = new WeakMap<object, RebuildBatch>();
/** 树外还在进行的目录读取数(FolderTree 的 refreshParent:读回后 updateCachedChildrenIds 也会重建),见 setPendingDirReadsProbe。 */
const pendingDirReads = new WeakMap<object, () => number>();

/**
 * 登记「树外还有几个目录在读」:还有别的在读时,读回的那个触发的重建与库加载一样合并(排序方式 / 显示隐藏文件切换、
 * 侧栏重新显示时逐个刷新已加载的目录,1000 个展开的文件夹逐个重建约 12 秒)。读回的那个须在调用前已从计数里去掉。
 */
export function setPendingDirReadsProbe(tree: object, probe: () => number): void {
  pendingDirReads.set(tree, probe);
}

function rebuildBatchOf(tree: object): RebuildBatch {
  let batch = rebuildBatches.get(tree);
  if (!batch) {
    batch = { depth: 0, dirty: false, timer: null, prev: undefined };
    rebuildBatches.set(tree, batch);
  }
  return batch;
}

function flushRebuild(batch: RebuildBatch): void {
  if (batch.timer !== null) clearTimeout(batch.timer);
  batch.timer = null;
  batch.dirty = false;
  batch.prev?.();
}

/**
 * 批量加载 / 展开期间合并重建(perf):库每读回一个目录(loadChildrenIds)、「全部展开」每展开一个目录都 rebuildTree 把整棵已展开的树
 * 重新扁平化,D 个目录累计 O(D × 行数)—— 恢复上次的展开状态、刷新资源管理器(逐个 invalidateChildrenIds)、全部展开在
 * 1000 个文件夹时都卡数秒(全部展开在子项已加载时全程在微任务里跑,界面冻结)。还有别的目录在读(loadingItemChildrens 里除当前这个
 * 还有别的)或「全部展开」进行中时,rebuildTree 只记脏、每 REBUILD_COALESCE_MS 最多重建一次(异步加载时仍逐批显示进度);
 * 最后一个目录读回、全部展开结束时同步重建(VSCode AsyncDataTree 子项到齐后批量渲染、递归展开一次 splice,代价与行数成正比)。
 */
export const batchedExpandAllFeature: FeatureImplementation<FileEntry> = {
  key: 'batched-expand-all',
  deps: ['expand-all', 'async-data-loader'],
  treeInstance: {
    rebuildTree: ({ tree, prev }) => {
      const batch = rebuildBatchOf(tree);
      batch.prev = prev;
      // 库在读回的目录仍在 loadingItemChildrens 里时调 rebuildTree:多于 1 个 = 还有别的目录在读
      const loading = tree.getState().loadingItemChildrens?.length ?? 0;
      const external = pendingDirReads.get(tree)?.() ?? 0;
      if (batch.depth === 0 && loading <= 1 && external === 0) {
        flushRebuild(batch);
        return;
      }
      batch.dirty = true;
      batch.timer ??= setTimeout(() => {
        batch.timer = null;
        if (batch.dirty) flushRebuild(batch);
      }, REBUILD_COALESCE_MS);
    },
    expandAll: async ({ tree, prev }, cancelToken) => {
      const batch = rebuildBatchOf(tree);
      batch.depth += 1;
      try {
        await prev?.(cancelToken);
      } finally {
        batch.depth -= 1;
        if (batch.depth === 0 && (batch.dirty || batch.timer !== null)) flushRebuild(batch);
      }
    },
  },
};

/** 延后聚焦等焦点行挂载:每 20ms 检查一次,最多等 500ms(与库 updateDomFocus 相同)。 */
const DOM_FOCUS_POLL_MS = 20;
const DOM_FOCUS_POLL_TIMEOUT_MS = 500;

/**
 * 库 updateDomFocus 在定时器里聚焦焦点行(状态经 React 下次渲染才更新;首次检查在 20ms 后),期间焦点若已被移出树
 *(↓ 后立即 Enter 打开文件、编辑器下一帧获焦),到点仍无条件聚焦焦点行 → 焦点被拉回树。覆盖它:行为同库(先 scrollToItem,
 * 等焦点行挂载后聚焦,等不到回落首项),但安排时焦点在树内、到点时焦点已在树外的元素上 → 放弃(VSCode 列表同步移 DOM 焦点,
 * 不存在延后抢焦点)。安排时焦点不在树内(如对话框关闭后、聚焦树的命令)照旧聚焦;焦点落到 body(焦点行被卸载)照旧聚焦。
 */
export const guardedDomFocusFeature: FeatureImplementation<FileEntry> = {
  key: 'guarded-dom-focus',
  treeInstance: {
    updateDomFocus: ({ tree }) => {
      const container = tree.getElement();
      const doc = container?.ownerDocument ?? document;
      const startedInTree = !!container && container.contains(doc.activeElement);
      const focusLeftTree = () => {
        const active = doc.activeElement;
        return startedInTree && active !== null && active !== doc.body && !tree.getElement()?.contains(active);
      };
      setTimeout(() => {
        if (focusLeftTree()) return;
        let focusedItem = tree.getFocusedItem();
        tree.getConfig().scrollToItem?.(focusedItem);
        let waited = 0;
        const timer = setInterval(() => {
          waited += DOM_FOCUS_POLL_MS;
          // 等待期间树焦点项被改了(如拖动移动已打开的文件后「跟随活动编辑器」移到移动后的项)→ 改聚焦最新的焦点项,
          // 不把 DOM 焦点落到过时的行上、与树焦点 / 选中分离(库在定时器开始时取一次焦点项)。
          const latest = tree.getFocusedItem();
          if (latest.getId() !== focusedItem.getId()) {
            focusedItem = latest;
            tree.getConfig().scrollToItem?.(focusedItem);
          }
          if (focusedItem.getElement() === null && waited < DOM_FOCUS_POLL_TIMEOUT_MS) return;
          clearInterval(timer);
          if (focusLeftTree()) return;
          const focusedElement = focusedItem.getElement();
          if (focusedElement) {
            focusedElement.focus();
            return;
          }
          const first = tree.getItems()[0];
          first?.setFocused();
          first?.getElement()?.focus();
        }, DOM_FOCUS_POLL_MS);
      });
    },
  },
};

/**
 * 拖出树(到编辑器组 / 终端 / 应用外):dragstart 时写入被拖各项的路径(见 @/lib/explorer-drag;BDD:
 * src/__tests__/explorer-drag-out/)。被拖的项与 explorerDragStateFeature 同口径:按下的行在选中集里 → 整个选中集,
 * 否则只有它。库的 createForeignDragObject 只能写一种格式,这里包一层库的 onDragStart。
 */
export const explorerDragOutFeature: FeatureImplementation<FileEntry> = {
  key: 'explorer-drag-out',
  deps: ['drag-and-drop'],
  itemInstance: {
    getDragHandleProps: ({ tree, item, prev }) => {
      const props = prev?.() ?? {};
      const onDragStart = props.onDragStart as ((e: DragEvent) => void) | undefined;
      return {
        ...props,
        onDragStart: (e: DragEvent) => {
          const selected = shownSelectedItems(tree);
          const items = selected.some((s) => s.getId() === item.getId()) ? selected : [item];
          onDragStart?.(e);
          // React 合成事件 preventDefault 后 defaultPrevented 字段不更新,以 isDefaultPrevented() 为准
          const prevented =
            (e as { isDefaultPrevented?: () => boolean }).isDefaultPrevented?.() ?? e.defaultPrevented;
          if (prevented || !e.dataTransfer) return;
          setExplorerDragData(
            e.dataTransfer,
            items.map((it) => ({ path: it.getId(), isDirectory: it.isFolder() })),
          );
          // VSCode explorerViewer getDragLabel:单项为名称,多项为数量
          applyDragImage(e, items.length === 1 ? items[0]!.getItemName() : String(items.length));
        },
      };
    },
  },
};

/** 拖动预览标签(VSCode dnd.css .monaco-drag-image:list.activeSelection 底色 / 前景、focusOutline 内描边、圆角、最宽 120px 省略)。 */
const DRAG_IMAGE_CLASS_NAME =
  'absolute inline-block max-w-[120px] truncate rounded-[10px] bg-accent-fill px-[7px] py-px text-xs text-on-accent-fill outline -outline-offset-1 outline-focus-ring';

/**
 * Ported from microsoft/vscode src/vs/base/browser/ui/dnd/dnd.ts applyDragImage (MIT):临时标签放进拖动源所在文档
 * (popout 子窗画在子窗),setDragImage 截图后下一轮任务移除。
 */
function applyDragImage(e: DragEvent, label: string): void {
  if (!e.dataTransfer) return;
  const doc = (e.currentTarget as Node | null)?.ownerDocument ?? document;
  const dragImage = doc.createElement('div');
  dragImage.className = DRAG_IMAGE_CLASS_NAME;
  dragImage.textContent = label;
  doc.body.appendChild(dragImage);
  e.dataTransfer.setDragImage(dragImage, -10, -10);
  setTimeout(() => dragImage.remove(), 0);
}

/** 本次拖动是外部 OS 文件(Finder 等):带 Files 且没有本树拖动标记(树内拖动只写 EXPLORER_DRAG_MIME 等,不写 Files)。 */
export function isForeignFileDrag(dataTransfer: DataTransfer | null | undefined): boolean {
  return dataTransfer != null && hasFiles(dataTransfer) && !hasExplorerDrag(dataTransfer);
}

interface DragStateDataRef {
  dragStateListenersOff?: () => void;
}

/**
 * 取消库的「拖动悬停文件夹 500ms 自动展开」定时器(openOnDropDelay)。库只在下一次悬停时清它,到点只比对拖拽码:
 * 悬停的行消失(目录被外部删除 / 改名:发给已脱离文档节点的 dragleave 不冒泡,拖拽码不变)或拖动已结束而没有 dragleave 时,
 * 到点仍会展开 —— 把已不存在的路径写进展开集合并持久化,同名目录再出现时直接是展开的。
 */
export function cancelDragAutoExpand(tree: TreeInstance<FileEntry>): void {
  clearTimeout(tree.getDataRef<{ autoExpandTimeout?: ReturnType<typeof setTimeout> }>().current.autoExpandTimeout);
}

/** 拖动悬停的落点行(没有 = null)。 */
export function dragHoverTargetId(tree: TreeInstance<FileEntry>): string | null {
  const target = tree.getState().dnd?.dragTarget;
  return target && 'item' in target && target.item ? target.item.getId() : null;
}

/** 清掉树内拖动的残留(draggedItems 等);没有在拖的项时不动库为 Finder 拖入记的落点。 */
function clearStaleDrag(tree: TreeInstance<FileEntry>): void {
  if (tree.getState().dnd?.draggedItems) tree.applySubStateUpdate('dnd', null);
}

/** 库的行 dragleave 在 100ms 后才把落点清成 `{}`(对象仍非空);Finder 拖动收尾晚于它清。 */
const FOREIGN_DRAG_SETTLE_MS = 150;

/**
 * 树内拖动状态的生命周期(BDD:src/__tests__/explorer-dropzone/ 的「拖动状态」一节)。
 *
 * 库只在 window 的 dragend 清 dnd.draggedItems:拖动途中源行被虚拟列表卸载后,dragend 发给已脱离文档的节点、不冒泡到
 * window → draggedItems 残留,下一次 Finder 拖入被库当成树内拖动(弹「将 X 移到 Y」/ 关掉确认后静默移动旧文件)。
 * VSCode 的 Finder 拖入一律走外部导入(explorerViewer.ts FileDragAndDrop.drop:按本次 DataTransfer 判定来源)。两层:
 *   (a) 结束即清:dragstart 时在源行元素上直接挂 dragend(脱离文档也收得到);window 捕获阶段 dragend 照清;
 *       window 捕获阶段 drop(拖到树外 / 编辑区等)在本轮各 drop 处理读完后清。
 *   (b) 按本次 DataTransfer 判定:dragenter / dragover / drop 带 Files 而无本树拖动标记 → 外部导入,残留 draggedItems 作废
 *       (行与容器的处理在库之前作废;window 捕获阶段兜住面板容器自己的 drop 处理)。
 *
 * 拖动开始不改选中(VSCode:拖未选中项只拖该项,选中不变):draggedItemOverwritesSelection 关掉后,库对未选中的行会把
 * 原选中集当成被拖项 → 这里改回只拖该行本身;按下的行在选中集里仍拖整个选中集。
 *
 * Finder 拖动经过树的收尾:库只在行 dragover 写 dnd 落点,离开行只把落点清成 `{}`、放到树的空白处(根)也不清,而库的 ↑ / ↓、
 * tree-keyboard 的选中跟随 / PageUp / PageDown、查找模式截住方向键都以 dnd 非空判断「拖动中」→ 拖出窗口 / 放到别处 / Esc 取消
 * 后键盘导航失效。window 捕获阶段数 dragenter / dragleave(同 VSCode DragAndDropObserver 的计数):归零(离开窗口、Esc 取消)
 * 或 drop / dragend 后,等库的行 dragleave 收尾,仍没有拖动进行中且没有树内被拖项 → 把 dnd 清成 null。
 */
export const explorerDragStateFeature: FeatureImplementation<FileEntry> = {
  key: 'explorer-drag-state',
  deps: ['drag-and-drop'],
  onTreeMount: (tree) => {
    const clear = () => clearStaleDrag(tree);
    let depth = 0;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const settleForeign = () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        const dnd = tree.getState().dnd;
        if (depth === 0 && dnd && !dnd.draggedItems) tree.applySubStateUpdate('dnd', null);
      }, FOREIGN_DRAG_SETTLE_MS);
    };
    const onDragEnd = () => {
      depth = 0;
      cancelDragAutoExpand(tree);
      clear();
      settleForeign();
    };
    const onDrop = (e: DragEvent) => {
      depth = 0;
      cancelDragAutoExpand(tree);
      if (isForeignFileDrag(e.dataTransfer)) clear();
      // 树内拖动的 drop:行 / 容器 / 面板的处理在本轮同步读 draggedItems,读完再清(落在树外时没人清)。
      else setTimeout(clear, 0);
      settleForeign();
    };
    const onForeignOver = (e: DragEvent) => {
      if (isForeignFileDrag(e.dataTransfer)) clear();
    };
    const onDragEnter = (e: DragEvent) => {
      depth += 1;
      onForeignOver(e);
    };
    const onDragLeave = (e: DragEvent) => {
      // relatedTarget 为空 = 离开窗口(Chromium 拖动事件带 relatedTarget,离开窗口 / Esc 取消时为空):直接归零,不靠严格配对 ——
      // 拖动途中光标下元素被卸载(如外部拖入关掉右键菜单,menu-surface)时,发给已脱离文档的旧目标的 dragleave 不冒泡到 window,
      // 计数会偏高、离开窗口后归不了零。
      depth = e.relatedTarget == null ? 0 : Math.max(0, depth - 1);
      if (depth === 0) settleForeign();
    };
    window.addEventListener('dragend', onDragEnd, true);
    window.addEventListener('drop', onDrop, true);
    window.addEventListener('dragenter', onDragEnter, true);
    window.addEventListener('dragover', onForeignOver, true);
    window.addEventListener('dragleave', onDragLeave, true);
    tree.getDataRef<DragStateDataRef>().current.dragStateListenersOff = () => {
      clearTimeout(settleTimer);
      window.removeEventListener('dragend', onDragEnd, true);
      window.removeEventListener('drop', onDrop, true);
      window.removeEventListener('dragenter', onDragEnter, true);
      window.removeEventListener('dragover', onForeignOver, true);
      window.removeEventListener('dragleave', onDragLeave, true);
    };
  },
  onTreeUnmount: (tree) => {
    const ref = tree.getDataRef<DragStateDataRef>().current;
    ref.dragStateListenersOff?.();
    ref.dragStateListenersOff = undefined;
  },
  treeInstance: {
    getContainerProps: ({ tree, prev }, treeLabel) => {
      const props = prev?.(treeLabel) ?? {};
      const onDrop = props.onDrop as ((e: DragEvent) => unknown) | undefined;
      return {
        ...props,
        onDrop: (e: DragEvent) => {
          if (isForeignFileDrag(e.dataTransfer)) clearStaleDrag(tree);
          return onDrop?.(e);
        },
      };
    },
  },
  itemInstance: {
    getProps: ({ tree, prev }) => {
      const props = prev?.() ?? {};
      const onDragOver = props.onDragOver as ((e: DragEvent) => unknown) | undefined;
      const onDrop = props.onDrop as ((e: DragEvent) => unknown) | undefined;
      return {
        ...props,
        onDragOver: (e: DragEvent) => {
          if (isForeignFileDrag(e.dataTransfer)) clearStaleDrag(tree);
          return onDragOver?.(e);
        },
        onDrop: (e: DragEvent) => {
          if (isForeignFileDrag(e.dataTransfer)) clearStaleDrag(tree);
          return onDrop?.(e);
        },
      };
    },
    getDragHandleProps: ({ tree, item, prev }) => {
      const props = prev?.() ?? {};
      const onDragStart = props.onDragStart as ((e: DragEvent) => void) | undefined;
      return {
        ...props,
        onDragStart: (e: DragEvent) => {
          onDragStart?.(e);
          const dragged = tree.getState().dnd?.draggedItems;
          if (!dragged) return; // 库拒绝了这次拖动
          if (!item.isSelected()) {
            tree.applySubStateUpdate('dnd', (state) => ({ ...state, draggedItems: [item] }));
          } else {
            const shown = shownSelectedItems(tree);
            if (shown.length !== dragged.length) tree.applySubStateUpdate('dnd', (state) => ({ ...state, draggedItems: shown }));
          }
          const source = e.currentTarget as EventTarget | null;
          source?.addEventListener('dragend', () => clearStaleDrag(tree), { once: true });
        },
      };
    },
  },
};

export function createTreeConfig(
  deps: CreateTreeConfigDeps,
): ExplorerTreeConfig {
  // drop 落点归一化:目录 → 自身;文件 → 父目录
  const resolveDest = (target: DragTarget<FileEntry>): string => {
    const item = target.item;
    return item.isFolder() ? item.getId() : dirname(item.getId());
  };

  const config: ExplorerTreeConfig = {
    rootItemId: deps.root,
    indent: INDENT,
    getItemName: (item) => item.getItemData().name,
    isItemFolder: (item) => item.getItemData().isDirectory,
    dataLoader: createDataLoader(deps),
    onRename: deps.onRename,
    scrollToItem: deps.scrollToItem,
    isItemShown: deps.isItemShown,
    // headless-tree 默认不渲染 root 自身,只渲染已展开节点的 children。
    // root 必须显式 expand 才会触发 children 加载,否则 getItems() 返回 []。
    initialState: {
      expandedItems: [deps.root],
    },
    // 文件树 drop 语义:只允许 drop into folder(no reorder);
    // 不能 drop 到自身或自身子树(loop);drop 到 file → 进父目录
    canReorder: false,
    // hover 折叠的文件夹达到此阈值时自动展开,方便拖到深层子目录
    // (VSCode 同款)。headless-tree 默认 800ms,我们调到 500ms 更跟手。
    openOnDropDelay: 500,
    // 拖动开始不改选中(VSCode);被拖的项由 explorerDragStateFeature 校正为「未选中的行只拖它本身」。
    draggedItemOverwritesSelection: false,
    canDrop: (items, target) => {
      const destDir = resolveDest(target);
      for (const it of items) {
        const srcId = it.getId();
        // drop 到自身
        if (srcId === target.item.getId()) return false;
        // 目录 drop 到自身子树:srcId 是 destDir 的祖先(含相等)。跨平台(复查 P2):基于
        // path-cross.isSameOrInsidePath —— 此前大小写敏感,Windows 源/目标仅大小写不同时误判可 drop。
        // 与批量传输漏斗(粘贴同走)共用 isDestInsideSource。
        if (isDestInsideSource(srcId, destDir)) return false;
      }
      // 注意:dirname(srcId) === destDir(拖到当前父目录 = no-op)在这里 *不* 拦,
      // 否则 headless-tree 的 getDragTarget(canReorder=false)会因 canBecomeSibling=false
      // 递归到 parent 把 target 解析回源的当前父目录,反而触发整体 silent fail。
      // 实际处理时由 transferEntriesInto 按 src parent === destDir skip(VSCode 同款)。
      return true;
    },
    onDrop: (items, target) => {
      deps.onDropItems?.(items, resolveDest(target));
    },
    canDropForeignDragObject: (dataTransfer) =>
      hasFiles(dataTransfer),
    canDragForeignDragObjectOver: (dataTransfer) =>
      hasFiles(dataTransfer),
    onDropForeignDragObject: (dataTransfer, target) => {
      deps.onDropForeign?.(dataTransfer, resolveDest(target));
    },
    // IME:renamingFeature 的 completeRenaming / abortRenaming 只按 e.code 匹配 Enter / Escape、不看
    // isComposing(isEnabled 只拿 tree 拿不到事件)→ 覆盖 handler,组合中的按键(确认候选 / 取消组合)
    // 直接忽略。注意 hotkeys-core 1.6.3 匹配阶段是 {...presets, ...hotkeys} 浅合并整条(执行阶段才逐字段
    // 合并),故必须照抄 preset 的 hotkey / allowWhenInputFocused / isEnabled,只写 handler 会让匹配崩溃。
    hotkeys: {
      // → 对齐 VSCode list.expand(when: 可展开 || 有子项):折叠的目录 → 展开;已展开且有子项 → 焦点到第一个子项;
      // 文件 / 已展开的空目录 → 无动作(库默认 expandOrDown 在这两种情况下移到下一行)。
      expandOrDown: {
        hotkey: 'ArrowRight',
        canRepeat: true,
        handler: (_e, tree) => {
          const item = tree.getFocusedItem();
          if (!item.isFolder()) return;
          if (!item.isExpanded()) {
            item.expand();
            return;
          }
          const below = item.getItemBelow();
          if (below === undefined || below.getParent()?.getId() !== item.getId()) return;
          focusAndAnchor(tree, below); // VSCode navigate():移到子项后锚点跟过去
        },
      },
      // ← 同库预设(照抄 hotkey / canRepeat),只是移到父目录时锚点也跟过去(VSCode list.collapse 收起失败 → navigate 到父项)。
      collapseOrUp: {
        hotkey: 'ArrowLeft',
        canRepeat: true,
        handler: (_e, tree) => {
          const item = tree.getFocusedItem();
          if ((!item.isExpanded() || !item.isFolder()) && item.getItemMeta().level !== 0) {
            const parent = item.getParent();
            if (parent) focusAndAnchor(tree, parent);
            return;
          }
          item.collapse();
        },
      },
      // ⇧↑ / ⇧↓ 对齐 VSCode list.expandSelectionUp / Down(expandMultiSelection):库预设在 ↓ 把焦点移出选区后仍保留原选中、
      // 跳过原焦点;且没有 canRepeat,按住不连续扩选。照抄 hotkey,补 canRepeat。查找筛选模式由 FolderTree 在捕获阶段截住。
      selectUpwards: {
        hotkey: 'Shift+ArrowUp',
        canRepeat: true,
        handler: (_e, tree) => {
          const above = tree.getFocusedItem().getItemAbove();
          if (above) expandSelectionTo(tree, above);
        },
      },
      selectDownwards: {
        hotkey: 'Shift+ArrowDown',
        canRepeat: true,
        handler: (_e, tree) => {
          const below = tree.getFocusedItem().getItemBelow();
          if (below) expandSelectionTo(tree, below);
        },
      },
      // 全选由 tree-keyboard 的 mod+A 处理(VSCode list.selectAll:按焦点项的父目录逐级扩大、只选显示中的行)。库预设
      // 写死 Control+KeyA、选中 tree.getItems() 全部(含隐藏文件):mac 上 ⌃A 是行首而非全选,Windows / Linux 的 Ctrl+A
      // 也交给 tree-keyboard → 关掉预设(同上:照抄 hotkey,isEnabled 恒 false)。
      selectAll: {
        hotkey: 'Control+KeyA',
        isEnabled: () => false,
        handler: () => {},
      },
      // VSCode 资源管理器没有的库预设一律关掉(同上照抄 hotkey):expandAllFeature 的 Ctrl+Shift+-(mac ⌃⇧- 是「前进」,
      // 库原生 keydown 不阻止冒泡 → 一键既递归折叠又前进)/ Ctrl+Shift+小键盘+ 递归折叠 / 展开选中文件夹;selectionFeature
      // 的 Ctrl+Space 切换选中(VSCode list.toggleSelection 是 mod+shift+Enter)。expandAllFeature 本身保留给「全部折叠」
      // 等按钮用。
      collapseSelected: {
        hotkey: 'Control+Shift+Minus',
        isEnabled: () => false,
        handler: () => {},
      },
      expandSelected: {
        hotkey: 'Control+Shift+Plus',
        isEnabled: () => false,
        handler: () => {},
      },
      toggleSelectedItem: {
        hotkey: 'Control+Space',
        isEnabled: () => false,
        handler: () => {},
      },
      completeRenaming: {
        hotkey: 'Enter',
        allowWhenInputFocused: true,
        isEnabled: (tree) => tree.isRenamingItem(),
        handler: (e, tree) => {
          if (isImeComposing(e)) return;
          // VSCode:输入有错误(行内已提示)时 Enter 不提交,输入框与输入保留。
          const renaming = tree.getRenamingItem();
          if (renaming && renameErrorFor(renaming, tree.getRenamingValue()) !== null) return;
          commitRenaming(tree);
          // 焦点还给树焦点项(此刻仍是原项:失败时就留在它上面)。不轮询、不回落首项:改名成功后原项已被
          // 刷掉时这里什么都不做,由 FolderTree 在新项出现时定位过去。
          setTimeout(() => tree.getFocusedItem()?.getElement()?.focus());
        },
      },
      abortRenaming: {
        hotkey: 'Escape',
        allowWhenInputFocused: true,
        isEnabled: (tree) => tree.isRenamingItem(),
        handler: (e, tree) => {
          if (isImeComposing(e)) return;
          tree.abortRenaming();
        },
      },
    },
    features: [
      asyncDataLoaderFeature,
      selectionFeature,
      hotkeysCoreFeature,
      renamingFeature, // F2 / Enter / Esc 由它接管,自动 stop hotkeys 干扰
      expandAllFeature, // tree.expandAll() / collapseAll() — UI-3 Header 按钮用
      skipSymlinkExpandAllFeature, // 须在 expandAllFeature 之后:覆盖 item.expandAll
      batchedExpandAllFeature, // 须在 expandAllFeature / asyncDataLoader 之后:批量加载 / 全部展开期间合并 rebuildTree
      dragAndDropFeature, // 内部多选 move + 外部文件 drop on row
      explorerDragOutFeature, // 须在 dragAndDropFeature 之后:包一层它的 onDragStart,写入拖出数据
      explorerDragStateFeature, // 须在 dragAndDropFeature 之后:包住它的 drop / dragstart,清理与校正拖动状态
      guardedDomFocusFeature, // 覆盖库 updateDomFocus:焦点已移出树时不再延后抢回
    ],
  };

  if (deps.expandedItems) {
    config.state = { expandedItems: deps.expandedItems };
    config.setExpandedItems = deps.setExpandedItems;
  }

  return config;
}
