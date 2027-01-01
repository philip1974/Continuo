import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { FILE_NAME_TEXT_CLASS, revealInvisibleChars } from '@/lib/untrusted-text';
import { hasFiles } from '@/lib/window-drop'; // 边界(E225):共享早停 hasFiles
import {
  basenamePreserveTrailing,
  createInputError,
  createTargetOf,
  dirname,
  isCaseSensitiveFsRuntime,
  outermostPaths,
  renameTarget,
  sameNameKey,
} from './path-utils';
import {
  containmentFold,
  joinPath,
  stripRootPrefix,
  isSameOrInsidePath,
  isWindowsRuntime,
  pathEquals,
  splitPathSegments,
} from '@/lib/path-cross';
import { useTree } from '@headless-tree/react';
import { useVirtualizer, type Range, type Virtualizer } from '@tanstack/react-virtual';
import { rangeWithPinnedIndex } from '@/lib/virtual-range';
import type {
  AsyncDataLoaderDataRef,
  DragTarget,
  ItemInstance,
  SelectionDataRef,
  SetStateFn,
  TreeInstance,
} from '@headless-tree/core';
import type { FileEntry } from '@/lib/fs/types';
import { Button, IconButton, Input, ProgressBar } from '@/design';
import { CloseIcon, ListFilterIcon } from '@/lib/ui-icons';
import { isImeComposing } from '@/design/ime';
import { matchesHotkey } from '@/plugins/command-palette/useCommandHotkeys';
import { runSerialPerKey } from '@/lib/serialize-per-key';
import { ContextMenu, type ContextMenuActions } from './ContextMenu';
import { CreateInput } from './CreateInput';
import { DropOverlay } from './DropOverlay';
import { ExplorerHeader } from './ExplorerHeader';
import {
  buildTreeChildrenWithData,
  createTreeConfig,
  isHiddenWithinRoot,
  isRenameCommittingOnBlur,
  prepareTreeEntries,
  sameTreeChildren,
  setPendingDirReadsProbe,
  shownIdLookup,
  cancelDragAutoExpand,
  dragHoverTargetId,
} from './tree-config';
import { normalizeSortOrder } from './explorer-sort';
import {
  focusAndSelect,
  focusAndAnchor,
  focusFallbackIndex,
  focusItemElement,
  handleTreeKeyDown,
  expandSelectionTo,
  focusedActionTargets,
  focusedTargetDir,
  goneTreeIds,
  neighborAfterRemoval,
  EXPLORER_FILE_TREE_ATTR,
  isRowControlTarget,
  isBlankTreeAreaTarget,
  isRowFullyVisible,
  pageFocusTarget,
  rangeSelectionOnClick,
  repairSelectionAnchor,
  selectOnly,
  TREE_FIND_HOTKEY,
  type TypeAheadState,
} from './tree-keyboard';
import { computeTreeFind, nextMatchIndex, TREE_FIND_DEBOUNCE_MS, visibleTreePositions } from './tree-find';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';
import { FILE_ROW_DROP_CLASS_NAME, FILE_ROW_HEIGHT, FileRow, readFileRowState, renameErrorMessage } from './FileRow';
import {
  DIR_LOAD_ERROR_ROW_HEIGHT,
  DirLoadErrorRow,
  insertDirLoadErrorRows,
  isDirLoadErrorRow,
  type DirLoadFailure,
  type TreeRow,
} from './DirLoadErrorRow';
import {
  createNewDir,
  createNewFile,
  deleteItemsPermanentlyAndCleanup,
  renameItem,
  trashItemsAndCleanup,
  type RemoveFailure,
} from './mutate-actions';
import { cleanupAfterPathMoved, cleanupAfterPathsRemoved, cleanupClipboardAfterCutStayed, cleanupClipboardAfterExternalRemoval } from './path-gone-cleanup';
import { resolveDropTarget, type DropTargetEntry } from './drop-handlers';
import {
  dropForeignFilesInto,
  isCopyDragEvent,
  sourcesToMove,
  transferEntriesInto,
  type BatchTransferKind,
  type ConfirmOverwrite,
  type DestNamePicker,
  type OverwriteChoice,
} from './batch-transfer';
import { incrementFileName } from './increment-file-name';
import { restoreUnsavedCopies, snapshotUnsavedCopies, type UnsavedCopy } from './copy-unsaved';

import { useFsWatcher } from './hooks/useFsWatcher';
import { useRootPresenceRefresh } from './hooks/useRootPresenceRefresh';
import { useGitStatus } from './hooks/useGitStatus';
import { gitDecorationOf, gitRelPath, type GitDecorationIndex } from './git-decorations';
import type { GitStatusKind } from '../../../electron/shared/git-status';
import { ExplorerVisibleContext } from './visibility';
import { useEditorFile } from '@/panels/Editor/useEditorFile';
import { warmEditorEngineFor, type OpenFileOptions } from '@/panels/Editor/editor-file-actions';
import { countDirtyTabsUnder, unsavedTabsReplacedByMoves, useEditorStore } from '@/stores/editor.store';
import { captureEditorFocusIntent } from '@/panels/Editor/editor-focus-registry';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';
import { forgetInExpanded, renameInExpanded, useExplorerStore } from '@/stores/explorer.store';
import { createMoveTracker } from './move-tracking';
import { allSettledWithConcurrency } from '@/lib/map-with-concurrency';

import { coApi } from '@/lib/co-api';
import { notify } from '@/notifications/notify';
import { copyToClipboardOrNotify } from './copy-to-clipboard';
import { revealPathOrNotify } from './reveal-or-notify';
import { useSettingValue, useSettingsValuesStore } from '@/plugins/settings/values-store';
import {
  EXPLORER_AUTO_REVEAL,
  EXPLORER_CONFIRM_DELETE,
  EXPLORER_CONFIRM_DRAG_AND_DROP,
  EXPLORER_DECORATIONS_BADGES,
  EXPLORER_DECORATIONS_COLORS,
  EXPLORER_INDENT_SIZE,
  EXPLORER_SHOW_HIDDEN_FILES,
  EXPLORER_SORT_ORDER,
} from '@/plugins/settings/core-setting-specs';
import { ConfirmDialog } from '@/lib/ConfirmDialog';
import { coApp } from '@/plugins/co-app';
import { useRegistry } from '@/plugins/registries/useRegistry';
import { useExplorerClipboardStore } from './clipboard-store';
import { osVariantKey, t, translateCount, useT, type TranslationKey } from '@/i18n';
import { localizeErrorByCode } from '@/lib/localize-error';
import { createUserTerminal } from '@/shell/dock/create-user-terminal';
import { openDroppedFiles, openFilesToSide } from '@/shell/dock/explorer-editor-drop';
import { findInFolders } from '@/panels/Search/find-in-folder';
import { notifyFailure, notifyNamedFailure, notifyThrownError } from '@/notifications/notify-thrown-error';
import { ERROR_CODES } from '@shared/error-codes';
import { LIST_DIR_DEFAULT_EXCLUDE } from '@shared/fs-limits';
import { notifyOpenFailed, openFileOrNotify } from '@/notifications/notify-open-failed';
import { failureOf, type Failure } from '@/lib/failure-of';
import { createClickOpenSequencer } from './click-open-sequencer';
import { announce } from '@/lib/announce';
import { holdAutoSave } from '@/panels/Editor/autosave-hold';
import { findFileReferences, supportsFileReferences } from '@/panels/Editor/markdown-file-references';
import { isRequestForRoot, onExplorerRequest } from './explorer-requests';
import { useStableCallback } from '@/lib/use-stable-callback';
import {
  captureForUndo,
  deleteOpFor,
  hasFileOp,
  recordFileOp,
  redoFileOp,
  undoFileOp,
  type CreatedEntry,
  type CreateSource,
  type FileUndoDeps,
  type MovePair,
} from './file-undo';

/** 移动结束后核对展开子孙的读取同时在途上限(见 moveTracker)。 */
const MOVE_RECHECK_CONCURRENCY = 8;

interface CreatingState {
  type: 'file' | 'dir';
  parentDir: string;
  /**
   * 第几次新建(递增)。作输入条的 key:每次新建都重挂载 → 聚焦并清空(VSCode 每次新建都是新的行内输入框);
   * 提交 / 放弃的回写只作用于同一次新建,不误关随后开的新输入条。
   */
  seq: number;
  /** 上次提交失败的原因(已本地化);输入框保留,显示在其下方。 */
  error?: string;
}

/** 新建成功后待在树里定位的新项(等父目录刷新 / 展开后出现在渲染列表里)。 */
interface PendingReveal {
  path: string;
  /** 文件夹:DOM 焦点移到新行;文件:只改树的焦点 / 选中并滚动,不抢刚打开的编辑器的焦点。 */
  focusRow: boolean;
  /**
   * 发起定位时的树内操作序号(treeInputSeqRef)。等待期间(父目录逐级加载 / 刷新)用户在树里点击 / 右键 / 按键过
   * → 序号变了 → 定位作废,不在加载完成后把选中 / 焦点抢回去。
   */
  inputSeq: number;
  /**
   * 不论 DOM 焦点在哪都把焦点移到该行(「在资源管理器视图中显示」命令 / tab 右键:VSCode revealInExplorer 选中后
   * explorerView.focus())。缺省:DOM 焦点已在树外时只移树焦点 / 选中。
   */
  force?: boolean;
  /**
   * 照 VSCode explorerView.selectResource 滚动:行未完整可见 → 居中(tree.reveal(item, 0.5)),已完整可见 → 不滚动。
   * 跟随活动编辑器 / 「在资源管理器视图中显示」/ 新建 / 粘贴(VSCode 经 explorerService.select)。缺省(改名 / 撤销后定位):就近滚入。
   */
  center?: boolean;
  /**
   * 跟随活动编辑器发起的定位:等待期间活动编辑器换成了别的文件 → 作废(VSCode 每次换活动编辑器重新 selectActiveFile,只选当前
   * 文件)。否则改名正在编辑的文件时点树里另一行打开它,改名后路径变更先触发的跟随在新项出现时才兑现,把树的焦点 / 选中拉回
   * 改名后的项,与 DOM 焦点(被点的行)分离。
   */
  follow?: boolean;
}

/** 各渲染行的高度(下标同虚拟列表;与 useVirtualizer estimateSize 一致)。 */
function rowSizes(rows: readonly TreeRow[]): number[] {
  return rows.map((r) => (isDirLoadErrorRow(r) ? DIR_LOAD_ERROR_ROW_HEIGHT : FILE_ROW_HEIGHT));
}

const FIND_FILTER_ICON = <ListFilterIcon size={14} />;
const FIND_CLOSE_ICON = <CloseIcon size={14} />;

// 根目录读取状态:加载中 / 已读到 / 读取失败(原因)。
const ROOT_LOADING = 'loading';
const ROOT_LOADED = 'loaded';
type RootLoadState = typeof ROOT_LOADING | typeof ROOT_LOADED | DirLoadFailure;

/** 待确认的删除(VSCode explorer.confirmDelete)。afterConfirm:确认后、实际删除前调用(键盘删除移焦点)。 */
interface TrashConfirmState {
  paths: string[];
  afterConfirm?: () => void;
  /** 涉及的有未保存修改的编辑器 tab 数(>0 时确认框追加警告)。 */
  unsaved: number;
}

/** 移到废纸篓失败后待确认的永久删除;unsaved 同 TrashConfirmState。 */
interface PermanentDeleteConfirmState {
  paths: string[];
  unsaved: number;
}

/** 待确认的拖动移动(VSCode explorer.confirmDragAndDrop)。srcs 原样交给漏斗;names 是实际会移动的项。 */
interface MoveConfirmState {
  srcs: string[];
  names: string[];
  destDir: string;
  logLabel: string;
}

/** 撤销新建前的确认(撤销新建 = 移到废纸篓,一律确认,见 file-undo.ts);resolve 存 ref。 */
// 撤销新建确认框标题按来历区分(VSCode undoLabel:新建 "Create {0}"、粘贴 "Paste {0}"、拖放复制 "Copy {0}"、外部拖入 "Import {0}")。
const UNDO_CREATE_CONFIRM_KEYS = {
  create: {
    single: 'panels.explorer.undo_create_confirm.single',
    multiple: 'panels.explorer.undo_create_confirm.multiple',
  },
  paste: {
    single: 'panels.explorer.undo_paste_confirm.single',
    multiple: 'panels.explorer.undo_paste_confirm.multiple',
  },
  copy: {
    single: 'panels.explorer.undo_copy_confirm.single',
    multiple: 'panels.explorer.undo_copy_confirm.multiple',
  },
  import: {
    single: 'panels.explorer.undo_import_confirm.single',
    multiple: 'panels.explorer.undo_import_confirm.multiple',
  },
} as const satisfies Record<CreateSource, { single: TranslationKey; multiple: TranslationKey }>;

interface UndoCreateConfirmState {
  paths: string[];
  /** 其下未保存的编辑器数(> 0 时同删除确认给出未保存警告)。 */
  unsaved: number;
  /** 来历:标题写「撤销新建 / 复制 / 导入」。 */
  source: CreateSource;
}

/** 外部 drop 遇同名文件的待确认(resolve 存 ref,见 confirmOverwrite)。 */
interface OverwriteConfirmState {
  names: readonly string[];
  canSkip: boolean;
}

// 删除确认框最多列出的名字数(VSCode 同为 10,其余以「另有 N 项」概括)。移动 / 替换确认框同。
const TRASH_CONFIRM_MAX_NAMES = 10;

/** 确认框里的名字列表(最多 TRASH_CONFIRM_MAX_NAMES 个,其余以「另有 N 项」概括)。 */
function ConfirmNameList({ names }: { names: readonly string[] }) {
  const tt = useT();
  const shown = names.slice(0, TRASH_CONFIRM_MAX_NAMES);
  const more = names.length - shown.length;
  return (
    <ul className="mb-2 list-none">
      {shown.map((n, i) => (
        <li key={i} className={`${FILE_NAME_TEXT_CLASS} text-fg`}>
          {revealInvisibleChars(n)}
        </li>
      ))}
      {more > 0 && <li>{tt('panels.explorer.trash_confirm.more', { count: more })}</li>}
    </ul>
  );
}

// 新项若始终不出现(如新建的是隐藏文件且未显示隐藏文件),到期放弃定位。
const PENDING_REVEAL_TTL_MS = 3000;
// 读取失败过的目录读回来缺了子文件夹:过渡态(卷挂回途中)通常百毫秒内结束,隔这么久再读一次确认,仍缺才作废
const RECOVERY_CONFIRM_MS = 1000;

// VSCode explorer.autoRevealExclude 默认排除的目录:其下的文件成为活动编辑器时不展开跟随(依赖目录很大)。
const AUTO_REVEAL_EXCLUDED_DIRS: ReadonlySet<string> = new Set(['node_modules', 'bower_components']);
// 树加载(list-dir 未传 exclude)不列出的名字:其下的项在树里无处可显示。
const LIST_DIR_DEFAULT_EXCLUDED: ReadonlySet<string> = new Set(LIST_DIR_DEFAULT_EXCLUDE);

const EMPTY_SELECTED_PATHS: ReadonlySet<string> = new Set();
const EMPTY_EXPANDED_ITEMS: readonly string[] = [];
const EMPTY_PATH_LIST: string[] = [];
/** 粘贴后隐式打开时不提示的失败:文件打不成文本(二进制 / 未知编码 / 过大),见 openPastedFile。 */
const PASTE_OPEN_QUIET_CODES: ReadonlySet<string> = new Set([
  ERROR_CODES.FS_NOT_UTF8,
  ERROR_CODES.FS_UNKNOWN_ENCODING,
  ERROR_CODES.FS_FILE_TOO_LARGE,
]);

/** 删除失败 toast:名字 + 按码本地化的原因(不带完整路径与原始 errno 串)。 */
function notifyRemoveFailure(
  key: 'errors.folder.trash_failed' | 'errors.folder.delete_failed',
  f: RemoveFailure,
): void {
  notify.error(
    t(osVariantKey(key), { name: basenamePreserveTrailing(f.path), message: localizeErrorByCode(f.code, f.message) }),
    { code: f.code, mirror: false },
  );
}
const EMPTY_DIR_ERRORS: ReadonlyMap<string, DirLoadFailure> = new Map();

/** 子目录读取结果写回失败表(成功删除、失败记录);无变化返回原表。 */
function updateDirErrors(
  prev: ReadonlyMap<string, DirLoadFailure>,
  dir: string,
  failure: DirLoadFailure | null,
): ReadonlyMap<string, DirLoadFailure> {
  if (failure === null) {
    if (!prev.has(dir)) return prev;
    const next = new Map(prev);
    next.delete(dir);
    return next;
  }
  const old = prev.get(dir);
  if (old !== undefined && old.code === failure.code && old.message === failure.message) return prev;
  return new Map(prev).set(dir, failure);
}

/** 树行(含子目录读取失败的内联错误行)里某项的下标;找不到 -1。 */
function rowIndexOf(rows: readonly TreeRow[], id: string): number {
  return rows.findIndex((r) => !isDirLoadErrorRow(r) && r.getId() === id);
}

/** 滚动容器视口内第一行(顶边不在视口上沿之上;跳过读取失败行;行高同虚拟列表估算)。 */
function firstRowInViewport(container: HTMLElement | null, rows: readonly TreeRow[]): ItemInstance<FileEntry> | null {
  if (container === null) return null;
  let top = 0;
  for (const r of rows) {
    if (isDirLoadErrorRow(r)) {
      top += DIR_LOAD_ERROR_ROW_HEIGHT;
      continue;
    }
    if (top >= container.scrollTop - 0.5) return r;
    top += FILE_ROW_HEIGHT;
  }
  return null;
}

/** DOM 焦点是否在树(滚动容器)之外的某个元素上;焦点掉在 body / 无焦点不算(那是被卸载的输入框 / 行留下的)。 */
function isDomFocusOutside(container: HTMLElement | null): boolean {
  if (container === null) return false;
  const doc = container.ownerDocument;
  const active = doc.activeElement;
  return active !== null && active !== doc.body && !container.contains(active);
}

/** DOM 焦点在树的某一行本身上(不含行内的改名输入框等)。 */
function isDomFocusOnTreeRow(container: HTMLElement | null): boolean {
  const active = container?.ownerDocument.activeElement;
  return active != null && active.getAttribute('role') === 'treeitem' && container!.contains(active);
}

// 跨平台(复查 P2):复用单一来源 path-cross.isSameOrInsidePath —— 此前手写
// startsWith 对 Windows 大小写敏感,持久化的 expandedPaths(`C:\Repo\src`)与 root
// (`c:\repo`)仅大小写不同时被判 out-of-root → 树恢复展开错乱/旧展开项滞留。
function isWithinRoot(path: string, root: string): boolean {
  return isSameOrInsidePath(root, path);
}

/**
 * perf:子项从未加载过的非 root 目录无缓存可失效。macOS/Win 根目录 recursive watcher 对任意深度变更
 * 都上报其所在目录(含 .git / node_modules 等树上不显示的目录);headless-tree 的 getItemInstance 对
 * 未知 id 现建临时实例,invalidateChildrenIds 仍会 listDir + 写缓存 + rebuildTree。未加载目录日后展开
 * 时自会按需加载;加载中的目录 invalidate 本就只复用在途加载。已加载(含已折叠但仍缓存)的目录与 root
 * 需要刷新。
 */
/**
 * parentPath 的直接子文件夹中,自身展开或其下有展开项的那些(按展开项往上找到 parentPath 下一级)。目录重读据此核对它们还在不在:
 * 折叠着的文件夹(改名 / 移动后缓存已作废,或改名后那次重读被取代、缓存从未记下它)其下仍记着展开的子文件夹,它被删后
 * 也要作废整棵子树(VSCode 删除即从模型摘除),不能只看展开中的直接子项。
 */
function expandedChildDirsOf(expanded: readonly string[], parentPath: string): string[] {
  const out = new Map<string, string>();
  for (const p of expanded) {
    if (pathEquals(p, parentPath) || !isSameOrInsidePath(parentPath, p)) continue;
    let child = p;
    for (let up = dirname(child); !pathEquals(up, parentPath) && up !== child; up = dirname(child)) child = up;
    if (pathEquals(dirname(child), parentPath)) out.set(containmentFold()(child), child);
  }
  return [...out.values()];
}

function isUnloadedNonRootDir(t: TreeInstance<FileEntry> | null, path: string): boolean {
  return (
    t !== null &&
    path !== t.getConfig().rootItemId &&
    t.getDataRef<AsyncDataLoaderDataRef>().current.childrenIds?.[path] === undefined
  );
}

export function joinRelativePaths(root: string, paths: readonly string[], eol = '\n'): string {
  let out = '';
  for (let i = 0; i < paths.length; i++) {
    if (i > 0) out += eol;
    out += stripRootPrefix(root, paths[i]!);
  }
  return out;
}

/**
 * 多选「复制路径 / 复制相对路径」的剪贴板文本:Windows 用 \r\n 连接,其它 \n(VSCode fileCommands resourcesToClipboard 的
 * lineDelimiter)。给出 root 时按它剥成相对路径。
 */
export function pathsClipboardText(paths: readonly string[], root?: string): string {
  const eol = isWindowsRuntime() ? '\r\n' : '\n';
  return root === undefined ? paths.join(eol) : joinRelativePaths(root, paths, eol);
}

export function selectVisibleTreeItems(
  allItems: readonly ItemInstance<FileEntry>[],
  showHidden: boolean,
): readonly ItemInstance<FileEntry>[] {
  if (showHidden) return allItems;

  let items: ItemInstance<FileEntry>[] | null = null;
  let count = 0;
  for (let i = 0; i < allItems.length; i++) {
    const item = allItems[i]!;
    if (item.getItemData().name.startsWith('.')) {
      if (items === null) {
        items = new Array<ItemInstance<FileEntry>>(allItems.length);
        for (let j = 0; j < i; j++) items[j] = allItems[j]!;
        count = i;
      }
      continue;
    }
    if (items !== null) items[count++] = item;
  }
  if (items === null) return allItems;
  items.length = count;
  return items;
}

export function selectRootDropMoveablePaths(
  draggedItems: readonly Pick<ItemInstance<FileEntry>, 'getId'>[],
  root: string,
): string[] {
  if (draggedItems.length === 0) return EMPTY_PATH_LIST;
  const moveable = new Array<string>(draggedItems.length);
  let count = 0;
  for (const item of draggedItems) {
    const src = item.getId();
    if (dirname(src) !== root) moveable[count++] = src;
  }
  if (count === 0) return EMPTY_PATH_LIST;
  moveable.length = count;
  return moveable;
}

export function selectDraggedItemPaths(
  draggedItems: readonly Pick<ItemInstance<FileEntry>, 'getId'>[],
): string[] {
  if (draggedItems.length === 0) return EMPTY_PATH_LIST;
  const paths = new Array<string>(draggedItems.length);
  for (let i = 0; i < draggedItems.length; i++) {
    paths[i] = draggedItems[i]!.getId();
  }
  return paths;
}

// Finder 拖入只导入了一个文件 → 常驻打开并聚焦(VSCode explorer.autoOpenDroppedFile,见 dropForeignFilesInto)。
const openImportedFile = (path: string): void => void openDroppedFiles([path], undefined);

export function buildSelectedPathSet(
  selectedItems: readonly string[] | undefined,
): ReadonlySet<string> {
  if (!selectedItems || selectedItems.length === 0) return EMPTY_SELECTED_PATHS;
  return new Set(selectedItems);
}

/**
 * 纯唯一名 picker:给定 destDir 与已存在 basename 集合,返回一个 pick(name, isFolder) 函数。
 * 候选序同 VSCode findValidPasteFileTarget:basename,重名则反复 incrementFileName('simple')(`x.ts` → `x copy.ts` →
 * `x copy 2.ts`;`x copy.ts` → `x copy 2.ts`;文件夹不拆扩展名)。**每次 pick 把选中的候选名加进判重集合**,故同一批次内多个同名项
 * 不会都选到同一个 ` copy` 名(批量重名碰撞 → 第二个 move 覆盖第一个的潜在数据丢失)。
 * 抽成模块级纯函数以便单测;makeUniqueDestPicker 先 listDir 一次再委托它。
 * 判重按 sameNameKey(NFC + 平台大小写口径):macOS 默认 / Windows 盘大小写不敏感,已有 Readme.md 时选原名 README.md
 * 会被 main 报 FS_EEXIST 中止整批;大小写敏感的 Linux 上两者是不同文件,不折叠(否则移动会误弹替换框)。
 * 返回的实际文件名保持原大小写。
 */
export function makeNamePicker(destDir: string, existing: Set<string>): DestNamePicker {
  const fold = sameNameKey;
  const taken = new Set<string>();
  for (const n of existing) taken.add(fold(n));
  return (name: string, isFolder = false, reserve = true): string => {
    let candidate = name;
    while (taken.has(fold(candidate))) candidate = incrementFileName(candidate, isFolder);
    // 预留,防同批后续项再撞同名;只探测(reserve = false)时原名被占 → 候选名用不到,不预留
    if (reserve || candidate === name) taken.add(fold(candidate));
    return joinPath(destDir, candidate);
  };
}

