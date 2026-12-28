// M-Editor Step E2:文件操作纯函数。
// React hook(useEditorFile)是薄壳,业务逻辑都在这里,可单测。
//
// 打开 / 保存 / 还原。另存为与无标题文件(⌘N)见 save-as.ts / untitled.ts(BDD: src/__tests__/editor-save-as/);
// 打开文件仍走 Explorer / Quick Open(不做 ⌘O 打开文件对话框)。

import type { FsApi } from '@/lib/fs/api';
import type { IpcResult } from '@/lib/fs/types';
import type { IpcFail, IpcOk } from '../../../electron/shared/ipc-result';
import { errorCodeOf, errorMessage } from '../../../electron/shared/error-message';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import {
  beginUserActivation,
  createTab,
  editorGroupIdsOf,
  usesMilkdownEngine,
  getUserActivationGen,
  useEditorStore,
  withEncoding,
  type EditorTab,
} from '@/stores/editor.store';
import { pendingSaveChainOf, runInSaveChain } from './save-chain';
import { flushEditorWriteBacks } from './editor-writeback-registry';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';
import {
  findEditorFileTabById,
  findEditorFileTabByPath,
  tabMatchesDiskPath,
} from './editor-tab-lookup';
import { isMacRuntime, isSameOrInsidePath, pathEquals } from '@/lib/path-cross';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { getSavedDiskStat, ownSaveStatCheck, recordSavedDiskStat } from './saved-disk-stat';
import { sameFileOnDisk } from './same-file-on-disk';
import {
  loadCodeEditorModule,
  loadEditorPanelModule,
  loadMilkdownEditorModule,
} from './editor-engine-loaders';
import { holdsImageFingerprint, isImagePreviewPath, retryFailedImage } from './editor-image';
import { isUntitledPath, searchEditorUntitledNumberOf } from '../../../electron/shared/untitled';
import { parseSearchEditorContent, serializeSearchEditor } from '../SearchEditor/search-editor-serialization';
import { isEditorPreviewEnabled } from './editor-preview';
import {
  UNDECODABLE_READ_CODES,
  failsForChosenEncoding,
  readEncodingOf,
  readIsUtf8TabWithLeadingBom,
  readOptionsForTab,
  saveEncodingOf,
  tabEncodingOf,
  withUnencodableEncoding,
} from './editor-encoding';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';
import type { UnsavedEditsKind } from './milkdown-source-blocks';
import { getCommandDocument } from '@/shell/dock/popout-documents';
import { editorGroupForOpen, existingEditorGroupForOpen, isEditorGroupInDocument } from './editor-open-group';
import { notify } from '@/notifications/notify';
import { dismissSaveFailureNotice } from '@/notifications/notify-open-failed';
import { t as translate } from '@/i18n';

/** renderer 内部错误码:保存时发现磁盘已被外部修改(未覆盖)。EditorPanel 据此弹覆盖确认,dirty-close 单独计数。 */
export const EDITOR_DISK_CHANGED = 'EDITOR_DISK_CHANGED';
/** renderer 内部错误码:无标题文件没有路径,不能按路径保存 —— 显式保存据此改走另存为,关窗保存单独计数并提示。 */
export const EDITOR_UNTITLED = 'EDITOR_UNTITLED';

const ignoreWarmupError = (): void => {};

/**
 * perf:首次打开文件时与 readFile 并行预热即将渲染的编辑引擎 chunk(此前要等 readFile + openTab 提交后
 * EditorPanel 渲染 lazy 引擎才开始拉)。引擎选择与 EditorPanel 同口径(usesMilkdownEngine):Markdown 且 getEffectiveMode 非 source
 * → Milkdown,否则 CodeEditor(读文件前无 tab,按 null tab 判定;unsafe 内容落 Source 时仅多拉一个 chunk)。
 * 共享 loader 去重、失败不缓存;fire-and-forget,失败吞掉(真正渲染时由引擎错误边界处理)。
 * 也供 Explorer 文件行 pointerdown 调用(意图早于 click,提前量更大)。
 */
export function warmEditorEngineFor(path: string): void {
  loadEditorPanelModule().catch(ignoreWarmupError);
  if (isImagePreviewPath(path)) return; // 图片视图随 EditorPanel 一起加载,不用编辑引擎
  const engine =
    usesMilkdownEngine(path, null)
      ? loadMilkdownEditorModule()
      : loadCodeEditorModule();
  engine.catch(ignoreWarmupError);
}


/**
 * 这些 tab 进行中(含排队)的保存全部结束(成败都算)时 resolve;都没有 → undefined(调用方同步继续)。关闭 tab / 编辑器组前
 * 先等它再判脏(VSCode editorGroupView.shouldConfirmClose:正在保存的编辑器不弹「是否保存」),否则慢盘上 ⌘S 后马上 ⌘W
 * 会按保存前的脏标记弹出过时的确认框。等待期间又排进来的保存由调用方再查一次(见 EditorPanel whenCloseSettled)。
 */
export function pendingSavesOf(tabIds: readonly string[]): Promise<void> | undefined {
  const chains = tabIds.flatMap((id) => {
    const chain = pendingSaveChainOf(id);
    return chain === undefined ? [] : [chain];
  });
  return chains.length === 0 ? undefined : Promise.all(chains).then(() => undefined);
}

/**
 * 文件 / 文件夹 paths(含其下)已打开的 tab 进行中的保存全部结束时 resolve;没有 → undefined。资源管理器改名 / 移动(含撤销 / 重做)
 * 动盘前先等它(VSCode 移动前等工作副本的保存;此前写盘进行中改名,保存结果按旧 id 记丢、新路径的 tab 一直脏,下次保存误报磁盘已更改)。
 * BDD: src/__tests__/editor-save-during-rename/
 */
export function pendingSavesUnder(paths: readonly string[]): Promise<void> | undefined {
  const pending = (): Promise<void> | undefined =>
    pendingSavesOf(
      useEditorStore
        .getState()
        .tabs.filter((tab) => paths.some((p) => isSameOrInsidePath(p, tab.filePath)))
        .map((tab) => tab.id),
    );
  const first = pending();
  if (first === undefined) return undefined;
  // 等待期间又排进来的保存(继续编辑后的自动保存、再按 ⌘S)同样要等:再查一次,直到没有进行中 / 排队的(同 whenCloseSettled)
  return (async () => {
    for (let p: Promise<void> | undefined = first; p !== undefined; p = pending()) await p;
  })();
}

