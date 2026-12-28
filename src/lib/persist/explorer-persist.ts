// 资源管理器持久化层(M-Explorer Step 3 / ADR-012)。
// 职责:启动时从 IPC 读 explorer.json hydrate 各 store(workspace / explorer / pinned / layout-ui / editor);
// 任一变化 → debounce 300ms 写回 IPC。
//
// 持久化字段范围(VSCode 风):
//   ✅ workspace.root / recentRoots
//   ✅ explorer.expandedPaths(sort 只写保留位,排序是设置 explorer.sortOrder)
//   ✅ pinned.paths
//   ✅ editor.openFilePaths / activePath(M-Editor Step E5,session 恢复)
//   ✅ editor.viewStates(打开中 tab 的选区 / 首行 / Markdown 滚动 / 图片缩放)/ mode(非默认的 Markdown 模式)
//     —— 跨重启恢复编辑器视图状态(VSCode 同)。BDD: editor-state-restart
//   ⚠ explorer.activePath:磁盘 schema 保留位(恒 null),runtime store 已无此
//     字段(打磨 R18);snapshot 写 null、hydrate 忽略,仅为兼容旧数据不丢档。
//   ✅ search(搜索视图的查询 / 开关 / 包含排除 / 详情展开;只恢复输入不自动重搜)。BDD: workspace-search
//   ❌ explorer.selectedPaths / lastAnchorPath(多选已由 headless-tree 持有)
//   ❌ explorer.search:已从 runtime store 移除(打磨 R19,无生产 UI 接入)
//   ❌ editor.content / dirty(MVP 不做 hot exit,启动从磁盘读最新)
//
// 数据形态:磁盘 JSON 全用 array,store 内部 expandedPaths 用 Set。
// snapshot/hydrate 负责 Set ↔ array 互转。
//
// editor 字段是 async hydrate(需要 fs.readFile),通过 extras.fs 注入。
// BDD: editor-session-restore。