/** 文件操作进度条的出现延迟(VSCode ExplorerService.applyBulkEdit withProgress delay 500):很快完成的操作不闪。 */
export const EXPLORER_PROGRESS_DELAY_MS = 500;

export function FolderTree({ root }: { root: string }) {
  const tt = useT();
  // tree ref:onRename callback 在 useMemo 里引用,需要稳定 handle 拿到最新 tree
  const treeRef = useRef<TreeInstance<FileEntry> | null>(null);
  // a11y(A148):tree listDir 失败(root/子目录)此前仅 console.warn(FolderTree 未传 onIpcWarn)
  // → 加载失败无反馈。但展开深树会触发多次 listDir,无差别弹会刷屏 —— 3s 限流(对齐 A144)。
  const lastIpcWarnAtRef = useRef(0);
  // 键盘导航(End / Home / ArrowLeft 回父目录)焦点跳出虚拟窗口时,headless-tree updateDomFocus 先调
  // config.scrollToItem 再轮询等行挂载,超时把焦点打回首项。照官方虚拟化示例接 virtualizer.scrollToIndex;
  // 但下标必须取实际渲染的 items(隐藏文件过滤后),不能用 getItemMeta().index。virtualizer 在 tree 之后
  // 创建,故经 ref 持有;找不到下标(目标被过滤)则不滚。
  const virtualizerRef = useRef<Virtualizer<HTMLDivElement, Element> | null>(null);
  const renderedItemsRef = useRef<readonly ItemInstance<FileEntry>[]>([]);
  // 显示中的行 id 判定(按行数组缓存,见 shownIdLookup);ref 保持同一份缓存
  const isRenderedIdRef = useRef<((id: string) => boolean) | null>(null);
  isRenderedIdRef.current ??= shownIdLookup(() => renderedItemsRef.current);
  // 虚拟列表的实际行(renderedItems 之外插入了子目录读取失败的错误行):滚动下标按它算。
  const treeRowsRef = useRef<readonly TreeRow[]>([]);
  // 拖放结束不滚:headless-tree 行 onDrop 在 config.onDrop / onDropForeignDragObject 之后
  // draggedItems[0].setFocused() + updateDomFocus(),后者在 setTimeout 里调 scrollToItem(无焦点回退首项)
  // → 长列表拖到下方目录 / 从 Finder 拖入后列表跳回源行或首项。drop 回调里置一次性标志,scrollToItem
  // 读到即清除并跳过。库未调用(如容器级 root drop 不 updateDomFocus)时标志不能残留到下次键盘导航:
  // 嵌套两层 setTimeout 清除 —— 外层排在库 updateDomFocus 的 setTimeout(drop 回调之后的微任务里才排)
  // 之前,内层排在其后,故库那一次总能读到标志,之后必定清掉。
  // 只跳过滚动还不够:updateDomFocus 在 scrollToItem 后轮询 500ms 等焦点项挂载,取不到就把焦点重置到首项
  // (内部移动的焦点项是源行,长列表里常已滚出窗口)→ 下次方向键从首项出发,列表跳回顶部。故在外层
  // setTimeout(先于库 updateDomFocus 的定时器;库在 drop 回调之后才同步 setFocused 源行,这里晚于它)
  // 把焦点改到实际松手的那一行:它此刻必在虚拟窗口内,轮询立即取到元素,列表不动。松手行由容器
  // handleDropCapture 记录(库清 dnd 状态后再调 onDrop,回调参数里的 target 可能是窗口外的父目录 / 不渲染的 root)。
  const suppressDropScrollRef = useRef(false);
  const dropRowIdRef = useRef<string | null>(null);
  // Shift+单击后的选中集:捕获阶段按单击前的选中算好,冒泡阶段(行 onClick 里库的 selectUpTo 之后)覆盖上去
  const pendingRangeSelectionRef = useRef<string[] | null>(null);
  // 本次树内 drop 是否复制(isCopyDragEvent):容器捕获阶段的 handleDropCapture 记下,早于行 / 容器的 drop 回调读取。
  const dropCopyRef = useRef(false);
  const suppressNextDropScroll = useCallback(() => {
    suppressDropScrollRef.current = true;
    setTimeout(() => {
      const rowId = dropRowIdRef.current;
      dropRowIdRef.current = null;
      if (rowId !== null) treeRef.current?.getItemInstance(rowId)?.setFocused();
      setTimeout(() => (suppressDropScrollRef.current = false));
    });
  }, []);
  const scrollToItem = useCallback((item: ItemInstance<FileEntry>) => {
    if (suppressDropScrollRef.current) {
      suppressDropScrollRef.current = false;
      return;
    }
    const index = rowIndexOf(treeRowsRef.current, item.getId());
    if (index >= 0) virtualizerRef.current?.scrollToIndex(index, { align: 'auto' });
  }, []);
  const [creating, setCreating] = useState<CreatingState | null>(null);
  const createSeqRef = useRef(0);
  const startCreating = useCallback((type: CreatingState['type'], parentDir: string) => {
    createSeqRef.current += 1;
    setCreating({ type, parentDir, seq: createSeqRef.current });
  }, []);
  // explorer.showHiddenFiles=false(默认)不显示 . 开头的项(.git / .env 等)。在 loader 层过滤(见 tree-config
  // showHidden):库的键盘导航 / 全选 / 范围选都基于 tree.getItems(),须与渲染一致。loader 与刷新经 ref 读最新值。
  const showHidden = useSettingValue(EXPLORER_SHOW_HIDDEN_FILES.id, EXPLORER_SHOW_HIDDEN_FILES.default);
  const showHiddenRef = useRef(showHidden);
  showHiddenRef.current = showHidden;
  // explorer.sortOrder:同 showHidden,在 loader / 刷新里按它排序(键盘导航基于 tree.getItems(),须与渲染一致)。
  const sortOrder = normalizeSortOrder(useSettingValue(EXPLORER_SORT_ORDER.id, EXPLORER_SORT_ORDER.default));
  const sortOrderRef = useRef(sortOrder);
  sortOrderRef.current = sortOrder;
  const confirmDelete = useSettingValue(EXPLORER_CONFIRM_DELETE.id, EXPLORER_CONFIRM_DELETE.default);
  const confirmDeleteRef = useRef(confirmDelete);
  confirmDeleteRef.current = confirmDelete;
  const [trashConfirm, setTrashConfirm] = useState<TrashConfirmState | null>(null);
  // 移到废纸篓失败(非权限原因,如卷不支持废纸篓)待确认的永久删除(VSCode trashFailed → Delete Permanently)。
  const [permanentDeleteConfirm, setPermanentDeleteConfirm] = useState<PermanentDeleteConfirmState | null>(null);
  // 永久删除框打开期间暂停被删路径的自动保存:由 runTrash 在释放「删除在途」暂停之前同步取得(中间不留空档,
  // 否则恢复的自动保存计时会在框开着时把未保存修改写盘,确认后文件连同已不脏的 tab 一起被删掉),关框时释放。
  const permanentDeleteHoldRef = useRef<(() => void) | null>(null);
  // 文件树以 key={root} 挂载,换根 / 关闭文件夹即卸载;移到废纸篓在途时卸载 → 回来的失败不再弹框(卸载清理已执行过,
  // 此时取得的暂停没人释放,自动保存会静默停到窗口重载)。
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // 导入(拖入外部文件)在途时换了文件夹(本树已卸载):不在新工作区里打开旧根的文件
  const openImportedHere = useCallback((path: string): void => {
    if (mountedRef.current) openImportedFile(path);
  }, []);
  const openPermanentDeleteConfirm = useCallback((paths: string[]) => {
    if (!mountedRef.current) return;
    const release = holdAutoSave(paths);
    permanentDeleteHoldRef.current?.();
    permanentDeleteHoldRef.current = release;
    setPermanentDeleteConfirm({ paths, unsaved: countDirtyTabsUnder(useEditorStore.getState().tabs, paths) });
  }, []);
  const closePermanentDeleteConfirm = useCallback(() => {
    setPermanentDeleteConfirm(null);
    permanentDeleteHoldRef.current?.();
    permanentDeleteHoldRef.current = null;
  }, []);
  useEffect(() => () => permanentDeleteHoldRef.current?.(), []);
  const confirmDragAndDrop = useSettingValue(
    EXPLORER_CONFIRM_DRAG_AND_DROP.id,
    EXPLORER_CONFIRM_DRAG_AND_DROP.default,
  );
  const confirmDragAndDropRef = useRef(confirmDragAndDrop);
  confirmDragAndDropRef.current = confirmDragAndDrop;
  const [moveConfirm, setMoveConfirm] = useState<MoveConfirmState | null>(null);
  // 进行中的文件操作数(粘贴 / 拖放的移动与复制 / 删除):> 0 时视图顶部细进度条(VSCode explorer 文件操作走
  // ProgressLocation.Explorer,delay 500)。
  const [busyOps, setBusyOps] = useState(0);
  // 计入一项进行中的操作,返回结束函数(调一次)。
  const beginBusy = useCallback((): (() => void) => {
    setBusyOps((n) => n + 1);
    return () => setBusyOps((n) => n - 1);
  }, []);
  const trackBusy = useCallback(<T,>(work: Promise<T>): Promise<T> => work.finally(beginBusy()), [beginBusy]);
  // 批量移动 / 复制按目标目录串行:每批开始时按目标目录列表挑名字(` copy` / ` copy 2`),上一批还在写时连按两次粘贴会
  // 挑到同一个名字,后一批报「已存在」。串行后后一批看得到前一批写出的文件(VSCode 重复粘贴得 `x copy 2`)。
  // 不同目标目录互不等待(VSCode 各操作经 BulkEditService 并发):慢的大目录复制不挡住无关的移动 / 粘贴。
  const [transferChains] = useState(() => new Map<string, Promise<unknown>>());
  const [moveDontAsk, setMoveDontAsk] = useState(false);
  const [overwriteConfirm, setOverwriteConfirm] = useState<OverwriteConfirmState | null>(null);
  const overwriteResolveRef = useRef<((choice: OverwriteChoice) => void) | null>(null);
  // 外部 drop / 树内移动同名询问:dropForeignFilesInto / transferEntriesInto await 这个 Promise。又来一次(上一框未答)→ 上一批按取消;卸载同。
  const confirmOverwrite = useCallback<ConfirmOverwrite>(
    (names, canSkip) =>
      new Promise<OverwriteChoice>((resolve) => {
        overwriteResolveRef.current?.('cancel');
        overwriteResolveRef.current = resolve;
        setOverwriteConfirm({ names, canSkip });
      }),
    [],
  );
  useEffect(() => () => overwriteResolveRef.current?.('cancel'), []);
  // 撤销新建的确认(同 confirmOverwrite 的 Promise 模式;再来一次 / 卸载 → 上一次按取消)。
  const [undoCreateConfirm, setUndoCreateConfirm] = useState<UndoCreateConfirmState | null>(null);
  const undoCreateResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const confirmUndoCreate = useCallback(
    (paths: string[], unsaved: number, source: CreateSource) =>
      new Promise<boolean>((resolve) => {
        undoCreateResolveRef.current?.(false);
        undoCreateResolveRef.current = resolve;
        setUndoCreateConfirm({ paths, unsaved, source });
      }),
    [],
  );
  useEffect(() => () => undoCreateResolveRef.current?.(false), []);
  // 改名 / 移动(粘贴、拖动、撤销 / 重做移动)会顶掉目标路径上有未保存修改的编辑器(如目标文件已删除但 tab 留着)→ 先确认
  //(VSCode doMoveOrCopy 直接 soft revert 目标,这里不静默丢)。没有 → 直接放行;同 confirmOverwrite 的 Promise 模式。
  // BDD: src/__tests__/explorer-move-over-unsaved/
  const [moveUnsavedConfirm, setMoveUnsavedConfirm] = useState<readonly string[] | null>(null);
  const moveUnsavedResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const confirmMoveOverUnsaved = useCallback(async (moves: readonly MovePair[]): Promise<boolean> => {
    // 框开着时才变脏的目标 tab(另一个窗口的组里输入)没列在框里:确认后重算,有没同意过的就按新集合再问,直到稳定
    const agreed = new Set<string>();
    for (;;) {
      // 树已卸载(前置校验在途时卸载):框挂不上、没人 resolve → 按取消
      if (!mountedRef.current) return false;
      const replaced = unsavedTabsReplacedByMoves(useEditorStore.getState().tabs, moves);
      if (replaced.every((tab) => agreed.has(tab.id))) return true;
      const ok = await new Promise<boolean>((resolve) => {
        moveUnsavedResolveRef.current?.(false);
        moveUnsavedResolveRef.current = resolve;
        // 推迟到下一个任务再弹:改名框按回车时框若在同一次按键里挂上并聚焦「取消」,随后的 keypress 回车会直接激活它
        setTimeout(() => {
          if (moveUnsavedResolveRef.current === resolve) setMoveUnsavedConfirm(replaced.map((tab) => basenamePreserveTrailing(tab.filePath)));
        }, 0);
      });
      if (!ok) return false;
      for (const tab of replaced) agreed.add(tab.id);
    }
  }, []);
  useEffect(() => () => moveUnsavedResolveRef.current?.(false), []);
  // 删除确认框打开期间暂停被删文件的自动保存:框里说未保存修改保留在编辑器、不写回磁盘,停留超过自动保存延迟
  // 也须如此(确认后由 runTrash 接着暂停到删除完成)。
  const trashConfirmPaths = trashConfirm?.paths;
  useEffect(() => (trashConfirmPaths === undefined ? undefined : holdAutoSave(trashConfirmPaths)), [trashConfirmPaths]);
  // 撤销新建的确认框同理(它也说未保存修改不写回磁盘)。
  const undoCreateConfirmPaths = undoCreateConfirm?.paths;
  useEffect(
    () => (undoCreateConfirmPaths === undefined ? undefined : holdAutoSave(undoCreateConfirmPaths)),
    [undoCreateConfirmPaths],
  );
  // 根目录「重试」后焦点去向(重试按钮随加载态卸载,不处理焦点会掉到 body):成功 → 树;成功但为空 → 空态提示;
  // 仍失败 → 新的重试按钮。「显示资源管理器」/ 打开文件夹的 focusTree 请求同一套落点。
  // 用 state 不用 ref:与 setRootLoad(ROOT_LOADING) 同批提交,下方 effect 看到「有请求」时 rootLoad 必是请求之后的值;
  // ref 会被请求前那次渲染尚未执行的 effect(闭包里还是旧的失败结果)读到并消费掉。
  const [focusPending, setFocusPending] = useState(false);
  // focusTree 发请求时的焦点元素(request.origin;重试不记 = undefined):落点时焦点已被移到别处(不是它、也没丢失)→ 不抢
  //(focusWithinOrLost)。
  const focusOriginRef = useRef<Element | null | undefined>(undefined);
  const loadFailedRef = useRef<HTMLDivElement>(null);
  const emptyStateRef = useRef<HTMLDivElement>(null);
  // 子目录读取失败(VSCode:展开失败的目录下显示错误行):目录 → 原因;读到即删除。
  const [dirErrors, setDirErrors] = useState<ReadonlyMap<string, DirLoadFailure>>(EMPTY_DIR_ERRORS);
  // 读取失败的目录(含根),loader 回报时同步记:失败时 loader 给库的是空列表,「列表里没有」不等于「已不存在」(见剪贴板剪除)。
  const failedDirsRef = useRef<Set<string>>(new Set());
  // 读取失败过的目录:失败后读回来的头几次可能是过渡态(卷挂回途中挂载点只有 .autodiskmounted),期间列表里不见了的子文件夹
  // 先不作废(展开状态留着,读全后照常显示);读到一次没有缺的即退出,仍缺则 RECOVERY_CONFIRM_MS 后退出并重读确认
  //(真删了的照常作废,不会一直豁免下去;见 forgetVanishedSubfolders)
  const recoveringDirsRef = useRef<Set<string>>(new Set());
  const recoveryConfirmTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  useEffect(() => {
    const timers = recoveryConfirmTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);
  // 不经 loader 的刷新把失败目录读回来时 +1:读回的列表可能与失败时的空列表相同(树不变),剪贴板剪除仍须重判一次
  const [failedDirsRecovered, bumpFailedDirsRecovered] = useReducer((n: number) => n + 1, 0);
  const [pendingReveal, setPendingReveal] = useState<PendingReveal | null>(null);
  // 显式显示请求(force)发出时的活动文件与树内操作序号;请求完成置 done。请求未完成就清除(目标不存在 / 超时)且期间换过
  // 活动文件 → 跟随补做一次(VSCode select 结束即恢复 autoReveal;Continuo 的跟随只在活动文件变化时运行,被压住的那次须补上)。
  // 期间用户在树里操作过(序号变了)→ 不补:VSCode 恢复 autoReveal 后不补跟随,不覆盖用户刚点的选中。
  const forceRevealRef = useRef<{ active: string | null; done: boolean; inputSeq: number } | null>(null);
  // 树内查找(VSCode list.find;BDD: src/__tests__/explorer-tree-find/):findOpen 时树顶显示查找条。findInput = 输入框的值(关闭后
  // 保留,下次打开预填并全选,同 VSCode previousPattern);findPattern = 防抖后实际用来匹配的值(关闭时为空);findFilter = 筛选模式。
  const [findOpen, setFindOpen] = useState(false);
  const [findInput, setFindInput] = useState('');
  const [findFilter, setFindFilter] = useState(false);
  const [findPattern, setFindPattern] = useState('');
  // 每次「打开查找」(含已打开时再按 ⌥⌘F)递增:输入框聚焦并全选
  const [findFocusSeq, setFindFocusSeq] = useState(0);
  const findInputRef = useRef<HTMLInputElement>(null);
  const openFind = useCallback(() => {
    setFindOpen(true);
    setFindFocusSeq((n) => n + 1);
  }, []);
  // 关闭(Esc / ×):匹配清空,DOM 焦点回树的焦点项(VSCode FindController.close → tree.domFocus()),焦点项不变。
  const closeFind = useCallback(() => {
    setFindOpen(false);
    treeRef.current?.updateDomFocus();
  }, []);
  // 用户在树里的点击 / 右键 / 按键计数(见 PendingReveal.inputSeq)。用 ref 而非 state:定位 effect 可能在用户这次操作
  // 引发的渲染之前才执行(主线程繁忙时 passive effect 晚于下一次输入),须在事件当下就能读到。
  const treeInputSeqRef = useRef(0);
  const bumpTreeInputSeq = useCallback(() => {
    treeInputSeqRef.current += 1;
  }, []);
  // 根目录读取状态(loader 经 onChildrenLoad 回报):列表为空时据此区分加载中 / 读取失败 / 空文件夹。
  const [rootLoad, setRootLoad] = useState<RootLoadState>(ROOT_LOADING);
  // dnd 状态:hoverTarget 由 FileRow onDragEnter 回报;dragDepth 用计数器
  // 防止 child enter/leave 误清(每次 enter +1,leave -1,归零才真离开)
  const [hoverTarget, setHoverTarget] = useState<DropTargetEntry | null>(null);
  // perf:FileRow 每个 dragenter(含行内子元素冒泡上来的)都回报一个新对象;同 path + isDirectory 时
  // 保留旧引用 → React 跳过重渲,拖过一行不再反复整树重渲。
  const reportHoverTarget = useCallback((target: DropTargetEntry | null) => {
    setHoverTarget((prev) =>
      prev !== null && prev.path === target?.path && prev.isDirectory === target.isDirectory
        ? prev
        : target,
    );
  }, []);
  // 树内拖动经过不能放的行(拖到自身 / 自己子树):headless-tree 不 preventDefault 也不清上一次的 dragTarget →
  // 记下这个过期落点,它仍是库的 dragTarget 时不画高亮(VSCode handleDragOver 返回 false,不显示落点反馈)。
  // 库算出新落点即是新对象,高亮自动恢复;下次拖动的落点也都是新对象,无需复位。
  const [rejectedDragTarget, setRejectedDragTarget] = useState<DragTarget<FileEntry> | null>(null);
  const reportRowDragOver = useCallback((dropAllowed: boolean) => {
    setRejectedDragTarget(dropAllowed ? null : (treeRef.current?.getState().dnd?.dragTarget ?? null));
  }, []);
  const dragDepthRef = useRef(0);
  // OS 文件 drop 的落点目录:handleDropCapture 复位 hoverTarget 前算好,冒泡阶段 handleDrop 读后清空
  const foreignDropTargetRef = useRef<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  // Finder 拖入当前是否在树列表区域上方(非树区域不接收,不显示「放下以上传」覆盖层)
  const [foreignDragInTree, setForeignDragInTree] = useState(false);
  const persistedExpandedPaths = useExplorerStore((s) => s.expandedPaths);
  const setPersistedExpandedPaths = useExplorerStore((s) => s.setExpandedPaths);
  const expandedItems = useMemo(() => {
    const items = new Array<string>(persistedExpandedPaths.size + 1);
    let count = 0;
    items[count++] = root;
    for (const path of persistedExpandedPaths) {
      if (path !== root && isWithinRoot(path, root)) items[count++] = path;
    }
    items.length = count;
    return items;
  }, [persistedExpandedPaths, root]);
  // 「全部展开」批量期(perf):headless-tree 的 expandAll 逐目录 item.expand(),每步都把整份
  // expandedItems 经 setExpandedItems 回写;若每步都分区 + 写 store(重建 Set)+ 触发重渲
  // (expandedItems 换新数组 → setConfig 再 rebuild 一次)→ 展开 D 个目录累计 O(D²)。
  // 批量期内只把库给的最新数组暂存在 latest,批末一次写 store。渲染期 config.state 也必须
  // 用 latest(与库内部 state 同一引用),否则重渲时 setConfig 会拿 store 旧值覆盖库内部
  // 已展开的状态。depth 计数允许多次点击重叠,最后一个结束才落盘。
  // pathOps:批量期间发生的改名 / 删除对展开集合的改写,批末写回前重放(见 onPathMoved);
  // afterOps:最后一次改写刚应用完时的展开集合 —— 批末只对不在其中的项(库之后新展开的、或库仍持旧状态回传的)重放,
  // 已在其中的项本就是改写后的结果,再重放会重复应用(先作废目标路径、再改名移入:重放时作废会把刚移入的展开状态抹掉)。
  const expandBatchRef = useRef<{
    depth: number;
    latest: string[] | null;
    pathOps: ((paths: string[]) => string[] | null)[];
    afterOps: ReadonlySet<string> | null;
  }>({
    depth: 0,
    latest: null,
    pathOps: [],
    afterOps: null,
  });
  const writeInRootExpanded = useCallback(
    (updater: string[] | ((old: string[]) => string[])) => {
      // expandedPaths 是跨 root 共享的单一 Set;headless-tree 只看到 isWithinRoot
      // 过滤后的 in-root 子集,回写也只给 in-root 路径。直接整体替换会丢掉其它 root
      // 的展开状态(切 root 后第一次折叠/展开即触发)。保留 out-of-root 段,只更新
      // in-root 段;函数 updater 也喂 in-root 子集(与 headless-tree 视图一致)。见 P2-AF。
      // 单次分区(打磨 R8):原先 filter 两遍各跑一次 isWithinRoot,跨 root 累积
      // 集合越大重复扫描越明显。一次 for...of 分出 in/out-of-root,各分区内部
      // 顺序与原 filter 一致 → 行为等价(见 P2-AF 契约测试)。
      const expandedPaths = useExplorerStore.getState().expandedPaths;
      const inRootCurrent = new Array<string>(expandedPaths.size);
      const outOfRoot = new Array<string>(expandedPaths.size);
      let inRootCount = 0;
      let outOfRootCount = 0;
      for (const p of expandedPaths) {
        if (isWithinRoot(p, root)) {
          inRootCurrent[inRootCount++] = p;
        } else {
          outOfRoot[outOfRootCount++] = p;
        }
      }
      inRootCurrent.length = inRootCount;
      outOfRoot.length = outOfRootCount;
      const next = typeof updater === 'function' ? updater(inRootCurrent) : updater;
      if (outOfRoot.length === 0) {
        setPersistedExpandedPaths(next);
        return;
      }
      if (next.length === 0) {
        setPersistedExpandedPaths(outOfRoot);
        return;
      }
      const merged = new Array<string>(outOfRoot.length + next.length);
      let count = 0;
      for (const path of outOfRoot) merged[count++] = path;
      for (const path of next) merged[count++] = path;
      setPersistedExpandedPaths(merged);
    },
    [setPersistedExpandedPaths, root],
  );
  const setExpandedItems = useCallback<SetStateFn<string[]>>(
    (updater) => {
      const batch = expandBatchRef.current;
      if (batch.depth > 0) {
        batch.latest =
          typeof updater === 'function' ? updater(batch.latest ?? expandedItems) : updater;
        return;
      }
      writeInRootExpanded(updater);
    },
    [expandedItems, writeInRootExpanded],
  );
  const expandAll = useCallback(
    (tree: TreeInstance<FileEntry>): void => {
      const batch = expandBatchRef.current;
      batch.depth += 1;
      void tree.expandAll().finally(() => {
        batch.depth -= 1;
        if (batch.depth > 0) return;
        const latest = batch.latest;
        const ops = batch.pathOps;
        const afterOps = batch.afterOps;
        batch.latest = null;
        batch.pathOps = [];
        batch.afterOps = null;
        if (latest) {
          const kept = afterOps ? latest.filter((p) => afterOps.has(p)) : [];
          let rest = afterOps ? latest.filter((p) => !afterOps.has(p)) : latest;
          for (const op of ops) rest = op(rest) ?? rest;
          writeInRootExpanded(kept.length === 0 ? rest : [...new Set([...kept, ...rest])]);
        }
      });
    },
    [writeInRootExpanded],
  );
  // 批量期 render 用库内部同一引用(ref 读取:库每步 rebuildTree 都会触发重渲),批外用 store 派生值。
  const treeExpandedItems = expandBatchRef.current.latest ?? expandedItems;
  const expandedItemsRef = useRef(expandedItems);
  expandedItemsRef.current = expandedItems;
  // 路径移走 / 删除后的清理:除 store 外,「全部展开」批量期的改写还须在批末写回前重放 —— 批末整体写回会覆盖
  // store 里刚改好的展开集合;且库内部另持一份展开状态、每步整份回传(还可能继续展开旧子树的后代),只改一次
  // latest 会被下一步覆盖。故记下改写,写回前按序重放(同时就地改 latest,渲染期即生效)。
  const applyBatchPathOp = useCallback((op: (paths: string[]) => string[] | null) => {
    const batch = expandBatchRef.current;
    if (batch.depth === 0) return;
    batch.pathOps.push(op);
    // 库尚未回传过 → 以当前展开集合(store 已由调用方改好前的值同样经 op)为起点,批末据 afterOps 区分已改写与否
    const base = batch.latest ?? expandedItemsRef.current;
    batch.latest = op(base) ?? base;
    batch.afterOps = new Set(batch.latest);
  }, []);
  // 每目录刷新代际:同目录并发刷新只应用最后发起的那次 listDir(迟到的旧结果不覆盖新结果);
  // 卸载时清空 → 在途结果全部作废。编号取组件级单调序号(不按目录从 1 重新计数):完成后会删掉该目录
  // 的登记,若按 `旧值 + 1` 取号,删号后新发起的刷新会与仍在途的更早请求撞号 → 旧快照被应用、新结果被丢。
  const refreshGenRef = useRef<Map<string, number>>(new Map());
  const refreshSeqRef = useRef(0);
  useEffect(() => {
    const gens = refreshGenRef.current;
    return () => gens.clear();
  }, []);

  // 路径上原来的项已不在了(同名目标被替换进了废纸篓,见 batch-transfer refreshReplaced;或移走 / 被移入的项顶替,见 onPathMoved;
  // 或已删除,见 onPathsRemoved 与 refreshParent 读到「找不到 / 不是目录」):
  // 照 VSCode MOVE(换成新节点,未解析)作废该路径及其下已缓存的子项与读取失败记录,在途的旧刷新一并作废(不让之前读到的列表迟到覆盖)。
  // collapse:同时把该路径及其下移出展开集合 —— 那里现在可能是文件或已不存在,不能 listDir(此前用文件替换已展开的文件夹会读到
  //「不是目录」并播报);移入的项若原本展开,随后由 renameInExpanded 带过来。
  // 删缓存与重建放到下一次提交之后(forgetCommit effect):那时树已拿到新的展开集合,只读仍展开的目录;提前重建会按旧展开集合去读。
  const pendingForgetRef = useRef<string[]>([]);
  const [forgetSeq, setForgetSeq] = useState(0);
  const forgetPathItems = useCallback(
    (path: string, collapse: boolean) => {
      if (collapse) {
        useExplorerStore.getState().forgetExpanded([path]);
        applyBatchPathOp((expanded) => forgetInExpanded(expanded, [path]));
      }
      for (const dir of refreshGenRef.current.keys()) {
        if (isSameOrInsidePath(path, dir)) refreshGenRef.current.delete(dir);
      }
      setDirErrors((prev) => {
        let next: Map<string, DirLoadFailure> | null = null;
        for (const dir of prev.keys()) {
          if (!isSameOrInsidePath(path, dir)) continue;
          next ??= new Map(prev);
          next.delete(dir);
        }
        return next ?? prev;
      });
      pendingForgetRef.current.push(path);
      setForgetSeq((n) => n + 1);
    },
    [applyBatchPathOp],
  );
  const forgetLoadedSubtree = useCallback((path: string) => forgetPathItems(path, true), [forgetPathItems]);
  const forgetPathItemsRef = useRef(forgetPathItems);
  forgetPathItemsRef.current = forgetPathItems;
  // 目录重读(不点名的事件 / 「刷新」)发现原有的子文件夹(candidates:缓存子项或展开中的子项)不在了 → 同点名路径一样作废
  //(展开状态、缓存子项),否则展开状态留在 store 里随持久化写盘,之后外部新建的同名文件夹直接显示为展开(且可能列不出子项)。
  // entries 用 listDir 的原始结果(被隐藏的仍算在)。按比较键建集合:子文件夹成千上万时逐个 some 是 O(N²),界面会卡住数秒。
  // 改名 / 移动在途的源路径(见 move-tracking):磁盘上已移走、回报未到时重读看不到旧名,不据此折叠,等 onPathMoved 带到新路径;
  // 期间跳过过核对而改名 / 移动失败 → 重读父目录核对。改名 / 移动都走 trackedFs。
  const refreshParentRef = useRef<(path: string) => void>(() => {});
  // 结束后核对(见 pendingGoneRef):失败 → 被跳过的路径按「待确认已不在」重读其父目录核对(同 refreshParent 读到「找不到」);
  // 成功 → 源之下(不含源本身)待确认已不在的路径 —— 它的父目录已随移动读不到,不会再有人核对 —— 换到新位置直接读一次,
  // 不在了就作废(展开状态已由 onPathMoved 带过去,不作废会随持久化写盘)。
  const moveTracker = useMemo(() => {
    const tracker = createMoveTracker(
      () => coApi.fs,
      ({ src, dest, skipped }) => {
        if (dest === null) {
          for (const p of skipped) {
            pendingGoneRef.current.add(p);
            refreshParentRef.current(dirname(p));
          }
          return;
        }
        // 连同在途期间因它被跳过核对的路径(重读时已不在、因在移动而没作废的子文件夹),以及带到新位置的全部展开中的子孙:
        // 按旧路径的删除消息(watcher 点名旧路径的事件、跨过改名的旧路径重读、改名前发出的展开读取)在改名成功后才到时,旧路径下
        // 已无展开项可核对,新位置未加载也没人再读 —— 移动结束后直接读一次,不在了就作废(VSCode 删除即从模型摘除)
        const checks = new Set<string>();
        for (const q of new Set([...pendingGoneRef.current, ...skipped])) {
          if (pathEquals(q, src) || !isSameOrInsidePath(src, q)) continue;
          pendingGoneRef.current.delete(q);
          checks.add(dest + q.slice(src.length));
        }
        // 树的展开状态在下一次提交才跟上 store(onPathMoved 写 store):两者都看
        const expanded = [...(treeRef.current?.getState().expandedItems ?? EMPTY_EXPANDED_ITEMS), ...useExplorerStore.getState().expandedPaths];
        for (const p of expanded) {
          if (!pathEquals(p, dest) && isSameOrInsidePath(dest, p)) checks.add(p);
        }
        if (checks.size === 0) return;
        // 有界并发(同 E216 并发 fan-out 族):移动大文件夹树时展开子孙可能数百个,不同时打出数百个 IPC
        // 读到「找不到」不直接作废:按「待确认已不在」交给父目录重读确认(同 refreshParent 读到「找不到」)—— 读取期间同名项可能
        // 已经别的途径重新出现(移入 / 复制 / 新建 / 撤销删除 / 外部重建),由父目录列表判定;之后再有出现,引起的父目录刷新取代这次
        //(refreshParent 按路径只认最新一次)。读取期间它(或其上级)又在移动:由 pendingGone 处的 isMovingAway 留给那次移动结束后的核对。
        const parents = new Set<string>();
        void allSettledWithConcurrency([...checks], MOVE_RECHECK_CONCURRENCY, async (moved) => {
          const r = await coApi.fs.listDir(moved);
          if (r.ok || (r.code !== ERROR_CODES.FS_NOT_FOUND && r.code !== ERROR_CODES.FS_NOT_DIRECTORY)) return;
          pendingGoneRef.current.add(moved);
          parents.add(dirname(moved));
        }).then(() => {
          for (const parent of parents) refreshParentRef.current(parent);
        });
      },
    );
    return tracker;
  }, []);
  const trackedFs = moveTracker.fs;
  const isMovingAway = moveTracker.skipIfMovingAway;
  const forgetVanishedSubfolders = useCallback(
    (dir: string, entries: readonly FileEntry[], candidates: Iterable<string>) => {
      const fold = containmentFold();
      const recovering = recoveringDirsRef.current.has(dir);
      let present: Set<string> | null = null;
      let missing = false;
      for (const id of candidates) {
        present ??= new Set(entries.filter((e) => e.isDirectory).map((e) => fold(e.path)));
        if (isMovingAway(id)) continue;
        if (present.has(fold(id))) continue;
        missing = true;
        if (!recovering) forgetPathItems(id, true);
      }
      if (!recovering) return;
      const timers = recoveryConfirmTimersRef.current;
      if (!missing) {
        recoveringDirsRef.current.delete(dir);
        clearTimeout(timers.get(dir));
        timers.delete(dir);
      } else if (!timers.has(dir)) {
        timers.set(
          dir,
          setTimeout(() => {
            timers.delete(dir);
            recoveringDirsRef.current.delete(dir);
            refreshParentRef.current(dir);
          }, RECOVERY_CONFIRM_MS),
        );
      }
    },
    [forgetPathItems, isMovingAway],
  );
  const forgetVanishedSubfoldersRef = useRef(forgetVanishedSubfolders);
  forgetVanishedSubfoldersRef.current = forgetVanishedSubfolders;

  const onPathsRemoved = useCallback(
    (paths: string[]) => {
      cleanupAfterPathsRemoved(paths);
      applyBatchPathOp((expanded) => forgetInExpanded(expanded, paths));
      // 同 onPathMoved:已删路径下的缓存子项作废(之后点名它的 watcher 事件不再去读已不存在的目录)
      for (const p of paths) forgetPathItems(p, false);
    },
    [applyBatchPathOp, forgetPathItems],
  );

  // refreshParent 读到目录已不在时刷新其父目录(自身递归经 ref,引用稳定)
  // 读到「找不到 / 不是目录」、待父目录确认的已加载目录:父目录读到且不再把它列为目录才作废;父目录也读不到 → 再往上确认。
  // 根读不到(卷卸载 / 根被移走)时一律不作废 —— 子孙 watcher 先于根报告,若当场作废,挂回后展开状态已丢(第 147 轮)。
  const pendingGoneRef = useRef<Set<string>>(new Set());
  // loader 自己的读取(首次展开 / 「刷新」/ 错误行「重试」)在途时到达的刷新请求:那次读取可能早于这次变更发出,
  // 而 refreshParent 的代际保护管不到它(非根目录此时没有缓存 → 被当成「从未加载」跳过;根目录走 invalidate 只是挂到在途的
  // 旧读取上)→ 记下,loader 读完(onChildrenLoad)后再刷一次(VSCode explorerView:刷新在途时到达的事件在其结束后再跑一轮)
  const refreshAfterLoadRef = useRef<Set<string>>(new Set());
  // loader 发出、还没回来的子项读取(按目录计数):headless-tree 有的读取不进 loadingItemChildrens(首次展开读完、缓存已写入后
  // 又读一次),只看 loadingItemChildrens 会漏判在途 → 期间的替换被旧列表盖掉
  const readingChildrenRef = useRef<Map<string, number>>(new Map());
  const isReadingChildren = useCallback(
    (p: string): boolean =>
      (readingChildrenRef.current.get(p) ?? 0) > 0 || treeRef.current?.getState().loadingItemChildrens?.includes(p) === true,
    [],
  );
  // useFsWatcher 的按路径补装(见 onChildrenLoad)
  const retryWatchRef = useRef<(path: string) => void>(() => {});
  // 读取期间本应用改动过该目录(移动 / 复制 / 新建 / 删除,或仍在做:批量操作整批结束才刷新):读到的列表可能是改动前的,据此作废
  // 会把刚移入 / 复制进来的项当成已消失 → 这次不判定消失(调用方据返回值跳过),等改动都结束后再读一次(同一目录只补读一次)
  const deferredRefreshRef = useRef(new Set<string>());
  // 本地改动期间的目录列表里不见了、记为「待确认已不在」的子文件夹(见 refreshParent):补读确认它又在时作废其缓存子项
  const staleVanishedRef = useRef(new Set<string>());
  const deferIfChangedLocally = useCallback(
    (parentPath: string, mark: number): boolean => {
      if (!moveTracker.changedSince(mark, parentPath)) return false;
      const deferred = deferredRefreshRef.current;
      if (deferred.has(parentPath)) return true;
      deferred.add(parentPath);
      moveTracker.whenQuiet(parentPath, () => {
        deferred.delete(parentPath);
        refreshParentRef.current(parentPath);
      });
      return true;
    },
    [moveTracker],
  );
  const refreshParent = useCallback((parentPath: string) => {
    const t = treeRef.current;
    if (t !== null && isReadingChildren(parentPath)) {
      refreshAfterLoadRef.current.add(parentPath);
      return;
    }
    // perf:子项从未加载过的非 root 目录跳过(见 isUnloadedNonRootDir);root 永远刷新。
    if (t === null) return;
    if (isUnloadedNonRootDir(t, parentPath)) {
      // 未加载却有展开中的子文件夹(折叠着的文件夹改名 / 移动后缓存已作废,其下展开状态被带了过来):只核对它们还在不在,
      // 不在了就作废(VSCode 删除即从模型摘除,其下展开状态不保留),否则残留并随持久化写盘
      // 连同待确认已不在的直接子项(其下更深处展开着、自身也未加载的子文件夹读到「找不到」后交上来的,见下)
      const kids = expandedChildDirsOf(t.getState().expandedItems ?? EMPTY_EXPANDED_ITEMS, parentPath);
      const pendingKids = [...pendingGoneRef.current].filter((p) => pathEquals(dirname(p), parentPath));
      if (kids.length === 0 && pendingKids.length === 0) return;
      // 同下方:按路径只认最新一次刷新(期间同名子项重新出现引起的刷新取代这次)
      const gens = refreshGenRef.current;
      const gen = ++refreshSeqRef.current;
      gens.set(parentPath, gen);
      const mark = moveTracker.localChangeMark();
      void coApi.fs.listDir(parentPath).then(
        (r) => {
          if (gens.get(parentPath) !== gen) return;
          gens.delete(parentPath);
          if (deferIfChangedLocally(parentPath, mark)) return;
          if (r.ok) {
            for (const p of pendingKids) pendingGoneRef.current.delete(p);
            forgetVanishedSubfoldersRef.current(parentPath, r.data, [...kids, ...pendingKids]);
            return;
          }
          // 它自己也不在了:同已加载的目录,交给上级确认(上级确认后作废它整棵子树)
          if (r.code === ERROR_CODES.FS_NOT_FOUND || r.code === ERROR_CODES.FS_NOT_DIRECTORY) {
            pendingGoneRef.current.add(parentPath);
            refreshParentRef.current(dirname(parentPath));
          }
        },
        () => undefined,
      );
      return;
    }
    const invalidate = (): void => {
      try {
        void t.getItemInstance(parentPath).invalidateChildrenIds();
      } catch {
        t.rebuildTree();
      }
    };
    // perf:原子保存(本应用 / 外部编辑器写 tmp 再 rename)只产生 rename 事件,但目录列表不变。listDir
    // 便宜,贵的是 headless-tree 整树 rebuild → 先 listDir 与缓存子项比较(sameTreeChildren),相同则
    // 什么都不做;不同则直接用这次结果写缓存并 rebuild 一次(同 asyncDataLoader 的 loadChildrenIds,
    // 不二次 listDir)。listDir 失败 / 缓存已失效 → 走原 invalidate 路径(原语义)。
    const gens = refreshGenRef.current;
    const gen = ++refreshSeqRef.current;
    gens.set(parentPath, gen);
    const mark = moveTracker.localChangeMark();
    void (async () => {
      let entries: readonly FileEntry[] | null = null;
      let failCode: string | undefined;
      try {
        const r = await coApi.fs.listDir(parentPath);
        if (r.ok) entries = r.data;
        else failCode = r.code;
      } catch {
        // 落到 invalidate(原路径自带失败告警)
      }
      if (gens.get(parentPath) !== gen) return; // 已被更新的刷新取代,或已卸载
      gens.delete(parentPath);
      // 读取期间本应用改动过这个目录(见 deferIfChangedLocally):列表照常显示(外部改动不等本地操作结束),只是不据此判定子项 / 它
      // 自己已消失 —— 那一部分等改动结束后补读再判定
      const changedLocally = deferIfChangedLocally(parentPath, mark);
      if (changedLocally && failCode !== undefined) return;
      // 已加载的目录被删除 / 移走 / 换成文件(watcher 点名它、它自己或其下子项的事件触发的刷新):照 VSCode explorerService
      // DELETED 只从父节点摘除、不重新解析 —— 刷新父目录,父目录确认它已不在后静默作废该路径(缓存、展开状态、错误记录);
      // 不走 invalidate → loader 再读失败 → toast / 播报 / 错误行。根目录不在由 useRootPresenceRefresh 处理(此时不作废,
      // 见 pendingGoneRef);用户展开 / 重试的读取失败经 loader 照常报告。
      if (parentPath !== root && (failCode === ERROR_CODES.FS_NOT_FOUND || failCode === ERROR_CODES.FS_NOT_DIRECTORY)) {
        pendingGoneRef.current.add(parentPath);
        refreshParentRef.current(dirname(parentPath));
        return;
      }
      if (entries !== null && changedLocally) {
        // 不判定消失,但列表照常写进缓存后,不在这次列表里的子文件夹(折叠着的不在展开集合里)补读时已不再是候选 → 记为「待确认
        // 已不在」,交给补读确认(仍不在才作废其缓存子项 / 展开状态)
        const known = t.getDataRef<AsyncDataLoaderDataRef<FileEntry>>().current;
        const fold = containmentFold();
        const present = new Set(entries.filter((e) => e.isDirectory).map((e) => fold(e.path)));
        const candidates = [
          ...(known.childrenIds?.[parentPath] ?? []).filter((id) => known.itemData?.[id]?.isDirectory === true),
          ...expandedChildDirsOf(t.getState().expandedItems ?? EMPTY_EXPANDED_ITEMS, parentPath),
        ];
        for (const id of candidates) {
          if (present.has(fold(id))) continue;
          pendingGoneRef.current.add(id);
          staleVanishedRef.current.add(id);
        }
      }
      if (entries !== null && !changedLocally) {
        for (const p of pendingGoneRef.current) {
          if (!pathEquals(dirname(p), parentPath)) continue;
          pendingGoneRef.current.delete(p);
          const reappeared = staleVanishedRef.current.delete(p);
          if (entries.some((e) => e.isDirectory && pathEquals(e.path, p))) {
            // 又在了(竞态):留给之后的事件。若是本地改动期间的列表里不见了的(见上):其间可能已被删掉又在同一路径重建(新的项)
            // → 缓存子项作废、展开时重读(展开状态保留)
            if (reappeared) forgetPathItems(p, false);
            continue;
          }
          if (isMovingAway(p)) continue; // 改名 / 移动回报未到:留给 onPathMoved(见 move-tracking)
          for (const q of pendingGoneRef.current) {
            if (isSameOrInsidePath(p, q)) pendingGoneRef.current.delete(q);
          }
          forgetPathItems(p, true);
        }
        // 不点名的目录级重读(事件不带文件名 / 同 tick 改动过多)发现原有的子文件夹不在了:同上作废(见 forgetVanishedSubfolders)
        const known = t.getDataRef<AsyncDataLoaderDataRef<FileEntry>>().current;
        const cachedDirs = (known.childrenIds?.[parentPath] ?? []).filter((id) => known.itemData?.[id]?.isDirectory === true);
        // 连同展开中的直接子文件夹:推后的刷新(loader 读完不核对,见 onChildrenLoad)时缓存是 loader 刚写入的列表,已不含消失的那个
        const expandedKids = expandedChildDirsOf(t.getState().expandedItems ?? EMPTY_EXPANDED_ITEMS, parentPath);
        forgetVanishedSubfolders(parentPath, entries, new Set([...cachedDirs, ...expandedKids]));
      }
      // 不经 loader 的刷新路径:目录读到了 → 清掉失败态(失败则下方 invalidate 经 loader 回报)
      if (entries !== null) {
        if (failedDirsRef.current.delete(parentPath)) bumpFailedDirsRecovered();
        if (parentPath === root) setRootLoad(ROOT_LOADED);
        else setDirErrors((prev) => updateDirErrors(prev, parentPath, null));
      }
      if (entries !== null) entries = prepareTreeEntries(entries, showHiddenRef.current, sortOrderRef.current);
      const data = t.getDataRef<AsyncDataLoaderDataRef<FileEntry>>().current;
      const cachedIds = data.childrenIds?.[parentPath];
      // 缓存缺失 = 该目录被别处 invalidate、正在重新加载 → 原路径会复用那次在途加载。
      if (entries === null || cachedIds === undefined) {
        invalidate();
        return;
      }
      if (sameTreeChildren(cachedIds, data.itemData, entries)) return;
      const children = buildTreeChildrenWithData(entries);
      for (const c of children) data.itemData[c.id] = c.data;
      try {
        t.getItemInstance(parentPath).updateCachedChildrenIds(children.map((c) => c.id));
      } catch {
        t.rebuildTree();
      }
    })();
  }, [root, forgetPathItems, forgetVanishedSubfolders, isReadingChildren, isMovingAway, moveTracker, deferIfChangedLocally]);
  refreshParentRef.current = refreshParent;

  const onPathMoved = useCallback(
    (oldPath: string, newPath: string) => {
      // 目标路径上若曾有别的项(先移走、改名或替换进废纸篓),它的展开状态与缓存子项不属于移入的项(VSCode MOVE 换成移入的节点);
      // 旧路径下的缓存也已作废。只改大小写的改名是同一项,不折叠。
      if (!pathEquals(oldPath, newPath)) forgetPathItems(newPath, true);
      forgetPathItems(oldPath, false);
      cleanupAfterPathMoved(oldPath, newPath);
      applyBatchPathOp((paths) => renameInExpanded(paths, oldPath, newPath));
    },
    [applyBatchPathOp, forgetPathItems],
  );

  // 为「单批移动/复制到同一 destDir」建一个唯一名 picker:listDir 一次拿现有
  // basename 集合,之后每次 pick 纯本地匹配(打磨 R20→R21:批量循环原先逐项
  // listDir → N 次同目录 IPC,现降为 1 次)。pick 还把已分配的候选名加进集合,
  // 防同一批次内两个同名项各自只看到磁盘旧态、都选到同一个 ` copy` 名 → 第二个
  // move 覆盖第一个(批量重名碰撞,潜在数据丢失)。候选序见 makeNamePicker。
  const makeUniqueDestPicker = useCallback(
    async (destDir: string): Promise<DestNamePicker> => {
      // perf:只用 e.name → withStats:false,main 不逐项 lstat(大目录粘贴/拖入时显著)。
      // exclude: [] —— 默认排除表隐藏的同名项(.git 文件等)也算已占用,否则选到它的名字复制报 EEXIST
      const r = await coApi.fs.listDir(destDir, { withStats: false, exclude: [] });
      const existing = new Set<string>();
      if (r.ok) {
        for (const e of r.data) existing.add(e.name);
      }
      return makeNamePicker(destDir, existing);
    },
    [],
  );

  // 三个批量入口(onDropItems / root-drop / onPaste)共用的移动/复制流程:部分成功刷新、「路径已移走」
  // 清理(cleanupAfterPathMoved)、失败/异常反馈都在 transferEntriesInto 一处(见 batch-transfer.ts)。
  // logLabel / failedKey 只区分各入口的日志前缀与失败文案。
  const runBatchTransfer = useCallback(
    (
      kind: BatchTransferKind,
      srcs: readonly string[],
      destDir: string,
      logLabel: string,
      failedKey: 'errors.folder.move_failed' | 'errors.folder.paste_failed' | 'errors.folder.copy_failed',
      // 粘贴(而非树内拖放复制):撤销确认框写「撤销粘贴」(VSCode undoLabel "Paste {0}")
      paste = false,
      destFromChildFile = false,
    ): Promise<readonly MovePair[]> => {
      // 实际成功的项入撤销栈(部分成功只记成功项,见 file-undo.ts)。
      const moved: MovePair[] = [];
      const copied: CreatedEntry[] = [];
      const copiedPairs: MovePair[] = [];
      // 复制出的文件带上源的未保存修改(VSCode COPY 以源脏模型快照建目标模型;BDD explorer-batch-transfer 规则 12a)
      const unsavedCopies: UnsavedCopy[] = [];
      // 进度条只算确认(替换同名 / 顶掉未保存编辑器)之后的写盘阶段(VSCode doHandleExplorerDropOnMove 确认后才 applyBulkEdit)。
      let endBusy: (() => void) | undefined;
      // 源是不是文件夹(复制 / 移动同批同名改名:文件夹不拆扩展名):每个源父目录 listDir 一次;读不了按文件处理
      const dirNamesByParent = new Map<string, Promise<Set<string>>>();
      const isDirectory = async (path: string): Promise<boolean> => {
        const parent = dirname(path);
        let names = dirNamesByParent.get(parent);
        if (!names) {
          names = coApi.fs.listDir(parent, { withStats: false }).then(
            (r) => new Set(r.ok ? r.data.filter((e) => e.isDirectory).map((e) => e.name) : []),
            () => new Set<string>(),
          );
          dirNamesByParent.set(parent, names);
        }
        return (await names).has(basenamePreserveTrailing(path));
      };
      const transfer = () => transferEntriesInto(
        kind,
        srcs,
        destDir,
        {
          fs: trackedFs,
          makeUniqueDestPicker,
          isDirectory,
          destFromChildFile,
          refreshDir: refreshParent,
          refreshReplaced: forgetLoadedSubtree,
          onMoved: (src, dest) => {
            onPathMoved(src, dest);
            moved.push({ from: src, to: dest });
          },
          // 剪切后粘贴回原目录(不动):同样剪出剪贴板,不留着灰显、之后再粘贴到别处时被移走(拖放不碰剪贴板)
          ...(paste ? { onStayed: cleanupClipboardAfterCutStayed } : {}),
          onCopied: (src, dest) => {
            copied.push({ path: dest, redo: paste ? { type: 'copy', src, paste } : { type: 'copy', src } });
            copiedPairs.push({ from: src, to: dest });
            unsavedCopies.push(...snapshotUnsavedCopies(src, dest));
          },
          root,
          onItemFailed: (src, code, message, replacedInTrash) => {
            console.warn(`[explorer] ${logLabel} failed`, src, code, message);
            // 只写名字(VSCode 同):绝对路径冗长,且暴露工作区外的源位置
            const name = basenamePreserveTrailing(src);
            const text = t(failedKey, { name, message: localizeErrorByCode(code, message) });
            // 被替换的目标已进废纸篓而移入失败:说明它的去向(否则目标位置空了、用户不知道原文件在哪)
            notify.error(replacedInTrash ? `${text} ${t('errors.folder.replaced_in_trash', { name })}` : text, {
              code,
              mirror: false,
            });
          },
          onException: (err) => {
            notifyThrownError(err);
          },
          confirmMoveOverUnsaved,
          // 移动遇同名(拖动 / 剪切粘贴):与外部文件拖入同一个替换确认框(VSCode doHandleExplorerDropOnMove)。
          confirmOverwrite,
          onWorkStart: () => {
            endBusy = beginBusy();
          },
        },
      ).finally(() => endBusy?.());
      return runSerialPerKey(transferChains, destDir, transfer).then(async () => {
        recordFileOp(
          root,
          kind === 'move' ? { kind: 'move', pairs: moved } : { kind: 'create', entries: copied },
        );
        // 在调用方打开副本(粘贴后自动打开 / 拖放复制)之前建好脏 tab,打开时切到它
        // 传输在途时换了文件夹(本树已卸载):不在新工作区里建旧根副本的脏 tab,调用方也不再打开(返回空)
        if (!mountedRef.current) return [];
        await restoreUnsavedCopies(unsavedCopies, coApi.fs).catch(notifyThrownError);
        // 实际成功的「源 → 目标」(复制拖放据此打开复制出的文件)
        return kind === 'move' ? moved : copiedPairs;
      });
    },
    [
      trackedFs,
      makeUniqueDestPicker,
      onPathMoved,
      refreshParent,
      forgetLoadedSubtree,
      root,
      beginBusy,
      transferChains,
      confirmMoveOverUnsaved,
      confirmOverwrite,
    ],
  );
  // 外部拖入写成的新文件入撤销栈(无法重做:内容未保留;选「替换」时 dropForeignFilesInto 不回报)。
  const recordDropped = useCallback(
    (paths: string[]) =>
      recordFileOp(root, { kind: 'create', entries: paths.map((path) => ({ path, redo: null })) }),
    [root],
  );

  // 树内拖放复制(mac ⌥ / 其它 Ctrl 松手,VSCode doHandleExplorerDropOnCopy):不确认(VSCode confirmDragAndDrop 只管移动),
  // 同名自动改名(「x copy.ts」,拖到原父目录即生成副本),完成后以常驻方式打开复制出的文件(第一个成为活动编辑器)。
  // BDD: src/__tests__/explorer-drag-copy/
  const copyDraggedItems = useCallback(
    (items: readonly ItemInstance<FileEntry>[], destDir: string, logLabel: string): void => {
      const dirs = new Set<string>();
      for (const it of items) if (it.isFolder()) dirs.add(it.getId());
      void runBatchTransfer('copy', selectDraggedItemPaths(items), destDir, logLabel, 'errors.folder.copy_failed').then(
        (pairs) => {
          const files: string[] = [];
          for (const { from, to } of pairs) if (!dirs.has(from)) files.push(to);
          if (files.length > 0) void openDroppedFiles(files, undefined);
        },
      );
    },
    [runBatchTransfer],
  );

  // 树内拖动移动(拖到 row / 空白 root)的入口:VSCode explorer.confirmDragAndDrop 开着就先确认(按住 ⌥ / Ctrl 是复制,见上)。
  // 全是 no-op(都已在目标目录)不弹框;确认后原样交给 runBatchTransfer(同父跳过 / 嵌套等仍在漏斗内判定)。
  const requestDragMove = useCallback(
    (srcs: string[], destDir: string, logLabel: string): void => {
      const names = sourcesToMove(srcs, destDir);
      if (names.length === 0) return;
      if (confirmDragAndDropRef.current) {
        setMoveDontAsk(false);
        setMoveConfirm({ srcs, names, destDir, logLabel });
        return;
      }
      void runBatchTransfer('move', srcs, destDir, logLabel, 'errors.folder.move_failed');
    },
    [runBatchTransfer],
  );

  // 树里读取失败的反馈限流(3s,对齐 A144):展开深树可能连续多次 listDir 失败,无差别弹会刷屏。
  const takeIpcWarnSlot = useCallback((): boolean => {
    const now = Date.now();
    if (now - lastIpcWarnAtRef.current < 3000) return false;
    lastIpcWarnAtRef.current = now;
    return true;
  }, []);
  // 目录此刻是否展开(loader 回报时 React 可能尚未重渲:读 store 与「全部展开」批量期的最新集合,不读 tree state)。
  const isExpandedNow = useCallback((dir: string): boolean => {
    const latest = expandBatchRef.current.latest;
    if (latest !== null && latest.includes(dir)) return true;
    return useExplorerStore.getState().expandedPaths.has(dir);
  }, []);
  // 恢复的展开状态只在首次加载时套用(VSCode AsyncDataTree.setInput 的 viewState 只用于这一次刷新,保存的 getViewState 只含
  // 实际展开的节点):挂载时的展开项(本根内)在其父目录首次读到时核对一次 —— 已不在 / 不再是文件夹的连同后代移出展开集合,
  // 之后外部新建的同名文件夹按默认折叠。读不到的目录(根不可用)不核对、不丢。按原始列表核对(隐藏的文件夹仍算在)。
  // 挂载后展开状态又被整体恢复(同一窗口切到有快照的文件夹:树随 root 先重挂,快照回复后到)→ 按恢复来的重新登记,见下方 effect。
  const restoredExpandedRef = useRef<Set<string> | null>(null);
  restoredExpandedRef.current ??= new Set([...persistedExpandedPaths].filter((p) => p !== root && isWithinRoot(p, root)));
  const expandedRestoreSeq = useExplorerStore((s) => s.expandedRestoreSeq);
  const registeredRestoreSeqRef = useRef(expandedRestoreSeq);
  const dropRestoredExpandedGoneIn = useCallback(
    (dir: string, entries: readonly FileEntry[]) => {
      const pending = restoredExpandedRef.current;
      if (pending === null || pending.size === 0) return;
      const gone: string[] = [];
      for (const p of pending) {
        if (!pathEquals(dirname(p), dir)) continue;
        pending.delete(p);
        if (!entries.some((e) => e.isDirectory && pathEquals(e.path, p))) gone.push(p);
      }
      if (gone.length === 0) return;
      for (const p of [...pending]) if (gone.some((g) => isSameOrInsidePath(g, p))) pending.delete(p);
      useExplorerStore.getState().forgetExpanded(gone);
      applyBatchPathOp((expanded) => forgetInExpanded(expanded, gone));
    },
    [applyBatchPathOp],
  );
  useEffect(() => {
    if (registeredRestoreSeqRef.current === expandedRestoreSeq) return;
    registeredRestoreSeqRef.current = expandedRestoreSeq;
    const pending = new Set(
      [...useExplorerStore.getState().expandedPaths].filter((p) => p !== root && isWithinRoot(p, root)),
    );
    restoredExpandedRef.current = pending;
    // 父目录已读过的(先于回复读完)补读一次核对;没读过的等首次读到(loader 回报)
    let live = true;
    const t = treeRef.current;
    for (const dir of new Set([...pending].map(dirname))) {
      if (t === null || isUnloadedNonRootDir(t, dir)) continue;
      void coApi.fs.listDir(dir).then(
        (r) => {
          if (live && r.ok) dropRestoredExpandedGoneIn(dir, r.data);
        },
        () => {},
      );
    }
    return () => {
      live = false;
    };
  }, [expandedRestoreSeq, root, dropRestoredExpandedGoneIn]);

  const config = useMemo(
    () =>
      createTreeConfig({
        root,
        fs: coApi.fs,
        // a11y(A148):listDir 失败 → console.warn(诊断)+ 限流 notify.error(用户/AT 可感知)。
        // 列子项失败由 onChildrenLoad 反馈(内联错误行 / 带目录名的 toast),这里只处理其余(getItem 兜底)。
        onIpcWarn: (message: string, code: string, childrenOf?: string) => {
          console.warn('[explorer-tree]', message, code);
          if (childrenOf !== undefined) return;
          if (!takeIpcWarnSlot()) return;
          notifyFailure({ code, message });
        },
        // 根目录失败 → 内联提示 + 重试;子目录失败 → 记入失败表,展开着的目录下显示内联错误行 + 重试(VSCode 同款)。
        // 已折叠目录的后台刷新失败看不到错误行 → 限流 toast:按错误码本地化 + 目录名(不显示原始诊断串)。
        onChildrenLoadStart: (itemId) => {
          readingChildrenRef.current.set(itemId, (readingChildrenRef.current.get(itemId) ?? 0) + 1);
        },
        onChildrenLoad: (itemId, failure, entries) => {
          const reading = (readingChildrenRef.current.get(itemId) ?? 1) - 1;
          if (reading > 0) readingChildrenRef.current.set(itemId, reading);
          else readingChildrenRef.current.delete(itemId);
          // 读取在途时有刷新请求被推后(见 refreshAfterLoadRef):读到了就再刷一次(下一轮任务:此刻缓存还没写入)
          // 有推后的刷新 = 这次读取可能早于期间的变更(如改名落盘):不据它核对子文件夹,交给随后那次刷新
          const superseded = refreshAfterLoadRef.current.delete(itemId);
          if (superseded && failure === null) {
            setTimeout(() => refreshParentRef.current(itemId), 0);
          }
          if (entries !== undefined) dropRestoredExpandedGoneIn(itemId, entries);
          // 经 loader 的重读(「刷新」、根挂回后的整树刷新):缓存已被作废,按展开中的直接子文件夹核对(同 refreshParent)
          if (entries !== undefined && !superseded) {
            const expanded = treeRef.current?.getState().expandedItems ?? EMPTY_EXPANDED_ITEMS;
            forgetVanishedSubfoldersRef.current(
              itemId,
              entries,
              expanded.filter((p) => p !== itemId && pathEquals(dirname(p), itemId)),
            );
          }
          // 读到了 = 它存在:若它的 watch 此前返回「找不到」(父目录读盘在途期间它才被创建)被记为已知不存在,补装
          //(已装上 / 没展开的是空操作)
          if (failure === null) retryWatchRef.current(itemId);
          if (failure === null) failedDirsRef.current.delete(itemId);
          else {
            failedDirsRef.current.add(itemId);
            recoveringDirsRef.current.add(itemId);
            // 又失败了(卷再次掉线):上一轮的确认计时器作废,下一次读回的过渡态重新给满宽限
            clearTimeout(recoveryConfirmTimersRef.current.get(itemId));
            recoveryConfirmTimersRef.current.delete(itemId);
          }
          if (itemId === root) {
            setRootLoad(failure ?? ROOT_LOADED);
            return;
          }
          setDirErrors((prev) => updateDirErrors(prev, itemId, failure));
          if (failure === null) return;
          const text = t('panels.explorer.load_failed_named', {
            name: basenamePreserveTrailing(itemId),
            message: localizeErrorByCode(failure.code, failure.message),
          });
          // 展开着 → 看得到错误行:读屏经全局常驻播报区播一次(VSCode aria.alert;错误行在虚拟列表里随滚动出入
          // overscan、收起再展开而重新挂载,自身不能是 live region,否则每次挂载都重播;重试仍失败再播一次)。
          // 已折叠 → 限流 toast(toast 自带播报)。
          if (isExpandedNow(itemId)) {
            announce(text, { politeness: 'assertive' });
            return;
          }
          if (!takeIpcWarnSlot()) return;
          notify.error(text, { code: failure.code, mirror: false });
        },
        onRename: (item: ItemInstance<FileEntry>, newName: string) => {
          // headless-tree onRename 是 sync 签名,我们 fire-and-forget 走 mutate-actions
          const oldPath = item.getId();
          // 未改名 / 空值 → 不发 IPC(见 renameTarget);与新建同一规范化(去首尾空白)。
          const target = renameTarget(oldPath, newName);
          if (target === null) return;
          // Enter 提交 → 焦点留在改名后的新行(VSCode);失焦提交 → 焦点已被用户移走,只选中新项(见 isRenameCommittingOnBlur)。
          // 失焦是因为切到了别的应用(窗口失焦,焦点并未移到别处)→ 仍交给新行,切回时不落 body。
          const focusRow = !isRenameCommittingOnBlur() || !(item.getElement()?.ownerDocument ?? document).hasFocus();
          // 提交这一刻的树内操作序号:改名期间(IPC / 确认框)用户在树里点了别的行 / 按了键 → 定位作废,树的焦点 / 选中留在用户
          // 点的地方,与 DOM 焦点一致(失焦提交常由点另一行触发:按下时失焦提交,随后的 click 才计数)。
          const inputSeq = treeInputSeqRef.current;
          void (async () => {
            // a11y(A133,A50 同族):renameItem 已把 IPC reject 归为 ok:false;try/catch 兜的是其后的 editor /
            // 剪贴板同步抛错 —— fire-and-forget 下不兜即 unhandled rejection、用户无反馈。
            try {
              // 取消 = 不改名(树上仍是原名,同改名框 Esc)。不涉及时不 await,改名照旧在提交回车的同一刻发出。
              const moves = [{ from: oldPath, to: joinPath(dirname(oldPath), target) }];
              if (unsavedTabsReplacedByMoves(useEditorStore.getState().tabs, moves).length > 0 && !(await confirmMoveOverUnsaved(moves))) return;
              const r = await renameItem(
                oldPath,
                target,
                { fs: trackedFs },
                { invalidateChildrenIds: refreshParent },
              );
              if (!r.ok) {
                // 目标名已存在:提示带上这个名字(VSCode 同款),通用的「已存在」看不出是哪个名字冲突。
                if (r.code === ERROR_CODES.FS_EEXIST) {
                  notify.error(t('panels.explorer.rename_exists', { name: target }), { code: r.code });
                } else {
                  // 其它失败带原名与新名(VSCode renameInUseError「Unable to rename '{0}' to '{1}'」),只给原因看不出是哪个文件。
                  notifyNamedFailure('panels.explorer.rename_failed', { name: basenamePreserveTrailing(oldPath), newName: target }, r);
                }
                return;
              }
              // editor tab / 展开集合前缀改写 + 剪贴板剪除旧路径(目录 rename 时其下全部路径同步)
              onPathMoved(oldPath, r.newPath);
              recordFileOp(root, { kind: 'move', pairs: [{ from: oldPath, to: r.newPath }] });
              // 焦点与选中留在改名后的项(VSCode):旧 id 随父目录刷新消失,不定位则库的 updateDomFocus 回落首项。
              // 失败分支不动:Enter 提交时焦点已还给原项(tree-config completeRenaming)。
              setPendingReveal({ path: r.newPath, focusRow, inputSeq });
            } catch (err) {
              notifyThrownError(err);
            }
          })();
        },
        // 内部多选拖动 → 批量 fs.move,语义同 cut→paste(但不经剪贴板)
        onDropItems: (items, destDir) => {
          suppressNextDropScroll();
          // 按住 ⌥(mac)/ Ctrl 松手 → 复制(松手时的按键在 handleDropCapture 记下)
          if (dropCopyRef.current) {
            copyDraggedItems(items, destDir, 'drop copy');
            return;
          }
          // 拖到原父目录 → no-op(canDrop 已挡掉拖到自身;同父跳过在 sourcesToMove / transferEntriesInto 内)
          requestDragMove(selectDraggedItemPaths(items), destDir, 'drop move');
        },
        // 外部 OS 文件 drop 到具体 row → 走与容器 onDrop 同一套 performDrop
        onDropForeign: (dataTransfer, destDir) => {
          suppressNextDropScroll();
          void dropForeignFilesInto(
            dataTransfer.items,
            destDir,
            coApi.fs,
            refreshParent,
            confirmOverwrite,
            recordDropped,
            openImportedHere,
          );
        },
        showHidden: () => showHiddenRef.current,
        sortOrder: () => sortOrderRef.current,
        expandedItems: treeExpandedItems,
        setExpandedItems,
        scrollToItem,
        isItemShown: (id: string) => isRenderedIdRef.current!(id),
      }),
    [
      trackedFs,
      openImportedHere,
      isExpandedNow,
      dropRestoredExpandedGoneIn,
      takeIpcWarnSlot,
      treeExpandedItems,
      onPathMoved,
      refreshParent,
      root,
      requestDragMove,
      copyDraggedItems,
      confirmOverwrite,
      confirmMoveOverUnsaved,
      recordDropped,
      setExpandedItems,
      scrollToItem,
      suppressNextDropScroll,
    ],
  );
  const tree = useTree<FileEntry>(config);
  treeRef.current = tree;
  // 还有别的目录在 refreshParent 里读时,读回触发的重建合并(见 setPendingDirReadsProbe;读回的那个先从 refreshGenRef 删掉自己)
  useEffect(() => setPendingDirReadsProbe(tree, () => refreshGenRef.current.size), [tree]);

  const allItems = tree.getItems();
  // loader 已按 showHidden 过滤;切换为隐藏后、已加载目录刷新完成前缓存里仍有隐藏项,渲染这里再滤一次。
  const visibleItems = useMemo(() => selectVisibleTreeItems(allItems, showHidden), [allItems, showHidden]);
  // 树内查找:在显示中的行里按名字模糊匹配;筛选模式只留命中项与其祖先目录。items = 实际渲染的行(键盘目标、全选等都以它为准)。
  const findResult = useMemo(
    () =>
      findOpen
        ? computeTreeFind(
            visibleItems.map((it) => ({ id: it.getId(), name: it.getItemData().name })),
            findPattern,
            findFilter,
            root,
          )
        : null,
    [findOpen, visibleItems, findPattern, findFilter, root],
  );
  const items = useMemo(() => {
    const kept = findResult?.kept;
    return kept ? visibleItems.filter((it) => kept.has(it.getId())) : visibleItems;
  }, [visibleItems, findResult]);
  renderedItemsRef.current = items;
  // 筛选时读屏的「第几项,共几项」按显示中的行重算(VSCode visibleChildIndex / visibleChildrenCount);未筛选 → null 用 itemMeta。
  const filteredPositions = useMemo(
    () =>
      findResult?.kept
        ? visibleTreePositions(items.map((it) => ({ id: it.getId(), level: it.getItemMeta().level })))
        : null,
    [items, findResult],
  );
  const rows =useMemo(() => insertDirLoadErrorRows(items, dirErrors), [items, dirErrors]);
  treeRowsRef.current = rows;

  // 多选集合数据源 = headless-tree selectionFeature 真实状态。
  // 数组引用变 → Set 重建;Click/Cmd-Click/Shift-Click 由 selectionFeature 内部
  // 维护,任何变化都会引起组件重渲,Set 自动跟新。
  const selectedItemsArr = tree.getState().selectedItems;
  const selectedPaths = useMemo<ReadonlySet<string>>(
    () => buildSelectedPathSet(selectedItemsArr),
    [selectedItemsArr],
  );
  // 行只在打开右键菜单时读取选中(见 FileRow.getSelectedPaths):稳定引用,选中变化不击穿行 memo。
  const selectedPathsRef = useRef(selectedPaths);
  selectedPathsRef.current = selectedPaths;
  // 右键菜单的目标只取显示中的选中项(同键盘 focusedActionTargets;此前折叠目录 / 查找筛选后看不见的已选项也被复制 / 移到废纸篓)
  const getSelectedPaths = useCallback((): ReadonlySet<string> => {
    const all = selectedPathsRef.current;
    const shown = new Set<string>();
    for (const id of all) if (isRenderedIdRef.current!(id)) shown.add(id);
    return shown.size === all.size ? all : shown;
  }, []);

  // 插件装饰器 registry 一次订阅(打磨 R7):下传给每个 FileRow,避免虚拟列表
  // N 行各自 useRegistry(N 份订阅 + 插件启停时每行各取一次快照)。
  const decorators = useRegistry(coApp.explorerDecorators);
  // 插件右键菜单项 registry 一次订阅(打磨 R10):下传给根 ContextMenu 与每个
  // FileRow 的 ContextMenu,避免 N+1 份同质订阅。可见性仍由各菜单按上下文计算。
  const pluginMenuItems = useRegistry(coApp.explorerContextMenu);
  // explorer.indentSize 对整棵树一致,一次订阅后下传(打磨 R14),避免每个可见
  // FileRow 各订阅一份同值 setting。
  const indent = useSettingValue(EXPLORER_INDENT_SIZE.id, EXPLORER_INDENT_SIZE.default);

  // ── fs.watch 增量更新(Step 6) ───────────────────────────────────
  // 跟随 headless-tree 受控展开集合,同步到 main 进程 watcher。
  // 用 treeExpandedItems(树实际展开集合)而非 store 派生的 expandedItems:「全部展开」批量期
  // store 批末才写,若 watcher 跟 store,批中新展开目录整批都没 watcher;Linux watcher 非递归,
  // listDir 之后、批末之前的变化永久漏掉。选派生而非批末补偿 invalidation:后者要对所有新目录
  // 再 listDir 一遍(IO 翻倍),且补偿前的窗口仍不可观察。批外两者同一引用,行为不变。
  const expandedPaths = useMemo(() => new Set(treeExpandedItems), [treeExpandedItems]);
  // perf(侧栏保活):ExplorerSidebar 关闭时文件树保持挂载但隐藏,watcher 仍在(树不陈旧)。隐藏期间
  // 用户看不见,dir-changed 不立即 invalidate→listDir,只记脏目录(未加载的目录照 refreshParent 规则
  // 直接忽略),再次显示时批量刷新。集合按路径去重,上限即已加载目录数。
  const visible = useContext(ExplorerVisibleContext);
  const dirtyWhileHiddenRef = useRef<Set<string>>(new Set());
  // git 状态装饰(VSCode explorer.decorations.colors / badges,默认开;两项都关时不查询 git)。
  // BDD: src/__tests__/explorer-git-decorations/
  const gitColors = useSettingValue(EXPLORER_DECORATIONS_COLORS.id, EXPLORER_DECORATIONS_COLORS.default);
  const gitBadges = useSettingValue(EXPLORER_DECORATIONS_BADGES.id, EXPLORER_DECORATIONS_BADGES.default);
  const gitIndex = useGitStatus(root, gitColors || gitBadges, visible);
  // forgetPathItems 登记的路径:提交后(树已拿到新的展开集合)删掉其下缓存并重建,仍展开的目录由 loader 重新读取。
  useEffect(() => {
    const pending = pendingForgetRef.current;
    if (pending.length === 0) return;
    pendingForgetRef.current = [];
    const t = treeRef.current;
    const cached = t?.getDataRef<AsyncDataLoaderDataRef>().current.childrenIds;
    if (!t || cached === undefined) return;
    let changed = false;
    for (const dir of Object.keys(cached)) {
      if (!pending.some((p) => isSameOrInsidePath(p, dir))) continue;
      delete cached[dir];
      changed = true;
    }
    if (changed) t.rebuildTree();
  }, [forgetSeq]);
  // 外部整个替换已加载的目录时事件只落在父目录、点名该目录(见 useFsWatcher isLoadedDir):已加载子项的目录才重读。
  // 子项读取在途(首次展开 / 「刷新」:缓存此刻是空的)也算 —— 那次读取可能早于替换,交给 refreshParent 记下读完再刷一次
  const isLoadedTreeDir = useCallback((p: string): boolean => {
    const t = treeRef.current;
    if (t === null) return false;
    return t.getDataRef<AsyncDataLoaderDataRef>().current.childrenIds?.[p] !== undefined || isReadingChildren(p);
  }, [isReadingChildren]);
  retryWatchRef.current = useFsWatcher(
    expandedPaths,
    (changedPath) => {
      if (!visible) {
        // 读取在途的目录同样记下(那次读取可能早于这次变更,显示时再刷)
        if (!isUnloadedNonRootDir(treeRef.current, changedPath) || isReadingChildren(changedPath)) {
          dirtyWhileHiddenRef.current.add(changedPath);
        }
        return;
      }
      refreshParent(changedPath);
    },
    root,
    undefined,
    isLoadedTreeDir,
    // 按修改时间排序:保存已有文件(原地写只报内容变化)也重读目录重排(VSCode explorerService)
    () => sortOrderRef.current === 'modified',
  );
  useEffect(() => {
    if (!visible) return;
    const dirty = dirtyWhileHiddenRef.current;
    if (dirty.size === 0) return;
    dirtyWhileHiddenRef.current = new Set();
    for (const p of dirty) refreshParent(p);
  }, [visible, refreshParent]);

  // 切换「显示隐藏文件」/ 排序方式 → 刷新全部已加载目录(loader 缓存是按旧设置过滤 / 排序的)。首次挂载不刷。
  // 关掉显示隐藏文件时还要把隐藏项(及隐藏目录下的项)移出选中集合:否则多选里看不见的项仍会被删除 / 剪切 / 复制 / 拖动。
  const lastShowHiddenRef = useRef(showHidden);
  const lastSortOrderRef = useRef(sortOrder);
  useEffect(() => {
    if (lastShowHiddenRef.current === showHidden && lastSortOrderRef.current === sortOrder) return;
    lastShowHiddenRef.current = showHidden;
    lastSortOrderRef.current = sortOrder;
    const t = treeRef.current;
    if (t === null) return;
    if (!showHidden) {
      const selected = t.getState().selectedItems ?? EMPTY_PATH_LIST;
      const kept = selected.filter((id) => !isHiddenWithinRoot(root, id));
      if (kept.length !== selected.length) t.setSelectedItems(kept);
    }
    const loaded = t.getDataRef<AsyncDataLoaderDataRef>().current.childrenIds ?? {};
    for (const dir of Object.keys(loaded)) refreshParent(dir);
  }, [showHidden, sortOrder, refreshParent, root]);

  const scrollRef = useRef<HTMLDivElement>(null);
  // 侧栏保活:隐藏(display:none)期间滚动容器没有布局盒,浏览器可能把 scrollTop 归零;记下可见时
  // 最后的滚动位置,再次显示时(绘制前)恢复。
  const lastScrollTopRef = useRef(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!visible || !el) return;
    if (el.scrollTop !== lastScrollTopRef.current) el.scrollTop = lastScrollTopRef.current;
  }, [visible]);
  // 焦点行(tabIndex=0、DOM 焦点所在)常驻渲染:鼠标滚轮把它滚出视口时虚拟列表不卸载它,否则 DOM 焦点掉到 body,
  // ↓ / Shift+F10 / ⌘C / Delete 全部失效(VSCode 列表滚动不丢焦点)。未聚焦过时库回落首项,同样常驻,Tab 进树仍有落点。
  // BDD: src/__tests__/explorer-tree/folder-tree-focus-pinned.spec.tsx
  const focusedRowId = tree.getState().focusedItem ?? null;
  const focusedRowIndex = useMemo(
    () => (focusedRowId === null ? (rows.length > 0 ? 0 : -1) : rowIndexOf(rows, focusedRowId)),
    [rows, focusedRowId],
  );
  // 焦点项不再显示(「折叠全部」/ 折叠其祖先 / 外部删除 / 关掉显示隐藏文件)→ 没有 tabIndex=0 的行,Tab 进不了树;DOM 焦点原在
  // 被移除的行上时还会掉到 body,方向键失效。VSCode 列表容器本身可 Tab 进入、焦点为空时 ↓ 从首项起;这里是 roving tabIndex,
  // 须把焦点项修正到仍显示的行:最近的显示中的祖先目录,否则原下标附近的行(focusFallbackIndex)。DOM 焦点原在该行上
  //(focusin 记录;行卸载时浏览器不一定派发带 relatedTarget 的 blur)且现已丢失 → 同时移过去。父目录正在重新读取
  //(invalidate 后子项暂缺)不算移除,等读完。绘制前修正(layout effect),不闪出「无可聚焦行」的一帧。
  // BDD: src/__tests__/explorer-tree/folder-tree-focus-repair.spec.tsx
  const lastFocusedRowRef = useRef<{ id: string; index: number } | null>(null);
  const domFocusedRowIdRef = useRef<string | null>(null);
  // 焦点行因父目录重读(「刷新资源管理器」逐个 invalidate 根与展开目录)暂时卸载、DOM 焦点随之掉到 body:读完行回来时把 DOM 焦点
  // 还给它(此前只等不还,刷新后 Delete / F2 / ⌘C / ⌘V / 方向键全落在 body 上,直到再点一次树;VSCode 刷新不丢列表焦点)。
  const refocusWhenBackRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (focusedRowId === null) return;
    const lostDomFocus = (): boolean => {
      const container = scrollRef.current;
      return domFocusedRowIdRef.current === focusedRowId && container !== null && focusWithinOrLost(container.ownerDocument, null);
    };
    if (focusedRowIndex >= 0) {
      lastFocusedRowRef.current = { id: focusedRowId, index: focusedRowIndex };
      const back = refocusWhenBackRef.current === focusedRowId;
      refocusWhenBackRef.current = null;
      if (back && lostDomFocus()) focusItemElement(tree, rows[focusedRowIndex] as ItemInstance<FileEntry>);
      return;
    }
    const loading = tree.getState().loadingItemChildrens ?? EMPTY_PATH_LIST;
    const reloading = loading.some((dir) => dir !== focusedRowId && isSameOrInsidePath(dir, focusedRowId));
    if (reloading && lostDomFocus()) refocusWhenBackRef.current = focusedRowId;
    if (rows.length === 0) return;
    if (reloading) return;
    const last = lastFocusedRowRef.current;
    const ids = rows.map((r) => (isDirLoadErrorRow(r) ? null : r.getId()));
    const index = focusFallbackIndex(ids, focusedRowId, last?.id === focusedRowId ? last.index : 0, root);
    if (index < 0) return;
    const container = scrollRef.current;
    const hadDomFocus =
      domFocusedRowIdRef.current === focusedRowId &&
      container !== null &&
      focusWithinOrLost(container.ownerDocument, null);
    const fallback = rows[index] as ItemInstance<FileEntry>;
    fallback.setFocused();
    if (hadDomFocus) focusItemElement(tree, fallback);
  }, [rows, focusedRowId, focusedRowIndex, root, tree]);
  const keepFocusedRowRange = useCallback(
    (range: Range) => rangeWithPinnedIndex(range, focusedRowIndex),
    [focusedRowIndex],
  );
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (isDirLoadErrorRow(rows[i]) ? DIR_LOAD_ERROR_ROW_HEIGHT : FILE_ROW_HEIGHT),
    overscan: 8,
    rangeExtractor: keepFocusedRowRange,
  });
  virtualizerRef.current = virtualizer;

  // 新建成功后,新项一出现在渲染列表里就把树焦点 / 选中移过去(见 submitCreate)。
  // 侧栏隐藏(display:none,没有布局盒,滚动无效)期间不定位,留到再次显示(VSCode selectResource 在 !isBodyVisible() 时返回;
  // 「在资源管理器视图中显示」先显示侧栏再定位)。
  useEffect(() => {
    if (pendingReveal === null || !visible) return;
    if (treeInputSeqRef.current !== pendingReveal.inputSeq) {
      setPendingReveal(null);
      return;
    }
    const index = rowIndexOf(rows, pendingReveal.path);
    if (index < 0) return;
    const item = rows[index] as ItemInstance<FileEntry>;
    if (pendingReveal.force === true && forceRevealRef.current !== null) forceRevealRef.current.done = true;
    setPendingReveal(null);
    // DOM 焦点已在树外(Enter 提交后、新项出现前用户点到了编辑器等处)→ 不拉回,只移树焦点 / 选中
    item.setFocused();
    selectOnly(tree, item.getId());
    const scroller = scrollRef.current;
    // 刚从隐藏变为显示:virtualizer 的视口尺寸经 ResizeObserver 更新,本帧渲染步骤之后才到(此前仍是隐藏时的 0,居中会算成
    // 贴上沿)→ 按滚动容器当前布局(同库 getRect 的 offsetWidth / offsetHeight)先校正。
    const rect = virtualizer.scrollRect;
    if (scroller !== null && rect && rect.height !== scroller.offsetHeight) {
      virtualizer.scrollRect = { width: scroller.offsetWidth, height: scroller.offsetHeight };
    }
    if (pendingReveal.center !== true) virtualizer.scrollToIndex(index, { align: 'auto' });
    else if (scroller === null || !isRowFullyVisible(rowSizes(rows), index, scroller.scrollTop, scroller.clientHeight)) {
      virtualizer.scrollToIndex(index, { align: 'center' });
    }
    // 库记下的滚动位置经 scroll 事件(下一帧)才更新;其间库 updateDomFocus 定时器里的 scrollToItem(align 'auto')会按旧位置
    // 判定行在视口外、改滚到贴下沿 → 按滚动容器当前位置同步。
    if (scroller !== null) virtualizer.scrollOffset = scroller.scrollTop;
    // 行已渲染 → 当场聚焦,不交给库的定时器(见 focusItemElement)。不聚焦行的定位(跟随活动编辑器等)在 DOM 焦点正停在
    // 树的某一行上时同样把它带到新焦点项:树只有一个焦点状态(VSCode 列表 DOM 焦点在列表容器,键盘总从树焦点项出发),
    // 否则拖动移动已打开的文件后 DOM 焦点留在松手行、树焦点 / 选中被跟随拉到移动后的项,↑ / F2 作用在不同的项上。
    if (
      (pendingReveal.focusRow && (pendingReveal.force === true || !isDomFocusOutside(scroller))) ||
      isDomFocusOnTreeRow(scroller)
    ) {
      focusItemElement(tree, item);
    }
  }, [rows, pendingReveal, tree, virtualizer, visible]);
  useEffect(() => {
    if (pendingReveal === null) return;
    const timer = setTimeout(() => setPendingReveal(null), PENDING_REVEAL_TTL_MS);
    return () => clearTimeout(timer);
  }, [pendingReveal]);

  // 查找词 / 模式变了:树焦点移到当前项或其后第一个命中项(首尾相接,VSCode applyPattern → focusNext(0))并滚动入视野。
  // 只移树焦点(DOM 焦点留在查找框,继续键入),不改选中。
  const findRetargetRef = useRef('');
  useEffect(() => {
    const key = findResult === null ? '' : `${findFilter ? 'filter' : 'highlight'}:${findPattern}`;
    if (key === findRetargetRef.current) return;
    findRetargetRef.current = key;
    if (findResult === null || findResult.matches.size === 0) return;
    const ids = rows.map((r) => (isDirLoadErrorRow(r) ? null : r.getId()));
    const focusedId = tree.getState().focusedItem;
    const from = focusedId == null ? 0 : Math.max(0, ids.indexOf(focusedId));
    const index = nextMatchIndex(ids, findResult.matches, from, 1, { inclusive: true, loop: true });
    if (index < 0) return;
    (rows[index] as ItemInstance<FileEntry>).setFocused();
    virtualizer.scrollToIndex(index, { align: 'auto' });
  }, [findResult, findPattern, findFilter, rows, tree, virtualizer]);
  // 查找有多个命中时焦点只落在命中项上(VSCode abstractTree focusNavigationFilter / shouldAllowFocus):↑ / ↓ / Home / End 与
  // PageUp / PageDown 共用。筛选模式下 rows 已只剩显示中的行。
  const focusOnlyMatches = (findResult?.matches.size ?? 0) >= 2;
  /**
   * 查找有命中时在命中项间移动(VSCode:查找打开、命中 > 1 时 ↑ / ↓ 只落在命中项上;Home / End 到首 / 末个命中)。
   * onlyMatches=false:在所有显示中的行(筛选模式下即命中项与其祖先)间移动。返回目标行;没有更多 → null。
   */
  const findMatchTarget = (
    move: 'next' | 'previous' | 'first' | 'last',
    onlyMatches = true,
  ): ItemInstance<FileEntry> | null => {
    if (findResult === null || (onlyMatches && findResult.matches.size === 0)) return null;
    const ids = rows.map((r) => (isDirLoadErrorRow(r) ? null : r.getId()));
    const m: { has(id: string): boolean } = onlyMatches ? findResult.matches : { has: () => true };
    let index: number;
    if (move === 'first') index = nextMatchIndex(ids, m, 0, 1, { inclusive: true });
    else if (move === 'last') index = nextMatchIndex(ids, m, ids.length - 1, -1, { inclusive: true });
    else {
      const focusedId = tree.getState().focusedItem;
      const cur = focusedId == null ? -1 : ids.indexOf(focusedId);
      const step = move === 'next' ? 1 : -1;
      index = nextMatchIndex(ids, m, cur >= 0 ? cur : step === 1 ? -1 : ids.length, step);
    }
    return index < 0 ? null : (rows[index] as ItemInstance<FileEntry>);
  };

  // 跟随活动编辑器(VSCode explorer.autoReveal,默认开):活动文件换了(⌘P / 终端链接 / 编辑器 tab 切换等)→ 逐级展开父目录,
  // 文件出现在渲染列表里后经「新建后定位」同一机制(pendingReveal,不聚焦行)选中、设为树焦点项并滚动入视野;不移 DOM 焦点