export interface EditorFileDeps {
  /**
   * stat 可选:有则保存前先用上次保存的 stat 基线做快路径(无则一律整读比对)。stat + listDir 都有才判「已开标签的拼写与磁盘上的
   * 只差大小写是同一文件」(见 sameFileOnDisk)。
   */
  fs: Pick<FsApi, 'readFile' | 'writeFile'> & Partial<Pick<FsApi, 'stat' | 'listDir'>>;
}

export type FileOpResult = IpcResult<void>;

/**
 * openFileByPath 的结果。成功时 path = 打开 / 切换到的标签的路径:已开着同一文件 → 那个标签的路径;新开 → 磁盘上的拼写
 *(macOS 上与传入的只差大小写 / 规范化形式时,见 fs:read-file 的 pathOnDisk)。调用方按它找标签(跳行 / 定位片段)。
 */
export type OpenFileResult = (IpcOk<void> & { readonly path: string }) | IpcFail;

const exception = (err: unknown): IpcFail => ({
  ok: false,
  // IPC reject 带的稳定 code 原样保留(无则 EXCEPTION),调用方才能按 code 本地化。
  code: errorCodeOf(err),
  message: errorMessage(err),
});

/**
 * 打开方式(VSCode pinned;BDD: src/__tests__/editor-preview-tab/)。`preview`:
 * - `true`:以预览方式打开(资源管理器单击、搜索结果单击)—— 设置 workbench.editor.enablePreview 关闭时按缺省处理;
 * - `false`:常驻打开,已开着的预览 tab 转为常驻(资源管理器双击 / Enter、⌘P);
 * - 缺省:新开的常驻,已开着的不变(后退 / 前进、链接、插件等)。
 */
export interface OpenFileOptions {
  readonly preview?: boolean;
  /** 打开到哪个编辑器组(缺省 = 活动组),该组随之成为活动组(从资源管理器拖到某个组;BDD: src/__tests__/explorer-drag-out/)。 */
  readonly groupId?: string;
  /**
   * 按此编码打开(资源管理器等打开非 UTF-8 文件失败后,用户在编码选择器里选的;BDD: src/__tests__/editor-text-encoding/):
   * 新建的 tab 记为用户选定的编码。已开着同一文件 → 只切换(不重读)。
   */
  readonly encoding?: TextEncodingId;
  /**
   * `false` = 后台打开(不是用户选择):在目标组(须同时给 groupId)里显示该文件,但不换活动编辑器组、不激活 dock 面板、
   * 不计入用户激活代际(不让用户同时发起的打开变成后台)。调试停下时 agent 引起的停止位置改投另一个编辑器组用
   *(BDD: src/__tests__/debug-user-controls/)。
   */
  readonly requestFocus?: false;
  /**
   * `false`(须同时 requestFocus:false 与 groupId)= 只加入目标组,不换该组的活动 tab(拖放一批文件被超越后余下的文件)。
   */
  readonly activate?: false;
  /**
   * 读盘期间这次打开被更晚的用户选择(另一次打开 / 切换)超越 —— 只在后台加入或放弃 —— 时调用(拖放一批文件据此不在最后抢回
   * 激活 / 焦点)。
   */
  readonly onSuperseded?: () => void;
}

/**
 * Explorer 单击文件触发。已开过同 path → 只 switchTab(不重读);
 * 否则 fs.readFile + createTab + openTab。
 */
export async function openFileByPath(
  path: string,
  deps: EditorFileDeps,
  opts?: OpenFileOptions,
): Promise<OpenFileResult> {
  const encoding = opts?.encoding;
  const { stat, listDir } = deps.fs;
  const r = await openTabWith(
    path,
    () => (encoding === undefined ? deps.fs.readFile(path) : deps.fs.readFile(path, { encoding })),
    (tabs) => findEditorFileTabByPath(tabs, path),
    undefined,
    previewOpt(opts),
    encoding !== undefined,
    stat === undefined || listDir === undefined ? undefined : (a, b) => sameFileOnDisk(stat, listDir, a, b),
    opts?.onSuperseded,
  );
  if (r.ok) retryFailedImage(r.path);
  return r.ok ? { ok: true, data: undefined, path: r.path } : r;
}

/**
 * 工作区根自 rootAtStart(发起打开时读出的)以来变过(切换 / 关闭文件夹),且 path 不在现在的根内:在旧工作区发起的打开
 * (openTabWith / 重新打开已关闭的编辑器)读盘返回后不该再建标签。
 */
export function leftWorkspaceSince(rootAtStart: string | null, path: string): boolean {
  const rootNow = useWorkspaceStore.getState().root;
  return workspaceRootChangedSince(rootAtStart) && (rootNow === null || !isSameOrInsidePath(rootNow, path));
}

/** 工作区根自 rootAtStart 以来变过(切换 / 关闭 / 打开文件夹)。 */
export function workspaceRootChangedSince(rootAtStart: string | null): boolean {
  const rootNow = useWorkspaceStore.getState().root;
  return rootAtStart === null || rootNow === null ? rootAtStart !== rootNow : !pathEquals(rootAtStart, rootNow);
}

/** macOS 上只差大小写 / Unicode 规范化形式的已开标签(字面相同的不算,那由 findExisting 查)。 */
function foldedCandidates(tabs: readonly EditorTab[], p: string): EditorTab[] {
  if (!isMacRuntime()) return [];
  const key = p.normalize('NFC').toLowerCase();
  return tabs.filter((t) => t.filePath !== p && t.filePath.normalize('NFC').toLowerCase() === key);
}

/**
 * candidates(拼写与磁盘上的 onDisk 只差大小写 / 规范化形式的已开标签)里 sameFile 确认是同一文件的 → 改成磁盘上的拼写后返回它;判定期间
 * 已有按 onDisk / 打开路径的标签(另一次打开建出)→ 返回那个;都没有 → null。
 */