import { isUntitledPath } from '../../../electron/shared/untitled';
import {
  createTab,
  defaultTabMru,
  editorGroupIdsOf,
  editorGroupsOf,
  liveEditorViewOf,
  restoredActiveTabId,
  withEncoding,
  type EditorGroup,
  type EditorGroupLayout,
  type EditorTab,
  type EditorPreviewTabs,
  type EditorStickyTabs,
  type EditorTabMru,
  useEditorStore,
} from '@/stores/editor.store';
import { arraysEqual } from '../../../electron/shared/array-equal';
import { useExplorerStore } from '@/stores/explorer.store';
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  useLayoutUiStore,
} from '@/stores/layout-ui.store';
import { usePinnedStore } from '@/stores/pinned.store';
import {
  buildRecentRoots,
  normalizeWorkspaceRoot,
  recentRootEquals,
  setBeforeWorkspaceRootSwitch,
  useWorkspaceStore,
} from '@/stores/workspace.store';
import { debounce } from '@/lib/debounce';
import { allSettledWithConcurrency } from '@/lib/map-with-concurrency';
import { workspaceRootSelectionGuard } from '@/lib/workspace-root-guard';
import { subscribeAll } from '@/plugins/registries/useRegistry';
import { clampWidth } from '@/lib/use-column-resize';
import { pathEquals } from '@/lib/path-cross';
import { findWindowEntryBySeq } from '../../../electron/shared/window-entry-lookup';
import type { EditorView } from '@codemirror/view';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';
import type { IpcResult } from '../fs/types';
import {
  EDITOR_VIEW_FOLDS_MAX,
  EDITOR_VIEW_NUMBER_MAX,
  EDITOR_VIEW_STATES_MAX,
  ExplorerSchema,
  ExplorerSchemaV3,
  WorkspaceSwitchReplySchema,
  type EditorEncodingEntry,
  type EditorViewStateEntry,
  type ExplorerPayloadV3,
  type WindowEntryV3,
  type WorkspaceSwitchInput,
} from '../../../electron/shared/explorer-persistence-schema';
import { IMAGE_MAX_SCALE, IMAGE_MIN_SCALE } from '../../../electron/shared/image-preview';
import {
  editorViewStateGeneration,
  groupFindStates,
  persistedEditorViewStateOf,
  seedPersistedEditorViewState,
  type GroupFindState,
  type PersistedEditorViewState,
} from '@/panels/Editor/editor-view-state-cache';
import { notifyIfFailed } from '@/notifications/notify-thrown-error';
import { createSaveFailureNotifier } from './save-failure-notify';
import { readEncodingOf } from '@/panels/Editor/editor-encoding';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import { EDITOR_GROUPS_MAX, PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';
import { restoreSearchHistory, restoreSearchInput, searchInputSnapshot, useSearchStore } from '@/panels/Search/search-store';

const DEBOUNCE_MS = 300;
const VERSION = 3 as const;
const PRIMARY_WINDOW_SEQ = 0; // 主窗位的 windowSeq(其余窗口的 seq 经 extras.windowSeq 传入)
// 边界(E216):editor 会话恢复的 tab 数硬上限 + 读取并发上限。explorer.json schema 允许至多 100k
// openFilePaths,畸形/旧快照在启动时 paths.map(readFile)+allSettled 会一次性发起海量并发 IPC/文件读
// promise(单文件大小 cap 不防并发 fan-out)→ renderer/main 卡顿/资源耗尽。截断到 MAX_RESTORED_TABS
//(真实用户 tab 数远低于此)+ 分块并发读(峰值并发钳到 RESTORE_READ_CONCURRENCY,仿 list-dir LSTAT_CHUNK)。
const MAX_RESTORED_TABS = 256;
const RESTORE_READ_CONCURRENCY = 32;
const EMPTY_PERSIST_PATHS: string[] = [];

/**
 * v3 schema(topic-08):全局共享段(workspace.recentRoots / pinned)
 * 移到顶层,workspace.root / explorer / layoutUi / editor 拆到 windows[] 按
 * windowSeq 索引。renderer 只读写 writable subset;layout / lastClosedAt 是
 * main-owned 字段,hydrate 可容忍但 snapshotFromStores 不写。
 */
type DeepReadonly<T> = T extends (infer U)[]
  ? ReadonlyArray<DeepReadonly<U>>
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

// 磁盘契约的类型以共享 zod schema 为单一来源(z.infer),renderer 只取只读视图。
export type ExplorerWindowEntry = DeepReadonly<WindowEntryV3>;

export type ExplorerSnapshot = DeepReadonly<
  Omit<ExplorerPayloadV3, 'version' | 'windows'> & {
    version: 2 | 3;
    windows: WindowEntryV3[];
  }
>;

export interface ExplorerPersistApi {
  read: () => Promise<IpcResult<unknown | null>>;
  write: (snap: ExplorerSnapshot) => Promise<IpcResult<void>>;
  /**
   * 把一项置顶到全局「最近打开」(main 在文件锁内与盘上合并并广播)。explorer:write 不再整表覆盖 recentRoots
   *(多窗口互相抹掉),新增 / 置顶只走这里。缺省(测试)则不发。
   */
  touchRecent?: (path: string) => Promise<IpcResult<void>>;
  /** 从全局「最近打开」移除一项(main 锁内移除并广播)。缺省(测试)则只改本窗。 */
  removeRecent?: (path: string) => Promise<IpcResult<void>>;
  /** 清空全局「最近打开」(main 锁内写盘并广播)。缺省(测试)则只改本窗。 */
  clearRecent?: () => Promise<IpcResult<void>>;
  /** 订阅 main 广播的最新 recentRoots(任一窗口 touch / remove 后推给所有窗口),返 unsubscribe。 */
  onRecentChanged?: (cb: (recentRoots: string[]) => void) => () => void;
  /**
   * 同一窗口切换 root(explorer:switch-workspace):把切走前的状态存为旧 root 的快照,返回切到的 root 的快照(无则 null)。
   * 缺省(测试)则不存不取。BDD: src/__tests__/workspace-snapshot/
   */
  switchWorkspace?: (input: DeepReadonly<WorkspaceSwitchInput>) => Promise<IpcResult<unknown>>;
}

/** Editor session 异步 hydrate 所需的 fs 子集(只用 readFile;encoding = 上次会话里用户选定的编码). */
export interface EditorSessionFsApi {
  readFile: (path: string, opts?: { readonly encoding: TextEncodingId }) => Promise<FsReadFileResult>;
  /**
   * 工作区根此刻能否列出(存在、是目录、有权限)。启动恢复时与 tab 读盘并发判定:不可用 → 不恢复、本窗编辑器会话原样保留
   *(见 heldEditorSession)。缺省 = 视为可用。
   */
  rootAvailable?: (root: string) => Promise<boolean>;
}

/**
 * 启动时工作区根不可用(改名移走 / 卷没挂 / 换成同名文件 / 无权限)时磁盘上的编辑器会话:root 仍是它期间,写回的 editor 段
 * 就是这一份(不把「全部读盘失败」的空会话写回去 —— 根回来后重启照常恢复)。VSCode 根 stat 失败不恢复该文件夹窗口,
 * 工作区存储原样(windowsMainService doGetPathsFromLastSession / doResolveFilePath)。root 换成别的(含关闭文件夹)即释放;
 * 本次会话在根不可用期间新开的 tab 不进持久化(刻意:保住上次的会话)。BDD: src/__tests__/editor-session-restore/
 */
/**
 * 恢复时**瞬时**读不出的 tab(IO 错 / 无权限 / 占用 / IPC 异常 —— 不是「找不到」):没恢复成 tab,但留在持久化里,下次启动再试。
 * 否则一次读盘失败(网络盘还没挂上、杀毒软件占用)就把该 tab 连同视图状态 / 编码 / 固定永久从会话里删掉,全程无提示。
 * 文件粒度的 heldEditorSession:只在 root 不变期间有效;用户自己打开了该文件 → 释放(以打开的为准)。
 */
let heldEditorTabs: {
  readonly root: string | null;
  readonly editor: NonNullable<ExplorerWindowEntry['editor']>;
  readonly paths: Set<string>;
  /**
   * 恢复读盘途中(全部 tab 都还没恢复出来)读盘开始时的编辑器 store:之后用户没动过编辑器 → 写出的会话就是盘上这份原样(含活动 /
   * 预览 / MRU / 活动组),不按空 store 拼。
   */
  readonly untouched?: EditorStoreBaseline;
} | null = null;

type EditorStoreBaseline = Pick<
  ReturnType<typeof useEditorStore.getState>,
  'tabs' | 'groups' | 'activeTabId' | 'activeGroupId' | 'mode'
>;

const editorBaselineOf = (ed: EditorStoreBaseline): EditorStoreBaseline => ({
  tabs: ed.tabs,
  groups: ed.groups,
  activeTabId: ed.activeTabId,
  activeGroupId: ed.activeGroupId,
  mode: ed.mode,
});

/**
 * 恢复读盘途中(上次会话的 tab 还一个都没恢复出来)写出的会话 = 盘上上次的会话为底(活动 / 预览 / 固定 / MRU / 组照上次的,
 * VSCode 编辑器组模型在读盘前就含全部编辑器),只叠上用户此间的改动:新开的 / 留在窗口里的 tab 追加进它此刻所在的组(组不在
 * 上次的会话里 → 上次的活动组)、用户切到的活动 tab、改过的模式。不按此刻的 store 拼(store 里还没有会话 tab,活动 / 预览 /
 * 活动组都会丢;组面板挂载 ensureGroup 之类与会话无关的 store 变化也不影响结果)。根已换走 → null(由 withHeldEditorTabs 释放)。
 */
function restoringEditorOverlay(
  current: EditorSessionSnapshot,
  ed: EditorStoreBaseline,
  root: string | null,
): EditorSessionSnapshot | null {
  const held = heldEditorTabs;
  const base = held?.untouched;
  if (!held || !base) return null;
  if (held.root === null || root === null ? held.root !== root : !pathEquals(held.root, root)) return null;
  const saved = held.editor;
  const savedPathOf = (p: string): string | undefined => saved.openFilePaths.find((o) => pathEquals(o, p));
  const added = current.openFilePaths.filter((p) => savedPathOf(p) === undefined);
  const userActive =
    ed.activeTabId !== base.activeTabId && current.activePath !== null
      ? (savedPathOf(current.activePath) ?? current.activePath)
      : null;
  const modeChanged = ed.mode !== base.mode;
  if (added.length === 0 && userActive === null && !modeChanged) return saved;
  const addedSet = new Set(added);
  const viewStates = [...(saved.viewStates ?? []), ...(current.viewStates ?? []).filter((v) => addedSet.has(v.path))].slice(
    0,
    EDITOR_VIEW_STATES_MAX,
  );
  const encodings = [...(saved.encodings ?? []), ...(current.encodings ?? []).filter((e) => addedSet.has(e.path))].slice(
    0,
    EDITOR_VIEW_STATES_MAX,
  );
  const { mode: savedMode, viewStates: _vs, encodings: _enc, ...rest } = saved;
  const mode = modeChanged ? ed.mode : savedMode;
  const out: { -readonly [K in keyof EditorSessionSnapshot]: EditorSessionSnapshot[K] } = {
    ...rest,
    openFilePaths: [...saved.openFilePaths, ...added],
    ...(mode === undefined || mode === 'source' ? null : { mode }),
    ...(viewStates.length === 0 ? null : { viewStates }),
    ...(encodings.length === 0 ? null : { encodings }),
  };
  if (saved.groups !== undefined && saved.groups.length > 1) {
    const groups = saved.groups.map((g) => ({ ...g, openFilePaths: [...g.openFilePaths] }));
    const fallback = groups.find((g) => g.id === saved.activeGroup) ?? groups[0]!;
    const storeActiveGroup = useEditorStore.getState().activeGroupId;
    for (const p of added) {
      const gid = current.groups?.find((g) => g.openFilePaths.includes(p))?.id ?? storeActiveGroup;
      (groups.find((g) => g.id === gid) ?? fallback).openFilePaths.push(p);
    }
    if (userActive !== null) {
      const g = groups.find((x) => x.openFilePaths.some((o) => pathEquals(o, userActive)));
      if (g) {
        g.activePath = userActive;
        out.activeGroup = g.id;
      }
    }
    out.groups = groups;
  }
  if (userActive !== null) out.activePath = userActive;
  return out;
}

/** 这类读盘失败是确定的(文件没了 / 太大 / 编码读不出,编码另有提示):不保留。其余(含 reject)按瞬时处理。 */
function isDefiniteRestoreFailure(code: unknown): boolean {
  return (
    code === ERROR_CODES.FS_NOT_FOUND ||
    code === ERROR_CODES.FS_NOT_FILE ||
    code === ERROR_CODES.FS_NOT_DIRECTORY ||
    code === ERROR_CODES.FS_FILE_TOO_LARGE ||
    (typeof code === 'string' && isEncodingFailure(code))
  );
}

type EditorSessionSnapshot = NonNullable<ExplorerWindowEntry['editor']>;

/** 把 heldEditorTabs 里仍未打开的路径并回刚从 store 取的会话(原下标处插回;视图状态 / 编码 / 固定 / 所在组照上次的)。 */
function withHeldEditorTabs(editor: EditorSessionSnapshot, root: string | null): EditorSessionSnapshot {
  const held = heldEditorTabs;
  if (held === null) return editor;
  if (held.root === null || root === null ? held.root !== root : !pathEquals(held.root, root)) {
    heldEditorTabs = null;
    return editor;
  }
  // 用户自己打开了该文件 → 以打开的为准(平台感知比较:Windows 上只差大小写的是同一文件)
  for (const p of held.paths) if (editor.openFilePaths.some((o) => pathEquals(o, p))) held.paths.delete(p);
  if (held.paths.size === 0) {
    heldEditorTabs = null;
    return editor;
  }
  // 按相邻项定位插回:插到上次顺序里最近的、现在仍在的前驱之后;没有前驱则插到最前(其后继都在它后面)。
  // 不按上次的下标 —— 它前面的 tab 少了(被删 / 被用户关掉)时会错到原后继之后。
  const insertInOrder = (into: readonly string[], saved: readonly string[]): string[] => {
    const out = [...into];
    saved.forEach((p, i) => {
      if (!held.paths.has(p) || out.includes(p)) return;
      let at = 0;
      for (let j = i - 1; j >= 0; j--) {
        const k = out.indexOf(saved[j]!);
        if (k !== -1) {
          at = k + 1;
          break;
        }
      }
      out.splice(at, 0, p);
    });
    return out;
  };
  const heldOf = (list: readonly string[] | undefined): string[] => (list ?? []).filter((p) => held.paths.has(p));
  const saved = held.editor;
  // 上限同写出端(schema 拒收超限的整份快照):当前打开的优先,保留的排后、超出的丢
  const viewStates = [...(editor.viewStates ?? []), ...(saved.viewStates ?? []).filter((v) => held.paths.has(v.path))].slice(
    0,
    EDITOR_VIEW_STATES_MAX,
  );
  const encodings = [...(editor.encodings ?? []), ...(saved.encodings ?? []).filter((e) => held.paths.has(e.path))].slice(
    0,
    EDITOR_VIEW_STATES_MAX,
  );
  // 所在组。两边都按「组」对齐(单组快照不写 groups:当成一个组)—— 两次启动之间组的形态可能变了(拆组 / 关组 / 组因空被丢):
  //   上次的组现在还在 → 插回该组(连同固定);不在了 → 把该组(只含保留的 tab 及其固定)按上次的组顺序补回(组数已到上限则不补,
  //   保留的 tab 只留在顶层列表,读回时进活动组)。结果只有一个组 → 写成单组形态(固定在顶层),否则写 groups。
  const cur = useEditorStore.getState();
  type GroupSnap = NonNullable<EditorSessionSnapshot['groups']>[number];
  const curGroups: readonly GroupSnap[] = editor.groups ?? [
    {
      id: cur.activeGroupId,
      openFilePaths: editor.openFilePaths,
      activePath: editor.activePath,
      ...(editor.mruPaths === undefined ? null : { mruPaths: editor.mruPaths }),
      ...(editor.previewPath === undefined ? null : { previewPath: editor.previewPath }),
      ...(editor.stickyPaths === undefined ? null : { stickyPaths: editor.stickyPaths }),
    },
  ];
  // 上次是单组:组 id 没有持久化 → 其余文档现在所在的组(读回端把单组会话开进当时的活动组,不一定是主组:唯一的组面板是
  // editor:2 时主组是空的,并回主组下次启动会话就被拆成两个组);都不在了 → 活动组(读回端的落点),再否则主组 / 当前第一个组
  // 只有一个组的 groups 按单组读(同读回端:多于一个组才按多组)
  const savedSingleHome =
    curGroups.find((g) => saved.openFilePaths.some((p) => !held.paths.has(p) && g.openFilePaths.includes(p)))?.id ??
    // 会话文档一个都没开着(整个会话都瞬时读不出):读回端的落点 = 活动组
    (curGroups.some((g) => g.id === cur.activeGroupId)
      ? cur.activeGroupId
      : curGroups.some((g) => g.id === PRIMARY_EDITOR_GROUP_ID)
        ? PRIMARY_EDITOR_GROUP_ID
        : curGroups[0]!.id);
  const savedGroups: readonly GroupSnap[] = saved.groups !== undefined && saved.groups.length > 1 ? saved.groups : [
    {
      id: savedSingleHome,
      openFilePaths: saved.openFilePaths,
      activePath: saved.activePath,
      ...(saved.stickyPaths === undefined ? null : { stickyPaths: saved.stickyPaths }),
    },
  ];
  const next: GroupSnap[] = curGroups.map((g) => {
    const was = savedGroups.find((sg) => sg.id === g.id);
    if (was === undefined) return g;
    // 固定也按上次的相邻项插回(追加到末尾会调换固定 tab 的左右顺序:读回端按 stickyPaths 的顺序排最左)
    const sticky = insertInOrder(g.stickyPaths ?? [], was.stickyPaths ?? []);
    return {
      ...g,
      openFilePaths: insertInOrder(g.openFilePaths, was.openFilePaths),
      ...(sticky.length === 0 ? null : { stickyPaths: sticky }),
    };
  });
  savedGroups.forEach((was, i) => {
    if (next.length >= EDITOR_GROUPS_MAX || next.some((g) => g.id === was.id)) return;
    const paths = heldOf(was.openFilePaths);
    if (paths.length === 0) return;
    const sticky = heldOf(was.stickyPaths);
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = next.findIndex((g) => g.id === savedGroups[j]!.id);
      if (k !== -1) {
        at = k + 1;
        break;
      }
    }
    next.splice(at, 0, {
      id: was.id,
      openFilePaths: paths,
      activePath: was.activePath !== null && paths.includes(was.activePath) ? was.activePath : paths[0]!,
      ...(sticky.length === 0 ? null : { stickyPaths: sticky }),
    });
  });
  const shared = {
    ...(viewStates.length === 0 ? null : { viewStates }),
    ...(encodings.length === 0 ? null : { encodings }),
  };
  if (next.length === 1) {
    const only = next[0]!;
    return {
      ...editor,
      // 顶层列表里不在任何组的保留 tab(组数到上限时没补回组)也留着
      openFilePaths: insertInOrder(only.openFilePaths, saved.openFilePaths),
      ...(only.stickyPaths === undefined ? null : { stickyPaths: only.stickyPaths }),
      ...shared,
    };
  }
  return {
    ...editor,
    // 顶层仍是全部文档(组数到上限没补回组的保留 tab 也在这里)
    openFilePaths: insertInOrder(editor.openFilePaths, saved.openFilePaths),
    ...shared,
    groups: next,
    activeGroup: editor.activeGroup ?? cur.activeGroupId,
  };
}

function editorWithRestoringOrHeld(
  current: EditorSessionSnapshot,
  ed: EditorStoreBaseline,
  root: string | null,
): EditorSessionSnapshot {
  return restoringEditorOverlay(current, ed, root) ?? withHeldEditorTabs(current, root);
}

let heldEditorSession: { readonly root: string; readonly editor: NonNullable<ExplorerWindowEntry['editor']> } | null = null;

/**
 * 恢复编辑器 tab 时因编码读不出(按上次选定的编码不再可逆 FS_DECODE_FAILED / 不是 UTF-8 且没有记录的编码 FS_UNKNOWN_ENCODING)
 * 而跳过的文件:不静默按别的编码打开,交给调用方提示并让用户重新选编码(BDD: src/__tests__/editor-text-encoding/)。
 */
export type RestoreEncodingFailedHandler = (
  path: string,
  failure: { readonly code: string; readonly message: string },
) => void;

