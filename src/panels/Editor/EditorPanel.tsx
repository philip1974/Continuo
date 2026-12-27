// M-Editor Step E4:Editor 主容器编排。
// 顶部 EditorHeader(tab 行)+ 模式切换行(SegmentedControl)+ 主体(Milkdown / CodeEditor / Welcome)+ 确认对话框。
//
// mode 路由(决策 #1/#3/#4):
//   activeTab 是 .md → mode=edit:Milkdown;source:CodeEditor markdown;preview:Milkdown readonly
//     (含 frontmatter / wiki-link 的 .md:edit 须先确认,否则落到 source;preview 照常)
//     (较大的 .md:edit / preview 都落到 source,手动切换后按所选模式;BDD: src/__tests__/markdown-large-file/)
//   activeTab 非 .md → 直接 CodeEditor(mode 不显示)
//   activeTab 为 null → Welcome

import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { DockviewPanelApi } from 'dockview-react';
import {
  editorGroupIdsOf,
  getEffectiveMode,
  groupActiveTabIdOf,
  groupTabsOf,
  isTabLeadingBomMarkdown,
  isTabMergeConflict,
  isTabMilkdownTooLarge,
  isTabMilkdownUnsafe,
  isSvgShownAsText,
  isTabOpenInOtherGroup,
  isTabSticky,
  groupTabMruOf,
  onEditorPathChange,
  rewriteMovedPath,
  successorAfterClose,
  useEditorStore,
  usesMilkdownEngine,
  type EditorMode,
} from '@/stores/editor.store';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';
import { EditorGroupIdContext } from './editor-group-context';
import { t as translate, translateCount, useLocale, type TranslationKey } from '@/i18n';
import { isMarkdownPath } from './editor-path-utils';
import { basename } from '@/lib/path-cross';
import { ConfirmDialog } from '@/lib/ConfirmDialog';
import { FILE_NAME_TEXT_CLASS } from '@/lib/untrusted-text';
import { announce } from '@/lib/announce';
import { isInsideMenu } from '@/lib/menu-focus';
import { Button, SegmentedControl, type SegmentedControlOption, type TabCloseSource } from '@/design';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';
import { getDockApi } from '@/shell/dock/dock-api-ref';
import { activateDockPanel } from '@/shell/dock/wrap-panel-close';
import { activateWindow, isWindowActivationSuppressed, raiseWindow } from '@/shell/dock/main-window-focus';
import { focusMountedEditor, keepEditorFocusAcrossRemount, requestEditorFocus } from './editor-focus-registry';
import { EditorHeader, type TabChrome } from './EditorHeader';
import { EditorWelcome } from './EditorWelcome';
import { ImageViewer } from './ImageViewer';
import { contentFingerprint, holdsImageFingerprint, isSvgPath, showsImagePreview } from './editor-image';
import { CodeEditorEngine as CodeEditor, MilkdownEditorEngine as MilkdownEditor, SearchEditorEngine as SearchEditor } from './editor-engine-loaders';
import { isSearchEditorTabPath } from '../SearchEditor/search-editor-serialization';
import { EditorEngineErrorBoundary } from './EditorEngineErrorBoundary';
import { toPreviewMarkdown } from './milkdown-roundtrip-safety';
import { findEditorFileTabById } from './editor-tab-lookup';
import { flushEditorWriteBacks } from './editor-writeback-registry';
import { activeClosedLast, dirtyTabsInBatch, nextBatchCloseStep, type BatchClose } from './tab-batch-close';
import { useStableCallback } from '@/lib/use-stable-callback';
import { rebindEditorRoots } from './editor-root-registry';
import { usePanelHostWindow } from '@/shell/dock/panel-host-window';
import {
  applyEditorWriteBack,
  EDITOR_DISK_CHANGED,
  EDITOR_UNTITLED,
  pendingSavesOf,
  reportUnsavedEdits,
  revertFile,
} from './editor-file-actions';
import { onSaveChainMove } from './save-chain';
import { saveTabAs } from './save-as';
import { editorTabTitle } from './untitled';
import { openConflictCompare } from './conflict-compare';
import { editorFileDeps, saveAsDeps } from './editor-file-deps';
import { useAutoSave } from './useAutoSave';
import { resolveAutoSave, savesOnClose, useAutoSaveSettings } from './auto-save-config';
import { NO_ACTIVE_TAB, useEditorFile } from './useEditorFile';
import { blockedLinkScheme, isOverlongExternalLink, resolveLink } from './link-resolve';
import { notifyBlockedLinkScheme, notifyLinkTooLong, openExternalLink } from './external-link-open';
import { followMarkdownFileLink, linkRootFolder } from './markdown-link-follow';
import { startDebugDecorationSync } from './decorations/debug-decoration-sync';
import type { EditorTab } from '@/stores/editor.store';
import { notifyFailure, notifyThrownError } from '@/notifications/notify-thrown-error';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import { notifyRevertFailed, notifySaveFailed } from '@/notifications/notify-open-failed';
import { openOsDroppedFiles } from './os-file-drop';
import { dockTakesContentDrop, isExplorerShiftDropInGroup, openExplorerShiftDrop } from '@/shell/dock/explorer-editor-drop';
import { isOsFileDrop } from './editor-media-drop';
import type { NotifyAction } from '@/notifications/notify';
import { isModalOpenFor, winningCommandFor, withDefaultCommands } from '@/plugins/command-palette/useCommandHotkeys';
import { coApp } from '@/plugins/co-app';
import { editorCommandSpecs, focusActiveEditorGroup, openAdjacentEditor, registerEditorPanelActions, revealNextNonStickyEditor, registerMarkdownModeAction, noteMarkdownModeRequest, saveHotkeyLabel, SAVE_AS_COMMAND, SAVE_COMMAND, NEXT_EDITOR_COMMAND_ID, PREVIOUS_EDITOR_COMMAND_ID, type CloseDocsPartial } from './editor-commands';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';

/** 面板就地处理的命令(保存 / 另存为 / 下一个 / 上一个编辑器)。 */
const PANEL_COMMAND_IDS: ReadonlySet<string> = new Set([
  SAVE_COMMAND.id,
  SAVE_AS_COMMAND.id,
  NEXT_EDITOR_COMMAND_ID,
  PREVIOUS_EDITOR_COMMAND_ID,
]);
/** 面板就地处理的命令的约定默认键:命令尚未注册时兜底,已注册以注册的 spec 为准。 */
const PANEL_DEFAULT_COMMANDS = editorCommandSpecs(detectPlatform()).filter((c) => PANEL_COMMAND_IDS.has(c.id));

/**
 * 保存失败时通知上附「另存为… / 重试」的错误(VSCode textFileSaveErrorHandler:一般写入错误给 Retry / Save As…):目标位置不存在 /
 * 被换成目录 / 父路径不是目录 / 无权限 / 只读卷 / 磁盘满 / IO 错误。外部修改与写保护另有确认框,不在此列。
 * BDD: src/__tests__/editor-save-as/
 */
const SAVE_FAILURE_ACTION_CODES: ReadonlySet<string> = new Set([
  ERROR_CODES.FS_NOT_FOUND,
  ERROR_CODES.FS_NOT_FILE,
  ERROR_CODES.FS_NOT_DIRECTORY,
  ERROR_CODES.FS_DENIED,
  ERROR_CODES.FS_READONLY_FS,
  ERROR_CODES.FS_NO_SPACE,
  ERROR_CODES.FS_SAVE_ORIGINAL_DAMAGED,
  ERROR_CODES.FS_IO,
]);

// 编辑区本身(随 tab 换 id 整体重挂载的视图里接收键入 / 承接焦点的部分):CodeMirror 的 contentDOM(含 Milkdown 代码块)、
// ProseMirror 根、只读预览 / 图片视图的落点。查找框等同组内其它控件不算(见改名后交还焦点)。
const EDITOR_SURFACE_SELECTOR = '.cm-content, .ProseMirror, [data-editor-focus-target]';

// i18n(I14):模式切换 label 走 catalog —— 此前硬编码英文 'Edit'/'Source'/'Preview',
// zh/ko 工具栏显英文且不随 locale 切换。id 稳定,label 在组件内用 useT 生成(响应 locale)。
const MODE_IDS: readonly EditorMode[] = ['edit', 'source', 'preview'];

// perf E2:两套编辑引擎各自懒加载 —— CodeEditor(CodeMirror + 语言包)与 MilkdownEditor
// (Crepe/ProseMirror/katex)不再一起进 Editor chunk:Welcome 不加载任何引擎,代码文件不加载
// Milkdown,Markdown edit/preview 不加载 CodeEditor。组件取自共享加载器(preloadableLazy):启动按会话预取、
// openFile({line}) / 首次打开文件的预热与这里共用同一 promise;已加载则首次挂载即同步渲染。
// chunk 加载失败由 EditorEngineErrorBoundary 接住;重试换 key 重挂,失败不缓存 → 重新加载。

/** 文案模板 {name} 占位的拆分标记(不会出现在 catalog 文案里)。 */
const NAME_SLOT = '\u0000name\u0000';

/**
 * 确认框说明:把文件名以 <code> 插到文案的 {name} 占位处 —— 位置与助词由各语言文案决定(韩语「{name} 파일은…」),
 * 不在组件里固定「文件名 + 空格 + 文案」。拆分做法同 AgentAuthPrompt 的 UNTRUSTED_SLOT。
 */
function withCodeName(key: TranslationKey, name: string): ReactNode {
  const [before = '', after = ''] = translate(key, { name: NAME_SLOT }).split(NAME_SLOT);
  return (
    <>
      {before}
      <code className="text-fg">{name}</code>
      {after}
    </>
  );
}

/** 合并确认框里最多逐行列出的文件名数(同关窗确认框 / 删除确认框,VSCode MAX_CONFIRM_FILES),其余一行概括。 */
const UNSAVED_LIST_MAX_NAMES = 10;

/**
 * 本组的确认框(覆盖 / 写保护 / 还原 / 关闭脏文件 / Markdown 编辑模式确认)要打开、而组面板被同 dock 组的终端等面板挡住(不可见)
 * → 先把本组面板切到前台再弹:确认框画在组面板里,不切过来就看不见,用户切回时才冒出过时的框(第 130 轮:焦点在终端时 ⌘S 遇磁盘
 * 冲突;关闭所有编辑器的脏文件确认同理)。无需确认的保存照常写盘、不切换。VSCode 的保存冲突是非模态通知,不会藏起来。
 * 放在确认框之前的兄弟位置:它的 layout effect 先于确认框 Modal 的 layout effect 执行,Modal 打开时面板已可见、初始焦点进得去;
 * 原焦点随被挡住的面板一起看不见了(终端)→ 先移到本组面板根;确认框关闭(确认或取消)后 Modal 把焦点还给组根,此时再交给本组
 * 活动编辑器的文本区(无活动 tab → 留在组根),接着打字进编辑器(第 131 轮;VSCode 模态框关闭后焦点回活动编辑器)。
 * 组面板在另一个窗口(编辑器组都在 popout 子窗、从主窗关闭所有编辑器 / 全部保存)→ 确认框弹在那个窗口:用户发起 → 激活该窗口
 *(activateWindow);程序来源(插件执行命令;activatesRef 由弹出确认框的那次入口记下,见 notePromptSource)→ 只移到最上层(raiseWindow),同打开文件的窗口规则
 *(第 131 轮;VSCode 对话框显示在获焦窗口上,Continuo 的确认框画在组面板里,改为把组所在窗口带到前台)。
 */
function RevealGroupForPrompt({
  open,
  groupId,
  rootRef,
  activatesRef,
}: {
  readonly open: boolean;
  readonly groupId: string;
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly activatesRef: RefObject<boolean>;
}) {
  const movedFocusRef = useRef(false);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!open) {
      if (!movedFocusRef.current) return;
      movedFocusRef.current = false;
      // 关闭后焦点已被别的流程移到组外(如关闭确认后焦点交给别的组)→ 不抢
      if (!root || !focusWithinOrLost(root.ownerDocument, root)) return;
      // 只在活动 tab 此刻有挂载的编辑器时请求:它随确认(「不保存」/ 保存后关闭)被关掉 → 作废,不留给之后再打开的同一文件
      //(第 132 轮);确认后活动 tab 换了、新视图还没登记 → 不请求也不作废关闭流程为它发的请求(第 133 轮)
      const tabId = groupActiveTabIdOf(useEditorStore.getState(), groupId);
      if (tabId !== null) focusMountedEditor(tabId, groupId);
      return;
    }
    const win = root?.ownerDocument.defaultView;
    if (activatesRef.current) activateWindow(win);
    else raiseWindow(win);
    const panel = getDockApi()?.getPanel(groupId);
    if (!panel || panel.api.isVisible !== false) return;
    activateDockPanel(panel);
    const prev = root?.ownerDocument.activeElement as HTMLElement | null | undefined;
    if (!root || !prev || root.contains(prev)) return;
    if (prev === root.ownerDocument.body || !prev.isConnected || prev.getClientRects().length === 0) {
      root.focus();
      movedFocusRef.current = true;
    }
  }, [open, groupId, rootRef, activatesRef]);
  return null;
}