async function respelledTab(
  candidates: readonly EditorTab[],
  onDisk: string,
  findExisting: (tabs: readonly EditorTab[]) => EditorTab | null,
  sameFile: (a: string, b: string) => Promise<boolean>,
): Promise<EditorTab | null> {
  for (const candidate of candidates) {
    if (!(await sameFile(candidate.filePath, onDisk))) continue;
    // 判定期间标签可能已关 / 已改名,或磁盘拼写的标签已被另一次打开建出 → 以当时的 store 为准
    const now = useEditorStore.getState();
    const opened = findExisting(now.tabs) ?? findEditorFileTabByPath(now.tabs, onDisk);
    if (opened !== null) return opened;
    if (!now.tabs.some((t) => t.id === candidate.id && t.filePath === candidate.filePath)) continue;
    now.renamePath(candidate.filePath, onDisk);
    return findEditorFileTabByPath(useEditorStore.getState().tabs, onDisk);
  }
  const tabs = useEditorStore.getState().tabs;
  return findExisting(tabs) ?? findEditorFileTabByPath(tabs, onDisk);
}

/** 预览设置关闭 → 以预览方式打开按缺省(常驻)处理。 */
function previewOpt(opts: OpenFileOptions | undefined): OpenFileOptions | undefined {
  const group =
    opts?.groupId === undefined
      ? undefined
      : {
          groupId: opts.groupId,
          ...(opts.requestFocus === false ? { requestFocus: false as const } : {}),
          ...(opts.requestFocus === false && opts.activate === false ? { activate: false as const } : {}),
        };
  if (opts?.preview === undefined) return group;
  if (opts.preview && !isEditorPreviewEnabled()) return group;
  return { ...group, preview: opts.preview };
}

/**
 * 安全(插件 editor.openFile):用主进程已校验并读出的内容开标签,不再经宿主受信通道按路径另读一次(见
 * src/__tests__/plugin-editor-open-verified/)。path 必须是主进程返回的 canonical 路径(不含链接,所以不带 realPath)。
 * 其余与 openFileByPath 相同:已开过 → 只切换(不覆盖已开标签的内容);用户激活代际;读后复检并发打开。
 * 「已开过」:canonical 路径或插件给的原路径 requestedPath 命中已有标签的打开路径或 realPath —— 用户经链接
 *(/tmp → /private/tmp、工作区软链)打开的标签 filePath 不是 canonical,只比 canonical 会多开一个同文件标签、各自记脏。
 * 只是切换到已有标签,内容仍只来自主进程校验后的读取(不按 requestedPath 读任何东西)。
 * 新建的标签带 pluginOpenedPath 标记(不进会话快照,关闭时释放主进程记录)。data = 是否新建了标签。
 */
export function openFileWithContent(
  path: string,
  content: string,
  requestedPath: string = path,
): Promise<IpcResult<boolean>> {
  const find = (tabs: readonly EditorTab[]): EditorTab | null =>
    findPluginOpenedTab(tabs, path, requestedPath);
  return openTabWith(path, async () => ({ ok: true, data: content }), find, path);
}

/**
 * 插件打开的文件对应的已开标签:真实路径或插件原路径命中标签的 filePath / realPath 任一。openFileWithContent 判重与
 * 插件 openFile 之后找标签跳行(co-app openInEditor)共用 —— 两处口径不同时会切到经链接路径打开的标签却找不到它跳行。
 */
export function findPluginOpenedTab(
  tabs: readonly EditorTab[],
  canonicalPath: string,
  requestedPath: string = canonicalPath,
): EditorTab | null {
  return (
    tabs.find((t) => tabMatchesDiskPath(t, canonicalPath) || tabMatchesDiskPath(t, requestedPath)) ??
    null
  );
}

/**
 * data = 是否新建了标签(false:已开着只切换);path = 该标签的路径。findExisting:判定「已开过」的查找(读前、读后各查一次)。
 * 读盘结果带 pathOnDisk(打开拼写与磁盘上的只差大小写 / 规范化形式,macOS)→ 读后也按它查已开标签,新标签用它作路径:
 * 大小写不敏感的文件系统上同一文件不按两种拼写开成两个标签(VSCode uriIdentityService 同;BDD: src/__tests__/markdown-link-resolve/)。
 * sameFile(给了才查):已开标签的拼写与磁盘上的不同(外部只改了大小写 `a.txt` → `A.txt`,再按磁盘拼写打开)→ 只差大小写 /
 * 规范化形式且主进程确认是同一文件(dev + ino,且已开标签的拼写已不在磁盘上;区分大小写的卷上两个文件 / 互为硬链接的两种拼写不合并)→ 复用该标签,路径改成磁盘上的拼写(随
 * 资源管理器之后的改名 / 删除匹配;未保存的修改保留)。
 */