export interface InitExplorerPersistenceExtras {
  readonly fs?: EditorSessionFsApi;
  /**
   * 多窗口 Phase 2B(issue #23):自己窗口的 windowSeq,hydrate / persist 都按
   * 此 seq 读写 windows[] 中自己段。缺省 0(主窗位)。
   */
  readonly windowSeq?: number;
  /**
   * 新主窗口启动时通过 query string 指定的 workspace。Issue #45:
   * `fresh: true` ⇒ 始终覆盖该段;`fresh: false / undefined` ⇒ 仅当段缺失
   * / snap 读失败时作 fallback,有段则忽略 query。
   */
  readonly initialWorkspace?: string;
  /**
   * Issue #45:`true` ⇒ 该窗口是 dock 模式 / CLI argv / 用户显式新开窗口,
   * `windows[<seq>]` 段的旧 workspace.root + UI + editor 全部丢弃,以
   * `initialWorkspace` 作 root。`false` / 未设 ⇒ 走 myEntry 恢复路径;
   * 仅当段缺失或 snap 读失败时,`initialWorkspace` 才作 fallback。
   */
  readonly fresh?: boolean;
  /** 同一窗口切换 root 后按快照恢复完(含编辑器 tab 读盘)时调用(组与 dock 编辑器面板对齐)。 */
  readonly onWorkspaceSnapshotRestored?: () => void;
  /** 启动恢复 / 切换文件夹恢复时编码读不出的 tab(见 RestoreEncodingFailedHandler)。 */
  readonly onRestoreEncodingFailed?: RestoreEncodingFailedHandler;
}

// ──────────────────────────────────────────────
// snapshotFromStores / hydrateStores
// ──────────────────────────────────────────────

export function collectNormalizedWorkspaceRoots(
  roots: readonly unknown[],
): string[] {
  if (roots.length === 0) return EMPTY_PERSIST_PATHS;
  let out: string[] | null = null;
  let count = 0;
  for (const raw of roots) {
    const normalized = normalizeWorkspaceRoot(raw);
    if (normalized === null) continue;
    // 规范化后可能撞车(升级前盘上 `/u/proj/` 与 `/u/proj` 两项;非 Linux 大小写):平台感知去重,保留先出现者。
    if (out !== null && out.slice(0, count).some((p) => recentRootEquals(p, normalized))) continue;
    out ??= new Array<string>(roots.length);
    out[count++] = normalized;
  }
  if (out === null) return EMPTY_PERSIST_PATHS;
  out.length = count;
  return out;
}

export function collectEditorSnapshot(
  tabs: readonly EditorTab[],
  activeTabId: string | null,
): { openFilePaths: string[]; activePath: string | null } {
  if (tabs.length === 0) {
    return { openFilePaths: EMPTY_PERSIST_PATHS, activePath: null };
  }
  let openFilePaths: string[] | null = null;
  let count = 0;
  let activePath: string | null = null;
  for (const tab of tabs) {
    // 安全:插件经 editor.openFile 打开的标签不持久化 —— 主进程对它的「路径没被换入链接」确认只在内存里,
    // 重启后按路径恢复就不再受保护,插件此前换入的链接会让宿主读到 / 保存到 scope 外(见 EditorTab.pluginOpenedPath)。
    // 无标题文件不持久化(没有可按路径恢复的内容;Continuo 不做热退出,关闭时按脏文件确认)
    if (tab.pluginOpenedPath === undefined && !isUntitledPath(tab.filePath)) {
      openFilePaths ??= new Array<string>(tabs.length);
      openFilePaths[count++] = tab.filePath;
      if (tab.id === activeTabId) activePath = tab.filePath;
    }
  }
  if (openFilePaths === null) {
    return { openFilePaths: EMPTY_PERSIST_PATHS, activePath };
  }
  openFilePaths.length = count;
  return { openFilePaths, activePath };
}

/** 会被持久化的 tab(跳过插件打开的,同 openFilePaths 口径):tab id → 路径。 */
function persistedTabPaths(tabs: readonly EditorTab[]): Map<string, string> {
  const persisted = new Map<string, string>();
  for (const tab of tabs) {
    if (tab.pluginOpenedPath === undefined && !isUntitledPath(tab.filePath)) persisted.set(tab.id, tab.filePath);
  }
  return persisted;
}

/**
 * 组内 tab MRU 的持久化形态(只含会被持久化的 tab);与默认顺序(defaultTabMru,恢复旧数据时同样按它)相同 → null 不写,
 * 旧形态不变。BDD: src/__tests__/editor-close-mru/
 */
function collectMruPaths(
  persisted: ReadonlyMap<string, string>,
  tabIds: readonly string[],
  activeTabId: string | null,
  mru: readonly string[] | undefined,
): string[] | null {
  if (mru === undefined) return null;
  const ids = tabIds.filter((id) => persisted.has(id));
  const order = mru.filter((id) => persisted.has(id));
  const active = activeTabId !== null && persisted.has(activeTabId) ? activeTabId : null;
  if (ids.length < 2 || arraysEqual(order, defaultTabMru(ids, active))) return null;
  return order.map((id) => persisted.get(id)!);
}

/** 单组时的 mruPaths 字段(多组时各组自带,见 collectEditorGroupsSnapshot)。 */
export function collectEditorMruSnapshot(
  tabs: readonly EditorTab[],
  activeTabId: string | null,
  groups: readonly EditorGroup[],
  tabMru: EditorTabMru,
): { mruPaths: string[] } | null {
  if (groups.length > 1) return null;
  const mru = tabMru.get(groups[0]?.id ?? '');
  const ids = new Array<string>(tabs.length);
  for (let i = 0; i < tabs.length; i++) ids[i] = tabs[i]!.id;
  const mruPaths = collectMruPaths(persistedTabPaths(tabs), ids, activeTabId, mru);
  return mruPaths === null ? null : { mruPaths };
}

type EditorGroupSnapshot = {
  id: string;
  openFilePaths: string[];
  activePath: string | null;
  mruPaths?: string[];
  previewPath?: string;
  stickyPaths?: string[];
};

/** 组里固定的 tab 的持久化形态(只含会被持久化的 tab;一个都没有 → null 不写)。BDD: src/__tests__/editor-tab-management/ */
function collectStickyPaths(persisted: ReadonlyMap<string, string>, sticky: readonly string[] | undefined): string[] | null {
  const out: string[] = [];
  for (const id of sticky ?? []) {
    const p = persisted.get(id);
    if (p !== undefined) out.push(p);
  }
  return out.length === 0 ? null : out;
}

/** 单组时的 stickyPaths 字段(多组时各组自带)。 */
export function collectEditorStickySnapshot(
  tabs: readonly EditorTab[],
  groups: readonly EditorGroup[],
  stickyTabs: EditorStickyTabs,
): { stickyPaths: string[] } | null {
  if (groups.length > 1) return null;
  const stickyPaths = collectStickyPaths(persistedTabPaths(tabs), stickyTabs.get(groups[0]?.id ?? ''));
  return stickyPaths === null ? null : { stickyPaths };
}

/** 单组时的 previewPath 字段(多组时各组自带;插件打开的 tab 不持久化,同 openFilePaths)。BDD: src/__tests__/editor-preview-tab/ */
export function collectEditorPreviewSnapshot(
  tabs: readonly EditorTab[],
  groups: readonly EditorGroup[],
  previewTabs: EditorPreviewTabs,
): { previewPath: string } | null {
  if (groups.length > 1) return null;
  const id = previewTabs.get(groups[0]?.id ?? '');
  const p = id === undefined ? undefined : persistedTabPaths(tabs).get(id);
  return p === undefined ? null : { previewPath: p };
}

/**
 * 多个编辑器组时的按组快照(单组 → null,写出形态与旧版一致)。与 openFilePaths 同口径跳过插件打开的 tab;
 * 组的 activePath 只取会被持久化的 tab。BDD: src/__tests__/editor-groups/
 */
export function collectEditorGroupsSnapshot(
  tabs: readonly EditorTab[],
  groups: readonly EditorGroup[],
  activeGroupId: string,
  tabMru: EditorTabMru = new Map(),
  previewTabs: EditorPreviewTabs = new Map(),
  stickyTabs: EditorStickyTabs = new Map(),
  groupMru: readonly string[] = [],
): { groups: EditorGroupSnapshot[]; activeGroup: string; groupMru?: string[] } | null {
  if (groups.length <= 1) return null;
  const persisted = persistedTabPaths(tabs);
  const out = groups.map((g): EditorGroupSnapshot => {
    const openFilePaths: string[] = [];
    for (const id of g.tabIds) {
      const p = persisted.get(id);
      if (p !== undefined) openFilePaths.push(p);
    }
    const activePath = g.activeTabId === null ? null : (persisted.get(g.activeTabId) ?? null);
    const mruPaths = collectMruPaths(persisted, g.tabIds, g.activeTabId, tabMru.get(g.id));
    const previewId = previewTabs.get(g.id);
    const previewPath = previewId === undefined ? undefined : persisted.get(previewId);
    const stickyPaths = collectStickyPaths(persisted, stickyTabs.get(g.id));
    return {
      id: g.id,
      openFilePaths,
      activePath,
      ...(mruPaths === null ? null : { mruPaths }),
      ...(previewPath === undefined ? null : { previewPath }),
      ...(stickyPaths === null ? null : { stickyPaths }),
    };
  });
  // 组 MRU:与默认顺序(活动组 + 其余按组顺序,恢复旧数据时同样按它)相同 → 不写,形态不变
  const mru = groupMru.filter((id) => groups.some((g) => g.id === id));
  const fallback = [activeGroupId, ...groups.map((g) => g.id).filter((id) => id !== activeGroupId)];
  const sameAsDefault = mru.length === 0 || arraysEqual(mru, fallback.slice(0, mru.length));
  return { groups: out, activeGroup: activeGroupId, ...(sameAsDefault ? null : { groupMru: mru }) };
}

const viewInt = (n: number, min: number): number =>
  Math.min(EDITOR_VIEW_NUMBER_MAX, Math.max(min, Math.round(n)));
const viewScroll = (n: number): number => Math.min(EDITOR_VIEW_NUMBER_MAX, Math.max(0, n));

/**
 * 把视图状态收进磁盘契约的范围(运行时写入守 schema 上限,否则 explorer:write 拒整份快照,E276 同族)。
 * 非有限值的部分整体丢弃。
 */
function toViewStateEntry(path: string, v: PersistedEditorViewState, group?: string): EditorViewStateEntry | null {
  const out: { -readonly [K in keyof EditorViewStateEntry]: EditorViewStateEntry[K] } = { path };
  const sel = v.selection;
  if (sel && Number.isFinite(sel.anchor) && Number.isFinite(sel.head)) {
    out.selection = { anchor: viewInt(sel.anchor, 0), head: viewInt(sel.head, 0) };
    if (v.topLine !== undefined && Number.isFinite(v.topLine)) out.topLine = viewInt(v.topLine, 1);
    if (out.topLine !== undefined && v.topOffset !== undefined && Number.isFinite(v.topOffset) && v.topOffset > 0) {
      out.topOffset = viewScroll(v.topOffset);
    }
    const folds = (v.folds ?? [])
      .filter((f) => Number.isFinite(f.from) && Number.isFinite(f.to))
      .slice(0, EDITOR_VIEW_FOLDS_MAX)
      .map((f) => ({ from: viewInt(f.from, 0), to: viewInt(f.to, 0) }));
    if (folds.length > 0) out.folds = folds;
  }
  if (v.scrollTop !== undefined && Number.isFinite(v.scrollTop)) out.scrollTop = viewScroll(v.scrollTop);
  const img = v.image;
  if (
    img &&
    Number.isFinite(img.scrollLeft) &&
    Number.isFinite(img.scrollTop) &&
    (img.scale === 'fit' || (Number.isFinite(img.scale) && img.scale >= IMAGE_MIN_SCALE && img.scale <= IMAGE_MAX_SCALE))
  ) {
    out.image = { scale: img.scale, scrollLeft: viewScroll(img.scrollLeft), scrollTop: viewScroll(img.scrollTop) };
  }
  if (Object.keys(out).length === 1) return null;
  return group === undefined ? out : { ...out, group };
}