// (DOM 焦点正停在树的某一行上时除外:随树焦点项过去,见定位 effect)。
  // 工作区外、隐藏文件(未显示隐藏文件时)、node_modules / bower_components 下(VSCode explorer.autoRevealExclude 默认)不跟随;
  // 已是选中项不动(保留多选)。已在等待定位的同一路径(改名后 focusRow 定位)不覆盖。侧栏隐藏期间不跟随,再次显示时按当前
  // 活动文件跟随(VSCode selectResource 在 !isBodyVisible() 时返回;onDidChangeBodyVisibility(true) → selectActiveFile(true))。
  // BDD: src/__tests__/explorer-auto-reveal/
  const autoReveal = useSettingValue(EXPLORER_AUTO_REVEAL.id, EXPLORER_AUTO_REVEAL.default);
  const activeEditorPath = useEditorStore((s) => s.activeTabId);
  // setExpandedItems 随展开集合换引用:effect 只在活动文件 / 开关 / 根变化时跟随,经 ref 取最新。
  const setExpandedItemsRef = useRef(setExpandedItems);
  setExpandedItemsRef.current = setExpandedItems;
  // 本次渲染的待定定位(不含同一提交里定位 effect 已排队的清空):「在资源管理器视图中显示」同一事件里先显示侧栏再请求
  // 目标 → 显示触发的跟随不覆盖该显式请求(VSCode REVEAL_IN_EXPLORER 在 select 期间临时 autoReveal=false)。
  const forcePending = pendingReveal?.force === true;
  const activeEditorPathRef = useRef(activeEditorPath);
  activeEditorPathRef.current = activeEditorPath;
  // 逐级展开 path 的祖先目录(不含根),使其能出现在渲染列表里(跟随活动编辑器 / 撤销后定位共用)。
  const expandAncestors = useCallback(
    (path: string) => {
      const ancestors: string[] = [];
      for (let d = dirname(path); !isSameOrInsidePath(d, root); d = dirname(d)) ancestors.push(d);
      if (ancestors.length === 0) return;
      setExpandedItemsRef.current((old) => {
        const missing = ancestors.filter((d) => !old.includes(d));
        return missing.length === 0 ? old : [...old, ...missing.reverse()];
      });
    },
    [root],
  );
  useEffect(() => {
    if (forcePending) return;
    setPendingReveal((prev) => (prev?.follow === true && prev.path !== activeEditorPath ? null : prev));
    const interrupted = forceRevealRef.current;
    forceRevealRef.current = null;
    if (
      interrupted !== null &&
      (interrupted.done ||
        interrupted.active === activeEditorPath ||
        interrupted.inputSeq !== treeInputSeqRef.current)
    ) {
      return;
    }
    if (!autoReveal || !visible || activeEditorPath === null) return;
    const path = activeEditorPath;
    if (isSameOrInsidePath(path, root) || !isWithinRoot(path, root)) return;
    if (!showHiddenRef.current && isHiddenWithinRoot(root, path)) return;
    if (splitPathSegments(stripRootPrefix(root, path), root).some((seg) => AUTO_REVEAL_EXCLUDED_DIRS.has(seg))) return;
    const t = treeRef.current;
    if (t?.getState().selectedItems?.includes(path)) return;
    expandAncestors(path);
    setPendingReveal((prev) =>
      prev?.path === path ? prev : { path, focusRow: false, inputSeq: treeInputSeqRef.current, center: true, follow: true },
    );
  }, [activeEditorPath, autoReveal, visible, root, expandAncestors, forcePending]);

  // 「在资源管理器视图中显示」(请求 reveal):逐级展开父目录,行出现后选中并聚焦(不论 DOM 焦点在哪)。未显示隐藏文件时
  // 隐藏项无处可显示(VSCode 被 files.exclude 排除的文件同样选不中)→ 无操作。目标已不存在(所在目录读不到 / 没有该项)→
  // 请求当场作废,不压着跟随活动文件等超时(VSCode explorerService.select 解析不到资源立即返回)。在 list-dir 默认排除的
  // 目录(.git / node_modules 等)下的项树里同样不列出 → 无操作(直接列其父目录仍读得到,存在性检查拦不住)。
  const revealPath = useCallback(
    (path: string) => {
      if (pathEquals(path, root) || !isWithinRoot(path, root)) return;
      if (!showHiddenRef.current && isHiddenWithinRoot(root, path)) return;
      if (splitPathSegments(stripRootPrefix(root, path), root).some((seg) => LIST_DIR_DEFAULT_EXCLUDED.has(seg))) return;
      expandAncestors(path);
      const inputSeq = treeInputSeqRef.current;
      const request: PendingReveal = { path, focusRow: true, force: true, inputSeq, center: true };
      forceRevealRef.current = { active: activeEditorPathRef.current, done: false, inputSeq };
      setPendingReveal(request);
      void coApi.fs
        .listDir(dirname(path), { withStats: false })
        .then(
          (r) => r.ok && r.data.some((e) => pathEquals(e.path, path)),
          () => false,
        )
        .then((exists) => {
          if (!exists) setPendingReveal((prev) => (prev === request ? null : prev));
        });
    },
    [root, expandAncestors],
  );

  // 查找输入防抖后才匹配(大树逐键匹配 + 重渲会卡输入);关闭即清空匹配。
  useEffect(() => {
    if (!findOpen) {
      setFindPattern('');
      return;
    }
    const timer = setTimeout(() => setFindPattern(findInput), TREE_FIND_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [findOpen, findInput]);
  // 打开(或已打开时再按 ⌥⌘F):输入框聚焦并全选(VSCode FindController.open → focus + select)
  useEffect(() => {
    if (!findOpen) return;
    const el = findInputRef.current;
    el?.focus();
    el?.select();
  }, [findOpen, findFocusSeq]);
  // 筛选会话(筛选模式下查找条打开期间)结束时恢复开始时的展开状态(VSCode ExplorerFindProvider endFilterSession 恢复视图状态);
  // 焦点项的祖先保持展开,焦点留在原处。
  const filterActive = findOpen && findFilter;
  const filterSessionRef = useRef<readonly string[] | null>(null);
  const treeExpandedItemsRef = useRef(treeExpandedItems);
  treeExpandedItemsRef.current = treeExpandedItems;
  useEffect(() => {
    if (filterActive) {
      filterSessionRef.current ??= treeExpandedItemsRef.current;
      return;
    }
    const snapshot = filterSessionRef.current;
    if (snapshot === null) return;
    filterSessionRef.current = null;
    const keep = new Set(snapshot);
    const focusedId = treeRef.current?.getState().focusedItem;
    if (focusedId) for (let d = dirname(focusedId); !isSameOrInsidePath(d, root); d = dirname(d)) keep.add(d);
    setExpandedItemsRef.current([...keep]);
  }, [filterActive, root]);

  // 外部删除 / 改名(watcher 刷新、refreshParent):已从父目录列表消失的项移出选中集与 Shift 扩选锚点(VSCode Trait.onDidModelSplice);
  // 否则右键 / 拖动仍带着旧路径,同名重建后又自动显示为选中。焦点项消失由上面的焦点修正处理。绘制前修正,不闪出旧选中。
  // 选中为空时也查锚点(⌘ 单击取消选中后锚点仍在);Shift+单击时另按显示中的行修正锚点(repairSelectionAnchor)。
  useLayoutEffect(() => {
    const selected = tree.getState().selectedItems ?? EMPTY_PATH_LIST;
    const selection = tree.getDataRef<SelectionDataRef>().current;
    const anchor = selection.selectUpToAnchorId;
    if (selected.length === 0 && anchor == null) return;
    const childrenIds = tree.getDataRef<AsyncDataLoaderDataRef>().current.childrenIds ?? {};
    const gone = goneTreeIds(anchor ? [...selected, anchor] : selected, childrenIds, root);
    if (gone.size === 0) return;
    if (anchor && gone.has(anchor)) selection.selectUpToAnchorId = null;
    const kept = selected.filter((id) => !gone.has(id));
    if (kept.length !== selected.length) tree.setSelectedItems(kept);
  }, [allItems, root, tree]);

  // 剪贴板里的源被外部删除 / 改名:同样剪除(本应用自己的删除 / 改名 / 移动由 path-gone-cleanup 剪除)。否则剪切多项后其中
  // 一项被外部删除 → 粘贴先撞上它、报找不到并中止,其余项永远粘不过去且一直灰显;同名文件再出现时带着剪切灰显,粘贴把新文件移走。
  // 只认父目录已加载且列表里没有的(goneTreeIds);未加载目录里的、别的工作区的路径不动。树里本来就不列的(未显示的隐藏项、
  // list-dir 默认排除的 .git / node_modules 等目录下的项)不算消失:文件还在磁盘上,剪贴板不随树的可见性变(第 126 轮复审)。
  const clipboardPaths = useExplorerClipboardStore((s) => s.paths);
  useLayoutEffect(() => {
    if (clipboardPaths.length === 0) return;
    const childrenIds = tree.getDataRef<AsyncDataLoaderDataRef>().current.childrenIds ?? {};
    // 父链上有读取失败的目录(其列表是失败时的空列表)→ 不判(第 128 轮复审:一次列目录失败就把剪贴板清空,恢复后也回不来)
    // 失败目录自身已从上级列表里消失(被外部删除:读它得到的正是「找不到」)→ 不再算失败,其下的项按上级列表判为消失(第 129 轮复审)
    const failed = failedDirsRef.current;
    const underFailedDir = (p: string): boolean => {
      if (failed.size === 0) return false;
      for (let d = dirname(p); ; d = dirname(d)) {
        if (failed.has(d)) return true;
        if (isSameOrInsidePath(d, root)) return false;
      }
    };
    // (上级自己也读取失败时其列表同样不可信:那一级的失败目录先留着)
    if (failed.size > 0) {
      const goneFailed = [...goneTreeIds([...failed], childrenIds, root)].filter((d) => !underFailedDir(d));
      for (const d of goneFailed) failed.delete(d);
    }
    const listed = clipboardPaths.filter(
      (p) =>
        isWithinRoot(p, root) &&
        !underFailedDir(p) &&
        // 隐藏项一律不判(不看 showHidden):开关切换后列表要等异步刷新才换,中间那一帧按新值判会把隐藏项误当成消失(第 127 轮复审)
        !isHiddenWithinRoot(root, p) &&
        !splitPathSegments(stripRootPrefix(root, p), root).some((seg) => LIST_DIR_DEFAULT_EXCLUDED.has(seg)),
    );
    const gone = goneTreeIds(listed, childrenIds, root);
    if (gone.size > 0) cleanupClipboardAfterExternalRemoval([...gone]);
  }, [allItems, clipboardPaths, failedDirsRecovered, root, tree]);

  // 拖动悬停的目录被外部删除 / 改名:取消库的悬停自动展开(见 cancelDragAutoExpand)
  useLayoutEffect(() => {
    const hover = dragHoverTargetId(tree);
    if (hover === null) return;
    const childrenIds = tree.getDataRef<AsyncDataLoaderDataRef>().current.childrenIds ?? {};
    if (goneTreeIds([hover], childrenIds, root).size > 0) cancelDragAutoExpand(tree);
  }, [allItems, root, tree]);

  // 重命名框开着时该项被外部删除 / 改名:结束重命名态(VSCode 的行内编辑绑定具体条目,条目移除即取消)。否则行与输入框消失后
  // 重命名态仍在 —— 树的按键(Delete 等)全部不处理;同名文件再出现时带着旧输入的框跟着出现,失焦即把新文件改名。
  // 不调库的 abortRenaming(它会拉焦点)。
  const renamingId = tree.getState().renamingItem;
  useLayoutEffect(() => {
    if (renamingId == null) return;
    const childrenIds = tree.getDataRef<AsyncDataLoaderDataRef>().current.childrenIds ?? {};
    // 祖先被折叠(全部折叠等不移动焦点的方式):行同样不再显示,同样结束(否则按键失效、重新展开时带旧输入的框又出现)
    const expanded = new Set(treeExpandedItems);
    let hidden = false;
    for (let d = dirname(renamingId); !hidden && !isSameOrInsidePath(d, root); d = dirname(d)) hidden = !expanded.has(d);
    if (hidden || goneTreeIds([renamingId], childrenIds, root).size > 0) tree.applySubStateUpdate('renamingItem', null);
  }, [allItems, renamingId, root, tree, treeExpandedItems]);

  // 筛选模式下被筛掉的行不得进入选中(VSCode FindFilter 把它们移出列表):Shift+单击的范围选按含被筛掉行的 tree.getItems() 取,
  // 把新加入选中、但当前不显示的项剔掉(开始筛选前已选中的保留,键盘 / 右键动作本就只作用于显示中的选中项)。
  const prevSelectedRef = useRef<readonly string[]>(selectedItemsArr ?? EMPTY_PATH_LIST);
  useLayoutEffect(() => {
    const prev = prevSelectedRef.current;
    const selected = selectedItemsArr ?? EMPTY_PATH_LIST;
    prevSelectedRef.current = selected;
    const kept = findResult?.kept;
    if (!filterActive || !kept || selected === prev) return;
    const before = new Set(prev);
    const next = selected.filter((id) => before.has(id) || kept.has(id));
    if (next.length !== selected.length) tree.setSelectedItems(next);
  }, [selectedItemsArr, filterActive, findResult, tree]);

  const treeApi = useMemo(() => ({ invalidateChildrenIds: refreshParent }), [refreshParent]);
  const mutateDeps = useMemo(() => ({ fs: trackedFs }), [trackedFs]);

  // Explorer ↔ Editor 联动(Step E5):单击文件 → openFileByPath
  const { openFileByPath } = useEditorFile();
  const handleFileOpen = useCallback(
    (path: string, opts?: OpenFileOptions): Promise<boolean> =>
      // 点击文件是 Explorer 的主操作:ok:false 与 reject 都必须给反馈(P1-AX / A141),由 openFileOrNotify 统一。
      // 不是 UTF-8 → 弹编码选择器,选定后按该编码打开(BDD: src/__tests__/editor-text-encoding/)
      openFileOrNotify(() => openFileByPath(path, opts), basenamePreserveTrailing(path), 'explorer', (encoding) =>
        openFileByPath(path, { ...opts, encoding }),
      ),
    [openFileByPath],
  );
  // 粘贴后隐式打开唯一的粘贴结果(VSCode pasteFileHandler:targets.length === 1 且 !findClosest(target).isDirectory →
  // openEditor pinned + preserveFocus)。是不是文件夹按结果本身(读一次所在目录)判断:剪贴板跨工作区保留,源项可能不在本树。
  // 打不成文本的(二进制 / 未知编码 / 过大)静默不打开、只留选中 —— VSCode 此时打开二进制占位编辑器,无错误;不弹「打开失败」,
  // 也不弹编码选择器抢走树的焦点。其它失败照常提示。
  const openPastedFile = useCallback(
    async (path: string): Promise<void> => {
      const listing = await coApi.fs.listDir(dirname(path), { withStats: false }).catch(() => null);
      const entry = listing?.ok === true ? listing.data.find((e) => pathEquals(e.path, path)) : undefined;
      if (entry === undefined || entry.isDirectory) return;
      let failure: Failure | null = null;
      try {
        const r = await openFileByPath(path, { preview: false });
        if (!r.ok) failure = r;
      } catch (err) {
        failure = failureOf(err);
      }
      if (failure === null || PASTE_OPEN_QUIET_CODES.has(failure.code)) return;
      console.warn('[explorer] open pasted file failed:', failure.code, failure.message);
      notifyOpenFailed(basenamePreserveTrailing(path), failure, { mirror: false });
    },
    [openFileByPath],
  );
  // 文件行单击 / 双击 / 键盘 Enter:双击与 Enter 打开成功后焦点进编辑器(VSCode;单击预览焦点留在树里)。
  // 单击以预览方式打开,双击 / Enter 常驻(已是预览 tab 的转常驻;BDD: src/__tests__/editor-preview-tab/)。
  // ⌥ 单击 / ⌥ 双击:同样的预览 / 常驻与焦点规则,打开到侧边组(VSCode sideBySide;单击不激活侧边组,见 openFilesToSide)。
  const handleRowFileOpen = useCallback(
    (path: string, focusEditor: boolean, toSide = false) => {
      if (toSide) {
        void openFilesToSide([path], { preview: !focusEditor, preserveFocus: !focusEditor });
        return;
      }
      // 焦点意图在操作这一刻记(读盘期间用户移到别处的输入框 → 打开后不抢回;见 editor-focus-registry)
      const focusIntent = focusEditor ? captureEditorFocusIntent() : null;
      // 读盘期间被更晚的用户选择超越(只在后台加入)→ 不再把焦点拉进编辑器
      const onSuperseded = focusIntent === null ? undefined : () => focusIntent.cancel();
      void handleFileOpen(path, { preview: !focusEditor, ...(onSuperseded ? { onSuperseded } : {}) }).then((ok) => {
        if (ok) focusIntent?.focus();
      });
    },
    [handleFileOpen],
  );
  // 文件行鼠标单击 / 双击(FileRow onFileOpen;focusEditor = click.detail ≥ 2):双击的第二下先等第一下(预览打开)的结果,
  // 第一下没打开 → 不再打开、不重复提示(见 click-open-sequencer)。键盘 Enter / 右键「打开」仍走 handleRowFileOpen。
  const clickOpen = useMemo(
    () => createClickOpenSequencer((path, preview, onSuperseded) => handleFileOpen(path, { preview, onSuperseded })),
    [handleFileOpen],
  );
  const handleRowClickOpen = useCallback(
    (path: string, focusEditor: boolean, toSide = false, chained = focusEditor) => {
      if (toSide) {
        handleRowFileOpen(path, focusEditor, true);
        return;
      }
      const focusIntent = focusEditor ? captureEditorFocusIntent() : null;
      void clickOpen(path, focusEditor, chained).then((ok) => {
        if (ok) focusIntent?.focus();
      });
    },
    [clickOpen, handleRowFileOpen],
  );

  const hasClipboard = useExplorerClipboardStore((s) => s.kind !== null && s.paths.length > 0);
  // 键盘操作(Enter / Delete / 剪切复制粘贴 / 键入跳转 / 选中跟随焦点),见 tree-keyboard.ts
  const platform = useMemo(() => detectPlatform(), []);
  const typeAheadRef = useRef<TypeAheadState>({ query: '', at: 0 });

  // 实际移到废纸篓(键盘 / 右键共用;确认在 onTrash 里)。
  const runTrash = useCallback(
    (paths: string[]) => {
      // 在途期间暂停被删文件的自动保存(确认框关闭到删除完成之间同样不写盘,见 autosave-hold.ts)。
      const releaseAutoSave = holdAutoSave(paths);
      void trackBusy((async () => {
        try {
          // 走规范的 mutate-actions.removeItems(遍历全部项、收集所有失败、刷新所有
          // 成功项父目录),而非内联首失早退 —— 旧实现一旦某项 trash 失败就 return,
          // 静默跳过其余选中项(多选删除时后续项既不删也不报错)。removeItems 是
          // 纯 fs+tree helper(已测,且本为唯一生产 trash 路径却从未被调用)。见第七 session
          // R6 完整性批判。「路径已删除」清理(editor tab / 展开集合 / 剪贴板)只对 result.removed 做,在
          // trashItemsAndCleanup 一处完成(已测)。
          // 删除前读回内容供 ⌘Z 原位重建(VSCode DeleteOperation;过大 / 读不了的不重建,见 file-undo.ts captureForUndo)。
          const result = await captureForUndo(coApi.fs, paths).then(async (backup) => {
            const r = await trashItemsAndCleanup(paths, mutateDeps, treeApi, onPathsRemoved);
            recordFileOp(root, deleteOpFor(backup, r.deleted));
            return r;
          });
          if (!result.ok) {
            // 卷不支持废纸篓等(FS_TRASH_FAILED):询问是否永久删除(VSCode deleteFiles:trashFailed → Delete Permanently);
            // 权限 / 只读卷等原因永久删除同样会失败 → 只给本地化原因(不带原始 errno 串与完整路径)。
            // 文件树已卸载(换根 / 关闭文件夹)→ 不弹永久删除框(见 openPermanentDeleteConfirm),同其它失败码只 toast 告知未删掉。
            const offerPermanent: string[] = [];
            for (const f of result.failures) {
              console.warn('[explorer] trash failed', f.path, f.code, f.message);
              if (f.code === ERROR_CODES.FS_TRASH_FAILED && mountedRef.current) offerPermanent.push(f.path);
              else notifyRemoveFailure('errors.folder.trash_failed', f);
            }
            // 永久删除框接着暂停这些路径的自动保存(在 finally 释放在途暂停之前取得,中间不放开)。
            if (offerPermanent.length > 0) openPermanentDeleteConfirm(offerPermanent);
          }
        } finally {
          releaseAutoSave();
        }
      })());
    },
    [mutateDeps, onPathsRemoved, openPermanentDeleteConfirm, root, trackBusy, treeApi],
  );

  // 永久删除(确认框里明确选择后):同样先读回内容入 ⌘Z 栈(VSCode 跳过废纸篓的删除同样可撤销)。
  const runPermanentDelete = useCallback(
    (paths: string[]) => {
      const releaseAutoSave = holdAutoSave(paths);
      void trackBusy((async () => {
        const result = await captureForUndo(coApi.fs, paths)
          .then(async (backup) => {
            const r = await deleteItemsPermanentlyAndCleanup(paths, mutateDeps, treeApi, onPathsRemoved);
            recordFileOp(root, deleteOpFor(backup, r.deleted));
            return r;
          })
          .finally(releaseAutoSave);
        if (!result.ok) {
          for (const f of result.failures) {
            console.warn('[explorer] permanent delete failed', f.path, f.code, f.message);
            notifyRemoveFailure('errors.folder.delete_failed', f);
          }
        }
      })());
    },
    [mutateDeps, onPathsRemoved, root, trackBusy, treeApi],
  );

  // 删除后焦点落点:树焦点项(右键时已移到该行)的相邻项。DOM 焦点随之移过去(右键菜单跳过了 Radix 的焦点还原)。
  const focusNeighborOf = useCallback((paths: readonly string[]) => {
    const t = treeRef.current;
    if (t === null) return;
    const rendered = renderedItemsRef.current;
    const focusedId = t.getState().focusedItem;
    const index = rendered.findIndex((it) => it.getId() === focusedId);
    const next = neighborAfterRemoval(rendered, index, paths);
    if (next) focusAndSelect(t, next);
  }, []);

  // 路径是不是文件夹(按树里已加载的项;根 = 文件夹;未加载的按文件)。
  const isTreeFolder = useCallback(
    (path: string): boolean => {
      if (pathEquals(path, root)) return true;
      try {
        return treeRef.current?.getItemInstance(path)?.isFolder() ?? false;
      } catch {
        return false;
      }
    },
    [root],
  );

  const contextActions = useMemo<ContextMenuActions>(
    () => ({
      onRename: (path) => treeRef.current?.getItemInstance(path)?.startRenaming(),
      onNewFile: (parentDir) => startCreating('file', parentDir),
      onNewDir: (parentDir) => startCreating('dir', parentDir),
      onCopyPath: (paths: string[]) => {
        // 多选 → 按平台换行拼接(Windows \r\n);空数组(防御性)→ 不动.
        // 走 cached clipboard:PROD sandboxSweep 后 navigator.clipboard 已被涂掉,
        // LM UI 自身必须用 module 顶部缓存的 raw ref 才能写系统剪贴板.
        if (paths.length === 0) return;
        // a11y(A48):剪贴板写失败须给可见+可播报反馈(toast),否则用户以为已复制(见 copy-to-clipboard.ts)。
        void copyToClipboardOrNotify(pathsClipboardText(paths), tt('panels.explorer.copy_path_failed'));
      },
      onCopyRelativePath: (paths: string[]) => {
        if (paths.length === 0) return;
        const rels = pathsClipboardText(paths, root);
        void copyToClipboardOrNotify(rels, tt('panels.explorer.copy_path_failed'));
      },
      // a11y(A49,A47/A48 同族):reveal 失败须可见+可播报反馈(toast),不静默(见 reveal-or-notify.ts)。
      // 多选时逐个显示(VSCode revealResourcesInOS 对每个资源 showItemInFolder)。
      onRevealInFinder: (paths: string[]) => {
        for (const path of paths) void revealPathOrNotify(path);
      },
      onOpenInTerminal: (paths: string[]) => {
        // 与 Cmd+T / header 新建同一条创建流程(createUserTerminal,含按主题设 COLORFGBG):cwd 设到该目录,
        // 归属当前 workspace(虽然 cwd 是子目录),便于跨 workspace 切换时该 terminal 跟随显示/隐藏。
        // 多选时每个目录一个终端(VSCode openInIntegratedTerminal:文件取所在目录,同一目录只开一个);都在本同步段内发起,
        // 来源(激活窗口与否)一致。
        const cwds = new Set(paths.map((p) => (isTreeFolder(p) ? p : dirname(p))));
        for (const cwd of cwds) void createUserTerminal({ cwd });
      },
      onTrash: (paths: string[], afterConfirm?: () => void) => {
        if (paths.length === 0) return;
        // 右键菜单删除(无 afterConfirm)同键盘:确认后焦点与选中移到相邻项(VSCode:下一项,没有则上一项)。
        const moveFocus = afterConfirm ?? (() => focusNeighborOf(paths));
        // 涉及未保存修改的 tab:关掉「删除前确认」也照样确认(VSCode 的未保存警告不受 explorer.confirmDelete 控制)。
        const unsaved = countDirtyTabsUnder(useEditorStore.getState().tabs, paths);
        if (confirmDeleteRef.current || unsaved > 0) {
          setTrashConfirm({ paths, afterConfirm: moveFocus, unsaved });
          return;
        }
        moveFocus();
        runTrash(paths);
      },
      onCut: (paths: string[]) => {
        useExplorerClipboardStore.getState().set('cut', paths);
      },
      onCopy: (paths: string[]) => {
        useExplorerClipboardStore.getState().set('copy', paths);
      },
      // 在侧边打开(右键 / ⌃Enter):文件夹不打开(VSCode openToSide 只取非目录);常驻、侧边组获焦。
      onOpenToSide: (paths: string[]) => {
        const files = paths.filter((p) => !isTreeFolder(p));
        if (files.length > 0) void openFilesToSide(files);
      },
      // 在文件夹中查找(右键 / ⇧⌥F):文件取所在目录(VSCode searchWithFolderCommand)。
      onFindInFolder: (paths: string[]) => {
        findInFolders(
          root,
          paths.map((p) => (isTreeFolder(p) ? p : dirname(p))),
        );
      },
      // 查找文件引用(右键,Markdown / 图片文件):结果列进引用列表(BDD: src/__tests__/markdown-file-references/)
      onFindFileReferences: (path: string) => void findFileReferences(path),
      canFindFileReferences: supportsFileReferences,
      onPaste: (destDir: string, destFromChildFile?: boolean) => {
        const { kind, paths } = useExplorerClipboardStore.getState();
        if (!kind || paths.length === 0) return;
        // cut = move(部分成功只从剪贴板剪走已移走的,未移项留供重试);copy 不动源。
        // 粘贴回原目录 / 粘贴进自身或子目录的处理在 transferEntriesInto 内(与拖动同一判定)。
        void runBatchTransfer(
          kind === 'cut' ? 'move' : 'copy',
          paths,
          destDir,
          `paste(${kind})`,
          'errors.folder.paste_failed',
          true,
          destFromChildFile === true,
        ).then((pairs) => {
          // 照 VSCode pasteFileHandler:展开父目录、选中并显示第一个粘贴结果(explorerService.select);只粘贴了一个文件 →
          // 常驻打开且焦点不离开树(openEditor pinned + preserveFocus)。
          const first = pairs[0];
          // 粘贴在途时换了文件夹(本树已卸载):不在新工作区里打开旧根的文件
          if (first === undefined || !mountedRef.current) return;
          expandAncestors(first.to);
          setPendingReveal({ path: first.to, focusRow: true, inputSeq: treeInputSeqRef.current, center: true });
          if (pairs.length === 1) void openPastedFile(first.to);
        });
      },
    }),
    [expandAncestors, focusNeighborOf, isTreeFolder, openPastedFile, root, runBatchTransfer, runTrash, startCreating, tt],
  );

  // 撤销 / 重做文件操作(键盘 mod+Z / mod+shift+Z 与命令 explorer.undo / explorer.redo 共用,见 file-undo.ts)。
  // 撤销新建 = 移到废纸篓,走与删除同一流程(暂停自动保存、关 tab / 剪贴板 / 展开集合清理);路径移走走 onPathMoved。
  const fileUndoDeps = useMemo<FileUndoDeps>(
    () => ({
      fs: trackedFs,
      trash: async (paths) => {
        const release = holdAutoSave(paths);
        const r = await trashItemsAndCleanup(paths, mutateDeps, treeApi, onPathsRemoved).finally(release);
        return r.ok
          ? { removed: r.removed, deleted: r.deleted }
          : { removed: r.removed, deleted: r.deleted, failure: r.failures[0]! };
      },
      onMoved: onPathMoved,
      refreshDir: refreshParent,
      confirmUndoCreate,
      countUnsavedUnder: (paths) => countDirtyTabsUnder(useEditorStore.getState().tabs, paths),
      confirmMoveOverUnsaved,
    }),
    [trackedFs, mutateDeps, treeApi, onPathsRemoved, onPathMoved, refreshParent, confirmUndoCreate, confirmMoveOverUnsaved],
  );
  const runFileUndo = useCallback(
    (isUndo: boolean) => {
      void (async () => {
        try {
          const o = await (isUndo ? undoFileOp : redoFileOp)(root, fileUndoDeps);
          if (o.status === 'done') {
            // 撤销删除:没能重建的(过大 / 读不了;符号链接另说原因)与只重建成空文件夹的,提示可从废纸篓找回(VSCode 静默,这里明说)。
            const names = (paths: readonly string[] | undefined) => paths?.map(basenamePreserveTrailing).join(', ');
            if (o.notRestored) notify.info(t(osVariantKey('panels.explorer.undo_delete_not_restored'), { names: names(o.notRestored)! }), { mirror: false });
            if (o.notRestoredLinks) notify.info(t(osVariantKey('panels.explorer.undo_delete_link_not_restored'), { names: names(o.notRestoredLinks)! }), { mirror: false });
            if (o.emptyFolders) notify.info(t(osVariantKey('panels.explorer.undo_delete_empty_folder'), { names: names(o.emptyFolders)! }), { mirror: false });
            if (o.reveal !== null) {
              // 撤销后选中并显示恢复的项(同改名后的定位;DOM 焦点已不在树里则不抢)。
              expandAncestors(o.reveal);
              setPendingReveal({ path: o.reveal, focusRow: true, inputSeq: treeInputSeqRef.current });
            }
          } else if (o.status === 'failed') {
            notify.error(
              t(isUndo ? 'panels.explorer.undo_failed' : 'panels.explorer.redo_failed', {
                name: basenamePreserveTrailing(o.path),
                // 目标位置被占:原因写「此位置已存在「占位项」」(文件名归被撤销的项,不是占位项)。
                message:
                  o.existing !== undefined
                    ? t('panels.explorer.file_undo_target_exists', { name: basenamePreserveTrailing(o.existing) })
                    : localizeErrorByCode(o.code, o.message),
              }),
              { code: o.code, mirror: false },
            );
          }
        } catch (err) {
          notifyThrownError(err);
        }
      })();
    },
    [root, fileUndoDeps, expandAncestors],
  );
  // 树内 ⌘Z / ⇧⌘Z:没有可撤销 / 重做的文件操作 → 不处理(返回 false),按键交给活动编辑器(VSCode 资源管理器 undo 实现只在 canUndo 时处理)
  const runFileUndoIfAny = useCallback(
    (isUndo: boolean): boolean => {
      if (!hasFileOp(root, isUndo)) return false;
      runFileUndo(isUndo);
      return true;
    },
    [root, runFileUndo],
  );
  const onUndo = useCallback(() => runFileUndoIfAny(true), [runFileUndoIfAny]);
  const onRedo = useCallback(() => runFileUndoIfAny(false), [runFileUndoIfAny]);

  // 新建(VSCode 同款):成功 → 关输入框、展开父目录、新项选中并获得树焦点,文件随即在编辑器打开;
  // 失败(含同名冲突)→ 输入框与已输入的名字保留,下方内联显示本地化原因,可改名重试或 Esc 放弃。
  // 失焦触发的提交失败 → 直接放弃并 toast 原因:焦点已在用户点的地方,留着无焦点、带错误的输入条只会一直挂在树顶
  //(VSCode InlineEditInputBox:失焦时输入无效即取消)。
  const submitCreate = async (typed: string, trigger?: 'blur', lostFocus?: () => boolean): Promise<boolean> => {
    if (!creating) return true;
    const { parentDir, seq } = creating;
    // 以 `/` 结尾 → 建文件夹(VSCode:「新建文件」里输入 `src/` 建出文件夹)
    const { name, type } = createTargetOf(typed, creating.type);
    // 新建文件打开后聚焦编辑器的意图在提交这一刻记(创建 / 读盘期间焦点被移到别处的输入框 → 不抢回)
    const focusIntent = type === 'file' ? captureEditorFocusIntent() : null;
    const action = type === 'dir' ? createNewDir : createNewFile;
    const r = await action(parentDir, name, mutateDeps, treeApi);
    if (!r.ok) {
      const error = localizeErrorByCode(r.code, r.message);
      // Enter 提交在途时点到了别处(那次失焦被丢掉)→ 同失焦提交:不留无焦点、带错误的输入条
      if (trigger === 'blur' || lostFocus?.() === true) {
        setCreating((c) => (c?.seq === seq ? null : c));
        // 输入条已消失:toast 须带上名字(VSCode 文件服务报错含资源名),不能只写原因
        notify.error(
          t(type === 'dir' ? 'panels.explorer.create_folder_failed' : 'panels.explorer.create_file_failed', {
            name,
            message: error,
          }),
          { code: r.code },
        );
        return false;
      }
      // 只回写仍是这次新建的输入框(等待期间已 Esc / 又开了新的新建则不动)
      setCreating((c) => (c?.seq === seq ? { ...c, error } : c));
      return false;
    }
    // 失焦提交期间用户已开了新的新建(如点了「新建文件夹」)→ 不关那个新输入条
    setCreating((c) => (c?.seq === seq ? null : c));
    // 新建在途时换了文件夹(本树已卸载):不在新工作区里打开旧根的新文件
    if (!mountedRef.current) return true;
    // 一次输入嵌套路径(`a/b/c.ts`,VSCode 同款逐级创建)时撤销记录的也只是新建的那一项(VSCode CreateOperation 撤销 =
    // DeleteEdit(newUri)):中间目录(及之后放进去的其它文件)不随撤销进废纸篓。
    recordFileOp(root, { kind: 'create', entries: [{ path: r.newPath, redo: { type } }] });
    // 逐级展开到新项(嵌套路径时含新建的中间目录),新项出现在渲染列表后选中。
    expandAncestors(r.newPath);
    setPendingReveal({ path: r.newPath, focusRow: type === 'dir', inputSeq: treeInputSeqRef.current, center: true });
    // 新建文件打开后焦点进编辑器,可接着输入(VSCode 同款;单击打开已有文件仍留在树里)
    if (type === 'file') {
      // 读盘期间被更晚的用户选择超越(只在后台加入)→ 不再把焦点拉进编辑器
      void handleFileOpen(r.newPath, focusIntent === null ? undefined : { onSuperseded: () => focusIntent.cancel() }).then((ok) => {
        if (ok) focusIntent?.focus();
      });
    }
    return true;
  };

  // 新建输入的实时校验(VSCode 新建与重命名同用 validateFileName,文案同重命名):与父目录已加载的子项同名 →「已存在」;
  // 非法名 →「不能用作文件或文件夹名称」。Enter 不提交、失焦放弃。大小写策略同重命名(macOS / Windows 忽略大小写)。
  const validateCreateName = (raw: string): string | null => {
    if (!creating) return null;
    const siblings: string[] = [];
    try {
      for (const child of tree.getItemInstance(creating.parentDir).getChildren()) {
        const childName = child.getItemData()?.name;
        if (childName !== undefined) siblings.push(childName);
      }
    } catch {
      siblings.length = 0; // 父目录项已不在树里(外部删除):重名交给提交时 main 端判定,非法名照判
    }
    const error = createInputError(raw, siblings, !isCaseSensitiveFsRuntime());
    return error === null ? null : renameErrorMessage(error);
  };

  // 放弃新建(Esc / ✕ / 空名 Enter):输入框卸载,焦点还给树的焦点行(VSCode:取消后焦点回资源管理器树;
  // 没有焦点行时库回落首项),不掉到 body。树为空时没有行可聚焦,不动。
  // 失焦放弃(reason='blur'):焦点已在用户点的地方(编辑器等),不拉回树。
  const cancelCreate = (seq: number, reason?: 'blur') => {
    setCreating((c) => (c?.seq === seq ? null : c));
    if (reason !== 'blur' && renderedItemsRef.current.length > 0) tree.updateDomFocus();
  };

  // 子目录错误行「重试」:焦点先回到该目录行(错误行随后卸载,不掉到 body),再重新读取。
  const retryDirLoad = useCallback(
    (dir: string) => {
      const item = tree.getItemInstance(dir);
      item.setFocused();
      tree.updateDomFocus();
      void item.invalidateChildrenIds();
    },
    [tree],
  );

  // Header「刷新」与根目录读取失败时的「重试」共用。
  const refreshAll = () => {
    // 刷新 = invalidate 当前所有展开目录,触发重新 listDir。
    // 单点 invalidate(root)对 cache 中已 list 过的子目录无效,
    // 所以遍历 expandedItems 全部 invalidate 一遍。
    const expanded = tree.getState().expandedItems ?? EMPTY_EXPANDED_ITEMS;
    // 整树重读,待确认的「已不在」作废(根挂回后它们多半又在了;真不在由各自的 loader 报告)
    pendingGoneRef.current.clear();
    // root 也算「已展开」(根 children 已 list),始终 invalidate
    const refreshPath = (path: string) => {
      try {
        const it = tree.getItemInstance(path);
        void it?.invalidateChildrenIds();
      } catch {
        // 节点已不存在(外部进程删了),跳过
      }
    };
    refreshPath(root);
    for (const path of expanded) {
      if (path !== root) refreshPath(path);
    }
  };
  // 命令「刷新资源管理器」(explorer-requests)用:订阅只随 root 重建,调用时取最新的 refreshAll。
  const refreshAllStable = useStableCallback(refreshAll);
  const runFileUndoStable = useStableCallback(runFileUndo);
  // 根消失 / 恢复(卷卸载后挂回等):根读不到 → 显示根读取失败而非过期列表;根读取失败期间低频复查,回来即整树刷新。
  useRootPresenceRefresh(root, typeof rootLoad === 'object', () => refreshParent(root), refreshAllStable);

  // 列表为空时区分三态(VSCode 同款):读取失败(原因 + 重试)/ 加载中 / 空文件夹。读取失败时 loader 也缓存 [],
  // 靠 rootLoad 区分。
  const renderEmptyState = () => {
    if (typeof rootLoad === 'object') {
      return (
        <div ref={loadFailedRef} className="flex flex-col items-start gap-2 p-4 text-xs">
          <div role="alert" className="break-words text-error">
            {tt('panels.explorer.load_failed', {
              message: localizeErrorByCode(rootLoad.code, rootLoad.message),
            })}
          </div>
          <Button
            variant="outlined"
            size="sm"
            onClick={() => {
              focusOriginRef.current = undefined;
              setFocusPending(true);
              setRootLoad(ROOT_LOADING);
              refreshAll();
            }}
          >
            {tt('panels.explorer.retry')}
          </Button>
        </div>
      );
    }
    return (
      // tabIndex=-1:「重试」成功但根目录为空时焦点落在这里(重试按钮已卸载,不掉到 body)
      <div ref={emptyStateRef} tabIndex={-1} className="p-4 text-xs text-fg-dim outline-none keyboard-focus:outline-solid keyboard-focus:outline-1 keyboard-focus:-outline-offset-1 keyboard-focus:outline-focus-ring" role="status">
        {rootLoad === ROOT_LOADING ? tt('common.loading') : tt('panels.explorer.empty_folder')}
      </div>
    );
  };

  // 「重试」有结果后放焦点:成功且有项 → 树的焦点行;成功但为空 → 空态提示;仍失败 → 新的重试按钮
  // (VSCode 列表重载后焦点回列表)。标记在每种结果下都清掉 —— 残留的标记会在之后根目录出现文件时
  // 把用户在编辑器 / 终端的焦点拉回树。「为空」须等根目录子项真正写入缓存(rootLoad 可能先于树重建到达)。
  // 有项时 updateDomFocus 在定时器里聚焦,并轮询等焦点行挂载(取不到回落首项)。
  useEffect(() => {
    if (!focusPending || rootLoad === ROOT_LOADING) return;
    const origin = focusOriginRef.current;
    if (origin !== undefined && document.activeElement !== origin && !focusWithinOrLost(document, null)) {
      setFocusPending(false); // 请求之后焦点被用户移到别处(如切换文件夹后立刻打开菜单)→ 不抢
      return;
    }
    if (typeof rootLoad === 'object') {
      setFocusPending(false);
      loadFailedRef.current?.querySelector('button')?.focus();
    } else if (items.length > 0) {
      setFocusPending(false);
      // focusTree 请求:焦点行已渲染 → 当场聚焦(上面刚判过焦点没被移走;库的 updateDomFocus 在定时器里聚焦,期间用户
      // 打开的菜单会被它关掉)。未渲染(虚拟窗口外)→ 交给库滚到它再聚焦。还没有焦点项、回落的首行在视口外 → 行的 onFocus
      // 改落视口内第一行、不滚动(redirectOffscreenEntry;VSCode explorerView.focus 只在已有焦点项时 reveal)。
      const row = origin === undefined ? null : tree.getFocusedItem().getElement();
      if (row) row.focus();
      else tree.updateDomFocus();
    } else if (tree.getDataRef<AsyncDataLoaderDataRef>().current.childrenIds?.[root] !== undefined) {
      setFocusPending(false);
      emptyStateRef.current?.focus();
    }
  }, [focusPending, rootLoad, items, root, tree]);

  // 命令与标题栏「新建文件 / 新建文件夹」按钮共用的落点:树焦点项所在目录(目录 → 自身,文件 → 所在目录;同键盘粘贴)。
  // 用户还没在树里移动过焦点(库的 getFocusedItem 此时回落首项)→ 根目录(VSCode:无焦点项时在根新建)。
  const startCreateAtFocus = useCallback(
    (type: CreatingState['type']) => {
      const t = treeRef.current;
      const parentDir =
        t && t.getState().focusedItem != null ? focusedTargetDir(t, renderedItemsRef.current, root) : root;
      startCreating(type, parentDir);
    },
    [root, startCreating],
  );

  // 命令请求(explorer-requests):新建文件 / 文件夹 → 在树焦点项所在目录(目录 → 自身,文件 → 所在目录,无 → 根;
  // 同键盘粘贴的落点)打开新建输入框;focusTree(显示资源管理器 / 打开文件夹之后)→ 加载完成后焦点进树,同「重试」的落点。
  useEffect(
    () =>
      onExplorerRequest((request) => {
        if (!isRequestForRoot(request, root)) return false;
        if (request.kind === 'create') {
          startCreateAtFocus(request.type);
        } else if (request.kind === 'collapseAll') {
          treeRef.current?.collapseAll();
        } else if (request.kind === 'refresh') {
          refreshAllStable();
        } else if (request.kind === 'undo' || request.kind === 'redo') {
          runFileUndoStable(request.kind === 'undo');
        } else if (request.kind === 'reveal') {
          revealPath(request.path);
        } else if (request.kind === 'copyPath') {
          // VSCode copyFilePath(getMultiSelectedResources → getContext(true)):多选 → 全部选中项(\n 拼接),否则焦点项
          const t = treeRef.current;
          const targets = t ? focusedActionTargets(t, renderedItemsRef.current) : [];
          if (request.relative) contextActions.onCopyRelativePath(targets);
          else contextActions.onCopyPath(targets);
        } else {
          focusOriginRef.current = request.kind === 'focusTree' ? request.origin : undefined;
          setFocusPending(true);
        }
        return true;
      }),
    [root, startCreateAtFocus, refreshAllStable, runFileUndoStable, contextActions, revealPath],
  );

  // 删除 / 撤销新建确认框的未保存警告,按数量用单 / 复数句式:只删这一个脏文件 →「该文件……其编辑器」;
  // 多项 / 文件夹里只有 1 个脏 →「其中 1 个文件……其编辑器」;否则「其中 N 个文件……它们的编辑器」。
  const unsavedWarning = (count: number, singleFile: boolean): string =>
    count > 1
      ? tt('panels.explorer.trash_confirm.unsaved', { count })
      : tt(singleFile ? 'panels.explorer.trash_confirm.unsaved_single' : 'panels.explorer.trash_confirm.unsaved_one');

  // 删除确认框文案(VSCode explorer.confirmDelete):单项按文件 / 文件夹区分,多项列出名字(最多 10 个)。
  // 只数 / 列最外层项(VSCode deleteFiles 先 distinctParents):⌘A 全选连展开文件夹里的子项也选中,子项随父目录删,不另算。
  const renderTrashConfirm = () => {
    const paths = trashConfirm ? outermostPaths(trashConfirm.paths) : EMPTY_PATH_LIST;
    let title = '';
    let names: string[] = EMPTY_PATH_LIST;
    let singleFile = false;
    if (paths.length === 1) {
      const p = paths[0]!;
      const data = tree.getDataRef<AsyncDataLoaderDataRef<FileEntry>>().current.itemData?.[p];
      singleFile = data?.isDirectory !== true;
      // VSCode getMoveToTrashMessage:目录且非符号链接才说「及其内容」(删链接只删链接本身,目标内容不动)。
      title = tt(
        data?.isDirectory && !data.isSymlink
          ? 'panels.explorer.trash_confirm.folder'
          : 'panels.explorer.trash_confirm.file',
        { name: basenamePreserveTrailing(p) },
      );
    } else if (paths.length > 1) {
      title = tt('panels.explorer.trash_confirm.multiple', { count: paths.length });
      names = paths.map(basenamePreserveTrailing);
    }
    return (
      <ConfirmDialog
        open={trashConfirm !== null}
        title={title}
        description={
          <>
            {names.length > 0 && <ConfirmNameList names={names} />}
            {trashConfirm !== null && trashConfirm.unsaved > 0 && (
              <p className="mb-2 text-fg">
                {unsavedWarning(trashConfirm.unsaved, singleFile)}
              </p>
            )}
            <p>{tt(osVariantKey('panels.explorer.trash_confirm.detail'))}</p>
          </>
        }
        confirmLabel={tt(osVariantKey('panels.explorer.ctx.trash'))}
        destructive
        // 移到废纸篓可从废纸篓恢复:回车即执行(VSCode 删除确认的主按钮默认);永久删除等不可恢复的确认不这样做。
        defaultAction="confirm"
        // 焦点显式还给树(不依赖 Modal 记录的 prevFocus:右键打开时那是已卸载的菜单项 → body)。
        // updateDomFocus 在 setTimeout 里聚焦,晚于 Modal 卸载时的焦点还原。
        onCancel={() => {
          setTrashConfirm(null);
          tree.updateDomFocus();
        }}
        onConfirm={() => {
          const pending = trashConfirm;
          setTrashConfirm(null);
          if (pending === null) return;
          pending.afterConfirm?.();
          runTrash(pending.paths);
        }}
      />
    );
  };

  // 无法移到废纸篓 → 是否永久删除(VSCode fileActions.deleteFiles trashFailed:「…Do you want to permanently delete instead?」+
  // 「This action is irreversible!」+ 主按钮 Delete Permanently)。不可撤销:默认焦点在「取消」,回车不直接删除。
  const renderPermanentDeleteConfirm = () => {
    // 同移到废纸篓的确认:只数 / 列最外层项
    const paths = permanentDeleteConfirm ? outermostPaths(permanentDeleteConfirm.paths) : EMPTY_PATH_LIST;
    const singleFile =
      paths.length === 1 &&
      tree.getDataRef<AsyncDataLoaderDataRef<FileEntry>>().current.itemData?.[paths[0]!]?.isDirectory !== true;
    const title =
      paths.length === 1
        ? tt(osVariantKey('panels.explorer.delete_permanently.single'), { name: basenamePreserveTrailing(paths[0]!) })
        : tt(osVariantKey('panels.explorer.delete_permanently.multiple'), { count: paths.length });
    return (
      <ConfirmDialog
        open={permanentDeleteConfirm !== null}
        title={title}
        description={
          <>
            {paths.length > 1 && <ConfirmNameList names={paths.map(basenamePreserveTrailing)} />}
            {/* 同删除确认框的未保存警告:永久删除后脏 tab 同样保留并标记已删除(onPathsRemoved 同一清理),不写盘 */}
            {permanentDeleteConfirm !== null && permanentDeleteConfirm.unsaved > 0 && (
              <p className="mb-2 text-fg">{unsavedWarning(permanentDeleteConfirm.unsaved, singleFile)}</p>
            )}
            <p className="text-fg">{tt(osVariantKey('panels.explorer.delete_permanently.detail'))}</p>
          </>
        }
        confirmLabel={tt('panels.explorer.delete_permanently.confirm')}
        destructive
        defaultAction="cancel"
        onCancel={() => {
          closePermanentDeleteConfirm();
          tree.updateDomFocus();
        }}
        onConfirm={() => {
          const pending = permanentDeleteConfirm;
          // runPermanentDelete 先取得自己的在途暂停,再释放框的暂停
          if (pending !== null) runPermanentDelete(pending.paths);
          closePermanentDeleteConfirm();
          tree.updateDomFocus();
        }}
      />
    );
  };

  // 拖动移动确认框(VSCode explorer.confirmDragAndDrop):单项「确定要将 'x' 移到 'y' 中吗?」,多项列出名字;
  // 「不再询问」勾选后确认 → 设置写回 false。关闭后焦点还给树(被拖项仍是焦点 / 选中项)。
  const renderMoveConfirm = () => {
    if (moveConfirm === null) return null;
    const { names, destDir } = moveConfirm;
    const dest = basenamePreserveTrailing(destDir);
    const title =
      names.length === 1
        ? tt('panels.explorer.move_confirm.single', { name: basenamePreserveTrailing(names[0]!), dest })
        : tt('panels.explorer.move_confirm.multiple', { count: names.length, dest });
    const close = () => {
      setMoveConfirm(null);
      tree.updateDomFocus();
    };
    return (
      <ConfirmDialog
        open
        title={title}
        description={
          <>
            {names.length > 1 && <ConfirmNameList names={names.map(basenamePreserveTrailing)} />}
            {/* design 层无 Checkbox 组件:原生勾选框 + 语义 token(同 PermissionOptionRow)。 */}
            <label className="flex cursor-pointer items-center gap-2 text-fg">
              <input
                type="checkbox"
                checked={moveDontAsk}
                onChange={(e) => setMoveDontAsk(e.currentTarget.checked)}
                className="accent-accent"
              />
              {tt('panels.explorer.move_confirm.dont_ask')}
            </label>
          </>
        }
        confirmLabel={tt('panels.explorer.move_confirm.move')}
        onCancel={close}
        onConfirm={() => {
          const pending = moveConfirm;
          if (moveDontAsk) {
            useSettingsValuesStore.getState().setValue(EXPLORER_CONFIRM_DRAG_AND_DROP.id, false);
          }
          close();
          void runBatchTransfer('move', pending.srcs, pending.destDir, pending.logLabel, 'errors.folder.move_failed');
        }}
      />
    );
  };

  // 移动会顶掉未保存编辑器的确认框(见 confirmMoveOverUnsaved):丢弃不可撤销 → destructive,默认焦点在取消。
  const settleMoveUnsaved = (ok: boolean) => {
    const resolve = moveUnsavedResolveRef.current;
    moveUnsavedResolveRef.current = null;
    setMoveUnsavedConfirm(null);
    tree.updateDomFocus();
    resolve?.(ok);
  };
  const renderMoveUnsavedConfirm = () => {
    if (moveUnsavedConfirm === null) return null;
    const names = moveUnsavedConfirm;
    return (
      <ConfirmDialog
        open
        title={
          names.length === 1
            ? tt('panels.explorer.move_unsaved_confirm.single', { name: names[0]! })
            : tt('panels.explorer.move_unsaved_confirm.multiple', { count: names.length })
        }
        description={
          <>
            {names.length > 1 && <ConfirmNameList names={names} />}
            <p>{tt('panels.explorer.move_unsaved_confirm.detail')}</p>
          </>
        }
        confirmLabel={tt('panels.explorer.move_unsaved_confirm.discard')}
        destructive
        onCancel={() => settleMoveUnsaved(false)}
        onConfirm={() => settleMoveUnsaved(true)}
      />
    );
  };

  // 撤销新建确认框:撤销新建会把它移到废纸篓,一律先确认(VSCode explorer.confirmUndo 默认)。
  const settleUndoCreate = (ok: boolean) => {
    const resolve = undoCreateResolveRef.current;
    undoCreateResolveRef.current = null;
    setUndoCreateConfirm(null);
    tree.updateDomFocus();
    resolve?.(ok);
  };
  const renderUndoCreateConfirm = () => {
    if (undoCreateConfirm === null) return null;
    const { paths, unsaved, source } = undoCreateConfirm;
    const keys = UNDO_CREATE_CONFIRM_KEYS[source];
    const names = paths.map(basenamePreserveTrailing);
    const singleFile =
      paths.length === 1 &&
      tree.getDataRef<AsyncDataLoaderDataRef<FileEntry>>().current.itemData?.[paths[0]!]?.isDirectory !== true;
    return (
      <ConfirmDialog
        open
        title={
          names.length === 1
            ? tt(osVariantKey(keys.single), { name: names[0]! })
            : tt(osVariantKey(keys.multiple), { count: names.length })
        }
        description={
          <>
            {names.length > 1 && <ConfirmNameList names={names} />}
            {unsaved > 0 && <p className="mb-2 text-fg">{unsavedWarning(unsaved, singleFile)}</p>}
            <p>{tt(osVariantKey('panels.explorer.trash_confirm.detail'))}</p>
          </>
        }
        confirmLabel={tt(osVariantKey('panels.explorer.ctx.trash'))}
        destructive
        // 同删除确认:移到废纸篓可恢复,回车即执行。
        defaultAction="confirm"
        onCancel={() => settleUndoCreate(false)}
        onConfirm={() => settleUndoCreate(true)}
      />
    );
  };

  // 外部 drop / 树内移动同名确认框(VSCode getMultipleFilesOverwriteConfirm):替换 / 跳过同名文件(外部 drop 还有其它项时)/ 取消。
  const settleOverwrite = (choice: OverwriteChoice) => {
    const resolve = overwriteResolveRef.current;
    overwriteResolveRef.current = null;
    setOverwriteConfirm(null);
    tree.updateDomFocus();
    resolve?.(choice);
  };
  const renderOverwriteConfirm = () => {
    if (overwriteConfirm === null) return null;
    const { names, canSkip } = overwriteConfirm;
    return (
      <ConfirmDialog
        open
        title={
          names.length === 1
            ? tt('panels.explorer.overwrite_confirm.single', { name: names[0]! })
            : tt('panels.explorer.overwrite_confirm.multiple', { count: names.length })
        }
        description={
          <>
            {names.length > 1 && <ConfirmNameList names={names} />}
            <p>{tt('panels.explorer.overwrite_confirm.detail')}</p>
          </>
        }
        confirmLabel={tt('panels.explorer.overwrite_confirm.replace')}
        destructive
        onCancel={() => settleOverwrite('cancel')}
        onConfirm={() => settleOverwrite('replace')}
        {...(canSkip && {
          alternativeLabel: tt('panels.explorer.overwrite_confirm.skip'),
          onAlternative: () => settleOverwrite('skip'),
        })}
      />
    );
  };

  // ── Drop 上传(Step 5d) ───────────────────────────────────────
  const dropTargetDir = resolveDropTarget(hoverTarget, root);
  // 落点高亮跟随实际落点(VSCode explorerViewer.ts FileDragAndDrop.onDragOver:文件目标 bubble Up 到父文件夹,
  // 文件夹 bubble Down → 反馈画在落点文件夹行及其可见子项整块;落点是根 → 整个列表)。Finder 拖入按 hoverTarget
  // (与 DropOverlay 文字同源;根由整面板 DropOverlay 表示),树内拖动按库的 dragTarget(onDrop 同经 resolveDest 归一)。
  const internalDnd = tree.getState().dnd;
  const internalDragTarget =
    internalDnd?.draggedItems && internalDnd.draggedItems.length > 0 && internalDnd.dragTarget !== rejectedDragTarget
      ? internalDnd.dragTarget
      : undefined;
  const dropDestDir = dragActive
    ? dropTargetDir
    : internalDragTarget
      ? resolveDropTarget({ path: internalDragTarget.item.getId(), isDirectory: internalDragTarget.item.isFolder() }, root)
      : null;
  const dropDestIsRoot = dropDestDir !== null && pathEquals(dropDestDir, root);
  const isRowInDropDest = (path: string) =>
    dropDestDir !== null && !dropDestIsRoot && isSameOrInsidePath(dropDestDir, path);

  // 只有树列表区域(树行 / 树内空白,即滚动容器)接收拖放:标题栏、查找条、新建输入框等不接收(VSCode paneview.ts PaneDraggable
  // 视图标题栏只接收视图面板拖动;explorerViewer.ts FileDragAndDrop「拖到根」只在列表本身空白处)。树内拖动在这些位置
  // dragover 不 preventDefault → 禁止光标、不发生 drop;Finder 拖入交给窗口级处理(在编辑器里打开,见 os-file-drop)。
  // 用 contains 而非 instanceof:dockview 弹出窗口里的节点属另一 realm。
  const isTreeAreaTarget = (target: EventTarget | null) =>
    target !== null && scrollRef.current?.contains(target as Node) === true;
  // 进入 / 离开计数只认 DOM 上位于面板内的事件:portal 到 body 的菜单(标题栏「⋯」)的拖放事件经 React 冒泡到这里,
  // 与 dragleave 按 DOM 判 relatedTarget 的口径不一致——菜单 → 树时菜单的 dragleave 会把刚进入的行减回 0。
  const isPanelDomEvent = (e: React.DragEvent) => e.currentTarget.contains(e.target as Node);
  const handleDragEnter = (e: React.DragEvent) => {
    if (!hasFiles(e.dataTransfer) || !isPanelDomEvent(e)) return;
    dragDepthRef.current += 1;
    if (!dragActive) setDragActive(true);
    setForeignDragInTree(isTreeAreaTarget(e.target));
  };
  const handleDragOver = (e: React.DragEvent) => {
    if (!isTreeAreaTarget(e.target)) return;
    if (hasFiles(e.dataTransfer)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      return;
    }
    // 内部 drag drop 到空白(root level)— root row 不渲染,headless-tree
    // 接不到,需要容器 div 自己 preventDefault 把空白也变成有效 drop target
    const dnd = tree.getState().dnd;
    if (dnd?.draggedItems && dnd.draggedItems.length > 0) {
      e.preventDefault();
      e.dataTransfer.dropEffect = isCopyDragEvent(e, platform) ? 'copy' : 'move';
    }
  };
  // 树内拖动经过行时光标显示复制 / 移动(VSCode ListDragOverEffectType.Copy / Move):行的 dragover 由 headless-tree 处理且
  // 不冒泡到容器,在捕获阶段先写 dropEffect(库只决定是否 preventDefault,不覆盖它)。
  const handleDragOverCapture = (e: React.DragEvent) => {
    if (hasFiles(e.dataTransfer)) setForeignDragInTree(isTreeAreaTarget(e.target));
    const dnd = tree.getState().dnd;
    if (!dnd?.draggedItems || dnd.draggedItems.length === 0) return;
    e.dataTransfer.dropEffect = isCopyDragEvent(e, platform) ? 'copy' : 'move';
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (!hasFiles(e.dataTransfer) || !isPanelDomEvent(e)) return;
    // 计数不靠严格配对(同 tree-config.ts explorerDragStateFeature,第 164 轮):拖动途中光标下的行被虚拟列表卸载(滚走)后,
    // 浏览器把该行的 dragleave 发给已脱离文档的节点,冒泡不到这里,计数偏高。relatedTarget 为空(离开窗口 / Esc 取消)或
    // 不在资源管理器内(移到别的视图)→ 直接复位(VSCode DragAndDropObserver 离开即清理)。
    const next = e.relatedTarget as Node | null;
    dragDepthRef.current = next == null || !e.currentTarget.contains(next) ? 0 : dragDepthRef.current - 1;
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0;
      setDragActive(false);
      setHoverTarget(null);
    }
  };
  // 放到别处 / 拖动结束(window 冒泡阶段:在本面板 handleDropCapture 读完落点之后)也复位。所在窗口可能是 dockview 弹出窗口。
  useEffect(() => {
    if (!dragActive) return;
    const win = scrollRef.current?.ownerDocument.defaultView ?? window;
    const reset = () => {
      dragDepthRef.current = 0;
      setDragActive(false);
      setHoverTarget(null);
    };
    win.addEventListener('drop', reset);
    win.addEventListener('dragend', reset);
    return () => {
      win.removeEventListener('drop', reset);
      win.removeEventListener('dragend', reset);
    };
  }, [dragActive]);
  // OS 文件 drop 一律在捕获阶段复位拖拽态:落在具体行上时 headless-tree 行 onDrop 先 stopPropagation,
  // 下面冒泡阶段的 handleDrop 收不到;浏览器 drop 后也不再派发 dragleave → 不在此复位则 DropOverlay
  // 残留、dragDepth 不归零(下次拖离不消失)。
  // 落点必须在复位前算好存 ref:React 19 根容器的捕获 / 冒泡是两个原生监听,drop 为离散事件,这里的
  // setState 在 microtask 中 flush,真实浏览器在两个监听回调之间做 microtask checkpoint → 冒泡阶段
  // handleDrop 已是复位后的重渲闭包(hoverTarget === null),再从闭包解析会退化成 root。
  // 记录松手所在的已渲染行(供 suppressNextDropScroll 把焦点放回该行);不在行上则 null。
  // 用 contains 而非 instanceof:dockview 弹出窗口里的节点属另一 realm。
  const findRenderedRowId = (node: EventTarget | null): string | null => {
    if (!node) return null;
    for (const v of virtualizer.getVirtualItems()) {
      const it = rows[v.index];
      if (it === undefined || isDirLoadErrorRow(it)) continue;
      if (it.getElement()?.contains(node as Node)) return it.getId();
    }
    return null;
  };
  // 树里还没有焦点项时,Tab / ⇧⌘E 从树外进来落在库的回落落点(首行,常驻渲染);列表已滚开时浏览器把它滚入视口(Chromium 在派发
  // focus 之前就已滚动),列表跳回顶部。VSCode 列表容器获焦不滚动(explorerView.focus → tree.domFocus,preventScroll),只有已有
  // 焦点项时才 reveal → 滚动位置还原到聚焦前(最近一次 scroll 事件记下的值,该次滚动的 scroll 事件尚未派发),焦点改落视口内
  // 第一行并设为焦点项(之后 ↓ 从这里走)。返回是否已处理。
  const redirectOffscreenEntry = (e: React.FocusEvent<HTMLElement>): boolean => {
    const scroller = scrollRef.current;
    const target = e.target as HTMLElement;
    if (scroller === null || tree.getState().focusedItem != null || target.getAttribute('role') !== 'treeitem') return false;
    if (e.relatedTarget !== null && e.currentTarget.contains(e.relatedTarget as Node)) return false;
    const before = lastScrollTopRef.current;
    if (scroller.scrollTop === before) return false;
    scroller.scrollTop = before;
    const first = firstRowInViewport(scroller, rows);
    const el = first?.getElement();
    if (!first || !el) return false;
    first.setFocused();
    if (el !== target) el.focus({ preventScroll: true });
    return true;
  };
  // PageDown / PageUp(VSCode list.focusPageDown / focusPageUp):按可视区算落点(pageFocusTarget),必要时滚一页,焦点 + 锚点移过去(选中不变)。
  // 可落的行与 ↑ / ↓ 相同:不落在读取失败行;查找命中 > 1 时只落在命中项上(VSCode focusNextPage 的 focusNavigationFilter)。
  const pageFocus = (direction: 1 | -1) => {
    const el = scrollRef.current;
    if (el === null) return;
    const matches = focusOnlyMatches ? findResult?.matches : undefined;
    const target = pageFocusTarget(
      {
        sizes: rowSizes(rows),
        scrollTop: el.scrollTop,
        viewportHeight: el.clientHeight,
        isFocusable: (i) => {
          const r = rows[i];
          return r !== undefined && !isDirLoadErrorRow(r) && (matches === undefined || matches.has(r.getId()));
        },
      },
      focusedRowId === null || focusedRowIndex < 0 ? undefined : focusedRowIndex,
      direction,
    );
    if (target === null) return;
    if (el.scrollTop !== target.scrollTop) el.scrollTop = target.scrollTop;
    focusAndAnchor(tree, rows[target.index] as ItemInstance<FileEntry>);
  };
  const handleDropCapture = (e: React.DragEvent) => {
    dropRowIdRef.current = findRenderedRowId(e.target);
    dropCopyRef.current = isCopyDragEvent(e, platform);
    if (!hasFiles(e.dataTransfer)) return;
    foreignDropTargetRef.current = resolveDropTarget(hoverTarget, root);
    dragDepthRef.current = 0;
    setDragActive(false);
    setHoverTarget(null);
  };
  const handleDrop = async (e: React.DragEvent) => {
    // 非树区域不接收(见 isTreeAreaTarget):不 stopPropagation,Finder 拖入照常到窗口级处理
    if (!isTreeAreaTarget(e.target)) return;
    // OS 文件 drop 落在 Explorer 内(空白处 / [role=tree] 容器)即由本面板消费:stopPropagation,别再冒泡到
    // App 的 window 级 drop 监听 —— 否则拖文件夹进文件树空白处,刚复制进 root,窗口 workspace 又被切到源文件夹。
    // 行级 drop 已由 headless-tree stopPropagation。不能改由 App 监听判 defaultPrevented:dockview 根
    // Droptarget 的 drop 无条件 preventDefault,那样会打断「拖文件夹到 dock 区域打开为 workspace」。
    if (hasFiles(e.dataTransfer)) e.stopPropagation();
    // headless-tree 容器 [role=tree] 的 onDrop 已处理(落点 root)时只 preventDefault 不 stopPropagation:
    // 再处理一次 = 同一批文件写两次 / 重复 move。行级 drop 已 stopPropagation,空白处无人 preventDefault。
    if (e.defaultPrevented) return;
    // 内部 drag drop 到空白(root level)— headless-tree row onDrop 接不到 root row
    if (!hasFiles(e.dataTransfer)) {
      const dnd = tree.getState().dnd;
      if (!dnd?.draggedItems || dnd.draggedItems.length === 0) return;
      e.preventDefault();
      // 按住 ⌥ / Ctrl → 复制到根(已在根下的也复制,生成副本;VSCode 只在移动时拒绝「全在根下」)
      if (isCopyDragEvent(e, platform)) {
        copyDraggedItems(dnd.draggedItems, root, 'root drop copy');
        return;
      }
      // 已经在 root 下的不动(VSCode 同款)。selectRootDropMoveablePaths 只用于「全在 root 下」早退;
      // 实际交给漏斗的是全部拖动路径 —— 漏斗先剔后代再跳过同父项。若交预筛结果,
      // 多选 root 下的 A 与 A/B 时 A 被预先剔掉,只剩 A/B 被移到 root,层级被拆散。
      if (selectRootDropMoveablePaths(dnd.draggedItems, root).length === 0) return;
      requestDragMove(selectDraggedItemPaths(dnd.draggedItems), root, 'root drop move');
      return;
    }
    e.preventDefault();
    // 拖拽态已在 handleDropCapture 复位;落点取其复位前存下的值(读后清空)
    const target = foreignDropTargetRef.current ?? resolveDropTarget(hoverTarget, root);
    foreignDropTargetRef.current = null;
    await dropForeignFilesInto(
      e.dataTransfer.items,
      target,
      coApi.fs,
      refreshParent,
      confirmOverwrite,
      recordDropped,
      openImportedHere,
    );
  };

  // 查找框按键:↑ / ↓ 在命中项间移动树焦点 + 选中(DOM 焦点留在框里);Enter 打开焦点所在的命中项(文件同树里 Enter:打开并
  // 聚焦编辑器;文件夹:焦点交给树);⌥⌘F 全选框内文字(VSCode 再次 open)。Esc 由查找条根节点处理。IME 组合中的按键属于输入法。
  const onFindInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(e.nativeEvent)) return;
    if (matchesHotkey(TREE_FIND_HOTKEY, e.nativeEvent, platform)) {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.select();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const target = findMatchTarget(e.key === 'ArrowDown' ? 'next' : 'previous');
      if (target === null) return;
      target.setFocused();
      selectOnly(tree, target.getId());
      const index = rowIndexOf(rows, target.getId());
      if (index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' });
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const focusedId = tree.getState().focusedItem;
    if (focusedId == null || findResult?.matches.has(focusedId) !== true) return;
    const item = items.find((it) => it.getId() === focusedId);
    if (item === undefined) return;
    if (item.isFolder()) {
      focusAndSelect(tree, item);
      return;
    }
    selectOnly(tree, item.getId());
    handleRowFileOpen(item.getId(), true);
  };
  const findCount = findResult?.matches.size ?? 0;
  const findNoResults = findResult !== null && findCount === 0;
  const findStatus =
    findResult === null
      ? ''
      : findNoResults
        ? tt('panels.explorer.find.no_results')
        : translateCount('panels.explorer.find.results', findCount);
  const findPlaceholder = tt(findFilter ? 'panels.explorer.find.placeholder_filter' : 'panels.explorer.find.placeholder_search');

  return (
    // group:整个资源管理器视图(含树)悬停或内有焦点时显示标题栏操作(VSCode paneview.css `.pane:hover` / `.pane:focus-within`)
    <div
      className="group relative flex h-full w-full flex-col"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragOverCapture={handleDragOverCapture}
      onDragLeave={handleDragLeave}
      onDropCapture={handleDropCapture}
      onDrop={handleDrop}
    >
      <ExplorerHeader
        root={root}
        onExpandAll={() => {
          // 异步,大目录会触发大量 listDir;用户主动行为,不防抖。store 回写批末合并一次。
          expandAll(tree);
        }}
        onCollapseAll={() => tree.collapseAll()}
        onRefresh={refreshAll}
        onNewFile={() => startCreateAtFocus('file')}
        onNewDir={() => startCreateAtFocus('dir')}
      />
      {/* 零高容器:进度条叠在树顶部,出现 / 消失不推动树内容 */}
      <div className="relative h-0">
        <ProgressBar
          active={busyOps > 0}
          delayMs={EXPLORER_PROGRESS_DELAY_MS}
          aria-label={tt('panels.explorer.file_operation_progress')}
          className="absolute inset-x-0 top-0 z-10"
        />
      </div>
      {findOpen && (
        // 树内查找条(VSCode 树的 find widget,在树顶):输入框 + 命中数(读屏 live region)+「筛选」开关 + 关闭。Esc(焦点在条内任意处)关闭。
        <div
          className="flex items-center gap-1 border-b border-line bg-panel px-2 py-1"
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || isImeComposing(e.nativeEvent)) return;
            e.preventDefault();
            e.stopPropagation();
            closeFind();
          }}
        >
          <Input
            ref={findInputRef}
            size="sm"
            value={findInput}
            onChange={(e) => setFindInput(e.target.value)}
            onKeyDown={onFindInputKeyDown}
            placeholder={findPlaceholder}
            aria-label={findPlaceholder}
            aria-invalid={findNoResults ? true : undefined}
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1"
          />
          <span
            role="status"
            className={`shrink-0 text-xs tabular-nums ${findNoResults ? 'text-error' : 'text-fg-dim'}`}
          >
            {findStatus}
          </span>
          <IconButton
            size="xs"
            aria-label={tt('panels.explorer.find.filter')}
            title={tt('panels.explorer.find.filter')}
            aria-pressed={findFilter}
            onClick={() => setFindFilter((f) => !f)}
          >
            {FIND_FILTER_ICON}
          </IconButton>
          <IconButton
            size="xs"
            aria-label={tt('panels.explorer.find.close')}
            title={tt('panels.explorer.find.close')}
            onClick={closeFind}
          >
            {FIND_CLOSE_ICON}
          </IconButton>
        </div>
      )}
      {dragActive && foreignDragInTree && <DropOverlay targetDir={dropTargetDir} />}
      {creating && (
        <CreateInput
          key={creating.seq}
          type={creating.type}
          parentDir={creating.parentDir}
          rootPath={root}
          onSubmit={submitCreate}
          onCancel={(reason) => cancelCreate(creating.seq, reason)}
          error={creating.error}
          onEdit={() => setCreating((c) => (c?.error ? { ...c, error: undefined } : c))}
          validate={validateCreateName}
        />
      )}
      <ContextMenu
        target={null}
        selectedPaths={selectedPaths}
        rootPath={root}
        actions={contextActions}
        hasClipboard={hasClipboard}
        pluginItems={pluginMenuItems}
      >
        <div
          ref={scrollRef}
          // 树内拖动落点是根 → 整个列表高亮(Finder 拖入由整面板 DropOverlay 表示)。
          className={`min-h-0 flex-1 overflow-auto ${!dragActive && dropDestIsRoot ? FILE_ROW_DROP_CLASS_NAME : 'bg-canvas'}`}
          onClickCapture={bumpTreeInputSeq}
          onClick={(e) => {
            // 单击没有行的地方(行下方空白):清除选中与锚点(VSCode listWidget onViewPointer:index 为 undefined →
            // setFocus([]) / setSelection([]) / setAnchor(undefined))。焦点留在原处(headless-tree 无「无焦点」状态,同 Esc)。
            // 右键是 contextmenu 事件,空白处菜单照旧。
            if (e.button !== 0 || !isBlankTreeAreaTarget(e.target, e.currentTarget)) return;
            if ((tree.getState().selectedItems ?? []).length === 0) return;
            tree.setSelectedItems([]);
            tree.getDataRef<SelectionDataRef>().current.selectUpToAnchorId = null;
          }}
          onContextMenuCapture={(e) => {
            bumpTreeInputSeq();
            // 行下方空白处右键:焦点进树的焦点行(VSCode 列表 domNode 含空白区,按下即列表获焦)—— 否则右键按下时焦点落到 body,
            // 根菜单关闭后无处还原、树变非活动。在 Radix 打开菜单(记录打开前焦点)之前做。
            if (visibleItems.length === 0 || !isBlankTreeAreaTarget(e.target, e.currentTarget)) return;
            tree.getFocusedItem().getElement()?.focus({ preventScroll: true });
          }}
          onKeyDownCapture={bumpTreeInputSeq}
          onScroll={(e) => {
            if (visible) lastScrollTopRef.current = e.currentTarget.scrollTop;
          }}
        >
          {visibleItems.length === 0 ? (
            renderEmptyState()
          ) : (
            <div
              // a11y(A25):headless-tree role="tree" 默认 aria-label="" → 屏幕阅读器进主文件树
              // 只感知无名 tree。传本地化 treeLabel 给容器一个可访问名。
              {...tree.getContainerProps(tt('panels.explorer.tree_aria'))}
              {...{ [EXPLORER_FILE_TREE_ATTR]: '' }}
              // 选中行按树是否为活动列表着色(tree-active,见 tailwind.css);多选树(VSCode listWidget 多选时 aria-multiselectable)
              data-selection-tree=""
              aria-multiselectable="true"
              // 横向裁切(VSCode workbench.list.horizontalScrolling 默认 false,list.css `.monaco-list-row { overflow: hidden }`):
              // 深层行的缩进(paddingLeft)超过列表宽时行被撑宽(border-box 宽 ≥ padding),裁掉超出部分,不撑出滚动区的横向
              // 滚动、聚焦深层行不横滚。clip 只裁横向、不可程序滚动;纵向保持 visible(重命名校验提示浮在下一行之上)。
              className="overflow-x-clip"
              onClickCapture={(e) => {
                // Shift+单击(含 ⌘⇧ 单击):库的 selectUpTo 按 tree.getItems()(含被筛掉的行)取范围、不带 ⌘ 时丢掉其它已选项,
                // 锚点不在显示中的行(外部删除 / 折叠 / 筛掉)还会选空 → 先按 VSCode 规则修正锚点,再照 VSCode changeSelection
                // 在显示中的行里算新选中(冒泡阶段覆盖库的结果)。重命名输入框里的点击不归树(isRowControlTarget)。
                pendingRangeSelectionRef.current = null;
                if (!e.shiftKey || isRowControlTarget(e.target)) return;
                const id = findRenderedRowId(e.target);
                if (id === null) return;
                repairSelectionAnchor(tree, (x) => rowIndexOf(rows, x) >= 0, id);
                const anchor = tree.getDataRef<SelectionDataRef>().current.selectUpToAnchorId ?? id;
                pendingRangeSelectionRef.current = rangeSelectionOnClick(
                  rows.map((r) => (isDirLoadErrorRow(r) ? null : r.getId())),
                  tree.getState().selectedItems,
                  anchor,
                  id,
                );
              }}
              onClick={() => {
                const pending = pendingRangeSelectionRef.current;
                if (pending === null) return;
                pendingRangeSelectionRef.current = null;
                tree.setSelectedItems(pending);
              }}
              onKeyDownCapture={(e) => {
                // 查找有多个命中时 ↑ / ↓ / Home / End(含 ⇧↑ / ⇧↓ 扩选)只在命中项间移动(VSCode shouldAllowFocus);「筛选」模式下
                // 不论命中数都只在显示中的行间移动(VSCode FindFilter 把被筛掉的节点移出列表)。在捕获阶段截住,不让 headless-tree
                //(容器上的原生监听,按含被筛掉行的 tree.getItems() 移动 / 扩选)处理 —— 否则焦点落到看不见的行、扩选把它选进来。
                if (!findOpen || findResult === null) return;
                const filtered = findResult.kept !== null;
                if (!filtered && !focusOnlyMatches) return;
                if (e.altKey || e.ctrlKey || e.metaKey || tree.isRenamingItem() || tree.getState().dnd) return;
                const el = e.target as HTMLElement;
                if (el.tagName === 'INPUT' || el.closest?.('[role="treeitem"]') == null) return;
                if (e.key === 'ArrowRight' && filtered && !e.shiftKey) {
                  // VSCode list.expand:已展开 → 焦点到第一个子项,它被筛掉(不可见)则不动;折叠 → 展开(交给库)
                  const focused = tree.getFocusedItem();
                  if (!focused.isFolder() || !focused.isExpanded()) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const below = focused.getItemBelow();
                  if (below === undefined || below.getParent()?.getId() !== focused.getId()) return;
                  if (rowIndexOf(rows, below.getId()) < 0) return;
                  focusAndAnchor(tree, below);
                  return;
                }
                const move =
                  e.key === 'ArrowDown' ? 'next' : e.key === 'ArrowUp' ? 'previous' : e.key === 'Home' ? 'first' : e.key === 'End' ? 'last' : null;
                if (move === null || (e.shiftKey && (move === 'first' || move === 'last'))) return;
                e.preventDefault();
                e.stopPropagation();
                const target = findMatchTarget(move, focusOnlyMatches);
                if (target === null) return;
                if (!e.shiftKey) {
                  focusAndAnchor(tree, target); // 选中不跟随(VSCode explorer 无 selectionNavigation),锚点跟随(navigate)
                  return;
                }
                // ⇧↑ / ⇧↓(VSCode list.expandSelectionDown/Up 的 expandMultiSelection,与普通模式同一实现)
                expandSelectionTo(tree, target);
              }}
              onKeyDown={(e) => {
                // 查找条打开时树里按 Esc 关闭查找(VSCode list.closeFind),焦点留在当前项
                if (
                  findOpen &&
                  e.key === 'Escape' &&
                  !isImeComposing(e.nativeEvent) &&
                  (e.target as HTMLElement).tagName !== 'INPUT' &&
                  !tree.isRenamingItem()
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  closeFind();
                  return;
                }
                handleTreeKeyDown(e.nativeEvent, {
                  tree,
                  items,
                  actions: contextActions,
                  // Enter = VSCode explorer.openAndPassFocus:打开成功后焦点交编辑器(同双击)
                  openFile: (path) => handleRowFileOpen(path, true),
                  // 多选 Enter(VSCode openEditors):依次常驻打开到活动组,第一个成为活动编辑器并获焦
                  openFiles: (paths) => void openDroppedFiles(paths, undefined),
                  rootPath: root,
                  platform,
                  typeAhead: typeAheadRef.current,
                  onUndo,
                  onRedo,
                  onPage: pageFocus,
                  // 空格 = VSCode filesExplorer.openFilePreserveFocus:预览打开、焦点留在树里
                  previewFile: (path) => handleRowFileOpen(path, false),
                  onFind: openFind,
                  cancelCut: () => {
                    const clip = useExplorerClipboardStore.getState();
                    if (clip.kind !== 'cut') return false;
                    clip.clear();
                    return true;
                  },
                });
              }}
              onFocus={(e) => {
                if (redirectOffscreenEntry(e)) return;
                const id = findRenderedRowId(e.target);
                if (id !== null) domFocusedRowIdRef.current = id;
              }}
              onBlur={(e) => {
                // 焦点移到树外的元素 → 不再算「DOM 焦点在焦点行上」;relatedTarget 为空(行被卸载 / 点到不可聚焦处)保留
                const next = e.relatedTarget as Node | null;
                if (next !== null && !e.currentTarget.contains(next)) domFocusedRowIdRef.current = null;
              }}
              style={{
                height: virtualizer.getTotalSize(),
                width: '100%',
                position: 'relative',
              }}
            >
              {virtualizer.getVirtualItems().map((vRow) => {
                const item = rows[vRow.index];
                if (!item) return null;
                if (isDirLoadErrorRow(item)) {
                  return (
                    <DirLoadErrorRow
                      key={`error:${item.dir}`}
                      row={item}
                      start={vRow.start}
                      indent={indent}
                      onRetry={retryDirLoad}
                    />
                  );
                }
                const rowState = readFileRowState(item, tree);
                return (
                  <FileRow
                    key={item.getId()}
                    item={item}
                    {...rowState}
                    {...filteredPositions?.get(item.getId())}
                    {...gitRowProps(gitIndex, root, item.getId(), rowState.isDir, gitColors, gitBadges)}
                    start={vRow.start}
                    getSelectedPaths={getSelectedPaths}
                    rootPath={root}
                    contextActions={contextActions}
                    onHoverDropTarget={reportHoverTarget}
                    onRowDragOver={reportRowDragOver}
                    isDropTarget={isRowInDropDest(item.getId())}
                    onFileOpen={handleRowClickOpen}
                    onFileIntent={warmEditorEngineFor}
                    decorators={decorators}
                    hasClipboard={hasClipboard}
                    pluginMenuItems={pluginMenuItems}
                    indent={indent}
                    findMatches={findResult?.matches.get(item.getId())}
                  />
                );
              })}
            </div>
          )}
        </div>
      </ContextMenu>
      {renderTrashConfirm()}
      {renderPermanentDeleteConfirm()}
      {renderMoveConfirm()}
      {renderOverwriteConfirm()}
      {renderUndoCreateConfirm()}
      {renderMoveUnsavedConfirm()}
    </div>
  );
}
/** 某行的 git 装饰 props(primitive,FileRow memo 可比较);无快照 / 无装饰 → 全空。 */
function gitRowProps(
  index: GitDecorationIndex | null,
  root: string,
  path: string,
  isDir: boolean,
  colors: boolean,
  badges: boolean,
): { gitKind?: GitStatusKind; gitColor: boolean; gitLetter: string; gitSelf: boolean } {
  const dec = index === null ? null : gitDecorationOf(index, gitRelPath(root, path), isDir);
  if (dec === null) return { gitColor: false, gitLetter: '', gitSelf: false };
  return { gitKind: dec.kind, gitColor: colors, gitLetter: badges ? dec.letter : '', gitSelf: dec.letter !== '' };
}