async function openTabWith(
  path: string,
  read: () => Promise<FsReadFileResult>,
  findExisting: (tabs: readonly EditorTab[]) => EditorTab | null,
  pluginOpenedPath?: string,
  preview?: OpenFileOptions,
  pinEncoding = false,
  sameFile?: (a: string, b: string) => Promise<boolean>,
  onSuperseded?: () => void,
): Promise<IpcOk<boolean> & { readonly path: string } | IpcFail> {
  const store = useEditorStore;
  // 没指定组 → 在触发打开的窗口里打开(活动编辑器组在别的窗口时改投该窗口的编辑器组,主窗没有就新建;见 editor-open-group)。
  // 触发窗口在第一个 await 前读出;要新建组的等读盘成功、仍是最新的用户选择时再建。
  const doc = preview?.groupId === undefined && typeof document !== 'undefined' ? getCommandDocument() : null;
  const where = (): OpenFileOptions | undefined => {
    const groupId = doc === null ? undefined : editorGroupForOpen(doc);
    // 读盘期间关了预览设置(关时已把现有预览 tab 全转常驻)→ 按此刻的设置以常驻打开,不留下设置关闭后的预览 tab
    //(VSCode 打开请求时即把编辑器加进组,关设置时一并转常驻)
    const opts = preview?.preview === true && !isEditorPreviewEnabled() ? { ...preview, preview: false } : preview;
    return groupId === undefined ? opts : { ...opts, groupId };
  };
  // 已开过 → 只切换。跨平台(复查 P1):用平台感知 pathEquals 而非 `===` —— Windows
  // 上同一文件以 `C:\Repo\a.md` / `c:\repo\a.md` 不同大小写打开,`===` 判不等 → 开出两个
  // tab,分别编辑保存同一文件 → 后保存者覆盖前者丢改。switchTab 用**已存在 tab 的真实 id**
  // (大小写可能与传入 path 不同)。POSIX 大小写敏感不变(pathEquals 在非 Windows 即 ===)。
  // 已开着的显示到目标组:只加入不激活(activate:false)时经 openTab(switchTab 总会激活)
  const show = (tab: EditorTab): void => {
    if (preview?.activate === false) store.getState().openTab(tab, where());
    else store.getState().switchTab(tab.id, where());
  };
  // 被超越时后台加入的组:没指定组 → 发起打开那一刻、发起窗口里的组(同一批打开不被读盘期间用户切组拆进两个组;活动组在 popout
  // 子窗时不落进另一个窗口,同 where();那个窗口需要新建组时 → 发起时的活动组,不为被超越的打开新建组)
  // 发起窗口那时还没有编辑器组('create')、或发起时的组读盘期间被关了 → 加入那一刻再按发起窗口取一次(期间更晚的打开可能已在该
  // 窗口新建了组)
  const inCommandWindow = doc === null ? undefined : existingEditorGroupForOpen(doc);
  const activeAtStart = store.getState().activeGroupId;
  const groupAtStart = (): string => {
    const start = inCommandWindow === 'create' ? null : (inCommandWindow ?? activeAtStart);
    // 发起时的组还在、且仍在发起窗口(同 id 可能已在另一个窗口重新建出)→ 用它
    const startStays =
      start !== null && editorGroupIdsOf(store.getState()).includes(start) && (doc === null || isEditorGroupInDocument(start, doc) !== false);
    if (doc === null || startStays) return start ?? activeAtStart;
    // undefined = 此刻的活动组就在发起窗口(或 dock 不在了)→ 用它
    const g = existingEditorGroupForOpen(doc);
    return g === 'create' ? activeAtStart : (g ?? store.getState().activeGroupId);
  };
  const existing = findExisting(store.getState().tabs);
  if (existing) {
    show(existing);
    return { ok: true, data: false, path: existing.filePath };
  }

  warmEditorEngineFor(path);

  // 用户激活代际(见 editor.store beginUserActivation):快速连续打开时读盘耗时不同的请求乱序完成,读盘期间
  // 用户也可能在 tab 栏切到别的 tab(store.switchTab)。读完后代际已被更晚的用户选择(另一次打开 / 切换)
  // 超越 → 仅后台加入 tab,不抢激活/焦点(参考 hydrateEditorTabs 迟到恢复的 activate:false)。
  const background = preview?.requestFocus === false;
  const my = background ? null : beginUserActivation();

  const rootAtStart = useWorkspaceStore.getState().root;
  let r;
  try {
    r = await read();
  } catch (err) {
    return exception(err);
  }
  if (!r.ok) return r;
  // 读盘在途时切换 / 关闭了工作区(setRoot 已关掉根外的标签):这次打开是在旧工作区发起的,文件不在新根内 → 不再建标签
  // (此前照建:新工作区里多出一个旧根文件的标签,还随新工作区的会话保存)。根没变的根外打开(Finder 拖入 / 链接)不受影响。
  if (leftWorkspaceSince(rootAtStart, r.pathOnDisk ?? path)) return { ok: true, data: false, path: r.pathOnDisk ?? path };

  // race(R20):check(上面 existing)→ read → create 之间是 TOCTOU 窗口。并发打开同一文件
  // (尤其 Windows 不同大小写路径 C:\Repo\a.md / c:\repo\a.md)时,两个调用都在读前看不到
  // existing,读后各自 createTab → 同一磁盘文件出现两个 tab,分别保存互相覆盖(重现 X10
  // pathEquals 想防的数据丢失)。读后、建 tab 前再用 pathEquals 复检 store,已存在则只切换。
  let latest = my === null || my === getUserActivationGen();
  const onDisk = r.pathOnDisk ?? path;
  const tabsNow = store.getState().tabs;
  const raced = findExisting(tabsNow) ?? (onDisk === path ? null : findEditorFileTabByPath(tabsNow, onDisk));
  // 已被更晚的用户选择超越:同下方没开着时的后台加入 —— 目标组里还没有它就后台加入(不抢激活 / 焦点;此前什么都不做,拖到别的组的
  // 文件被同时在活动组打开时只留在活动组);以预览方式的同下方放弃
  const backgroundWhere = (): OpenFileOptions & { readonly activate: false } => ({
    ...preview,
    groupId: preview?.groupId ?? groupAtStart(),
    activate: false,
    requestFocus: false,
  });
  const joinInBackground = (existing: EditorTab): void => {
    onSuperseded?.();
    if (preview?.preview === true) return;
    store.getState().openTab(existing, backgroundWhere());
  };
  if (raced) {
    if (latest) show(raced);
    else joinInBackground(raced);
    return { ok: true, data: false, path: raced.filePath };
  }
  // 只有存在只差大小写的已开标签时才问主进程(多数打开不多一次异步)
  const folded = sameFile === undefined ? [] : foldedCandidates(tabsNow, onDisk);
  const respelled = sameFile === undefined || folded.length === 0 ? null : await respelledTab(folded, onDisk, findExisting, sameFile);
  if (respelled !== null) {
    if (my === null || my === getUserActivationGen()) show(respelled);
    else joinInBackground(respelled);
    return { ok: true, data: false, path: respelled.filePath };
  }
  // 上面问主进程(respelledTab)期间也可能切了工作区:同读盘后的判断
  if (leftWorkspaceSince(rootAtStart, onDisk)) return { ok: true, data: false, path: onDisk };
  latest = my === null || my === getUserActivationGen();

  // 以预览方式打开却已被更晚的用户选择超越(读盘慢时连点 A、B)→ 放弃:VSCode 连点两个文件只剩后一个预览 tab,
  // 前一个不该以常驻插进后台(后台加入不替换正在显示的预览 tab,会落成常驻)。常驻打开照旧后台加入。
  if (!latest) onSuperseded?.();
  if (!latest && preview?.preview === true) return { ok: true, data: false, path: onDisk };
  const decoded = createTab(onDisk, r.data, r.realPath, r.encoding);
  const created = pinEncoding ? withEncoding(decoded, readEncodingOf(r), true) : decoded;
  const tab = pluginOpenedPath === undefined ? created : { ...created, pluginOpenedPath };
  store
    .getState()
    .openTab(tab, latest ? where() : backgroundWhere());
  // openTab 可能拒开(tab 数 / 路径长度上限)→ 按 store 里是否真有这个标签对象判定
  return { ok: true, data: store.getState().tabs.includes(tab), path: onDisk };
}