/**
 * 打开中的 file tab 的视图状态(与 openFilePaths 同口径:跳过插件打开的 tab),至多 EDITOR_VIEW_STATES_MAX 条。
 * 按「编辑器组 + 文件」各一条(VSCode EditorMemento;BDD: src/__tests__/editor-view-state-groups/):每个组取该组自己的
 * 视图(liveView(tabId, groupId)),按组顺序、组内 tab 顺序。只有一个组时不写 group(旧形态;该组 id 不随快照持久化)。
 */
export function collectEditorViewStates(
  tabs: readonly EditorTab[],
  groups: readonly EditorGroup[],
  liveView: (tabId: string, groupId: string) => EditorView | undefined,
): EditorViewStateEntry[] {
  const out: EditorViewStateEntry[] = [];
  const byId = new Map<string, EditorTab>();
  for (const tab of tabs) byId.set(tab.id, tab);
  const multi = groups.length > 1;
  for (const g of groups) {
    for (const id of g.tabIds) {
      if (out.length >= EDITOR_VIEW_STATES_MAX) return out;
      const tab = byId.get(id);
      if (!tab || tab.pluginOpenedPath !== undefined || isUntitledPath(tab.filePath)) continue;
      const state = persistedEditorViewStateOf(id, liveView(id, g.id), g.id);
      const entry = state ? toViewStateEntry(tab.filePath, state, multi ? g.id : undefined) : null;
      if (entry) out.push(entry);
    }
  }
  return out;
}

/**
 * 用户选定了编码的打开中 file tab(encodingPinned;与 openFilePaths 同口径跳过插件打开的 / 无标题的),每个文件一条,
 * 至多 EDITOR_VIEW_STATES_MAX 条(VSCode FileEditorInput 序列化 encoding,恢复时作 preferredEncoding)。自动识别的不写。
 * BDD: src/__tests__/editor-text-encoding/(encoding-restart.spec.ts)
 */
export function collectEditorEncodings(tabs: readonly EditorTab[]): EditorEncodingEntry[] {
  const out: EditorEncodingEntry[] = [];
  for (const tab of tabs) {
    if (out.length >= EDITOR_VIEW_STATES_MAX) break;
    if (tab.encodingPinned !== true || tab.pluginOpenedPath !== undefined || isUntitledPath(tab.filePath)) continue;
    out.push({ path: tab.filePath, encoding: tab.encoding ?? 'utf8' });
  }
  return out;
}

export function copyPersistPaths(paths: readonly string[]): string[] {
  if (paths.length === 0) return EMPTY_PERSIST_PATHS;
  const out = new Array<string>(paths.length);
  for (let i = 0; i < paths.length; i++) {
    out[i] = paths[i]!;
  }
  return out;
}

export function copyPersistPathSet(paths: ReadonlySet<string>): string[] {
  if (paths.size === 0) return EMPTY_PERSIST_PATHS;
  const out = new Array<string>(paths.size);
  let index = 0;
  for (const path of paths) {
    out[index++] = path;
  }
  return out;
}

export function snapshotFromStores(
  /** 上一份快照:只取 nextWindowSeq 作基准,**不**回写其它窗口的段(见下方说明). */
  prevSnap?: ExplorerSnapshot,
  windowSeq: number = PRIMARY_WINDOW_SEQ,
): ExplorerSnapshot {
  // 边界(E137,E8 同族):windowSeq 须非负安全整数。query 解析处(initial-workspace E8)已守卫,
  // 但本函数是导出 API、且 `windowSeq + 1`(下方 nextWindowSeq)对 unsafe integer 会因 IEEE-754
  // 精度 no-op/碰撞,污染 nextWindowSeq 与窗口段索引(新窗复用 seq / 段匹配错乱)。在使用点防御性
  // 兜底:非法 → 回退主窗位(fail-closed)。对正常(始终安全)调用为 no-op。
  const seq =
    Number.isSafeInteger(windowSeq) && windowSeq >= 0
      ? windowSeq
      : PRIMARY_WINDOW_SEQ;
  const w = useWorkspaceStore.getState();
  const e = useExplorerStore.getState();
  const p = usePinnedStore.getState();
  const ui = useLayoutUiStore.getState();
  const ed = useEditorStore.getState();
  const { openFilePaths, activePath } = collectEditorSnapshot(
    ed.tabs,
    ed.activeTabId,
  );
  const viewStates = collectEditorViewStates(ed.tabs, editorGroupsOf(ed), liveEditorViewOf);
  const encodings = collectEditorEncodings(ed.tabs);
  const groupsSnap = collectEditorGroupsSnapshot(
    ed.tabs,
    ed.groups,
    ed.activeGroupId,
    ed.tabMru,
    ed.previewTabs,
    ed.stickyTabs,
    ed.groupMru,
  );
  const mruSnap = collectEditorMruSnapshot(ed.tabs, ed.activeTabId, ed.groups, ed.tabMru);
  const previewSnap = collectEditorPreviewSnapshot(ed.tabs, ed.groups, ed.previewTabs);
  const stickySnap = collectEditorStickySnapshot(ed.tabs, ed.groups, ed.stickyTabs);
  const root = normalizeWorkspaceRoot(w.root);
  const recentRoots = collectNormalizedWorkspaceRoots(w.recentRoots);
  const search = searchInputSnapshot();
  if (heldEditorSession !== null && (root === null || !pathEquals(root, heldEditorSession.root))) heldEditorSession = null;
  const held = heldEditorSession?.editor;

  const myEntry: ExplorerWindowEntry = {
    windowSeq: seq,
    workspace: { root },
    explorer: {
      // activePath 已不在 runtime store(打磨 R18:无生产 setter/reader)。磁盘
      // schema 维持兼容,继续写保留位 null;旧数据里的值在 hydrate 时被忽略。
      activePath: null,
      expandedPaths: copyPersistPathSet(e.expandedPaths),
      // 排序已是用户设置 explorer.sortOrder(不在窗口段);磁盘 schema 维持兼容(旧版本读盘要求有该字段),写保留位默认值。
      sort: { by: 'name', reverse: false },
    },
    layoutUi: { sidebarOpen: ui.sidebarOpen, sidebarWidth: ui.sidebarWidth },
    editor: held ?? editorWithRestoringOrHeld(
        {
          openFilePaths,
          activePath,
          // 只在非默认时写(旧形态不变)
          ...(ed.mode === 'source' ? null : { mode: ed.mode }),
          ...(viewStates.length === 0 ? null : { viewStates }),
          ...(encodings.length === 0 ? null : { encodings }),
          ...(mruSnap ?? null),
          ...(previewSnap ?? null),
          ...(stickySnap ?? null),
          ...(groupsSnap ?? null),
        },
        ed,
        root,
      ),
    ...(search === null ? null : { search }),
  };

  // 只写自己这一段。**不**把 prevSnap 里其它窗口的段一并写回 —— prevSnap
  // (=lastSnap)是本窗启动时读盘的快照、之后从不刷新,携带的其它窗口段是陈旧的。
  // main 的 explorer:write handler 在 file-mutex 内每次重读磁盘 current,
  // mergeWritableIntoFull 对 writable 没有的 windowSeq 保留磁盘上的最新段
  // (else merged.push(cur))。若这里携带陈旧 otherWindows,反而会把别的窗口
  // 已写盘的最新 root/tabs/expanded 回退成本窗启动时的旧值(跨窗状态丢失)。
  const nextWindowSeq = Math.max(
    prevSnap?.nextWindowSeq ?? seq + 1,
    seq + 1,
  );

  return {
    version: VERSION,
    workspace: { recentRoots },
    pinned: { paths: copyPersistPaths(p.paths) },
    nextWindowSeq,
    windows: [myEntry],
  };
}

export function hydrateStores(
  snap: ExplorerSnapshot,
  windowSeq: number = PRIMARY_WINDOW_SEQ,
): void {
  const entry = findWindowEntryBySeq(snap.windows, windowSeq);
  // 全局共享段
  useWorkspaceStore.setState({
    root: normalizeWorkspaceRoot(entry?.workspace.root ?? null),
    recentRoots: collectNormalizedWorkspaceRoots(snap.workspace.recentRoots),
  });
  usePinnedStore.setState({
    paths: copyPersistPaths(snap.pinned.paths),
  });
  // 窗口段(无 entry 时复位默认)
  if (entry) {
    hydrateWindowSegment(entry);
  } else {
    useExplorerStore.setState({ expandedPaths: new Set() });
    useLayoutUiStore.setState({
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
    });
  }
}

/**
 * 窗口段里与工作区相关的同步部分回填 store(启动恢复 / 同一窗口切到有快照的文件夹):Markdown 模式、搜索输入、展开 / 排序、侧栏。
 * 编辑器 tab 另由 restoreEditorTabs 异步恢复。
 * switchedFrom(同一窗口切到有快照的文件夹;缺省 = 启动恢复):快照省略的模式 / 搜索输入是默认值(写出端只写非默认),回到
 * 默认 —— 否则上一个文件夹的搜索词、历史与模式被带进来并写进这个文件夹的快照。从「无文件夹」打开(null)不动查询与选项:
 * 保留用户在无文件夹时输入的查询并在新根重搜(workspace-search 5);历史是工作区作用域,仍按快照恢复(省略 = 清空)。
 */
function hydrateWindowSegment(entry: ExplorerWindowEntry, switchedFrom?: string | null): void {
  // entry.explorer.activePath 故意不再回写 store(打磨 R18:store 已无该字段)。
  // Markdown 模式在 tab 恢复(挂载编辑器)前回填,恢复出的 tab 直接按该模式挂载。
  const missingAsDefault = switchedFrom !== undefined;
  const mode = entry.editor?.mode ?? (missingAsDefault ? 'source' : undefined);
  if (mode !== undefined) useEditorStore.setState({ mode });
  if (switchedFrom !== null) restoreSearchInput(entry.search ?? (missingAsDefault ? { pattern: '' } : undefined));
  else restoreSearchHistory(entry.search?.history);
  // entry.explorer.sort 不再回填(排序是用户设置 explorer.sortOrder)
  // 整体恢复(资源管理器据此重新核对恢复来的展开项,见 explorer-tree「恢复的展开状态」)
  useExplorerStore.getState().restoreExpandedPaths(entry.explorer.expandedPaths);
  if (entry.layoutUi) {
    useLayoutUiStore.setState({
      sidebarOpen: entry.layoutUi.sidebarOpen,
      sidebarWidth: clampWidth(
        entry.layoutUi.sidebarWidth,
        SIDEBAR_MIN_WIDTH,
        SIDEBAR_MAX_WIDTH,
      ),
    });
  } else {
    useLayoutUiStore.setState({
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
    });
  }
}