/** 合并确认框正文:逐行文件名(列表样式同资源管理器删除确认)+ 丢失提示。 */
function UnsavedFileList({ paths }: { readonly paths: readonly string[] }) {
  const names = paths.slice(0, UNSAVED_LIST_MAX_NAMES).map((p) => editorTabTitle(p));
  const more = paths.length - names.length;
  return (
    <>
      <ul className="mb-2 list-none">
        {names.map((n, i) => (
          <li key={i} className={`${FILE_NAME_TEXT_CLASS} text-fg`}>
            {n}
          </li>
        ))}
        {more > 0 && <li>{translateCount('dialog.unsaved_close.more', more)}</li>}
      </ul>
      <p>{translate('dialog.unsaved_close.detail')}</p>
    </>
  );
}

export interface EditorPanelProps {
  /** dockview 面板 api(经 PanelHost 传入;测试直接渲染时缺省)。id = 本面板的编辑器组 id。 */
  readonly api?: Pick<DockviewPanelApi, 'onDidLocationChange'> & { readonly id?: string };
}

/**
 * 组内关闭的脏确认按「文档」判定:仍在别的组打开的文档关掉这一个编辑器不丢修改(VSCode 同),不弹确认。
 */
function groupTabsForClose(groupId: string): readonly { id: string; filePath: string; dirty: boolean }[] {
  const s = useEditorStore.getState();
  return groupTabsOf(s, groupId).map((t) => ({
    id: t.id,
    filePath: t.filePath,
    dirty: t.dirty && !isTabOpenInOtherGroup(s, t.id, groupId),
  }));
}

/**
 * 各编辑器组面板里开着的保存失败覆盖确认框(写保护「覆盖」/ 磁盘已被外部修改)属于哪些 tab:关闭批次(⌘W、关闭编辑器组、全部关闭)
 * 等这些框结束再判脏 —— 框可能开在别的组(全部关闭跨组、同一文档在两个组里打开)。面板在 layout effect 里登记(同一次提交里先于各
 * 面板的等待 effect),变化时通知各面板重查。
 */
const openSaveDialogs = new Map<object, readonly string[]>();
const saveDialogListeners = new Set<() => void>();
function setOpenSaveDialogs(owner: object, ids: readonly string[]): void {
  if (ids.length > 0) openSaveDialogs.set(owner, ids);
  else if (!openSaveDialogs.delete(owner)) return;
  for (const listener of [...saveDialogListeners]) listener();
}
const saveDialogOpenFor = (ids: readonly string[]): boolean =>
  [...openSaveDialogs.values()].some((open) => open.some((id) => ids.includes(id)));

/**
 * 各组面板里等保存结束后再关闭的 tab(onTabsCloseRequest 遇到进行中的保存)。关闭编辑器组 / 全部关闭(confirmCloseDocs,可能在别的组
 * 面板)开始时把其中的同一文档吸收过去:同一次关闭只问一次,不再两个「是否保存」叠放(否则上层「不保存」后下层框残留)。
 */
const tabCloseWaits = new Set<{ readonly owner: object; ids: readonly string[] }>();
function absorbTabCloseWaits(ids: readonly string[]): void {
  for (const wait of tabCloseWaits) wait.ids = wait.ids.filter((id) => !ids.includes(id));
}
// 等保存结束再关闭期间,链里的另存为只改文件名大小写把 tab 换了 id → 关闭跟着换成新 id(否则按旧 id 什么也没关,关闭被吞掉)
onSaveChainMove((from, to) => {
  for (const wait of tabCloseWaits) if (wait.ids.includes(from)) wait.ids = wait.ids.map((id) => (id === from ? to : id));
});

/** 确认框所指文档(弹框时是脏的)变干净或 tab 消失 → 收起该框;带关闭批次的按最新状态继续。返回退订。 */
function dismissWhenResolved<B>(
  candidate: { readonly id: string; readonly batch?: B } | null,
  dismiss: () => void,
  advance: (batch: B) => void,
): (() => void) | undefined {
  if (!candidate) return undefined;
  const dirtyOf = (): boolean | undefined => findEditorFileTabById(useEditorStore.getState().tabs, candidate.id)?.dirty;
  if (dirtyOf() !== true) return undefined; // 弹框时就不脏(对干净文档的强制保存)→ 不管
  let done = false;
  return useEditorStore.subscribe(() => {
    if (done || dirtyOf() === true) return;
    done = true;
    dismiss();
    if (candidate.batch) advance(candidate.batch);
  });
}