/**
 * Cmd+S 触发。
 * 成功后 store.markSaved。
 */
export interface SaveFileOptions {
  /** 用户已确认覆盖外部修改(EDITOR_DISK_CHANGED 后的「仍然覆盖」)→ 跳过磁盘比较。 */
  readonly force?: boolean;
  /**
   * 读盘确认文件已不存在(FS_NOT_FOUND)时是否按路径重建。默认 true(手动保存,VSCode 同款)。
   * 自动保存传 false:外部删除后 orphaned 要经外部同步确认(防抖 + stat + 延迟复查)才置位,自动保存可能先到点 ——
   * 此时不写回、就地标记 orphaned,返回 FS_NOT_FOUND(见 src/__tests__/editor-orphaned-tab/)。
   */
  readonly recreateMissing?: boolean;
  /**
   * 轮到执行时 tab 已不脏就不读盘、不写盘,直接成功。自动保存传 true:同一文档在两个组都是活动 tab 时两个 scheduler 各排一次,
   * 发起时都看到「仍脏」,经同一文件的串行队列先后执行 —— 第二次是对已干净 tab 的多余写盘(手动保存不传:干净也照常保存)。
   */
  readonly onlyIfDirty?: boolean;
  /**
   * 用户已确认覆盖写保护文件(上次保存返回 FS_READONLY 后的「覆盖」):主进程去掉写保护再写(VSCode 同款)。
   * 只有显式保存的确认框传;自动保存遇 FS_READONLY 不重试(见 src/__tests__/save-readonly-file/)。
   */
  readonly overwriteReadonly?: boolean;
  /**
   * 「通过编码保存」(VSCode EncodingMode.Encode):按此编码写回(缺省 = tab 的磁盘编码);成功后 tab 的编码改为它并记为用户选定。
   * 文本含该编码表示不了的字符 → FS_UNENCODABLE,不写、tab 编码不变(BDD: src/__tests__/editor-text-encoding/)。
   */
  readonly encoding?: TextEncodingId;
}

export async function saveFile(
  tabId: string,
  deps: EditorFileDeps,
  opts?: SaveFileOptions,
): Promise<FileOpResult> {
  // 图片 tab 只读(内容是 stat 指纹,见 editor-image):保存 = 无操作(VSCode 图片预览 ⌘S 同样什么也不做)。
  const tab = findEditorFileTabById(useEditorStore.getState().tabs, tabId);
  if (tab && holdsImageFingerprint(tab)) return { ok: true, data: undefined };
  if (tab && isUntitledPath(tab.filePath)) {
    return { ok: false, code: EDITOR_UNTITLED, message: `untitled file needs Save As: ${tab.filePath}` };
  }
  // race(R21):同 tab 的保存按发起顺序串行写盘 —— 防 autosave 旧内容晚于手动保存新内容落盘而
  // 覆盖。每次进链时重读 tab.content(在 task 内取快照),保证串行后写的是当时最新内容。
  // 轮到时按文档此刻的 id 保存(排队期间链里的另存为只改大小写把它换了名)
  return runInSaveChain(tabId, (id) => {
    const tabs = useEditorStore.getState().tabs;
    // 发起时还在、轮到时已不在(排队期间另存为到别的路径把它换走 / 不保存就关了):要保存的内容已经有了去处 → 什么都不做
    //(VSCode:另存为成功后源被还原、工作副本已不脏,排队的保存无事可做,不报错)
    if (tab !== null && !findEditorFileTabById(tabs, id)) return Promise.resolve({ ok: true, data: undefined });
    return saveFileNow(id, deps, opts);
  });
}

/**
 * 打磨 P2-BL:保存前检查磁盘自上次加载/保存后是否被外部改过(参考 VSCode「文件已在磁盘上更改」)。
 * dirty tab 不随外部修改 reload(useExternalFileSync 跳过),不比较就写会静默抹掉外部版本。
 * 返回 null = 可以写;否则返回应中止保存的结果。只有明确「不存在」(FS_NOT_FOUND,main readFile 对
 * ENOENT 的映射)且 recreateMissing 才允许直接写(重建;否则返回该 FS_NOT_FOUND);其它读错误(无权限 / IO / bridge reject)无法确认磁盘状态,
 * 照写可能抹掉外部版本 → 中止并原样返回该错误(复审)。
 */