/**
 * Editor session 异步 hydrate:并发 readFile,只为 ok 结果 openTab,顺序保留。
 * 不抛 — 单文件失败(被删 / 移动)静默跳过。
 */
/** 读盘在途的各轮编辑器 tab 恢复,见 restoreEditorTabs。 */
const editorRestoreRounds = new Set<{ readonly root: string | null; superseded: boolean }>();

export async function hydrateEditorTabs(
  snap: ExplorerSnapshot,
  fs: EditorSessionFsApi,
  windowSeq: number = PRIMARY_WINDOW_SEQ,
  onEncodingFailed?: RestoreEncodingFailedHandler,
): Promise<void> {
  const entry = findWindowEntryBySeq(snap.windows, windowSeq);
  if (entry) await restoreEditorTabs(entry, fs, onEncodingFailed, true);
}

/**
 * 生产根判定(main-app 接 `fs.stat` / `fs.listDir`):根自身 stat 失败(任何原因 —— 不存在,或网络盘 / FUSE 失联的
 * EHOSTDOWN / ETIMEDOUT / ENXIO / ENOTCONN / ESTALE / EIO 等)算不可用(同 VSCode 根 stat 失败不恢复窗口);stat 成功后
 * listDir 报不是目录 / 无权限(ENOTDIR / EACCES / EPERM)也算不可用;根在、只是列不全或列的过程出错(直接子项过多
 * FS_DIR_TOO_LARGE、FS_IO 等)照常恢复 tab。
 */
export async function rootAvailableFromFs(
  fs: {
    readonly stat: (p: string) => Promise<IpcResult<unknown>>;
    readonly listDir: (p: string) => Promise<IpcResult<unknown>>;
  },
  root: string,
): Promise<boolean> {
  if (!(await fs.stat(root)).ok) return false;
  const r = await fs.listDir(root);
  return (
    r.ok ||
    (r.code !== ERROR_CODES.FS_NOT_FOUND && r.code !== ERROR_CODES.FS_NOT_DIRECTORY && r.code !== ERROR_CODES.FS_DENIED)
  );
}

/** 根判定(见 EditorSessionFsApi.rootAvailable);判定本身失败 → 不可用(宁可保留会话)。 */
async function isRootAvailable(fs: EditorSessionFsApi, root: string): Promise<boolean> {
  try {
    return fs.rootAvailable === undefined || (await fs.rootAvailable(root));
  } catch {
    return false;
  }
}

/** 恢复时编码读不出(见 RestoreEncodingFailedHandler)。 */
function isEncodingFailure(code: string): boolean {
  return code === ERROR_CODES.FS_DECODE_FAILED || code === ERROR_CODES.FS_UNKNOWN_ENCODING;
}

async function restoreEditorTabs(
  entry: ExplorerWindowEntry,
  fs: EditorSessionFsApi,
  onEncodingFailed?: RestoreEncodingFailedHandler,
  /** 与读盘并发判定根是否可用(见 heldEditorSession)。 */
  checkRoot = false,
): Promise<void> {
  if (!entry.editor || entry.editor.openFilePaths.length === 0) return;
  // 本轮 restore 期望的 workspace root(= hydrateStores 刚据此 snapshot 段设的 root)。
  // readFile 是异步的,期间用户可能切到别的 workspace(setRoot 会关掉 root 外 tab,但此刻
  // 旧 tab 还没 restore 出来)。若读完后当前 root 已不是期望 root,把旧项目 tab 插进新
  // workspace 是陈旧状态(还会写出 root=新 / openFilePaths=旧 的混合持久化)→ 整轮丢弃。
  // (复审 loop R13;与 R10 终端 hydrate 竞态同类的迟到-restore-vs-切换 race。)
  const expectedRoot = normalizeWorkspaceRoot(entry.workspace.root);
  // 读盘期间**同一个根**又有更新的一轮恢复开始读盘(切走又切回 / 连续切换:根相同,下方的根比对认不出)→ 本轮作废,由那一轮恢复。
  // 否则同一会话被恢复两轮,期间用户关掉的 tab 被迟到的那一轮重新打开。只认「同根、真的开始了的一轮」:切换请求失败 / 没有快照时
  // 没有新的一轮,别的文件夹的一轮也不算,本轮照常落地(否则会话没人恢复,空会话随后写盘)。
  const round = { root: expectedRoot, superseded: false };
  for (const r of editorRestoreRounds) {
    if (r.root === null ? expectedRoot === null : expectedRoot !== null && pathEquals(r.root, expectedRoot)) r.superseded = true;
  }
  editorRestoreRounds.add(round);
  // 边界(E216):截断到 MAX_RESTORED_TABS —— 超量 openFilePaths(畸形/旧快照,schema 允许至多 100k)
  // 不一次性恢复;canonical snapshot 下次持久化按恢复集写回,逐步收敛掉超量路径。
  const allPaths = entry.editor.openFilePaths;
  const pathCount = Math.min(allPaths.length, MAX_RESTORED_TABS);
  const paths = new Array<string>(pathCount);
  for (let i = 0; i < pathCount; i++) {
    paths[i] = allPaths[i]!;
  }
  // 数据安全(复查 P2):必须 allSettled,不能 Promise.all —— readFile 的 promise 若
  // reject(桥/进程/通道异常,非 handler 的 {ok:false}),Promise.all 会整轮抛 → 违反
  // 本函数「不抛、单文件失败静默跳过」契约 → initExplorerPersistence catch 后 0 tab,
  // 下次变化把 editor.openFilePaths 写成空数组 → 丢掉本可恢复的整个编辑会话。allSettled
  // 把 reject 当作该文件失败逐项跳过,保留其它成功恢复的 tab。
  // r4 复审 #1:Splash 在 root 恢复后即放行(rootRestored),下方读盘期间用户可能已打开/切换 tab。
  // 记录用户意图基线:用户 openTab/switchTab 递增 editorFocusPulse(恢复自身用 requestFocus:false 不递增),
  // 关 tab 改 activeTabId。读完后据此判断是否保留用户当前活动 tab。
  const before = useEditorStore.getState();
  const baselinePulse = before.editorFocusPulse;
  const baselineActive = before.activeTabId;
  // 上次会话里用户选定的编码:按它读(否则 GBK 等文件自动识别读不出),恢复出的 tab 仍记为用户选定。
  const encodings = new Map<string, TextEncodingId>();
  for (const e of entry.editor.encodings ?? []) encodings.set(e.path, e.encoding);
  const rootAvailable = checkRoot && expectedRoot !== null ? isRootAvailable(fs, expectedRoot) : null;
  // 读盘期间写出的会话(关窗 / 退出的立即落盘、防抖写)保留还没恢复出来的 tab(同瞬时读不出的 tab);读完按结果重设
  heldEditorTabs = {
    root: expectedRoot,
    editor: entry.editor,
    paths: new Set(paths),
    untouched: editorBaselineOf(useEditorStore.getState()),
  };
  // 边界(E216):固定 worker 池并发读,峰值并发钳到 RESTORE_READ_CONCURRENCY(不一次性 fan-out 全部 readFile)。
  const settled = await allSettledWithConcurrency(paths, RESTORE_READ_CONCURRENCY, (path) => {
    const encoding = encodings.get(path);
    return encoding === undefined ? fs.readFile(path) : fs.readFile(path, { encoding });
  });
  const available = rootAvailable === null || expectedRoot === null || (await rootAvailable);
  editorRestoreRounds.delete(round);
  // 跨平台(复查 P2,pathEquals 相等族):root 守卫须用平台感知相等,不能字节级 `!==`。
  // expectedRoot / currentRoot 均经 normalizeWorkspaceRoot,可能为 null。Windows 文件系统
  // 大小写不敏感,恢复在途若同一文件夹以不同大小写被(重新)设为 root,字节比较会误判
  // 「已切到别 workspace」→ 整轮跳过恢复 → 后续把 openFilePaths 写空。POSIX 仍大小写敏感。
  const currentRoot = useWorkspaceStore.getState().root;
  const rootChanged =
    expectedRoot === null
      ? currentRoot !== null
      : currentRoot === null || !pathEquals(currentRoot, expectedRoot);
  if (!available && expectedRoot !== null) {
    // 只有仍作数的一轮才记(根已换走 / 已被同根的新一轮取代的迟到一轮不记:否则顶掉当前文件夹保留的会话,或把用户之后的增删 tab 压住)
    if (rootChanged || round.superseded) return;
    // 根不可用:读出的都不恢复(读得到的只会是根外文件),整份会话保留到根回来(root 已换走时下次取快照即释放)
    heldEditorSession = { root: expectedRoot, editor: entry.editor };
    return;
  }
  if (rootChanged || round.superseded) return;
  const store = useEditorStore.getState();
  // 用户在读盘期间已打开/切换 tab 且当前有活动 tab → 恢复 tab 仍按顺序补入(不丢会话),
  // 但不激活、不 switchTab(desired),保留用户的活动 tab。用户未操作时行为与原先一致。
  const keepUserActive =
    store.activeTabId !== null &&
    (store.editorFocusPulse !== baselinePulse || store.activeTabId !== baselineActive);
  // 会话恢复不是用户意图:requestFocus:false 不递增 editorFocusPulse —— 布局已先恢复时,DockShell
  // 不据此 setActive(editor) 抢走 fromJSON 恢复出的活动面板(只确保 editor 面板存在)。
  const restoreOpts = keepUserActive
    ? ({ requestFocus: false, activate: false } as const)
    : ({ requestFocus: false } as const);
  // 视图状态按路径索引(tab id = 打开时的路径),同一路径按组各一条;读盘成功、紧接 openTab 之前回填 —— 先回填未打开的
  // tab 会被「tab 增删后只保留打开中 tab 的视图状态」清掉,读盘失败的 tab 也就不留状态。条目带组 → 回填到该组(组 id 随
  // groups 持久化,下方 restoreGroups 原样恢复);不带组(旧数据 / 单组)或快照不是多组 → 各组的回退值。
  // BDD: src/__tests__/editor-view-state-groups/
  const multiGroup = (entry.editor.groups?.length ?? 0) > 1;
  type SavedViewState = NonNullable<typeof entry.editor.viewStates>[number];
  const viewStates = new Map<string, SavedViewState[]>();
  for (const v of entry.editor.viewStates ?? []) {
    const list = viewStates.get(v.path);
    if (list) list.push(v);
    else viewStates.set(v.path, [v]);
  }
  const transient = new Set<string>();
  // 带组的条目留到 restoreGroups 之前才回填:该组的面板可能已先挂载(ensureGroup 建出空组),此刻回填会在 openTab 时被
  // 「该组没开这个 tab」清掉(真实启动即如此,该组光标回到第 1 行)。
  const groupSeeds: SavedViewState[] = [];
  // 恢复用的 openTab 不带组 → 开进此刻的活动组(下方循环同步执行,期间不变)
  const landingGroup = useEditorStore.getState().activeGroupId;
  heldEditorTabs = null;
  for (let i = 0; i < paths.length; i++) {
    const s = settled[i];
    if (!s || s.status !== 'fulfilled') {
      transient.add(paths[i]!); // reject → 当失败跳过(不抛);不是「找不到」→ 留在持久化里(见 heldEditorTabs)
      continue;
    }
    const r = s.value;
    if (!r) continue;
    const path = paths[i]!;
    if (!r.ok && !isDefiniteRestoreFailure(r.code)) transient.add(path);
    if (!r.ok) {
      // 编码读不出:不静默改用别的编码打开(可能是错码),提示并让用户重新选(读盘期间用户已自己打开的不提示)
      if (typeof r.code === 'string' && isEncodingFailure(r.code) && !hasEditorTabWithId(useEditorStore.getState().tabs, path)) {
        onEncodingFailed?.(path, { code: r.code, message: r.message });
      }
      continue;
    }
    // 读盘期间用户已自己打开同一文件 → 保留其本会话状态
    if (!hasEditorTabWithId(useEditorStore.getState().tabs, path)) {
      for (const view of viewStates.get(path) ?? []) {
        if (multiGroup && view.group !== undefined) groupSeeds.push(view);
        else seedPersistedEditorViewState(path, view);
      }
    }
    const created = createTab(path, r.data, r.realPath, r.encoding);
    store.openTab(encodings.has(path) ? withEncoding(created, readEncodingOf(r), true) : created, restoreOpts);
  }
  if (transient.size > 0) heldEditorTabs = { root: expectedRoot, editor: entry.editor, paths: transient };
  // 多个编辑器组:按组分配刚恢复的文档(tab id = 打开时的路径;读盘失败的跳过,变空的组丢弃)。
  // 用户在读盘期间已打开 / 切换 → 那些文档留在活动组,不抢回活动组(同上方 keepUserActive)。
  const groups = entry.editor.groups;
  if (groups !== undefined && groups.length > 1) {
    const cur = useEditorStore.getState();
    const activeGroup = keepUserActive ? cur.activeGroupId : (entry.editor.activeGroup ?? groups[0]!.id);
    const layout: EditorGroupLayout[] = groups.map((g) => ({
      id: g.id,
      tabIds: g.openFilePaths,
      activeTabId: keepUserActive && g.id === activeGroup ? cur.activeTabId : g.activePath,
      ...(g.mruPaths === undefined ? null : { mru: g.mruPaths }),
      ...(g.previewPath === undefined ? null : { preview: g.previewPath }),
      ...(g.stickyPaths === undefined ? null : { sticky: g.stickyPaths }),
    }));
    for (const view of groupSeeds) seedPersistedEditorViewState(view.path, view, view.group);
    // 快照不写 groupMru = 默认顺序(保存时的活动组 + 其余按组顺序,见 collectEditorGroupsSnapshot):显式按它恢复,
    // 不沿用恢复前为先挂载的面板占位的顺序(否则组 MRU / 活动组被丢弃时的落点取决于面板挂载顺序,再写快照即固化)。
    const savedActive = entry.editor.activeGroup ?? groups[0]!.id;
    const groupMru = entry.editor.groupMru ?? [savedActive, ...groups.map((g) => g.id).filter((id) => id !== savedActive)];
    cur.restoreGroups(layout, activeGroup, groupMru);
    useEditorStore.getState().restoreGroupMru(groupMru);
    return;
  }
  // 重读最新 store(openTab 改了状态)
  const next = useEditorStore.getState();
  // 活动文件读盘失败(重启间被删除)→ MRU 中下一个(与多组 restoreGroups 同一函数)
  const restored = paths.filter((p) => hasEditorTabWithId(next.tabs, p));
  const desired = restoredActiveTabId(restored, entry.editor.activePath, entry.editor.mruPaths);
  if (!keepUserActive && desired !== null) {
    next.switchTab(desired, restoreOpts);
  }
  // tab 顺序按会话记录:openTab 遇已打开的(切走文件夹时保留的未保存 tab)不挪位置,否则它们会排到最前
  // (多组走 restoreGroups 的 tabIds,同样按记录)。先于 MRU 恢复,默认 MRU 随之按记录顺序。
  // 目标 = 恢复的文档开进的组(landingGroup):它不一定是第一个组(面板先挂载建出的空组已获焦时),也不是「第一个含会话内文档的
  // 组」(读盘期间用户在别的组自己打开了会话里的文件 → 那个组不动)。
  const target = editorGroupIdsOf(next).includes(landingGroup) ? landingGroup : editorGroupIdsOf(next)[0]!;
  useEditorStore.getState().restoreTabOrder(target, paths);
  // 组内 tab MRU:按会话记录(旧数据无该字段 → 默认顺序);活动 tab 仍居首。BDD: src/__tests__/editor-close-mru/
  const after = useEditorStore.getState();
  after.restoreTabMru(target, entry.editor.mruPaths);
  // 预览 tab(旧数据无该字段 → 全部常驻;读盘期间用户已有预览 tab → 不覆盖)。BDD: src/__tests__/editor-preview-tab/
  after.restorePreviewTab(target, entry.editor.previewPath);
  // 固定的 tab(旧数据无该字段 → 无)。BDD: src/__tests__/editor-tab-management/
  after.restoreStickyTabs(target, entry.editor.stickyPaths);
}