export function EditorPanel({ api }: EditorPanelProps = {}) {
  // 本面板 = 一个编辑器组(多实例编辑器面板;BDD: src/__tests__/editor-groups/)。
  const groupId = api?.id ?? PRIMARY_EDITOR_GROUP_ID;
  // 只订阅 active tab 对象(打磨 R27,延续 R22-R24 正文热路径收敛)。editor store
  // 的 updateContent/reloadFromDisk/markSaved 只替换被改的 tab 对象 → 非 active tab
  // 变化时 active tab 引用不变 → selector 返同一对象 → EditorPanel 主体不重渲;
  // active tab 变化(含切换/正文编辑)→ 新对象 → 正常重渲。tab 栏 chrome 由
  // EditorHeader 自己窄订阅,不依赖这里。
  const activeTab = useEditorStore(
    (s): EditorTab | null =>
      findEditorFileTabById(s.tabs, groupActiveTabIdOf(s, groupId)),
  );
  // 恢复出的组面板(dock 布局里的 editor:N)挂载时确保组存在;拆分新建的组已先建好。
  useEffect(() => useEditorStore.getState().ensureGroup(groupId), [groupId]);
  const locale = useLocale(); // i18n(I14):订阅 locale,模式切换 label 随语言更新
  const modeOptions = useMemo(
    () => {
      void locale; // deps:translate 内部按当前 locale 取值
      const options = new Array<SegmentedControlOption<EditorMode>>(
        MODE_IDS.length,
      );
      for (let i = 0; i < MODE_IDS.length; i += 1) {
        const id = MODE_IDS[i]!;
        options[i] = {
          id,
          label: translate(`panels.editor.mode.${id}`),
        };
      }
      return options;
    },
    [locale],
  );
  const mode = useEditorStore((s) => s.mode);
  const setMode = useEditorStore((s) => s.setMode);
  const updateContent = useEditorStore((s) => s.updateContent);
  const closeStoreTab = useEditorStore((s) => s.closeTab);
  // 面板内关闭 tab(⌘W / × / 关闭确认框 / 右键批量关闭)的唯一入口,一批一起判定(按全部关完后的活动 tab 聚焦,
  // 不按中途的):关闭前焦点在本面板里(编辑区 / tab 行 / 本面板的确认框)或已丢到 body 时 ——
  // - 关掉了活动 tab → 新的活动 tab 的编辑器获焦(VSCode:关闭活动编辑器后同组新的活动编辑器获焦);
  // - 只关掉非活动 tab → 仅当焦点随被关的标签一起丢失(右键菜单关闭先把焦点还给被右键的 tab)时交给本组活动编辑器
  //   (VSCode 同点 ×),焦点仍在编辑区 / 其它标签上不动。
  // 焦点在面板外(如 Explorer)不动焦点。BDD: src/__tests__/focus-after-close/、src/__tests__/tab-context-menu/
  const rootRef = useRef<HTMLDivElement>(null);
  // 面板所在窗口(popout 弹出 / 收回后变化,随面板 onDidLocationChange 更新);挂载后取根元素所在文档的窗口。
  // popout 弹出 / 收回只移动面板 DOM、不重挂编辑器:移动落定后(同终端拖放 topic-25 的 microtask)先让已挂载的
  // CodeMirror / ProseMirror 按所在文档重绑 root,否则子窗里仍按主窗文档取选区。BDD: src/__tests__/editor-popout-root/
  // hostWindow 用途:onFocusChange / onWindowChange 的「窗口失焦」看编辑器所在的窗口(popout 子窗里的编辑器看子窗);
  // tab 栏 / 欢迎页的尺寸观察按所在窗口重建。
  const hostWindow = usePanelHostWindow(api, rootRef, rebindEditorRoots);
  // 正在由 tab 上的 Delete 关闭的 tab id(closeTabFromUi 同步调用期间)
  const keyboardCloseRef = useRef<string | null>(null);
  const closeTabs = useCallback(
    (ids: readonly string[]) => {
      const root = rootRef.current;
      const closesActive = ids.some((id) => id === groupActiveTabIdOf(useEditorStore.getState(), groupId));
      const refocus = root !== null && focusWithinOrLost(root.ownerDocument, root);
      const keyboardClose = keyboardCloseRef.current !== null && ids.includes(keyboardCloseRef.current);
      for (const id of activeClosedLast(ids, groupActiveTabIdOf(useEditorStore.getState(), groupId))) closeStoreTab(id, groupId);
      if (!refocus) return;
      const s = useEditorStore.getState();
      // 组随最后一个 tab 关闭(closeEmptyGroups)→ 焦点交给新的活动组(最近使用的组;它也是空组 → 落到空编辑器组根)。
      // 先激活它的 dock 面板:否则随后 dock 移除本组时才把它设为活动面板,dockview 重挂其内容,刚给的焦点掉到 body。
      // 该 dock 组正显示的是别的面板(冲突比较 / 设置页 / 终端)时不切走它,焦点交给它(VSCode:MRU 组正显示的编辑器不变)。
      if (!editorGroupIdsOf(s).includes(groupId)) {
        focusActiveEditorGroup(root.ownerDocument);
        return;
      }
      const next = groupActiveTabIdOf(s, groupId);
      // tab 上按 Delete 关闭且组里还有 tab:焦点留在 tab 栏(design TabNav 下一帧移到相邻 tab;WAI-ARIA APG tabs)
      if (keyboardClose && next !== null) return;
      // 关掉的是最后一个 tab → 焦点留在空编辑器组(面板根,tabIndex=-1),不随卸载的编辑区掉到 body(VSCode 同)。
      const focusNext = () => (next === null ? root.focus() : requestEditorFocus(next, groupId));
      if (closesActive) {
        focusNext();
        return;
      }
      // 标签在本次提交(useSyncExternalStore 同步优先级,微任务内)里才移除:下一帧再看焦点是否丢了。
      requestAnimationFrame(() => {
        if (focusWithinOrLost(root.ownerDocument, null)) focusNext();
      });
    },
    [closeStoreTab, groupId],
  );
  const acceptUnsafeEdit = useEditorStore((s) => s.acceptUnsafeEdit);
  const unlockUnsafeSource = useEditorStore((s) => s.unlockUnsafeSource);
  const confirmMilkdownUnsafe = useEditorStore((s) => s.confirmMilkdownUnsafe);
  const acceptLargeMilkdown = useEditorStore((s) => s.acceptLargeMilkdown);
  // 引擎重试代数:重试换 key 重挂错误边界,引擎重新加载(失败的加载不缓存)。
  const [engineRetry, setEngineRetry] = useState(0);
  const retryEngine = useCallback(() => setEngineRetry((n) => n + 1), []);
  const effective = getEffectiveMode(activeTab);
  const activeIsMarkdown = activeTab !== null && isMarkdownPath(activeTab.filePath);
  // 较大的 Markdown 且未手动选过编辑 / 预览:编辑 / 预览落到源码(窗口级 mode 不改),顶部一行提示
  const largeMarkdown = activeIsMarkdown && isTabMilkdownTooLarge(activeTab) && !activeTab.milkdownLargeAccepted;
  const forcedLarge = largeMarkdown && mode !== 'source';
  // 实际模式与所选不同、又不是因为文档较大 → 是不安全的 Markdown(与引擎选择同一结论;待确认期间沿用上一版的不安全结论)
  const forcedSource = effective !== mode && !forcedLarge;
  // 手动切到编辑 / 预览后正在渲染的较大文件(tab id):提示换成「正在渲染」,Milkdown 就绪后收起
  const [renderingLarge, setRenderingLarge] = useState<string | null>(null);
  const handleViewReady = useCallback(() => setRenderingLarge(null), []);

  const { saveActive, saveTab, openFileByPath } = useEditorFile();

  // markdown link 点击路由(issue #25):Cmd/Ctrl+click on <a> → MilkdownEditor(源码模式:CodeEditor 里 Cmd/Ctrl+click
  // 链接)上抛 href → 这里用 resolveLink 决定走 IDE 内打开还是系统外链。
  // 相对路径以当前 activeTab.filePath 所在目录为基底;`#片段` 打开后定位到标题 / 行(BDD: src/__tests__/markdown-anchor-links/)。
  const handleLinkClick = useCallback(
    (href: string) => {
      const currentPath = activeTab?.filePath ?? null;
      const target = resolveLink(href, currentPath, linkRootFolder(currentPath));
      if (!target) {
        // 不安全 / 未知 scheme(javascript: / file: / 自定义协议 …):说明为什么没反应(VSCode 对不允许的 scheme 同样给出提示);
        // 同一 scheme 只留一条。
        const scheme = blockedLinkScheme(href);
        if (scheme !== null) notifyBlockedLinkScheme(scheme);
        else if (isOverlongExternalLink(href)) notifyLinkTooLong();
        return;
      }
      if (target.kind === 'file') {
        // a11y(A127,A117 同族):本地文件链接打开须检查 FileOpResult.ok + catch reject,否则目标不存在/读取失败时无反馈。
        // 文件夹 → 资源管理器中显示;不存在 → 试补 `.md`(见 markdown-link-follow)。
        void followMarkdownFileLink(target, currentPath, openFileByPath);
      } else {
        // a11y(A117,A50/A116 同族):外链打开须检查 IpcResult.ok + catch reject,否则 URL 被
        // 白名单拒绝或系统打开失败时无 toast/live 反馈,用户只感知链接「没反应」。
        openExternalLink(target.url);
      }
    },
    [activeTab?.filePath, openFileByPath],
  );
  // 自动保存:活动 tab 的生效模式(files.autoSave + Markdown 语言级覆盖,都受 SettingsPanel 控制;BDD: src/__tests__/files-auto-save/)
  const autoSaveSettings = useAutoSaveSettings();
  const autoSave = resolveAutoSave(activeTab?.filePath ?? null, autoSaveSettings);

  // 关闭脏 tab 二次确认。closeCandidate 用轻量 TabChrome(打磨 R23:不持完整
  // EditorTab/content,确认框只需 filePath,关闭只需 id)。
  // batch:所属的批量关闭进度(右键「全部关闭」等;单个关闭也是一批只含它自己),确认后接着推进。
  const [closeCandidate, setCloseCandidate] = useState<(TabChrome & { readonly batch: BatchClose }) | null>(null);
  // 一批里多于 1 个脏 tab:合并确认框(VSCode showSaveConfirm「是否要保存对以下 N 个文件的更改?」全部保存 / 不保存 / 取消)。
  const [multiCloseCandidate, setMultiCloseCandidate] = useState<{
    readonly paths: readonly string[];
    /** 框里列出的 tab(与 paths 同序);全部变干净时自动继续关闭。 */
    readonly ids: readonly string[];
    readonly batch: BatchClose;
    /** 这批里关闭时直接自动保存的脏 tab(不列入框;选「不保存」时仍逐个自动保存)。 */
    readonly autoIds: readonly string[];
  } | null>(null);

  // 关闭编辑器组 / 全部关闭(跨组)前对要关闭的脏文档的确认(confirmCloseDocs):一个文件「保存 / 不保存 / 取消」,多个文件合并框
  //「全部保存 / 不保存 / 取消」—— 与关闭脏 tab 同一套确认框文案。resolve 给出选择;框开着时再来一次 / 面板卸载 → 前一次按取消结算。
  /** clean = 框里列出的都在别处变干净、框自动收起(不是用户同意丢弃)。 */
  type DocsCloseChoice = 'save' | 'discard' | 'cancel' | 'clean';
  const [docsCloseCandidate, setDocsCloseCandidate] = useState<{
    readonly paths: readonly string[];
    readonly ids: readonly string[];
    readonly resolve: (choice: DocsCloseChoice) => void;
    /** 调用方的关闭集合此刻是否仍含该文档(关组:是否仍只在本组打开);缺省 = 仍打开即随之关闭。 */
    readonly stillClosing?: (id: string) => boolean;
  } | null>(null);
  const docsCloseCandidateRef = useRef(docsCloseCandidate);
  docsCloseCandidateRef.current = docsCloseCandidate;
  // 只结算屏幕上这个框对应的那次确认:新的一次确认已把 ref 换上、框还没重画时,旧框上的点击不能落到新候选上(对没列出的文档「不保存」)
  type DocsCloseCandidate = NonNullable<typeof docsCloseCandidate>;
  const settleDocsClose = useStableCallback((choice: DocsCloseChoice, shown: DocsCloseCandidate) => {
    const c = docsCloseCandidateRef.current;
    if (c !== shown) return;
    setDocsCloseCandidate(null);
    c?.resolve(choice);
  });
  // confirmCloseDocs 等「保存结束」的等待:面板卸载(组被移走 / 被另一条关闭命令关掉)时放行,否则那条命令永远悬着
  const docsCloseWaitsRef = useRef(new Set<() => void>());
  const docsCloseUnmountedRef = useRef(false);
  useEffect(() => {
    docsCloseUnmountedRef.current = false;
    const waits = docsCloseWaitsRef.current;
    return () => {
      docsCloseUnmountedRef.current = true;
      docsCloseCandidateRef.current?.resolve('cancel');
      for (const done of [...waits]) done();
    };
  }, []);

  // 自动保存:按活动 tab 的生效模式(默认 Markdown 停手 2 秒、代码不自动保存)。按 tabId 保存,切走/卸载时
  // flush pending,避免连续输入后立即切 tab 丢失整段编辑。
  // 关闭脏 tab 的「放弃修改?」确认框开着时暂停:否则停留超过 delay 会把待放弃的内容写盘。
  // !enabled 取消已排队的保存;取消确认后 enabled 恢复,仍脏照常重新排队。
  const autoSavePaused = closeCandidate !== null || multiCloseCandidate !== null || docsCloseCandidate !== null;
  useAutoSave(saveTab, {
    enabled: autoSave.mode !== 'off' && !autoSavePaused,
    delayMs: autoSave.mode === 'afterDelay' ? autoSave.delayMs : null,
    saveOn: autoSave.mode === 'onFocusChange' ? 'focusChange' : autoSave.mode === 'onWindowChange' ? 'windowChange' : null,
    paused: autoSavePaused,
    settings: autoSaveSettings,
    rootRef,
    hostWindow,
    groupId,
  });

  // 外部进程修改文件时自动同步 non-dirty tab:useExternalFileSync 由常驻 MainApp 承载(见 App.tsx)。

  useEffect(() => startDebugDecorationSync(), []);


  // 打磨 P2-BL:显式保存遇磁盘被外部改过(EDITOR_DISK_CHANGED)→ 确认覆盖,不静默写。
  // 轻量 TabChrome 子集(确认框只需 filePath,覆盖只需 id),同 closeCandidate。
  // batch:来自关闭脏 tab 时选「保存」—— 覆盖写盘 / 放弃并重新加载成功后接着推进这批关闭(VSCode 组内批量关闭同);
  // 失败 / 取消 → 整批结束,一个都不关。
  const [overwriteCandidate, setOverwriteCandidate] = useState<
    (Pick<TabChrome, 'id' | 'filePath'> & { readonly batch?: BatchClose }) | null
  >(null);
  // 保存遇写保护文件(FS_READONLY)→ 确认「覆盖 / 取消」(VSCode「File is write-protected … Overwrite」):覆盖 =
  // 带 overwriteReadonly 重试(主进程去掉写保护再写)。force:来自外部修改的「仍然覆盖」—— 重试时同样跳过磁盘比较。
  // BDD: src/__tests__/save-readonly-file/
  const [readonlyCandidate, setReadonlyCandidate] = useState<
    | (Pick<TabChrome, 'id' | 'filePath'> & { readonly batch?: BatchClose; readonly force?: boolean })
    | null
  >(null);

  // 还原文件会丢掉未保存修改且无法撤销(磁盘版本只能以源码模式显示,编辑视图随之卸载;见 revertLeavesMilkdown)→ 先确认
  //(破坏性,初始焦点在取消)。确认框开着时又来一次 / 面板卸载 → 前一次按取消结算。BDD: src/__tests__/editor-revert-file/
  const [revertCandidate, setRevertCandidate] = useState<{
    readonly filePath: string;
    readonly resolve: (ok: boolean) => void;
  } | null>(null);
  const revertCandidateRef = useRef(revertCandidate);
  revertCandidateRef.current = revertCandidate;
  const confirmRevertLosingUndo = useCallback(
    (tab: EditorTab) =>
      new Promise<boolean>((resolve) => {
        revertCandidateRef.current?.resolve(false);
        setRevertCandidate({ filePath: tab.filePath, resolve });
      }),
    [],
  );
  const settleRevert = (ok: boolean) => {
    const c = revertCandidateRef.current;
    setRevertCandidate(null);
    c?.resolve(ok);
  };
  useEffect(() => () => revertCandidateRef.current?.resolve(false), []);

  // 弹确认框的来源(RevealGroupForPrompt:确认框在别的窗口时激活还是只移到最上层)。每个可能弹确认框的入口在同步段记下
  //(isWindowActivationSuppressed;异步流程的后续步骤沿用入口记下的):全局命令经 panelActions(bySource)、通知按钮(重试 / 另存为)、
  // tab 栏关闭、模式切换控件 / 横幅 / markdown.switchTo*Mode。不记的入口会读到上一次动作留下的来源(第 132 轮:插件全部保存后用户点
  //「重试」,覆盖确认所在窗口只被移到最上层)。
  const promptActivatesRef = useRef(true);
  const notePromptSource = useStableCallback(() => {
    promptActivatesRef.current = !isWindowActivationSuppressed();
  });
  const fromToast = (run: () => Promise<unknown>): void => {
    notePromptSource();
    void run();
  };

  // 另存为(⇧⌘S;无标题文件的保存同样走这里;BDD: src/__tests__/editor-save-as/):取消 → false,不提示;失败 → 「保存失败
  // <文件名>:<原因>」附「另存为…」(重新选位置)。返回保存到的路径(= tab 的新 id);未保存 → null。
  // 焦点:成功 → 新 id 的编辑器获焦(换 id 后视图重挂载,原生对话框关闭后焦点回不到已卸载的旧视图;视图状态随 retargetTab 迁移);
  // 取消 → 回原编辑器。refocus: false = 来自关闭时的「保存」(tab 随后关闭,由关闭流程交接焦点)。
  const saveAsTab = useStableCallback(async (tabId: string, refocus = true): Promise<string | null> => {
    const tab = findEditorFileTabById(useEditorStore.getState().tabs, tabId);
    if (!tab) return null;
    try {
      const r = await saveTabAs(tabId, saveAsDeps, groupId);
      if (r.ok) {
        if (refocus) focusAfterSaveAs(r.data ?? tabId);
        return r.data;
      }
      notifySaveFailed(
        editorTabTitle(tab.filePath),
        r,
        [{ label: translate('editor.save_as_action'), run: () => fromToast(() => saveAsTab(tabId)) }],
        tab.filePath,
      );
    } catch (err) {
      notifyThrownError(err);
    }
    return null;
  });

  // 只聚焦本组仍在显示的那个 tab(全部保存时另存的可能是后台 tab —— 不为它抢焦点);焦点已被移到面板外(非模态对话框期间点了
  // 终端等)→ 不抢。焦点停在本面板 / 已丢到 body(旧视图卸载、通知按钮随通知移除)才交给编辑器。
  const focusAfterSaveAs = useStableCallback((tabId: string) => {
    const root = rootRef.current;
    if (root === null || !focusWithinOrLost(root.ownerDocument, root)) return;
    if (groupActiveTabIdOf(useEditorStore.getState(), groupId) === tabId) requestEditorFocus(tabId, groupId);
  });

  // 另存为本组的活动文件 tab(给 tabId → 该文档,冲突比较差异 tab 里的另存为;无 → 无操作)。
  const activePanelSaveAs = useStableCallback(async (tabId?: string): Promise<string | null> => {
    const s = useEditorStore.getState();
    const id = tabId ?? groupActiveTabIdOf(s, groupId);
    return id !== null && findEditorFileTabById(s.tabs, id) ? saveAsTab(id) : null;
  });

  // 保存失败的统一出口:无标题文件 → 另存为(来自关闭时的「保存」→ 保存成功后接着推进这批关闭);写保护 → 覆盖确认;其它 →
  //「保存失败 <文件名>:<原因>」,写入类错误附「另存为… / 重试」(重试 = 同一次保存再来一遍,带上已确认的覆盖)。
  const onSaveFailed = useStableCallback(
    (
      target: Pick<TabChrome, 'id' | 'filePath'>,
      r: { readonly code: string; readonly message?: string },
      flags: { readonly batch?: BatchClose; readonly force?: boolean } = {},
    ) => {
      if (r.code === EDITOR_UNTITLED) {
        const batch = flags.batch;
        void saveAsTab(target.id, !batch).then((saved) => {
          // 另存后 tab 换了 id:这批关闭里的旧 id 换成新 id 再推进
          if (saved === null || !batch) return;
          const remap = (ids: readonly string[]) => ids.map((id) => (id === target.id ? saved : id));
          advanceBatchClose({ ...batch, rest: remap(batch.rest), closeIds: remap(batch.closeIds) });
        });
        return;
      }
      if (r.code === ERROR_CODES.FS_READONLY) {
        setReadonlyCandidate({ id: target.id, filePath: target.filePath, ...flags });
        return;
      }
      notifySaveFailed(
        editorTabTitle(target.filePath),
        r,
        saveFailureActions(target.id, r.code, flags.force === true),
        target.filePath,
      );
    },
  );
  const saveFailureActions = useStableCallback(
    (tabId: string, code: string, force: boolean): NotifyAction[] | undefined =>
      SAVE_FAILURE_ACTION_CODES.has(code)
        ? [
            { label: translate('editor.save_as_action'), run: () => fromToast(() => saveAsTab(tabId)) },
            { label: translate('editor.retry_save'), run: () => fromToast(() => retrySave(tabId, force)) },
          ]
        : undefined,
  );
  // 「重试」:按同一 tab 再保存一次(tab 已关 → 无操作);结果处理同显式保存。
  const retrySave = useStableCallback(async (tabId: string, force: boolean) => {
    const target = findEditorFileTabById(useEditorStore.getState().tabs, tabId);
    if (!target) return;
    try {
      flushEditorWriteBacks([tabId]);
      const r = await saveTab(tabId, force ? { force: true } : undefined);
      if (r.ok) return;
      if (r.code === EDITOR_DISK_CHANGED) setOverwriteCandidate({ id: target.id, filePath: target.filePath });
      else onSaveFailed(target, r, { force });
    } catch (err) {
      notifyThrownError(err);
    }
  });

  // 显式保存(Cmd+S 或 toolbar)
  const handleSave = useCallback(async () => {
    const s = useEditorStore.getState();
    const target = findEditorFileTabById(s.tabs, groupActiveTabIdOf(s, groupId));
    const r = await saveActive(target?.id);
    if (!r.ok) {
      // 没有可保存的 tab(无编辑器 tab 时按 ⌘S):VSCode 静默,不弹错误。真实保存失败仍提示。
      if (r.code === NO_ACTIVE_TAB) return;
      if (r.code === EDITOR_DISK_CHANGED && target) {
        setOverwriteCandidate({ id: target.id, filePath: target.filePath });
        return;
      }
      // i18n(I7,复查 P1):TAB_NOT_FOUND / FS_* 都到
      // 这里,r.message 是 main/动作层的 raw(FS_* 英文)→ 双向泄漏。
      // 按 code 经 catalog 本地化(单一来源 localizeErrorByCode),未收录 code 回退原 message。
      // 有目标 tab → 带文件名(保存失败 <name>:<原因>);无 → 只有原因。
      if (target) onSaveFailed(target, r);
      else notifyFailure(r);
    }
  }, [saveActive, onSaveFailed, groupId]);
  // 全部保存(⌥⌘S)的单个 tab(见 EditorPanelActions.saveTabForSaveAll):失败处理同显式保存;本次全部保存已弹过确认框
  //(allowPrompt = false)→ 外部修改 / 写保护也只按 code 提示,不叠第二个框。
  const saveTabForSaveAll = useStableCallback(async (tabId: string, allowPrompt: boolean, onlyIfDirty = false): Promise<boolean> => {
    const target = findEditorFileTabById(useEditorStore.getState().tabs, tabId);
    if (!target) return false;
    // onlyIfDirty(全部保存传):轮到执行时已不脏(自动保存写盘在途、这次排在它后面)→ 不再写一遍
    const r = await saveTab(tabId, onlyIfDirty ? { onlyIfDirty: true } : undefined);
    if (r.ok) return false;
    // 无标题文件:弹另存为对话框(saveTabWithPrompts;全部保存自己逐个另存无标题文件,见 saveAllEditors),不算本次的确认框
    if (r.code === EDITOR_UNTITLED) {
      await saveAsTab(tabId);
      return false;
    }
    if (!allowPrompt) {
      // 磁盘冲突的说明里写着保存键:填当前生效绑定(不填 → 占位符守卫退回主进程的英文原文与完整路径)
      const params = r.code === EDITOR_DISK_CHANGED ? { hotkey: saveHotkeyLabel() } : undefined;
      notifySaveFailed(editorTabTitle(target.filePath), r, saveFailureActions(target.id, r.code, false), target.filePath, params);
      return false;
    }
    if (r.code === EDITOR_DISK_CHANGED) {
      setOverwriteCandidate({ id: target.id, filePath: target.filePath });
      return true;
    }
    onSaveFailed(target, r);
    return r.code === ERROR_CODES.FS_READONLY;
  });
  // 「保存」(VSCode 关闭脏编辑器的默认按钮):保存成功才推进这批关闭;磁盘已被外部修改 / 写保护 → 走覆盖确认(覆盖或
  // 放弃并重新加载成功后接着推进,取消 / 失败则整批结束);其它失败不关闭、按 code 提示,改动留在 tab 里。
  // 合并框「全部保存」时每个脏 tab 也走这里(不弹单个确认框);某个失败 → 整批结束,之前已保存的落盘但 tab 不关。
  const saveAndAdvance = useStableCallback(async (candidate: TabChrome & { readonly batch: BatchClose }) => {
    try {
      // 轮到执行时已不脏(自动保存写盘在途、这次排在它后面)→ 不再写一遍(同关窗「保存」)
      const r = await saveTab(candidate.id, { onlyIfDirty: true });
      if (r.ok) {
        advanceAfterSave(candidate, candidate.batch);
        return;
      }
      if (r.code === EDITOR_DISK_CHANGED) {
        setOverwriteCandidate({ id: candidate.id, filePath: candidate.filePath, batch: candidate.batch });
        return;
      }
      onSaveFailed(candidate, r, { batch: candidate.batch });
    } catch (err) {
      notifyThrownError(err);
    }
  });
  // 弹单文件「保存 / 不保存 / 取消」确认框;先切到该 tab(单个与批量同,取消后停在该 tab —— VSCode doHandleCloseConfirmation
  // 询问前被关的不是活动编辑器就先 doOpenEditor)。
  const askCloseCandidate = useStableCallback((candidate: TabChrome & { readonly batch: BatchClose }) => {
    if (candidate.batch.closeIds.length > 1 || groupActiveTabIdOf(useEditorStore.getState(), groupId) !== candidate.id) {
      useEditorStore.getState().switchTab(candidate.id, { groupId });
    }
    setCloseCandidate(candidate);
  });
  // 关闭时按生效自动保存模式直接保存、不弹框(VSCode doHandleCloseConfirmation,见 auto-save-config.savesOnClose)。
  // 已删除(orphaned)不算:自动保存不重建已删除的文件(Continuo 既有规则),照常弹框由用户决定。
  const autoSavesOnClose = useStableCallback((tabId: string): boolean => {
    const tab = findEditorFileTabById(useEditorStore.getState().tabs, tabId);
    if (!tab || tab.orphaned) return false;
    return savesOnClose(resolveAutoSave(tab.filePath, autoSaveSettings), detectPlatform() === 'mac');
  });
  // 保存成功后推进这批关闭(VSCode doHandleCloseConfirmation 保存后再查 editor.isDirty()):先把保存期间编辑器里新打、尚未上抛的
  // 输入(Milkdown 延迟回写,单次 200ms 起)刷进 store,仍脏 → 不关,重新确认这个 tab;否则接着推进。不刷就按 store 里的旧脏态判定,
  // 保存期间打的字随 tab 关闭丢失。BDD: src/__tests__/files-auto-save/(auto-save-close-tab.spec.tsx)
  const advanceAfterSave = useStableCallback((target: Pick<TabChrome, 'id' | 'filePath'>, batch: BatchClose) => {
    flushEditorWriteBacks([target.id]);
    if (groupTabsForClose(groupId).some((tab) => tab.id === target.id && tab.dirty)) {
      askCloseCandidate({ id: target.id, filePath: target.filePath, dirty: true, batch });
      return;
    }
    advanceBatchClose(batch);
  });
  // 自动保存后关闭:成功(且保存完仍不脏)→ 推进这批关闭;失败(无权限 / 写保护 / 期间被删除…)→ 提示失败、tab 不关,
  // 改弹确认框(VSCode:自动保存失败后以 skipAutoSave 重新确认)。磁盘冲突不另弹提示(同显式保存遇冲突走确认框,不 toast):
  // 确认框里选「保存」再走覆盖确认。不覆盖外部修改、不去写保护、不重建已删除的文件。
  const autoSaveAndAdvance = useStableCallback(async (candidate: TabChrome & { readonly batch: BatchClose }) => {
    try {
      const r = await saveTab(candidate.id, { recreateMissing: false });
      if (!findEditorFileTabById(useEditorStore.getState().tabs, candidate.id)) return;
      if (r.ok) {
        advanceAfterSave(candidate, candidate.batch);
        return;
      }
      if (r.code !== EDITOR_DISK_CHANGED) notifySaveFailed(editorTabTitle(candidate.filePath), r, undefined, candidate.filePath);
    } catch (err) {
      notifyThrownError(err);
    }
    askCloseCandidate(candidate);
  });
  // 关闭 tab(单个 × / ⌘W / 中键,与右键「关闭其他 / 关闭右侧 / 关闭已保存 / 全部关闭」同一路径):只有 1 个脏 tab → 确认它
  // (保存 / 不保存 / 取消;先切到该 tab,VSCode 同);多于 1 个 → onTabsCloseRequest 先弹合并框,选「全部保存」
  // (saveAll)后不再逐个确认,按顺序保存(saveAndAdvance)。全部处理完才一起关闭;任一处取消 / 失败 → 整批不关。
  // closeCandidate 声明在 useAutoSave 之前,确认框开着时暂停 autosave。BDD: src/__tests__/tab-context-menu/
  const advanceBatchClose = useCallback(
    (progress: BatchClose) => {
      // 未上抛的输入先进 store,关闭前的整批复查才准
      flushEditorWriteBacks(progress.closeIds);
      const step = nextBatchCloseStep(groupTabsForClose(groupId), progress);
      if (step.kind === 'close') {
        closeTabs(step.ids);
        return;
      }
      if (progress.saveAll) {
        void saveAndAdvance({ ...step.tab, batch: step.batch });
        return;
      }
      if (autoSavesOnClose(step.tab.id)) {
        void autoSaveAndAdvance({ ...step.tab, batch: step.batch });
        return;
      }
      askCloseCandidate({ ...step.tab, batch: step.batch });
    },
    // saveAndAdvance / autoSaveAndAdvance 引用恒定(latest-ref),它们与本函数互相调用(调用时取最新)。
    [closeTabs, groupId, saveAndAdvance, autoSaveAndAdvance, autoSavesOnClose, askCloseCandidate],
  );
  const confirmOverwrite = useCallback(async () => {
    const candidate = overwriteCandidate;
    setOverwriteCandidate(null);
    if (!candidate) return;
    try {
      const r = await saveTab(candidate.id, { force: true });
      if (!r.ok) onSaveFailed(candidate, r, { batch: candidate.batch, force: true });
      else if (candidate.batch) advanceAfterSave(candidate, candidate.batch);
    } catch (err) {
      notifyThrownError(err);
    }
  }, [overwriteCandidate, saveTab, advanceAfterSave, onSaveFailed]);
  const confirmOverwriteReadonly = useCallback(async () => {
    const candidate = readonlyCandidate;
    setReadonlyCandidate(null);
    if (!candidate) return;
    try {
      const r = await saveTab(candidate.id, { force: candidate.force, overwriteReadonly: true });
      if (!r.ok) {
        if (r.code === EDITOR_DISK_CHANGED) {
          setOverwriteCandidate({ id: candidate.id, filePath: candidate.filePath, batch: candidate.batch });
        } else {
          notifySaveFailed(
            editorTabTitle(candidate.filePath),
            r,
            saveFailureActions(candidate.id, r.code, candidate.force === true),
            candidate.filePath,
          );
        }
      } else if (candidate.batch) advanceAfterSave(candidate, candidate.batch);
    } catch (err) {
      notifyThrownError(err);
    }
  }, [readonlyCandidate, saveTab, advanceAfterSave, saveFailureActions]);
  // 冲突时「放弃更改并重新加载」(VSCode Revert):tab 换成磁盘版本、丢弃未保存修改;来自关闭时的「保存」→ 接着推进这批关闭。
  const revertOverwriteCandidate = useCallback(async () => {
    const candidate = overwriteCandidate;
    setOverwriteCandidate(null);
    if (!candidate) return;
    try {
      const r = await revertFile(candidate.id, editorFileDeps);
      if (!r.ok) notifyRevertFailed(editorTabTitle(candidate.filePath), r);
      else if (candidate.batch) advanceBatchClose(candidate.batch);
    } catch (err) {
      notifyThrownError(err);
    }
  }, [overwriteCandidate, advanceBatchClose]);

  // 冲突时「比较」(VSCode Compare):打开差异 tab(左磁盘当前内容 ↔ 右你的版本),不写盘、tab 仍脏;来自关闭时的「保存」→
  // 这批关闭结束(同取消)。BDD: src/__tests__/editor-save-conflict-compare/
  const compareOverwriteCandidate = useCallback(() => {
    const candidate = overwriteCandidate;
    setOverwriteCandidate(null);
    if (candidate) openConflictCompare(candidate.id, groupId);
  }, [overwriteCandidate, groupId]);

  // 关闭中的 tab 批次:等其中进行中的保存结束(慢盘上 ⌘S 后马上 ⌘W)、以及保存失败弹出的覆盖确认框(写保护 / 磁盘已被外部修改)
  // 结束后再判脏(VSCode shouldConfirmClose:脏且不在保存中才确认;否则按保存前的脏标记弹出过时的「是否保存」)。等确认框结束:
  // 否则「是否保存」叠在覆盖确认框上一起弹出。期间这些 tab 算作关闭中,⌘W 改关下一个(见 closeActiveTab)。
  // 关闭 tab(onTabsCloseRequest)与关闭编辑器组 / 全部关闭(confirmCloseDocs)共用 whenCloseSettled。
  // closing = false:全部保存等覆盖确认框结束再另存无标题文件(whenPromptSettled),这些 tab 不算关闭中。
  const closeWaitsRef = useRef(new Map<readonly string[], { readonly then: () => void; readonly closing: boolean }>());
  const [closeWaitTick, bumpCloseWait] = useReducer((n: number) => n + 1, 0);
  const isCloseWaiting = useCallback(
    (id: string): boolean => [...closeWaitsRef.current].some(([ids, w]) => w.closing && ids.includes(id)),
    [],
  );
  // 等待期间链里的另存为只改大小写把 tab 换了 id:等待表跟着换(⌘W 认得出它已在关闭中,改关下一个;同 tabCloseWaits)
  useLayoutEffect(
    () =>
      onSaveChainMove((from, to) => {
        const waits = closeWaitsRef.current;
        for (const [ids, w] of [...waits]) {
          if (!ids.includes(from)) continue;
          waits.delete(ids);
          waits.set(
            ids.map((id) => (id === from ? to : id)),
            w,
          );
        }
      }),
    [],
  );
  const whenCloseSettled = useCallback((ids: readonly string[], then: () => void, closing = true): void => {
    closeWaitsRef.current.set(ids, { then, closing });
    bumpCloseWait();
  }, []);
  const whenPromptSettled = useCallback(
    (tabId: string) => new Promise<void>((resolve) => whenCloseSettled([tabId], resolve, false)),
    [whenCloseSettled],
  );
  const saveDialogOwner = useRef({}).current;
  useLayoutEffect(() => {
    const open = [readonlyCandidate?.id, overwriteCandidate?.id].filter((id) => id !== undefined);
    setOpenSaveDialogs(saveDialogOwner, open);
  }, [readonlyCandidate, overwriteCandidate, saveDialogOwner]);
  useLayoutEffect(() => {
    const waits = closeWaitsRef.current;
    const recheck = (): void => {
      if (waits.size > 0) bumpCloseWait();
    };
    saveDialogListeners.add(recheck);
    return () => {
      saveDialogListeners.delete(recheck);
      setOpenSaveDialogs(saveDialogOwner, []);
      // 面板卸载时框随之消失:等它的全部保存接着往下
      for (const w of waits.values()) if (!w.closing) w.then();
      for (const wait of tabCloseWaits) if (wait.owner === saveDialogOwner) tabCloseWaits.delete(wait);
    };
  }, [saveDialogOwner]);
  const onTabsCloseRequest = useStableCallback((ids: readonly string[]) => {
    if (pendingSavesOf(ids) !== undefined) {
      if (ids.every(isCloseWaiting)) return;
      // 等待期间被关闭编辑器组 / 全部关闭吸收的文档由那边确认(absorbTabCloseWaits),这里只关剩下的
      const wait = { owner: saveDialogOwner, ids };
      tabCloseWaits.add(wait);
      whenCloseSettled(ids, () => {
        tabCloseWaits.delete(wait);
        if (wait.ids.length > 0) onTabsCloseRequest(wait.ids);
      });
      return;
    }
    // TabChrome 的 dirty 是快照,store 可能落后编辑器(Milkdown 自适应延迟上抛,单次最长约 2s、持续输入最长 5s):
    // 先同步回写未上抛的输入,再按 store 最新 dirty 判定。否则「干净」tab 直接关闭,
    // 随后卸载回写找不到 tab → 这段输入丢失。
    flushEditorWriteBacks(ids);
    const progress: BatchClose = { rest: ids, closeIds: ids };
    // 关闭时直接自动保存的 tab 不进合并框(VSCode 不为它们确认),「不保存」时它们照常保存。
    const dirty = dirtyTabsInBatch(groupTabsForClose(groupId), progress);
    const ask = dirty.filter((tab) => !autoSavesOnClose(tab.id));
    if (ask.length > 1) {
      const autoIds = dirty.filter((tab) => !ask.includes(tab)).map((tab) => tab.id);
      setMultiCloseCandidate({ paths: ask.map((tab) => tab.filePath), ids: ask.map((tab) => tab.id), batch: progress, autoIds });
      return;
    }
    advanceBatchClose(progress);
  });
  const onTabCloseRequest = useCallback((tab: TabChrome) => onTabsCloseRequest([tab.id]), [onTabsCloseRequest]);
  // 推进等待中的关闭批次:保存还在进行 → 保存结束(成败都算)后再看;保存失败弹出的覆盖确认框还开着 → 等它结束(覆盖 → 又一次
  // 保存,接着等;取消 → 仍脏,照常确认)。保存结束的推进与保存失败弹出的覆盖确认框在同一批微任务里排定、同一次渲染里提交,此处看得到框。
  // 框可能开在别的组面板里(saveDialogOpenFor 跨组;各面板 layout effect 先于这里登记,框变化时经 saveDialogListeners 重查)。
  useEffect(() => {
    for (const [ids, { then }] of [...closeWaitsRef.current]) {
      const saving = pendingSavesOf(ids);
      if (saving !== undefined) {
        void saving.then(() => bumpCloseWait());
        continue;
      }
      if (saveDialogOpenFor(ids)) continue;
      closeWaitsRef.current.delete(ids);
      then();
    }
  }, [closeWaitTick]);

  // 关闭编辑器组(dock tab ×、「关闭编辑器组」)/ 全部关闭(跨组)前确认将被关闭的文档 ids(调用方只传随之真正关闭的文档:仍在别处
  // 打开的不传)。先回写未上抛的输入;关闭时自动保存的照常直接保存、不进框(同关闭 tab)。选「保存」→ 逐个保存,任一失败(按 code
  // 提示 / 覆盖确认 / 另存为)→ false,不关闭;「不保存」→ true(关闭后可 ⌘Z 找回,见 recordClosedEditors);取消 → false。
  // 全部处理完仍有脏的(保存期间又输入)→ false。BDD: src/__tests__/editor-groups/(close-dirty-group)
  const confirmCloseDocs = useStableCallback(async (
    ids: readonly string[],
    stillClosing?: (id: string) => boolean,
  ): Promise<boolean | CloseDocsPartial> => {
    // 正在保存的先等保存结束、以及保存失败弹出的覆盖确认框结束再判脏(同关闭 tab,不把「是否保存」叠在覆盖框上);
    // 没有时同步往下走(回写须在调用方后续同步动作之前)。已在等保存结束再关闭的同一文档(先 ⌘W 再关组)归这里确认,只问一次。
    absorbTabCloseWaits(ids);
    if (pendingSavesOf(ids) !== undefined) {
      await new Promise<void>((resolve) => {
        const done = (): void => {
          docsCloseWaitsRef.current.delete(done);
          resolve();
        };
        docsCloseWaitsRef.current.add(done);
        whenCloseSettled(ids, done);
      });
    }
    flushEditorWriteBacks(ids);
    const dirtyOf = () => {
      const tabs = useEditorStore.getState().tabs;
      return ids.flatMap((id) => {
        const tab = findEditorFileTabById(tabs, id);
        // 已不随这次关闭而关的(移到别的组、不再只在本组)不再问
        return tab?.dirty && !holdsImageFingerprint(tab) && stillClosing?.(id) !== false ? [tab] : [];
      });
    };
    const dirty = dirtyOf();
    if (dirty.length === 0) return true;
    const ask = dirty.filter((tab) => !autoSavesOnClose(tab.id));
    let toSave = dirty.filter((tab) => !ask.includes(tab));
    let autoDismissed = false;
    if (ask.length > 0) {
      // 面板已卸载:确认框没处显示 → 按取消落定
      if (docsCloseUnmountedRef.current) return false;
      docsCloseCandidateRef.current?.resolve('cancel');
      const choice = await new Promise<DocsCloseChoice>((resolve) => {
        const candidate = { paths: ask.map((tab) => tab.filePath), ids: ask.map((tab) => tab.id), resolve, stillClosing };
        // ref 立即换上(不等重渲染):同一批微任务里紧跟着的另一次确认要能看到并取消这一次,否则它的 resolve 再没人调
        docsCloseCandidateRef.current = candidate;
        setDocsCloseCandidate(candidate);
      });
      if (choice === 'cancel') return false;
      if (choice === 'save') toSave = dirty;
      autoDismissed = choice === 'clean';
    }
    // 逐个保存,一个失败不停(VSCode AbstractCloseAllAction 一次保存全部,随后照常关闭;没保存成的留下):无标题的等另存为结束,
    // 另存成的换成新 id;失败的只为第一个弹确认框(覆盖 / 写保护),其余按 code 提示。此前遇到第一个失败(含无标题)就整批不关,
    // 后面的脏文件也没保存
    const renamed = new Map<string, string>();
    const keep = new Set<string>(); // 留下的(新)id
    let prompted = false;
    for (const tab of toSave) {
      if (!findEditorFileTabById(useEditorStore.getState().tabs, tab.id)) continue;
      try {
        const auto = !ask.includes(tab);
        const r = await saveTab(tab.id, auto ? { recreateMissing: false, onlyIfDirty: true } : { onlyIfDirty: true });
        if (r.ok) continue;
        if (r.code === EDITOR_UNTITLED) {
          const saved = await saveAsTab(tab.id, false);
          if (saved !== null) {
            renamed.set(tab.id, saved);
            continue;
          }
        } else if (r.code === EDITOR_DISK_CHANGED || r.code === ERROR_CODES.FS_READONLY) {
          if (!prompted) {
            prompted = true;
            if (r.code === EDITOR_DISK_CHANGED) setOverwriteCandidate({ id: tab.id, filePath: tab.filePath });
            else onSaveFailed(tab, r);
          } else {
            // 已弹过一个确认框:其余只按 code 提示(同全部保存 saveTabForSaveAll 的 allowPrompt = false),不静默吞掉
            const params = r.code === EDITOR_DISK_CHANGED ? { hotkey: saveHotkeyLabel() } : undefined;
            notifySaveFailed(editorTabTitle(tab.filePath), r, saveFailureActions(tab.id, r.code, false), tab.filePath, params);
          }
        } else {
          onSaveFailed(tab, r);
        }
      } catch (err) {
        notifyThrownError(err);
      }
      keep.add(tab.id);
    }
    const saved = toSave.map((tab) => renamed.get(tab.id) ?? tab.id);
    flushEditorWriteBacks(saved);
    // 保存期间又输入的同样留下
    for (const tab of toSave) {
      const id = renamed.get(tab.id) ?? tab.id;
      if (findEditorFileTabById(useEditorStore.getState().tabs, id)?.dirty) keep.add(id);
    }
    // 确认框开着 / 保存期间才变脏的(开框时是干净的、没列进框:另一个窗口的组里输入):用户没同意丢弃它 → 按这些再问一次
    //(取消 → 整个关闭不执行;否则把结果并进来)。只留下不问的话,关闭组会毫无反应。
    // 再问的框开着时又有别的变脏 → 继续问到稳定。已弹过覆盖 / 写保护确认框(或再问那轮有没保存成的)→ 不把「是否保存」
    // 叠在它上面:迟到的只留下。
    // 框自动收起的不算问过:之后(同批自动保存写盘期间)又变脏的照常再问
    const asked = new Set((autoDismissed ? toSave : dirty).map((tab) => tab.id));
    for (;;) {
      flushEditorWriteBacks(ids);
      // asked 只留「此刻仍脏」的(亲手点了「不保存」的、没保存成的):保存成功 / 再问的框自动收起的此刻是干净的,
      // 之后(下一个再问的框开着时)又变脏 → 没同意过丢弃,照常再问
      const dirtyNow = new Set(dirtyOf().map((tab) => tab.id));
      for (const id of asked) if (!dirtyNow.has(id)) asked.delete(id);
      const late = [...dirtyNow].filter((id) => !asked.has(id));
      if (late.length === 0) break;
      if (prompted) {
        for (const id of late) keep.add(id);
        break;
      }
      for (const id of late) asked.add(id);
      const again = await confirmCloseDocs(late, stillClosing);
      if (again === false) return false;
      if (again !== true) {
        prompted = true;
        for (const [from, to] of again.renamed) renamed.set(from, to);
        for (const id of again.keep) keep.add(id);
      }
    }
    // 留下的在再问期间已于别处存好(此刻干净)→ 不必再留(否则关闭组无声地不关,要再点一次)
    const tabsNow = useEditorStore.getState().tabs;
    for (const id of keep) if (findEditorFileTabById(tabsNow, id)?.dirty === false) keep.delete(id);
    return renamed.size === 0 && keep.size === 0 ? true : { renamed, keep };
  });
  const confirmDiscard = useCallback(() => {
    setCloseCandidate(null);
    if (!closeCandidate) return;
    // 记下已同意丢弃:关闭前的整批复查(nextBatchCloseStep)不再问它;框开着时才变脏的别的 tab 由那里逐个确认
    const { batch } = closeCandidate;
    advanceBatchClose({ ...batch, discard: [...(batch.discard ?? []), closeCandidate.id] });
  }, [closeCandidate, advanceBatchClose]);
  const confirmSaveAndClose = useCallback(() => {
    const candidate = closeCandidate;
    setCloseCandidate(null);
    if (candidate) void saveAndAdvance(candidate);
  }, [closeCandidate, saveAndAdvance]);
  // 合并框:全部保存 → saveAll 进度逐个保存;不保存 → 关闭这批里仍在的全部 tab;取消 → 整批不动。
  const confirmMultiSaveAll = useCallback(() => {
    const candidate = multiCloseCandidate;
    setMultiCloseCandidate(null);
    if (candidate) advanceBatchClose({ ...candidate.batch, saveAll: true });
  }, [multiCloseCandidate, advanceBatchClose]);
  const confirmMultiDiscard = useCallback(() => {
    const candidate = multiCloseCandidate;
    setMultiCloseCandidate(null);
    if (!candidate) return;
    // 框里列出的 = 已同意丢弃;框开着时才变脏、没列进框的 tab 由关闭前的整批复查逐个确认
    advanceBatchClose({ rest: candidate.autoIds, closeIds: candidate.batch.closeIds, discard: candidate.ids });
  }, [multiCloseCandidate, advanceBatchClose]);

  // 冲突 / 写保护确认框开着时,该文档在别处变干净(另一个组 / 窗口里保存或还原了)或 tab 已被关掉 → 框的前提不成立,收起
  //(VSCode TextFileSaveErrorHandler 在 onDidSave / onDidRevert 时关掉冲突提示);来自关闭批次的 → 按最新状态继续这批。
  useEffect(
    () => dismissWhenResolved(overwriteCandidate, () => setOverwriteCandidate(null), advanceBatchClose),
    [overwriteCandidate, advanceBatchClose],
  );
  useEffect(
    () => dismissWhenResolved(readonlyCandidate, () => setReadonlyCandidate(null), advanceBatchClose),
    [readonlyCandidate, advanceBatchClose],
  );

  // 「是否保存」确认框开着时,框里列出的 tab 全部变干净(别处的保存写完了,如另一组 / 窗口里同一文档在途的保存)→ 不再需要
  // 确认,自动收起并继续这次关闭(VSCode:关闭确认以「脏且不在保存中」为准;没有可丢的修改,继续关闭不丢数据)。
  // 单个 tab 的框 → 同「不保存」推进这批;合并框 → 重新按这批推进(其余仍脏的照常确认 / 自动保存);关闭组 / 全部关闭的框 → 按「不保存」结算。
  // 框里列出的 tab 全都已被关掉 → 按取消收起(不留一个问已不存在的文件的残留框)。
  useEffect(() => {
    const listed = closeCandidate ? [closeCandidate.id] : (multiCloseCandidate?.ids ?? docsCloseCandidate?.ids);
    if (!listed) return undefined;
    let done = false;
    const check = (): void => {
      const s = useEditorStore.getState();
      const tabs = s.tabs;
      // 框里列出的 tab 全都已被关掉(别处的关闭先确认了它们;关闭 tab 的框按本组看)→ 没有可问的了,按取消收起
      const gone = (id: string): boolean =>
        docsCloseCandidate && !closeCandidate && !multiCloseCandidate
          ? !findEditorFileTabById(tabs, id)
          : !groupTabsOf(s, groupId).some((t) => t.id === id);
      // 已不随这次关闭而关的(关组:移到别的组、不再只在本组)没有会丢的修改,同变干净:关闭的意图照旧(不按取消收起)
      const leftClosing = (id: string): boolean => docsCloseCandidate?.stillClosing?.(id) === false;
      if (!done && listed.every(gone)) {
        done = true;
        if (closeCandidate) setCloseCandidate(null);
        else if (multiCloseCandidate) setMultiCloseCandidate(null);
        else if (docsCloseCandidate) settleDocsClose('cancel', docsCloseCandidate);
        return;
      }
      // tab 已不在(被别处关掉)不算变干净:全部不在已在上面按取消收起;只要有一个变干净、其余都已不在 → 框里已没有可保存的修改,
      // 同全部变干净一样按最新状态继续这批(不留一个问已没有修改的文件的残留框)
      const clean = listed.every((id) => gone(id) || leftClosing(id) || findEditorFileTabById(tabs, id)?.dirty === false);
      if (done || !clean) return;
      done = true;
      if (closeCandidate) {
        // 不经 confirmDiscard:自动收起不是用户同意丢弃(之后又变脏的,关闭前的复查照常问)
        setCloseCandidate(null);
        advanceBatchClose(closeCandidate.batch);
      } else if (multiCloseCandidate) {
        setMultiCloseCandidate(null);
        advanceBatchClose(multiCloseCandidate.batch);
      } else if (docsCloseCandidate) settleDocsClose('clean', docsCloseCandidate);
    };
    check();
    return useEditorStore.subscribe(check);
  }, [closeCandidate, multiCloseCandidate, docsCloseCandidate, advanceBatchClose, settleDocsClose, groupId]);

  // 全局命令 workbench.action.files.save / closeActiveEditor(⌘S / ⌘W,焦点在面板外也生效)经此调用面板内同一实现
  //(覆盖确认 / 保存·不保存·取消 确认框状态在本组件)。BDD: src/__tests__/workbench-editor-commands/
  // 动作入口(同步段)记下来源:随后弹出的确认框在别的窗口时据此决定激活还是只移到最上层(见 notePromptSource)。
  useEffect(() => {
    const bySource =
      <A extends unknown[], R>(fn: (...args: A) => R) =>
      (...args: A): R => {
        notePromptSource();
        return fn(...args);
      };
    return registerEditorPanelActions(
      {
        save: bySource(handleSave),
        saveAs: bySource(activePanelSaveAs),
        closeActiveTab: bySource(() => {
          const s = useEditorStore.getState();
          const active = findEditorFileTabById(s.tabs, groupActiveTabIdOf(s, groupId));
          if (!active) return false;
          // 活动 tab 已在关闭中(等保存结束)→ 改关它关掉后会成为活动的 tab(同组最近使用的、不在关闭中的;VSCode 正在保存的
          // 编辑器直接关闭,下一个立即成为活动的),连按 ⌘W 每按一次关一个;都在关闭中 → 不动。被跳到的是固定 tab → 不关(同下)。
          let tab = active;
          if (isCloseWaiting(active.id)) {
            const ids = groupTabsOf(s, groupId)
              .map((t) => t.id)
              .filter((id) => id === active.id || !isCloseWaiting(id));
            const next = successorAfterClose(ids, ids.indexOf(active.id), groupTabMruOf(s, groupId));
            const nextTab = next === null ? null : findEditorFileTabById(s.tabs, next);
            if (!nextTab || isTabSticky(s, groupId, nextTab.id)) return true;
            tab = nextTab;
          }
          // 固定的 tab:⌘W / 菜单「关闭编辑器」不关它,改打开最近使用的非固定编辑器(VSCode preventPinnedEditorClose 默认
          // keyboardAndMouse);tab 右键「关闭」照常关(走 closeTabs)。BDD: src/__tests__/editor-tab-management/
          if (isTabSticky(s, groupId, tab.id)) {
            revealNextNonStickyEditor(groupId);
            return true;
          }
          onTabCloseRequest(tab);
          return true;
        }),
        closeTabs: bySource(onTabsCloseRequest),
        confirmCloseDocs: bySource(confirmCloseDocs),
        saveTabForSaveAll: bySource(saveTabForSaveAll),
        whenPromptSettled,
        confirmRevertLosingUndo: bySource(confirmRevertLosingUndo),
      },
      groupId,
    );
  }, [handleSave, activePanelSaveAs, onTabCloseRequest, onTabsCloseRequest, saveTabForSaveAll, whenPromptSettled, confirmRevertLosingUndo, confirmCloseDocs, groupId, isCloseWaiting, notePromptSource]);
  // tab 栏的关闭入口同样记下来源(模式切换见 requestModeChange)
  const closeTabFromUi = useStableCallback((tab: TabChrome, source?: TabCloseSource) => {
    notePromptSource();
    // tab 上按 Delete:同步关掉(干净 tab)时焦点交给 TabNav 移到相邻 tab(见 closeTabs);弹确认框后再关的照常交接
    keyboardCloseRef.current = source === 'keyboard' ? tab.id : null;
    try {
      onTabCloseRequest(tab);
    } finally {
      keyboardCloseRef.current = null;
    }
  });
  const closeTabsFromUi = useStableCallback((ids: readonly string[]) => {
    notePromptSource();
    onTabsCloseRequest(ids);
  });

  // 切模式;较大的 Markdown 切到编辑 / 预览:该 tab 记为已接受。渲染是同步长任务 → 先让「正在渲染」提示画出来(下一帧之后)
  // 再切,渲染期间画面停在提示上。
  const activeTabIdForMode = activeTab?.id;
  const applyMode = useCallback(
    (next: EditorMode) => {
      const id = activeTabIdForMode;
      if (next === 'source' || id === undefined || !largeMarkdown) {
        setMode(next);
        return;
      }
      setRenderingLarge(id);
      // 提示条与内容同次出现(自身作 live region 多数读屏不播)→ 经常驻播报区播一次;渲染前先播,渲染期间主线程被占用。
      announce(translate('panels.editor.milkdownLarge.rendering'), { doc: rootRef.current?.ownerDocument });
      requestAnimationFrame(() =>
        setTimeout(() => {
          acceptLargeMilkdown(id);
          setMode(next);
        }, 0),
      );
    },
    [setMode, acceptLargeMilkdown, activeTabIdForMode, largeMarkdown],
  );

  // Unsafe markdown cannot be opened in Milkdown without an explicit warning.
  const [unsafeEditConfirmOpen, setUnsafeEditConfirmOpen] = useState(false);
  // 横幅 / 确认框按原因给文案:含合并冲突标记的单独说明(读派生缓存)
  const conflictMarkers = (forcedSource || unsafeEditConfirmOpen) && isTabMergeConflict(activeTab);
  // 正文以 U+FEFF 开头:编辑模式里改一处就写坏文档(原文块整体错一位,见 milkdown-roundtrip-safety 的 hasLeadingBom)→ 同合并冲突,
  // 只说明原因、不给「仍然切换」(此前可切换,段末打一个字即丢空行、多出字符并被自动保存)。
  const leadingBom = unsafeEditConfirmOpen && !conflictMarkers && isTabLeadingBomMarkdown(activeTab);
  const noSwitchAnyway = conflictMarkers || leadingBom;
  // 被锁在源码(用户在被迫进入的源码里操作过)而内容已安全:横幅改成「可切换到编辑模式」并给按钮(不自动换引擎)
  const sourceLockResolved =
    forcedSource &&
    activeTab !== null &&
    activeTab.unsafeSourceLock !== undefined &&
    !conflictMarkers &&
    !activeTab.milkdownUnsafePending &&
    !isTabMilkdownUnsafe(activeTab);
  const requestModeChange = useCallback(
    (next: EditorMode) => {
      notePromptSource(); // 只由入口(控件 / 横幅 / 命令)同步调用
      // 按 store 里的当前内容取权威结论(防抖中的待确认结论当场解析并写回):刚打完字就切编辑模式也照样确认
      const id = activeTabIdForMode ?? null;
      // 任何入口进入预览都记下进入前的模式(⇧⌘V 从预览切回用)
      noteMarkdownModeRequest(getEffectiveMode(id === null ? null : findEditorFileTabById(useEditorStore.getState().tabs, id)), next);
      if (next === 'edit' && id !== null && findEditorFileTabById(useEditorStore.getState().tabs, id) !== null) {
        const unsafe = confirmMilkdownUnsafe(id);
        const tab = findEditorFileTabById(useEditorStore.getState().tabs, id)!;
        // 合并冲突:不提供「仍然切换」(冲突标记必须原样保留),确认框只说明原因
        if (unsafe && (isTabMergeConflict(tab) || isTabLeadingBomMarkdown(tab) || !tab.unsafeEditAccepted)) {
          setUnsafeEditConfirmOpen(true);
          return;
        }
        // 主动选编辑:解除「留在源码」
        unlockUnsafeSource(id);
      }
      applyMode(next);
    },
    [applyMode, activeTabIdForMode, confirmMilkdownUnsafe, unlockUnsafeSource, notePromptSource],
  );
  // 横幅里的「切换到编辑模式」:按钮随横幅消失,焦点交给切换后的编辑器(不掉到 body)
  const switchToEditFromBanner = useCallback(() => {
    requestModeChange('edit');
    if (activeTabIdForMode !== undefined) requestEditorFocus(activeTabIdForMode, groupId);
  }, [requestModeChange, activeTabIdForMode, groupId]);
  // 命令 markdown.switchTo*Mode(BDD: src/__tests__/command-discoverability/):与模式切换控件同一路径;活动 tab 不是 Markdown → 忽略。
  useEffect(
    () =>
      registerMarkdownModeAction((next) => {
        if (activeIsMarkdown) requestModeChange(next);
      }, groupId),
    [activeIsMarkdown, requestModeChange, groupId],
  );
  const activeTabId = activeTab?.id ?? null;
  // 本组显示着的文件被改名 / 移动(含改上级文件夹):tab 换 id,编辑器按 key 重挂载,焦点随旧视图掉到 body。焦点原在编辑区
  //(EDITOR_SURFACE_SELECTOR)→ 交还给新视图(VSCode handleMovedFile preserveFocus)。焦点在组内其它控件(查找框等)不动:
  // CodeMirror 查找面板随复用的状态在新视图里重建时自己聚焦查找框(VSCode 控件复用,焦点留在查找框),交还会把之后的键入写进文件。
  // 路径变更在 store 提交后同步发出,早于 React 重渲染(微任务),此刻焦点仍在旧视图里。BDD: src/__tests__/explorer-rename-editor-focus/
  const renderedActiveIdRef = useRef(activeTabId);
  useLayoutEffect(() => {
    renderedActiveIdRef.current = activeTabId;
  }, [activeTabId]);
  useEffect(
    () =>
      onEditorPathChange((change) => {
        const prev = renderedActiveIdRef.current;
        const root = rootRef.current;
        if (change.kind !== 'moved' || prev === null || root === null) return;
        const next = groupActiveTabIdOf(useEditorStore.getState(), groupId);
        if (next === null || rewriteMovedPath(prev, change.oldPath, change.newPath) !== next) return;
        const active = root.ownerDocument.activeElement;
        if (active !== null && root.contains(active) && active.closest(EDITOR_SURFACE_SELECTOR) !== null) {
          keepEditorFocusAcrossRemount(next, groupId, root.ownerDocument);
        }
      }),
    [groupId],
  );
  // 确认框针对打开它时的 tab;active tab 换了(如 SDK openFile)就作废,免得确认到别的文件上
  useEffect(() => {
    setUnsafeEditConfirmOpen(false);
    setRenderingLarge(null);
  }, [activeTabId]);
  const confirmUnsafeEdit = useCallback(() => {
    if (activeTabId !== null) acceptUnsafeEdit(activeTabId);
    // 先同步关掉确认框再切模式:较大文件的「正在渲染」播报要写进根部已就绪的播报区。确认框还开着时会写进框里新建的区域
    //(等 ANNOUNCE_PRIME_MS),计时器被随后的同步长渲染压住,渲染结束才播。
    flushSync(() => setUnsafeEditConfirmOpen(false));
    applyMode('edit');
  }, [acceptUnsafeEdit, activeTabId, applyMode]);

  // svg 在本组按源文本 / 图片预览显示(按组记:拆分后各组各自切换,见 EditorSvgTextTabs)
  const svgAsText = useEditorStore((s) => isSvgShownAsText(s, groupId, groupActiveTabIdOf(s, groupId)));
  // svg 预览按已保存内容换 key(见下方 ImageViewer);只在已保存内容变化时算一次
  const svgSavedContent = activeTab !== null && isSvgPath(activeTab.filePath) ? activeTab.originalContent : null;
  const svgDiskKey = useMemo(() => (svgSavedContent === null ? '' : contentFingerprint(svgSavedContent)), [svgSavedContent]);

  // 判定主体渲染(根据 activeTab 类型 + mode)
  let body: React.ReactNode;
  let engine: 'welcome' | 'image' | 'code' | 'milkdown' | 'search';
  if (!activeTab) {
    engine = 'welcome';
    body = <EditorWelcome hostWindow={hostWindow} />;
  } else if (isSearchEditorTabPath(activeTab.filePath)) {
    // 搜索编辑器(未保存的 untitled:Search-N / `.code-search` 文件;VSCode 按扩展名注册的 Search Editor)。BDD: src/__tests__/search-editor/
    engine = 'search';
    body = <SearchEditor key={activeTab.id} tabId={activeTab.id} filePath={activeTab.filePath} content={activeTab.content} />;
  } else if (showsImagePreview(activeTab, svgAsText)) {
    // 图片:只读预览(位图不读成文本,见 editor-image;svg 是文本 tab,默认显示预览)。reloadEpoch 并入 reloadKey:外部修改后重新读图;
    // svg 另并入已保存内容的指纹:在源文本里保存后切回预览 / 预览期间 ⌘S,都按新的磁盘内容重新读图;imageEpoch:有未保存修改时
    // 外部改了磁盘(文本不重载)也重新读图(VSCode imagePreviewEditor 监视文件)。预览读的是磁盘内容(未保存的修改不显示,VSCode 同)。
    // 重新读图不重挂(key 只含 tab id):焦点 / 比例 / 滚动保留,不闪「加载中」(VSCode _reloadImage 复用视图)。
    // BDD: src/__tests__/svg-preview/、src/__tests__/editor-image-preview/
    engine = 'image';
    body = (
      <ImageViewer
        key={activeTab.id}
        tabId={activeTab.id}
        filePath={activeTab.filePath}
        reloadKey={`${activeTab.reloadEpoch ?? 0}-${activeTab.imageEpoch ?? 0}-${svgDiskKey}`}
      />
    );
  } else if (usesMilkdownEngine(activeTab.filePath, activeTab)) {
    engine = 'milkdown';
    const tabId = activeTab.id;
    // preview 只读不回写,frontmatter 换成 yaml 代码块展示(否则被解析成横线+标题)
    const content = effective === 'preview' ? toPreviewMarkdown(activeTab.content) : activeTab.content;
    body = (
      <MilkdownEditor
        // 外部进程改文件 / 还原文件 → reloadFromDisk 递增 reloadEpoch:不重挂载,磁盘内容经 value 以可撤销的一步就地套进视图
        //(⌘Z 找回重载前的内容,焦点 / 光标保留;VSCode 同)。BDD: src/__tests__/editor-revert-file/
        key={`${activeTab.id}-${effective}`}
        reloadEpoch={activeTab.reloadEpoch ?? 0}
        tabId={activeTab.id}
        fileName={activeTab.filePath}
        defaultValue={content}
        // store 内容被别处改了(另一编辑器组 / 程序化改内容)→ 编辑器以最小差异套进视图,不重挂载:本组光标 / 选区随变化
        // 映射、撤销栈保留(VSCode 各编辑器保留自己的光标)。本视图自己上抛的内容不套用。BDD: src/__tests__/editor-groups/
        value={content}
        readonly={effective === 'preview'}
        onChange={(md) => updateContent(tabId, md)}
        onWriteBack={(md, base) => applyEditorWriteBack(tabId, md, base)}
        onUnsavedEdits={(on, kind) => reportUnsavedEdits(tabId, on, kind)}
        onLinkClick={handleLinkClick}
        onViewReady={handleViewReady}
      />
    );
  } else {
    // 代码文件,或 Markdown 的源码模式(实际模式为 source:用户选的,或 unsafe 文档被强制):CodeEditor。
    // Markdown 源码视图 key 带 -src 后缀、强制 markdown 高亮。
    engine = 'code';
    body = (
      <CodeEditor
        key={activeIsMarkdown ? `${activeTab.id}-src` : activeTab.id}
        tabId={activeTab.id}
        value={activeTab.content}
        // 磁盘重载(还原 / 外部修改)进撤销栈;另一组的输入不进本组撤销栈。BDD: src/__tests__/editor-groups/
        reloadEpoch={activeTab.reloadEpoch ?? 0}
        fileName={activeTab.filePath}
        {...(activeIsMarkdown ? { forceLanguage: 'markdown' as const, onLinkClick: handleLinkClick } : {})}
        onChange={(v) => updateContent(activeTab.id, v)}
      />
    );
  }

  return (
    <EditorGroupIdContext.Provider value={groupId}>
    <div
      ref={rootRef}
      // 空编辑器组的焦点落点(关掉最后一个 tab 后);只经脚本聚焦,不进 Tab 顺序。
      tabIndex={-1}
      data-editor-panel-root=""
      data-editor-group-id={groupId}
      // Finder 拖来的图片放到 Markdown 文本里 = 存图插入,dockview 不显示放置高亮(见 explorer-editor-drop)
      data-editor-markdown={activeIsMarkdown ? '' : undefined}
      className="flex h-full w-full flex-col bg-canvas outline-none keyboard-focus:outline-solid keyboard-focus:outline-1 keyboard-focus:-outline-offset-1 keyboard-focus:outline-focus-ring"
      onKeyDown={(e) => {
        // 保存 / 下一个 / 上一个编辑器在面板内就地处理并截住冒泡:不再到 document 的全局分发(否则一次按键执行两次);
        // 面板在 popout 子窗时全局分发不监听子窗 document,靠这里处理;切换只作用于本编辑器的文件 tab。
        // 裁决与全局分发同一张表(winningCommandFor):只有胜出命令是这三个之一才处理 —— 用户把别的命令绑到 ⌘S 时
        // 这里不保存(交给全局分发执行那个命令);改绑 / 解绑都跟随。
        // 不处理:面板内确认框开着(按键冒泡自框内,对话框期间工作台快捷键不触发);编辑器内容已处理的键
        //(defaultPrevented,如保存改绑到 ⌘D / ⌘/ 时 CodeMirror 的选中下一处 / 切换注释)不再叠一个动作。
        // 面板内 tab 右键菜单(portal 出去,但 React 事件沿组件树冒泡到这里)里的按键同理不处理。
        if (e.defaultPrevented || isModalOpenFor(e.nativeEvent) || isInsideMenu(e.target)) return;
        const winner = winningCommandFor(
          e.nativeEvent,
          withDefaultCommands(coApp.commands.getAll(), PANEL_DEFAULT_COMMANDS),
        )?.id;
        if (winner === undefined || !PANEL_COMMAND_IDS.has(winner)) return;
        e.preventDefault();
        e.stopPropagation();
        if (winner === SAVE_COMMAND.id) void handleSave();
        else if (winner === SAVE_AS_COMMAND.id) void activePanelSaveAs();
        else openAdjacentEditor(winner === NEXT_EDITOR_COMMAND_ID ? 1 : -1, groupId);
      }}
      // 焦点进入本组(编辑区 / tab 行)→ 成为活动组:之后打开的文件落在这里(VSCode 最近活动的组)。
      onFocus={() => useEditorStore.getState().setActiveGroup(groupId)}
      // 从 Finder 拖来的磁盘文件(编辑器内容没插入的)在本组打开(VSCode 外部文件拖入一律打开;popout 子窗同样经这里)。
      // BDD: src/__tests__/os-file-drop/
      // dragover 必须 preventDefault 才会收到 drop:主窗口的窗口级监听已做,popout 子窗没有,这里补上。
      onDragOver={(e) => {
        if (isOsFileDrop(e.dataTransfer) || isExplorerShiftDropInGroup(e.nativeEvent)) e.preventDefault();
      }}
      onDrop={(e) => {
        // dockview 放置区接收的落点(中央 / 边缘拆分)由它打开:本处理先于 dockview 的放下监听执行,不抢先认领
        if (dockTakesContentDrop(e.nativeEvent)) return;
        // ⇧ 放到非文本区:dockview 不接收,在本组打开(资源管理器拖来的;Finder 文件走下面)
        if (openExplorerShiftDrop(e.nativeEvent, groupId)) return;
        openOsDroppedFiles(e.nativeEvent, groupId);
      }}
    >
      <EditorHeader onCloseRequest={closeTabFromUi} onCloseTabsRequest={closeTabsFromUi} hostWindow={hostWindow} />
      {activeIsMarkdown && (
        // markdown 模式切换:tab 行下方独立一行,居中。
        // 不加 border — 与上方 tab 行 / 下方编辑器无缝衔接,只靠 SegmentedControl
        // 自身的 surface-container-low 背景与 canvas 形成视觉区分。
        // 显示条件 = markdown 文件 — 与 autoSave 解耦,
        //   关掉自动保存不会让模式切换跟着消失。
        <div className="flex h-9 shrink-0 items-center justify-center bg-canvas px-3">
          <SegmentedControl
            // a11y(A22,A21 同族):radiogroup 须有 group 名,否则 AT 只读一组 radio(编辑/源码/
            // 预览)不知是「编辑器模式」选择器。这是除 SettingItemRow 外另一 SegmentedControl 调用点。
            ariaLabel={translate('panels.editor.mode_group')}
            options={modeOptions}
            value={effective}
            onChange={requestModeChange}
            size="sm"
          />
        </div>
      )}
      {renderingLarge !== null && renderingLarge === activeTabId ? (
        // 只静态显示;读屏播报在 applyMode(经常驻播报区)。
        <div data-milkdown-large-rendering="" className="bg-panel-soft px-4 py-2 text-xs text-fg-muted">
          {translate('panels.editor.milkdownLarge.rendering')}
        </div>
      ) : forcedLarge ? (
        // 打开 / 切到较大文件时的静态说明(同下方 unsafe 提示条,不作 live region)。
        <div data-milkdown-large-banner="" className="bg-panel-soft px-4 py-2 text-xs text-fg-muted">
          {translate('panels.editor.milkdownLarge.banner')}
        </div>
      ) : (
        forcedSource && (
          <div className="flex items-center gap-3 bg-panel-soft px-4 py-2 text-xs text-fg-muted" data-milkdown-unsafe-banner="">
            <span className="min-w-0 flex-1">
              {translate(
                sourceLockResolved
                  ? activeTab.unsafeSourceLock === 'conflict'
                    ? 'panels.editor.milkdownUnsafe.resolvedConflictBanner'
                    : 'panels.editor.milkdownUnsafe.resolvedBanner'
                  : conflictMarkers
                    ? 'panels.editor.milkdownUnsafe.conflictBanner'
                    : 'panels.editor.milkdownUnsafe.banner',
              )}
            </span>
            {sourceLockResolved && (
              <Button variant="secondary" size="sm" onClick={switchToEditFromBanner}>
                {translate('panels.editor.milkdownUnsafe.switchToEdit')}
              </Button>
            )}
          </div>
        )
      )}
      <div className="min-h-0 flex-1">
        {/* perf E2:引擎 chunk 首次加载期间引擎区为空,加载完即挂载(已预取则同步渲染)。
            key 含 engine:切换引擎时边界整体重挂;含重试代数:重试后清掉错误态重新加载。 */}
        <EditorEngineErrorBoundary
          key={`${engine}:${engineRetry}`}
          onRetry={retryEngine}
        >
          <Suspense fallback={null}>{body}</Suspense>
        </EditorEngineErrorBoundary>
      </div>

      <RevealGroupForPrompt
        open={
          closeCandidate !== null ||
          multiCloseCandidate !== null ||
          docsCloseCandidate !== null ||
          overwriteCandidate !== null ||
          readonlyCandidate !== null ||
          revertCandidate !== null ||
          unsafeEditConfirmOpen
        }
        groupId={groupId}
        rootRef={rootRef}
        activatesRef={promptActivatesRef}
      />
      {/* VSCode 式「保存 / 不保存 / 取消」:保存是主按钮且为初始焦点(非 destructive → ConfirmDialog 把
          data-autofocus 给确认按钮),弹出后紧接着的回车只会保存、不会丢改动。 */}
      <ConfirmDialog
        open={closeCandidate !== null}
        title={
          closeCandidate
            ? translate('panels.editor.save_changes_title', {
                name: editorTabTitle(closeCandidate.filePath),
              })
            : ''
        }
        description={translate('dialog.unsaved_close.detail')}
        confirmLabel={translate('common.save')}
        onConfirm={confirmSaveAndClose}
        alternativeLabel={translate('dialog.unsaved_close.dont_save')}
        onAlternative={confirmDiscard}
        onCancel={() => setCloseCandidate(null)}
      />
      <ConfirmDialog
        open={multiCloseCandidate !== null}
        title={
          multiCloseCandidate
            ? translate('dialog.unsaved_close.message', { count: multiCloseCandidate.paths.length })
            : ''
        }
        description={multiCloseCandidate ? <UnsavedFileList paths={multiCloseCandidate.paths} /> : null}
        confirmLabel={translate('dialog.unsaved_close.save_all')}
        onConfirm={confirmMultiSaveAll}
        alternativeLabel={translate('dialog.unsaved_close.dont_save')}
        onAlternative={confirmMultiDiscard}
        onCancel={() => setMultiCloseCandidate(null)}
      />
      {/* 关闭编辑器组 / 全部关闭前的脏文档确认(confirmCloseDocs):单个文件同关闭脏 tab 的框,多个同合并框 */}
      <ConfirmDialog
        open={docsCloseCandidate !== null}
        title={
          docsCloseCandidate === null
            ? ''
            : docsCloseCandidate.paths.length === 1
              ? translate('panels.editor.save_changes_title', { name: editorTabTitle(docsCloseCandidate.paths[0]!) })
              : translate('dialog.unsaved_close.message', { count: docsCloseCandidate.paths.length })
        }
        description={
          docsCloseCandidate !== null && docsCloseCandidate.paths.length > 1 ? (
            <UnsavedFileList paths={docsCloseCandidate.paths} />
          ) : (
            translate('dialog.unsaved_close.detail')
          )
        }
        confirmLabel={
          docsCloseCandidate !== null && docsCloseCandidate.paths.length > 1
            ? translate('dialog.unsaved_close.save_all')
            : translate('common.save')
        }
        onConfirm={() => docsCloseCandidate && settleDocsClose('save', docsCloseCandidate)}
        alternativeLabel={translate('dialog.unsaved_close.dont_save')}
        onAlternative={() => docsCloseCandidate && settleDocsClose('discard', docsCloseCandidate)}
        onCancel={() => docsCloseCandidate && settleDocsClose('cancel', docsCloseCandidate)}
      />
      <ConfirmDialog
        open={overwriteCandidate !== null}
        title={translate('panels.editor.disk_changed_title')}
        description={
          overwriteCandidate
            ? withCodeName('panels.editor.disk_changed_body', basename(overwriteCandidate.filePath))
            : null
        }
        confirmLabel={translate('panels.editor.disk_changed_confirm')}
        destructive
        onConfirm={() => void confirmOverwrite()}
        alternativeLabel={translate('panels.editor.disk_changed_revert')}
        onAlternative={() => void revertOverwriteCandidate()}
        extraActions={[{ label: translate('panels.editor.disk_changed_compare'), onClick: compareOverwriteCandidate }]}
        onCancel={() => setOverwriteCandidate(null)}
      />
      <ConfirmDialog
        open={readonlyCandidate !== null}
        title={translate('panels.editor.readonly_title')}
        description={
          readonlyCandidate
            ? withCodeName('panels.editor.readonly_body', basename(readonlyCandidate.filePath))
            : null
        }
        confirmLabel={translate('panels.editor.readonly_confirm')}
        destructive
        onConfirm={() => void confirmOverwriteReadonly()}
        onCancel={() => setReadonlyCandidate(null)}
      />
      <ConfirmDialog
        open={revertCandidate !== null}
        title={
          revertCandidate
            ? translate('panels.editor.revert_lose_undo_title', { name: editorTabTitle(revertCandidate.filePath) })
            : ''
        }
        description={translate('panels.editor.revert_lose_undo_body')}
        confirmLabel={translate('panels.editor.revert_lose_undo_confirm')}
        destructive
        onConfirm={() => settleRevert(true)}
        onCancel={() => settleRevert(false)}
      />
      {/* 合并冲突 / 文首 U+FEFF:只说明原因(没有「仍然切换」——Milkdown 会改写冲突标记 / 写坏文档);其它原因:可「仍然切换」 */}
      <ConfirmDialog
        open={unsafeEditConfirmOpen}
        title={translate(
          conflictMarkers
            ? 'panels.editor.milkdownUnsafe.conflictModalTitle'
            : leadingBom
              ? 'panels.editor.milkdownUnsafe.bomModalTitle'
              : 'panels.editor.milkdownUnsafe.modalTitle',
        )}
        description={translate(
          conflictMarkers
            ? 'panels.editor.milkdownUnsafe.conflictModalBody'
            : leadingBom
              ? 'panels.editor.milkdownUnsafe.bomModalBody'
              : 'panels.editor.milkdownUnsafe.modalBody',
        )}
        confirmLabel={translate(noSwitchAnyway ? 'common.ok' : 'panels.editor.milkdownUnsafe.switchAnyway')}
        hideCancel={noSwitchAnyway}
        onConfirm={noSwitchAnyway ? () => setUnsafeEditConfirmOpen(false) : confirmUnsafeEdit}
        onCancel={() => setUnsafeEditConfirmOpen(false)}
      />
    </div>
    </EditorGroupIdContext.Provider>
  );
}