async function checkDiskBeforeSave(
  fs: EditorFileDeps['fs'],
  tab: EditorTab,
  recreateMissing: boolean,
): Promise<FileOpResult | null> {
  const { filePath, savedGen } = tab;
  // 快路径:磁盘 stat 仍与本 tab 上次保存时记下的一致 → 磁盘就是那次写入的内容(= originalContent),
  // 不必整文件回读(与外部同步的保存回声识别同一判断,见 saved-disk-stat)。不一致 / 无记录 → 整读比对。
  // 只在记录的 mtime 带亚毫秒小数(高精度文件系统:APFS / ext4 / NTFS)时适用:粗粒度 mtime(FAT32 / exFAT /
  // HFS+ / 部分网络盘,mtimeMs 为整数)下外部原地写入同样大小的内容可能落在同一刻度、stat 不变,误判即覆盖外部
  // 版本 —— 外部同步误判只是少一次 reload,这里误判会丢数据,所以一律整读。
  const rec = getSavedDiskStat(filePath);
  const fastPathEligible = fs.stat !== undefined && rec !== undefined && !Number.isInteger(rec.mtimeMs);
  const own = fastPathEligible ? ownSaveStatCheck(filePath, savedGen, (p) => fs.stat!(p)) : null;
  if (own && (await own)) return null;
  let r: FsReadFileResult;
  try {
    // 按 tab 选定的编码读(否则 GBK 等文件自动识别必失败 → 保存永远被拦)
    const readOpts = readOptionsForTab(tab);
    r = await (readOpts === undefined ? fs.readFile(filePath) : fs.readFile(filePath, readOpts));
    if (!r.ok && r.code === ERROR_CODES.FS_NOT_FOUND) return recreateMissing ? null : r;
  } catch (err) {
    // reject 或畸形结果(读 .ok 抛错):带 FS_NOT_FOUND 的 reject 同样视为不存在,其它中止。
    return errorCodeOf(err) === ERROR_CODES.FS_NOT_FOUND && recreateMissing ? null : exception(err);
  }
  // 磁盘内容按 tab 编码解不了码(二进制 / 编码不符):已不是 tab 加载 / 保存时的内容 → 同「磁盘已变」由用户确认覆盖
  //(VSCode 按 etag 判磁盘较新,不解码磁盘内容;此前原样返回读错误,⌘S 不弹确认、永远存不了)。
  // 读超限同理:tab 加载时读到的必在上限内,超限即磁盘已被外部写大(此前报「文件过大,无法保存」且无覆盖出口)。
  if (!r.ok && !UNDECODABLE_READ_CODES.has(r.code) && r.code !== ERROR_CODES.FS_FILE_TOO_LARGE) return r;
  // 文字与编码(含 BOM)都没变才放行:只改编码 / BOM 的外部修改(文字相同)照样是外部版本,按 tab 原编码写回会把它悄悄改回
  // (VSCode validateWriteFile 比的是磁盘字节)。
  // 基线取读盘完成这一刻的:读盘在途时外部同步可能已把这份新内容重载进 tab(干净 tab 的 reloadFromDisk / 另存为覆盖)——
  // 拿读到的新内容比发起时的旧基线,会对一个与磁盘完全一致的 tab 误报「磁盘已更改」。tab 已不在 → 用发起时的(随后 TAB_NOT_FOUND)。
  const live = findEditorFileTabById(useEditorStore.getState().tabs, tab.id) ?? tab;
  // 读盘在途时 tab 的编码换了(「通过编码重新打开 / 保存」):这次读是按发起时的编码口径解的,与新基线不可比(磁盘没变也会
  // 判成已更改)→ 按现在的 tab 重新比一次。
  if (live.encoding !== tab.encoding || live.encodingPinned !== tab.encodingPinned) {
    return checkDiskBeforeSave(fs, live, recreateMissing);
  }
  const baseline = live.originalContent;
  if (r.ok && r.data === baseline && readEncodingOf(r) === tabEncodingOf(live)) return null;
  // UTF-8 tab 的文首是 U+FEFF:写出的字节读回即「UTF-8 with BOM + 其后文字」,同一份字节(此前每次整读比对都误报磁盘已更改)
  if (r.ok && readIsUtf8TabWithLeadingBom(live, baseline, r)) return null;
  return {
    ok: false,
    code: EDITOR_DISK_CHANGED,
    message: `file changed on disk since last load/save: ${filePath}`,
  };
}

async function saveFileNow(
  tabId: string,
  deps: EditorFileDeps,
  opts?: SaveFileOptions,
): Promise<FileOpResult> {
  const { fs } = deps;
  const store = useEditorStore;
  let tab = findEditorFileTabById(store.getState().tabs, tabId);
  if (opts?.onlyIfDirty === true && tab && !tab.dirty) return { ok: true, data: undefined };
  if (opts?.force !== true && tab) {
    const recreateMissing = opts?.recreateMissing !== false;
    const blocked = await checkDiskBeforeSave(fs, tab, recreateMissing);
    if (blocked) {
      // 不重建:文件已删除 → 与外部同步确认删除同一结果(tab 显示「已删除」,自动保存不再尝试)。
      if (!recreateMissing && !blocked.ok && blocked.code === ERROR_CODES.FS_NOT_FOUND) {
        store.getState().setOrphaned(tabId, true);
      }
      // 读盘在途时这个 tab 已被别的途径存成干净的(别的 tab 另存为覆盖到它的路径:读到的是覆盖前的旧内容,基线已换新)→
      // 没有要保存的,不算「磁盘已更改」(此前对一个与磁盘一致的干净 tab 报自动保存失败)。
      // 显式选了编码(通过编码保存)不走这条:调用方要么按所选编码写,要么拿到「磁盘已更改」去确认,不能静默丢掉所选编码
      if (tab.dirty && opts?.encoding === undefined && !blocked.ok && blocked.code === EDITOR_DISK_CHANGED) {
        const live = findEditorFileTabById(store.getState().tabs, tabId);
        // 只认基线确实被换过的(用户自己撤销回干净的不算:磁盘确实被外部改了,照常报)
        if (live && !live.dirty && live.originalContent !== tab.originalContent) return { ok: true, data: undefined };
      }
      return blocked;
    }
  }
  // 读盘 await 期间 tab 可能被关闭/继续编辑 → 重取,写盘快照用最新内容。
  tab = findEditorFileTabById(store.getState().tabs, tabId);
  if (!tab) {
    return {
      ok: false,
      code: 'TAB_NOT_FOUND',
      message: `tab not found: ${tabId}`,
    };
  }
  // 快照本次写盘的内容。markSaved 用它判定写盘 await 期间是否发生并发编辑:
  // 若 store 里 content 已领先此快照,保留 dirty 不被静默清掉。
  const savedContent = tab.content;
  // 按磁盘编码(含 BOM)写回;「通过编码保存」用所选编码(含之前选了、等覆盖确认的 pendingEncoding)。utf8 不带 encoding(写入载荷与改动前一致)。
  const encoding = opts?.encoding ?? saveEncodingOf(tab);
  const encodingChosen = opts?.encoding !== undefined || tab.pendingEncoding !== undefined;
  const writeOpts = {
    ...(opts?.overwriteReadonly === true && { overwriteReadonly: true }),
    ...(encoding !== 'utf8' && { encoding }),
  };
  let r;
  try {
    r = await (Object.keys(writeOpts).length > 0
      ? fs.writeFile(tab.filePath, savedContent, writeOpts)
      : fs.writeFile(tab.filePath, savedContent));
  } catch (err) {
    return exception(err);
  }
  if (!r.ok) {
    // 待写编码(「通过编码保存」遇磁盘已被修改时在渲染端比对阶段就记下,未经主进程的可编码检查)表示不了内容 → 丢弃它:表示不了的字符
    // 只提示、编码不变(登记差异);否则之后 ⌘S / 自动保存一直按它写、反复失败。编码后超过写入上限(FS_FILE_TOO_LARGE)同样由所选编码
    // 决定,同样丢弃。BDD: src/__tests__/editor-text-encoding/
    if (!failsForChosenEncoding(r.code)) return r;
    if (opts?.encoding === undefined && tab.pendingEncoding !== undefined) store.getState().dropPendingEncoding(tabId);
    if (r.code !== ERROR_CODES.FS_UNENCODABLE) return r;
    // 带上尝试写入的编码:提示写出它(待写编码已丢弃时状态栏回到磁盘编码,见 saveFailureReason)
    return withUnencodableEncoding(r, encoding);
  }

  // 性能:记录写入内容的 { mtimeMs, size, ino } + 保存代际(同写到 tab.savedGen),外部同步据此识别本次保存的
  // dir-changed 回声(免整文件重读)。
  const savedGen = recordSavedDiskStat(tab.filePath, r.data);
  store.getState().markSaved(tabId, savedContent, savedGen);
  if (encodingChosen) store.getState().setEncoding(tabId, encoding);
  dismissSaveFailureNotice(tab.filePath);
  return { ok: true, data: undefined };
}