export function hasEditorTabWithId(
  tabs: readonly { readonly id: string }[],
  id: string,
): boolean {
  for (const tab of tabs) {
    if (tab.id === id) return true;
  }
  return false;
}

// 防御性 schema 校验(主进程已校验,这里给 init 流程兜底,失败就不 hydrate)。
// 可维护性 M15:复用 main/renderer **共享**的 zod schema(electron/shared/
// explorer-persistence-schema),不再手写谓词。接受 v2 或 v3(与旧谓词 version===2||3
// 一致);校验比旧手写版更严(元素类型 / int / strict),合法数据(主进程写的)行为不变,
// 仅更早拒损坏数据。类型守卫返回 `v is ExplorerSnapshot`(磁盘契约即此 renderer 形态)。
function isExplorerSnapshot(v: unknown): v is ExplorerSnapshot {
  return (
    ExplorerSchema.safeParse(v).success || ExplorerSchemaV3.safeParse(v).success
  );
}

// ──────────────────────────────────────────────
// initExplorerPersistence
// ──────────────────────────────────────────────

// 当前窗口的"立即落盘"句柄(绕过 debounce),由 initExplorerPersistence 注册。
// 每个 renderer 是独立 JS context,各窗只持有/flush 自己的段。
let activeFlush: (() => Promise<void>) | null = null;

// 会话写盘失败(!ok / reject)不再只 console.warn:用户不知道打开的文件 / 组没存上,重启后标签丢失。
// 与 dock 布局写盘失败同一限流提示(5s 内一次,写成功后重置)。
const sessionSaveFailure = createSaveFailureNotifier('errors.explorer.session_save_failed');

/**
 * 立即把 explorer / editor 段落盘,绕过 300ms debounce。供关窗 / 退出的
 * flush-request 调用 —— 否则关窗前 debounce 窗口内的 workspace 切换、tab
 * 打开/关闭、树展开会随未触发的 timer 一起丢失。未初始化时 no-op。
 */
export async function flushExplorerPersistence(): Promise<void> {
  await activeFlush?.();
}

export async function initExplorerPersistence(
  api: ExplorerPersistApi,
  extras?: InitExplorerPersistenceExtras,
): Promise<void> {
  const windowSeq = extras?.windowSeq ?? PRIMARY_WINDOW_SEQ;
  const initialWorkspace = extras?.initialWorkspace;
  const fresh = extras?.fresh === true;
  heldEditorSession = null;
  heldEditorTabs = null;
  setBeforeWorkspaceRootSwitch(null); // 按文件夹快照的切换钩子只在可信加载后接上(见步骤 3 末尾)

  // race(R38):捕获启动 root 选择代际。initExplorerPersistence 是 fire-and-forget,UI 在
  // `await api.read()` 完成前就以 root=null 渲染、可交互;冷启动磁盘/IPC 慢时用户可能经
  // EmptyWorkspace/drop/recent 选了新 workspace(setRoot,经 workspaceRootSelectionGuard begin)。
  // 此时迟到的 hydrate 会用旧 snapshot 覆盖用户选择(root/recent/pinned/layout/editor)+ 随后写订阅
  // 持久化错误 workspace。begin() 把本次启动恢复登记为「当前 root 选择」;若 read 期间有任何用户
  // root 选择(或同步 root 变更)发生,下方 isLatestRootSelection() 为 false → 跳过迟到 hydrate,
  // 但仍注册写订阅持久化用户的当前选择。与 R27/R28 共用同一守卫(全局 last-wins)。
  const isLatestRootSelection = workspaceRootSelectionGuard.begin();

  // 1. read + sync hydrate(失败不 crash)
  let hydratedSnap: ExplorerSnapshot | null = null;
  // 数据安全(复查 P1):区分「可信加载」与「读失败」。read ok(含首启无文件 null /
  // 合法 snapshot / 损坏都算成功读到磁盘当前态)→ 可信;!ok(EACCES/EIO 经 safeHandle)/
  // reject → 磁盘真实态未知、store 仍默认态,**不可信**。仅可信时才注册写订阅(见步骤 3)。
  let loadTrusted = false;
  // R38:读盘期间用户选过的 root(store 默认空,故即启动期选择,最近在前),hydrate 后补发 touch。
  let startupPicks: string[] = [];
  // 本窗段按新窗口建(fresh 覆盖 / 段缺失或无文件按 query 建):结果须主动落盘,见步骤 3 末尾。
  let hydratedAsNewWindow = false;
  try {
    const r = await api.read();
    if (r.ok) {
      loadTrusted = true;
      if (!isLatestRootSelection()) {
        // race(R38):read 期间用户已选新 workspace(EmptyWorkspace/drop/recent)→ 迟到的本次 hydrate
        // 是过期请求,跳过所有 hydrate-into-stores(及随后 editor tabs restore,因 hydratedSnap 保持
        // null),避免用旧 snapshot 覆盖用户选择;loadTrusted 仍为 true,下方照常注册写订阅持久化新选择。
        console.warn(
          '[explorer-persist] user selected workspace during hydrate — skip stale restore',
        );
        // 数据安全:窗口段跳过,但快照里与 root 选择无关的全局段(pinned / recentRoots)仍须 hydrate。
        // main 合并 pinned 以 writable 为准,若保留 store 默认值,随后的写会把磁盘上的 pinned 覆盖为空;
        // recentRoots 盘上已有时由 main 保留,本窗的启动期选择经下方 wireRecentRootsSync 补发 touch。
        startupPicks = [...useWorkspaceStore.getState().recentRoots];
        if (r.data && isExplorerSnapshot(r.data)) {
          hydrateGlobalSegmentsKeepingUserRoot(r.data);
        }
      } else if (r.data && isExplorerSnapshot(r.data)) {
        hydratedSnap = r.data;
        const myEntry = findWindowEntryBySeq(r.data.windows, windowSeq);
        if (fresh && initialWorkspace !== undefined) {
          // Issue #45:dock 模式 / CLI argv / 用户拖文件夹打开新窗口 ⇒ 强制覆盖该段
          startupPicks = rootAsPick(hydrateStoresForNewWindow(r.data, initialWorkspace));
          hydratedAsNewWindow = true;
        } else if (myEntry) {
          // 重启恢复(restore-loop / 老窗段已存在)⇒ 按段恢复(含 workspace.root、UI、editor)
          hydrateStores(r.data, windowSeq);
        } else if (initialWorkspace !== undefined) {
          // 段缺失但 query 有 workspace(首次启动 / corrupted snap)⇒ 用 query 作 root
          startupPicks = rootAsPick(hydrateStoresForNewWindow(r.data, initialWorkspace));
          hydratedAsNewWindow = true;
        } else {
          // 新窗(本来不该走到 — main-app.ts 不会缺 windowSeq + 缺 query)→ 默认
          hydrateStores(r.data, windowSeq);
        }
      } else if (initialWorkspace !== undefined) {
        // 读成功但无 explorer.json / 损坏 → 按新窗 default 处理(既有契约)
        startupPicks = rootAsPick(hydrateStoresForNewWindow(null, initialWorkspace));
        hydratedAsNewWindow = true;
      }
    } else {
      // read 失败:不 hydrate、不可信(下方跳过写订阅,避免用默认态覆盖磁盘真实数据)
      console.warn('[explorer-persist] read not ok', r.code, r.message);
    }
  } catch (err) {
    console.warn('[explorer-persist] read failed', err);
  }

  // 「最近打开」跨窗同步:hydrate 之后、编辑器 tab 读盘之前接线(期间用户可能已开始选 root / 别窗已广播)。
  // 读失败(不可信)时不接:与写订阅同理,不在磁盘态未知时发增量。
  if (loadTrusted) wireRecentRootsSync(api, startupPicks);

  // root 已定(恢复 / 新窗 / 读失败保持默认):先放行只依赖 root 的消费方(终端首轮过滤 / Splash 屏障),
  // 不让它们等下方编辑器 tab 并发读盘。
  // 按文件夹快照的切换钩子:放行之前接上(仅可信加载)。此前等下方编辑器 tab 读完才接 —— 读盘期间(Splash 已放行)切换文件夹
  // 既不存原文件夹的快照、也不恢复目标文件夹的,两边会话都丢。读盘期间 store 里的编辑器还是空的,存快照用盘上本窗段的。
  const restoringEntry =
    (!fresh && hydratedSnap && extras?.fs ? findWindowEntryBySeq(hydratedSnap.windows, windowSeq) : null) ?? undefined;
  const startupSwitches = loadTrusted ? wireWorkspaceSnapshots(api, windowSeq, extras, restoringEntry) : undefined;
  useWorkspaceStore.getState().markRootRestored();

  // 写订阅 / 立即落盘句柄在编辑器 tab 读盘之前注册:读盘期间(Splash 已放行)用户的改动要能随关窗 / 退出的 flush 落盘(VSCode
  // onWillShutdown 无条件 flush);还在读盘的上次会话 tab 经 heldEditorTabs 留在写出的会话里(见 restoreEditorTabs)。
  // 数据安全(复查 P1):仅在「可信加载」后才注册写订阅/flush。read 失败(!ok/reject)
  // 时磁盘真实态未知、store 仍默认/未恢复态:若注册写订阅,后续任意 root/tab/expanded 变化会把
  // 默认态 snapshot 写回 → main 端 explorer:write 重读 merge 后把真实 recentRoots/pinned/
  // window/editor 段覆盖为空/默认。不可信 → 不订阅、不 flush,留待下次重启重读恢复(磁盘不动)。
  if (!loadTrusted) {
    console.warn(
      '[explorer-persist] load not trusted (read failed) — skip write subscription to avoid clobbering on-disk data',
    );
    return;
  }

  // 3. 订阅 + debounce 写。所有窗口都订阅,各写各段(其它窗口的段由 main 的 explorer:write 在
  //    file-mutex 内按磁盘最新值保留,本窗不携带,见 snapshotFromStores)。
  let lastSnap: ExplorerSnapshot | null = hydratedSnap;
  // race(R87):单飞写链。debounce 自动写与关窗 flush(activeFlush)可并发提交不同时间点的
  // snapshot;此前各自 snapshotFromStores 后裸 await api.write 无序列化 —— 慢盘/IPC 下旧 snapshot
  // 的 write 可能后进 main 文件 mutex,main 只互斥不判新旧 → 旧窗口段覆盖新 → 刚开/关的 tab、
  // expandedPaths、workspace UI 态被回滚。改为:同一窗口一次只允许一个 api.write 在途(链串行);
  // snapshotFromStores 在链节执行时(而非入队时)读 → 总是写当下最新态;pendingWrite 合并冗余写。
  // flush 返回链尾 promise → 关窗仍能 await 到最终写完成。
  let writeChain: Promise<void> = Promise.resolve();
  let pendingWrite = false;
  let lastWrittenSnapshotPayload: string | null = null;
  // store 版本(每次变更 +1)与已落盘版本;相等 = 干净。用版本号而非布尔:写盘 await 期间的变更让版本前进,
  // 写成功只把**取快照时**的版本记为已落盘,期间的变更仍是脏的(布尔标记会被一并清掉 → 最后一次变更不落盘)。
  let storeVersion = 0;
  let savedStoreVersion = -1;
  // 编辑器视图状态(光标 / 滚动 / 图片缩放)不调度写(太频繁),但随每次写入一并取;已落盘的代际与当前不同 = 脏,
  // 关窗 / 退出的立即落盘会写。
  let savedViewStateGen = -1;
  const writeNow = (): Promise<void> => {
    if (savedStoreVersion === storeVersion && savedViewStateGen === editorViewStateGeneration() && !pendingWrite) {
      return writeChain;
    }
    pendingWrite = true;
    writeChain = writeChain.then(async () => {
      if (!pendingWrite) return; // 已被链上前一个写覆盖(合并),跳过冗余写
      pendingWrite = false;
      try {
        const version = storeVersion;
        const viewGen = editorViewStateGeneration();
        const snap = snapshotFromStores(lastSnap ?? undefined, windowSeq);
        const serializedSnap = JSON.stringify(snap);
        if (serializedSnap === lastWrittenSnapshotPayload) {
          savedStoreVersion = version;
          savedViewStateGen = viewGen;
          return;
        }
        const w = await api.write(snap);
        if (w.ok) {
          sessionSaveFailure.succeeded();
          lastSnap = snap;
          lastWrittenSnapshotPayload = serializedSnap;
          savedStoreVersion = version;
          savedViewStateGen = viewGen;
        } else {
          console.warn('[explorer-persist] write failed', w.code, w.message);
          sessionSaveFailure.failed();
        }
      } catch (err) {
        console.warn('[explorer-persist] write threw', err);
        sessionSaveFailure.failed();
      }
    });
    return writeChain;
  };
  const persist = debounce(() => {
    void writeNow();
  }, DEBOUNCE_MS);
  // 注册立即落盘句柄,供 flushExplorerPersistence()(关窗 / 退出)调用。
  activeFlush = writeNow;

  const markDirtyAndPersist = (): void => {
    storeVersion += 1;
    persist();
  };

  subscribeAll(
    [useWorkspaceStore, useExplorerStore, usePinnedStore, useLayoutUiStore],
    markDirtyAndPersist,
  );
  // 性能(r4 复审 #2):快照只含 editor 的 openFilePaths/activePath,不含正文。每次按键 updateContent 都替换
  // tabs,若订阅整个 editor store 会每键 clearTimeout+setTimeout 并在停顿后构建 snapshot+JSON.stringify。
  // openFilePaths/activePath 只随 tab 增删/改路径(open/close/removePaths/renamePath/closeTabsOutsideRoot,
  // 均 bump chromeVersion)与 activeTabId 变化而变 → 只在这两者变化时标脏。
  useEditorStore.subscribe((s, prev) => {
    if (
      s.activeTabId !== prev.activeTabId ||
      s.chromeVersion !== prev.chromeVersion ||
      s.mode !== prev.mode ||
      s.activeGroupId !== prev.activeGroupId ||
      s.groups !== prev.groups ||
      s.tabMru !== prev.tabMru ||
      s.previewTabs !== prev.previewTabs ||
      s.stickyTabs !== prev.stickyTabs ||
      s.groupMru !== prev.groupMru
    ) {
      markDirtyAndPersist();
    }
  });
  // 搜索输入:只在查询 / 开关 / 包含排除 / 详情展开 / 历史变化时标脏(结果流式更新不触发写)。
  useSearchStore.subscribe((s, prev) => {
    if (
      s.pattern !== prev.pattern ||
      s.isRegex !== prev.isRegex ||
      s.matchCase !== prev.matchCase ||
      s.wholeWord !== prev.wholeWord ||
      s.include !== prev.include ||
      s.exclude !== prev.exclude ||
      s.useExcludesAndIgnoreFiles !== prev.useExcludesAndIgnoreFiles ||
      s.detailsOpen !== prev.detailsOpen ||
      s.historyVersion !== prev.historyVersion
    ) {
      markDirtyAndPersist();
    }
  });
  // hydrate 不标脏、写订阅又在其后注册:新窗口建的段若等第一次 store 变更才写,首次写盘前刷新(fresh 已被
  // consumeStartupQuery 去掉;dev 同 URL / DevTools 刷新不经 flush)会按盘上旧段恢复旧 root。初始
  // savedStoreVersion=-1 即视为脏,这里只需安排一次防抖写。
  if (hydratedAsNewWindow) persist();

  // 2. async hydrate editor tabs(只在自己段存在且非 fresh 时 restore)
  if (hydratedSnap && extras?.fs && restoringEntry) {
    try {
      await hydrateEditorTabs(hydratedSnap, extras.fs, windowSeq, extras.onRestoreEncodingFailed);
    } catch (err) {
      console.warn('[explorer-persist] hydrate editor failed', err);
    }
  }
  startupSwitches?.endStartupRestore();

  // 启动恢复期间用户切了文件夹:等切到的文件夹的会话恢复完再返回(调用方随后做启动编辑器判断 —— 此前看到启动恢复作废后的
  // 0 个 tab 就开了欢迎页,随后切到的文件夹的 tab 恢复出来,两者并存)。放在写订阅之后:切换应答迟迟不到也不耽误持久化。
  await startupSwitches?.settled();
}

/**
 * 按文件夹的会话快照(VSCode workspace storage):同一窗口切换 root 前把当前文件夹的状态(此刻 root 外 tab 还没关)送 main
 * 存为快照,并取切到的文件夹的快照;回复到达时 root 仍是它、期间没有更新的切换 → 恢复展开 / 侧栏 / 搜索 / 模式与编辑器 tab
 *(读盘失败的跳过,同启动恢复)。没有快照 → 不动(原有行为),只清空搜索历史(工作区作用域,VSCode 首次打开为空;查询保留)。dock 布局不随同一窗口切换(终端等面板留在窗口里)。
 * BDD: src/__tests__/workspace-snapshot/
 */