/**
 * 还原后该 tab 会不会离开 Markdown 编辑视图(Milkdown):磁盘内容较大 / 含编辑模式会改写的语法 → 按规则落到源码模式,
 * 编辑视图随之卸载,撤销历史跟着丢掉。
 */
export function revertLeavesMilkdown(tab: EditorTab, diskContent: string): boolean {
  if (!usesMilkdownEngine(tab.filePath, tab)) return false;
  const { milkdownUnsafe: _u, milkdownUnsafePending: _p, milkdownTooLarge: _l, ...rest } = tab;
  return !usesMilkdownEngine(tab.filePath, { ...rest, content: diskContent });
}

/**
 * 还原文件(VSCode workbench.action.files.revert):重读磁盘,把 tab 换成磁盘内容并丢弃未保存的修改
 *(与外部同步同一出口 reloadFromDisk;编辑视图里磁盘内容以可撤销的一步就地套用,⌘Z 可找回,VSCode 同)。文件已不存在 →
 * 不再脏、内容保留、标为已删除(VSCode 同);其它读盘失败原样返回,tab 不变。唯一不能撤销的情况 —— 有未保存修改、且磁盘版本只能以源码模式显示(编辑视图随之卸载,见 revertLeavesMilkdown)
 * → 先经 confirmLosingUndo 确认,取消则什么也不做。
 */
export async function revertFile(
  tabId: string,
  deps: EditorFileDeps,
  opts?: { readonly confirmLosingUndo?: (tab: EditorTab) => Promise<boolean> },
): Promise<FileOpResult> {
  const opened = findEditorFileTabById(useEditorStore.getState().tabs, tabId);
  if (!opened) return { ok: false, code: 'TAB_NOT_FOUND', message: `tab not found: ${tabId}` };
  if (isUntitledPath(opened.filePath)) {
    // 没有磁盘版本可读(标识不是路径):无标题文件清空内容(VSCode UntitledTextEditorModel.revert),未保存的搜索编辑器清空结果、
    // 查询不动(SearchEditorInput.revert 无 backingUri);都标为不脏、tab 保留。同走 reloadFromDisk(可撤销)。BDD: src/__tests__/editor-revert-file/
    const content = searchEditorUntitledNumberOf(opened.filePath) === null
      ? ''
      : serializeSearchEditor(parseSearchEditorContent(opened.content).config, '');
    useEditorStore.getState().reloadFromDisk(tabId, content, undefined, { discardChanges: true });
    dismissSaveFailureNotice(opened.filePath);
    return { ok: true, data: undefined };
  }
  // 该 tab 的保存还在途(自动保存的磁盘比对读 / 写盘)→ 等它结束再读盘(同关 tab / 改名前的做法):否则两次读都读到旧内容,
  // 保存随后把未保存内容写盘、还原再把 tab 换回旧内容并标干净 —— tab 干净而磁盘是刚写的内容,无任何提示。
  // 等待 / 读盘在途时才输入的内容用户没同意丢(发起时的修改才是要丢的)→ 内容变了就不套用这次还原
  //(VSCode TextFileEditorModel.resolveFromFile:读盘期间 versionId 变了就放弃)。「发起时的内容」在等待之前取。
  flushEditorWriteBacks([tabId]);
  const before = findEditorFileTabById(useEditorStore.getState().tabs, tabId)?.content;
  const saving = pendingSavesOf([tabId]);
  if (saving) await saving;
  // 等待期间的保存可能换了 tab 的编码(通过编码保存)→ 按等完之后的 tab 读盘(否则按旧编码解出乱码并标干净);tab 已关 → 无事可做
  const tab = saving ? findEditorFileTabById(useEditorStore.getState().tabs, tabId) : opened;
  if (!tab) return { ok: true, data: undefined };
  const confirm = opts?.confirmLosingUndo;
  let confirmed = false;
  const r = await reloadTabFromDisk(tab, deps, readOptionsForTab(tab), false, async (content) => {
    // 未上抛的输入先进 store,脏态才准
    flushEditorWriteBacks([tabId]);
    const cur = findEditorFileTabById(useEditorStore.getState().tabs, tabId);
    if (cur && cur.content !== before) return false;
    if (!confirm || !cur?.dirty || !revertLeavesMilkdown(cur, content)) return true;
    // 确认框是人的时间尺度的等待:框开着时磁盘可能又变了(外部再写 / 别处覆盖保存),手里的磁盘内容已过时 —— 不套用它
    //(否则 tab 干净却与磁盘不同),确认后重新读盘再还原一次(用户已确认,不再问)。
    confirmed = await confirm(cur);
    return false;
  });
  // 确认框开着时 tab 已关 / 改名 → 无事可做(不报「还原失败」)
  if (confirmed) {
    if (!findEditorFileTabById(useEditorStore.getState().tabs, tabId)) return { ok: true, data: undefined };
    return revertFile(tabId, deps);
  }
  // 文件期间被删(VSCode TextFileEditorModel.revert:「FileNotFound means the file got deleted meanwhile, so ignore it」):
  // 还原照样成功 —— 不再脏、内容保留、标为已删除(此前报「找不到文件」、仍脏,冲突比较「使用磁盘版本」关不掉)
  if (!r.ok && r.code === 'FS_NOT_FOUND') {
    flushEditorWriteBacks([tabId]);
    const store = useEditorStore.getState();
    const cur = findEditorFileTabById(store.tabs, tabId);
    // 以当前内容为基线丢弃修改(同正常还原的出口:连同编辑视图里写不进 Markdown 的改动一起丢;markSaved 遇它仍脏)
    // 等待 / 读盘期间才输入的内容用户没同意丢(同正常分支):内容变了就保持脏,只标为已删除
    if (cur && cur.content === before) store.reloadFromDisk(tabId, cur.content, undefined, { discardChanges: true });
    store.markPathsDeleted([tab.filePath]);
    dismissSaveFailureNotice(tab.filePath);
    return { ok: true, data: undefined };
  }
  return r;
}