function wireWorkspaceSnapshots(
  api: ExplorerPersistApi,
  windowSeq: number,
  extras: InitExplorerPersistenceExtras | undefined,
  startupEntry?: ExplorerWindowEntry,
): { endStartupRestore(): void; settled(): Promise<void> } {
  const switchWorkspace = api.switchWorkspace;
  if (!switchWorkspace) return { endStartupRestore: () => {}, settled: async () => {} };
  let switchGen = 0;
  // 最近一次切换(含恢复)的 Promise;settled 等到没有更晚的切换为止
  let latestSwitch: Promise<void> = Promise.resolve();
  // 启动恢复的编辑器 tab 还在读盘时本窗盘上的段(读完 → undefined,见返回值)
  let startupRestoring = startupEntry;
  // 切过去后快照还在恢复的文件夹(null = 没有在途的恢复)
  let pendingRestoreRoot: string | null = null;
  const restore = async (
    from: string | null,
    to: string,
    data: unknown,
    gen: number,
    findStates: ReadonlyMap<string, GroupFindState>,
  ): Promise<void> => {
    const parsed = WorkspaceSwitchReplySchema.safeParse(data);
    const root = useWorkspaceStore.getState().root;
    if (!parsed.success || gen !== switchGen || root === null || !pathEquals(root, to)) return;
    const { sameFolder, ...state } = parsed.data;
    // 同一文件夹换写法(大小写 / 软链,以 main 判定为准):setRoot 按字面当作换文件夹丢了各组查找部件状态 → 放回(先于下方恢复
    // 挂载视图)。范围 = 仍存在的组 + 下方 restoreGroups 按快照同 id 重建的组(setRoot 关掉旧写法干净 tab 时被删空);findStates
    // 只含切换前存在的组,切换前已关闭的组不复活(见 dropEditorViewStatesOfGroups)。
    const revived: string[] = [];
    if (sameFolder === true) {
      const { groups } = useEditorStore.getState();
      const saved = state.editor?.groups ?? [];
      const snapGroups = extras?.fs && saved.length > 1 ? saved : [];
      for (const [g, s] of findStates) {
        if (groups.some((x) => x.id === g)) groupFindStates.set(g, s);
        else if (snapGroups.some((x) => x.id === g)) {
          groupFindStates.set(g, s);
          revived.push(g);
        }
      }
    }
    // 同一文件夹换写法:setRoot 按字面判定范围,旧写法下的未保存 tab 被当作根外保留 → 改写为新写法(同改名:id / 路径换掉,
    // 未保存内容与撤销栈随 tab 走),下方恢复按 id 认出已打开、不再建第二个。
    if (sameFolder === true && from !== null) useEditorStore.getState().renamePath(from, root);
    const entry: ExplorerWindowEntry = { windowSeq, ...state, workspace: { root } };
    hydrateWindowSegment(entry, from);
    // 同启动恢复:目标文件夹此刻不可用(选定后才掉线的网络盘 / 外接盘)→ 整份会话保留到它回来,不当作「文件都没了」写成空会话
    if (extras?.fs) await restoreEditorTabs(entry, extras.fs, extras.onRestoreEncodingFailed, true);
    // 快照组的文件都读不出 → 组没重建,放回的状态丢掉(组 id 按最小空号复用,不能让之后的新组凭空弹出)
    if (revived.length > 0) {
      const { groups } = useEditorStore.getState();
      for (const g of revived) if (!groups.some((x) => x.id === g)) groupFindStates.delete(g);
    }
    extras?.onWorkspaceSnapshotRestored?.();
  };
  setBeforeWorkspaceRootSwitch((from, to) => {
    const gen = ++switchGen;
    // setRoot 随后丢弃按组的查找部件状态;回复判定为同一文件夹时放回
    const findStates = new Map(groupFindStates);
    let save: DeepReadonly<WorkspaceSwitchInput>['save'] = null;
    // 切到 from 后它的快照还没恢复完(回复未到 / 还在读盘)就又切走:store 里还不是 from 的状态(上一个文件夹的侧栏 / 搜索词、
    // 剔除后为空的编辑器)→ 不存,免得覆盖 main 上 from 原有的快照(此前 ⌃R 选 X 后马上再选 Y,X 的 tab / 展开 / 侧栏全丢)
    const restoring = pendingRestoreRoot !== null && from !== null && pathEquals(pendingRestoreRoot, from);
    pendingRestoreRoot = to;
    if (from !== null && !restoring) {
      const { windowSeq: _seq, ...state } = snapshotFromStores(undefined, windowSeq).windows[0]!;
      // 启动恢复还在读盘:store 里的编辑器是空的 / 只恢复了一半 → 用盘上那一份(上次会话),其余取此刻的
      // 盘上的根可能带尾分隔符(旧版本 / 手改),from 是规范化后的
      const startupRoot = normalizeWorkspaceRoot(startupRestoring?.workspace.root ?? null);
      const editor = startupRestoring && startupRoot !== null && pathEquals(startupRoot, from) ? startupRestoring.editor : state.editor;
      save = { ...state, editor, workspace: { root: from } };
    }
    startupRestoring = undefined;
    // 返回恢复的 Promise:落定前 rootSwitchesPending 计入(恢复改动的侧栏 / 组不当成用户操作,见 workspace.store)
    // 切换请求失败(main 读写快照出错)→ 没恢复出 to 的会话:标记留着,之后切走同样不存(不把空会话覆盖成它的快照;
    // VSCode 工作区存储打开失败时退到内存、不写回)
    let failed = false;
    const switching = switchWorkspace({ save, open: to })
      .then(async (r) => {
        if (!r.ok) {
          failed = true;
          console.warn('[explorer-persist] switchWorkspace failed', r.code, r.message);
          return;
        }
        if (to === null) return;
        if (r.data !== null) await restore(from, to, r.data, gen, findStates);
        else if (gen === switchGen && pathEquals(useWorkspaceStore.getState().root ?? '', to)) restoreSearchHistory(undefined);
      })
      .catch((err: unknown) => {
        failed = true;
        console.warn('[explorer-persist] switchWorkspace threw', err);
      })
      .finally(() => {
        if (gen === switchGen && !failed) pendingRestoreRoot = null;
      });
    latestSwitch = switching;
    return switching;
  });
  return {
    endStartupRestore: () => {
      startupRestoring = undefined;
    },
    settled: async () => {
      for (let seen: Promise<void> | null = null; seen !== latestSwitch; ) {
        seen = latestSwitch;
        await seen;
      }
    },
  };
}

function withoutRecentRoot(list: readonly string[], path: string): string[] {
  return list.filter((p) => !recentRootEquals(p, path));
}

// 由 wireRecentRootsSync 接上(持久化可信加载后);未接上时 forgetRecentRoot / clearRecentRoots 只改本窗。
let recentRootRemover: ((path: string) => void) | null = null;
let recentRootsClearer: (() => void) | null = null;

/** 清空「最近打开」(VSCode「清除最近打开…」):main 锁内写盘并广播给所有窗口,本窗立即清空。 */
export function clearRecentRoots(): void {
  if (recentRootsClearer !== null) {
    recentRootsClearer();
    return;
  }
  useWorkspaceStore.setState({ recentRoots: [] });
}

/**
 * 从「最近打开」移除一项(VSCode「从最近打开列表中删除」):main 锁内从盘上移除并广播给所有窗口,本窗立即更新。
 */
export function forgetRecentRoot(path: string): void {
  if (recentRootRemover !== null) {
    recentRootRemover(path);
    return;
  }
  const { recentRoots } = useWorkspaceStore.getState();
  useWorkspaceStore.setState({ recentRoots: withoutRecentRoot(recentRoots, path) });
}

/**
 * 「最近打开」跨窗同步(多窗口:各窗只在启动时 hydrate,explorer:write 又不再整表写 recentRoots):
 * - 本窗 setRoot 把新 root 置顶(列表头变化)→ 立即 touchRecent(head),由 main 锁内与盘上合并并广播;
 * - main 广播 → 以 main 列表覆盖本窗 store(main 权威、按序推送;本窗刚置顶的项随其自己的 touch 广播回来)。
 *   这次 store 变化不回发 touch。
 */
function wireRecentRootsSync(api: ExplorerPersistApi, startupPicks: readonly string[]): void {
  const touch = api.touchRecent;
  let applyingRemote = false;
  // 不回发 touch 的本窗列表更新(main 广播 / 本窗移除)。
  const applyWithoutTouch = (recentRoots: string[]): void => {
    applyingRemote = true;
    try {
      useWorkspaceStore.setState({ recentRoots });
    } finally {
      applyingRemote = false;
    }
  };
  api.onRecentChanged?.((list) => applyWithoutTouch(collectNormalizedWorkspaceRoots(list)));
  // 移除:先发 IPC(与之后的 touch 同序到达 main),再立即改本窗(移除头部时不把新头部当作「置顶」回发 touch)。
  recentRootRemover = (path) => {
    // 用户显式操作:失败须有可见反馈(否则本窗已移除、下次广播又冒出来,用户不知原因)。
    const removing = api.removeRecent?.(path);
    if (removing) notifyIfFailed(removing);
    applyWithoutTouch(withoutRecentRoot(useWorkspaceStore.getState().recentRoots, path));
  };
  recentRootsClearer = () => {
    const clearing = api.clearRecent?.();
    if (clearing) notifyIfFailed(clearing);
    applyWithoutTouch([]);
  };
  if (!touch) return;
  const send = (path: string): void => {
    touch(path).then(
      (r) => {
        if (!r.ok) console.warn('[explorer-persist] touchRecent failed', r.code, r.message);
      },
      (err: unknown) => console.warn('[explorer-persist] touchRecent threw', err),
    );
  };
  // 启动期选择旧→新依次发,最新的最终置顶。
  for (let i = startupPicks.length - 1; i >= 0; i--) send(startupPicks[i]!);
  useWorkspaceStore.subscribe((s, prev) => {
    if (applyingRemote || s.recentRoots === prev.recentRoots) return;
    const head = s.recentRoots[0];
    if (head !== undefined && head !== prev.recentRoots[0]) send(head);
  });
}

/**
 * 启动 hydrate 被用户 root 选择抢先时(R38)只恢复全局段:pinned 取快照值(当前无运行时修改入口);
 * recentRoots = 用户启动期间选过的 root(store 中,保持其 LRU 顺序)在前 + 快照历史在后。
 */
function hydrateGlobalSegmentsKeepingUserRoot(snap: ExplorerSnapshot): void {
  const userRecent = useWorkspaceStore.getState().recentRoots;
  let recentRoots = collectNormalizedWorkspaceRoots(snap.workspace.recentRoots);
  for (let i = userRecent.length - 1; i >= 0; i--) {
    const p = normalizeWorkspaceRoot(userRecent[i]);
    if (p !== null) recentRoots = buildRecentRoots(recentRoots, p);
  }
  useWorkspaceStore.setState({ recentRoots });
  usePinnedStore.setState({ paths: copyPersistPaths(snap.pinned.paths) });
}

/**
 * 新窗口 hydrate(Phase 1):全局段(recentRoots / pinned)从 snap 拉,workspace
 * 用 query 指定值,UI 状态(expandedPaths / layoutUi / editor)全用默认。
 * snap 为 null 时(没有 explorer.json),所有字段用默认 + initialWorkspace。
 */
function rootAsPick(root: string | null): string[] {
  return root === null ? [] : [root];
}

function hydrateStoresForNewWindow(
  snap: ExplorerSnapshot | null,
  initialWorkspace: string,
): string | null {
  const root = normalizeWorkspaceRoot(initialWorkspace);
  const persisted = snap ? collectNormalizedWorkspaceRoots(snap.workspace.recentRoots) : [];
  useWorkspaceStore.setState({
    root,
    // 新窗口打开的目录(「在新窗口打开文件夹」/ 命令行 / 拖到 Dock)同样进「最近打开」:置顶本窗列表,并由调用方
    // 作为启动期选择经 wireRecentRootsSync 补发 touch(main 合并落盘 + 广播)。此前直接 setState 不经 setRoot,
    // 这类目录永远进不了最近列表。
    recentRoots: root === null ? persisted : buildRecentRoots(persisted, root),
  });
  useExplorerStore.setState({ expandedPaths: new Set() });
  usePinnedStore.setState({
    paths: snap ? copyPersistPaths(snap.pinned.paths) : EMPTY_PERSIST_PATHS,
  });
  useLayoutUiStore.setState({
    sidebarOpen: true,
    sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  });
  return root;
}