/**
 * 「通过编码重新打开」(VSCode EncodingMode.Decode):按 encoding 重读磁盘并换掉 tab 内容(未保存的修改丢弃 —— 调用方先经用户
 * 确认,同 VSCode「放弃更改并重新打开」),之后的读盘都按它解码。解码不可逆(保存会改动原字节)→ FS_DECODE_FAILED,tab 不变。
 * BDD: src/__tests__/editor-text-encoding/
 */
export async function reopenWithEncoding(
  tabId: string,
  encoding: TextEncodingId,
  deps: EditorFileDeps,
): Promise<FileOpResult> {
  flushEditorWriteBacks([tabId]);
  const opened = findEditorFileTabById(useEditorStore.getState().tabs, tabId);
  if (!opened) return { ok: false, code: 'TAB_NOT_FOUND', message: `tab not found: ${tabId}` };
  // 该 tab 的保存还在途 → 等它结束再读盘(同 revertFile):否则两次读都读到旧内容,保存随后把未保存内容写盘、这里再把 tab 换回
  // 旧内容并标干净。等完按最新的 tab 读;tab 已关 → 无事可做。
  const saving = pendingSavesOf([tabId]);
  if (saving) await saving;
  const tab = saving ? findEditorFileTabById(useEditorStore.getState().tabs, tabId) : opened;
  if (!tab) return { ok: true, data: undefined };
  // 读盘期间才输入的内容用户没同意丢 → 不套用这次重载(VSCode resolveFromFile:读盘期间模型变了就放弃)。发起时是干净的 →
  // 仍干净才套用;脏的(调用方已确认「放弃更改」,同意丢的是发起时的修改)→ 内容仍是发起时的才套用(同 revertFile)。
  const wasDirty = opened.dirty;
  const before = opened.content;
  return reloadTabFromDisk(tab, deps, { encoding }, true, async () => {
    flushEditorWriteBacks([tabId]);
    const cur = findEditorFileTabById(useEditorStore.getState().tabs, tabId);
    return wasDirty ? cur?.content === before : cur?.dirty !== true;
  });
}

async function reloadTabFromDisk(
  tab: EditorTab,
  deps: EditorFileDeps,
  readOpts: { readonly encoding: TextEncodingId } | undefined,
  pinEncoding: boolean,
  /** 读到磁盘内容后、换掉 tab 前:false → 放弃(tab 不变,结果仍为成功)。 */
  proceed?: (content: string) => Promise<boolean>,
): Promise<FileOpResult> {
  let r: FsReadFileResult;
  try {
    r = await (readOpts === undefined ? deps.fs.readFile(tab.filePath) : deps.fs.readFile(tab.filePath, readOpts));
  } catch (err) {
    return exception(err);
  }
  if (!r.ok) return r;
  if (proceed && !(await proceed(r.data))) return { ok: true, data: undefined };
  useEditorStore.getState().reloadFromDisk(tab.id, r.data, r.realPath, {
    discardChanges: true,
    encoding: readEncodingOf(r),
    ...(pinEncoding && { pinEncoding: true }),
  });
  // 还原 = 丢弃未保存的修改:之前的保存失败提示随之失效(VSCode onDidRevert 同样关掉它)
  dismissSaveFailureNotice(tab.filePath);
  // 读盘期间文件又被外部改写:那次变更事件到达时 tab 还脏,外部同步只查存在不重读(脏 tab 不覆盖)→ 落地后补读一次(VSCode revert
  // 先置为不脏再读盘,期间的变更按不脏的模型排队重载)。外部写盘先于它的事件,事件在还原落地前到达的都已在盘上。
  // 补读在后台,不挡还原的结果
  const applied = r.data;
  void (async () => {
    const again = await (readOpts === undefined ? deps.fs.readFile(tab.filePath) : deps.fs.readFile(tab.filePath, readOpts));
    const now = findEditorFileTabById(useEditorStore.getState().tabs, tab.id);
    if (again.ok && again.data !== applied && now && !now.dirty && now.content === applied) {
      useEditorStore.getState().reloadFromDisk(tab.id, again.data, again.realPath, { encoding: readEncodingOf(again) });
    }
  })().catch(() => undefined);
  return { ok: true, data: undefined };
}

/**
 * Markdown 编辑模式报告有 / 没有没能写进 Markdown 的改动(被改动的块怎么写都与编辑器里不等价,写回了原文;见 MilkdownEditor
 * onUnsavedEdits):tab 保持未保存(保存后仍脏,不把文档当作已保存),出现时提示一次;文案按所在(表格 / 一般结构)区分。
 * BDD: src/__tests__/milkdown-table-editing/
 */
export function reportUnsavedEdits(tabId: string, on: boolean, kind: UnsavedEditsKind = 'block'): void {
  useEditorStore.getState().setUnsavedEdits(tabId, on);
  if (!on) return;
  const key = kind === 'table' ? 'panels.editor.md.table.unsavedEdits' : 'panels.editor.md.unsavedEdits';
  notify.warn(translate(key), { replaceKey: `editor.unsaved-edits:${tabId}` });
}

/**
 * 把编辑器回写的全文写入 tab。`base` 是编辑器最近一次上抛(或挂载时)的内容:store 里该 tab
 * 内容已不等于 base → 期间被别处改过(外部改盘 reloadFromDisk 触发 epoch 重挂载等),不用旧
 * 编辑器的内容覆盖。tab 已关闭 → no-op。
 */
export function applyEditorWriteBack(
  tabId: string,
  markdown: string,
  base: string,
): void {
  const store = useEditorStore;
  const cur = findEditorFileTabById(store.getState().tabs, tabId);
  if (!cur || cur.content !== base) return;
  store.getState().updateContent(tabId, markdown);
}
