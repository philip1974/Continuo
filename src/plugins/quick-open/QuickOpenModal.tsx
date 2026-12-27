// Quick Open Modal(VSCode ⌘P 同款)— UI 仿 CommandPalette.
//
// 数据流:
//   挂载(= 打开,body 只在打开时挂载)或 root / reloadToken 变化 → walkWorkspaceFiles →
//   setLoading(true) → 拿到 files → setResults(files, root) + setLoading(false)
//   query 变 → filterQuickOpenFiles(results):VSCode 文件打分(文件名优先、空格拆段,见 quick-open-filter)→ 渲染列表
//   Enter → openFileByPath(absPath) + close();⌘Enter / ⌥Enter(Windows / Linux Ctrl+Enter / Alt+Enter)→ 在侧边打开
//   (VSCode anythingQuickAccess SIDE_GROUP;`文件:行` 同样跳行)。BDD: src/__tests__/open-to-side-from-pickers/
//   最近打开(VSCode 编辑器历史):空查询时本工作区最近打开的文件(含工作区外的文件、打开着的 tab 与无标题编辑器)排最前、
//   首行标「最近打开」;有查询时同分优先。BDD: src/__tests__/quick-open-recent/
//   转到行 / 列:查询以 `:` 开头(⌃G 预填)→ 列表换成唯一一行「转到第 N 行」/ 提示,Enter 跳转(见 use-goto-line)。
//   BDD: src/__tests__/editor-goto-line/
//   文件名:行号(`long.ts:200`、`a.ts:3:5`、`a.ts(3,5)`,VSCode 同):剥掉末尾行列再匹配文件,打开后跳到该行(居中)。
//   BDD: src/__tests__/quick-open-file-line/
//   转到编辑器中的符号:查询以 `@` 开头(⇧⌘O 预填;`@:` 按类别分组)→ 列表换成活动编辑器的符号(Markdown 标题),
//   选中项跟随预览、Enter 跳转(见 use-goto-symbol)。BDD: src/__tests__/markdown-outline/
//   转到工作区中的符号:查询以 `#` 开头(命令「转到工作区中的符号…」预填)→ 列表换成工作区所有 Markdown 的标题,Enter 打开并跳到
//   该行(见 use-goto-workspace-symbol)。BDD: src/__tests__/markdown-workspace-symbols/
//   未打开文件夹:同 VSCode 空窗口只列本窗口的编辑器历史(打开文件 / 拖入的文件、打开着的无标题编辑器);历史为空或都不匹配时
//   (VSCode 为「没有匹配的结果」)改列最近打开的文件夹(可输入过滤,Enter / 单击打开,同「打开最近」);再没有 / 都不匹配 →
//  「尚未打开文件夹」+「打开文件夹」按钮,不留死胡同。BDD: src/__tests__/quick-open-modal/

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useFollowSelectedItem } from '../picker/use-follow-selected-item';
import { flushSync } from 'react-dom';
import type { EditorView } from '@codemirror/view';
import type { StateEffect } from '@codemirror/state';
import { usePickerList } from '../picker/use-picker-list';
import { focusPickerInput } from '../picker/picker-dialog-focus';
import { isPickerToggleKey } from '../picker/use-picker-toggle-hotkey';
import { isImeComposing } from '@/design/ime';
import { pickerRowClassName, pickerRowSecondaryClassName } from '../picker/picker-row';
import { PickerVisibleCount } from '../picker/picker-visible-count';
import { Button, Input, Modal, Spinner, TruncateStart } from '@/design';
import { QUICK_OPEN_MAX_FILES, useQuickOpenStore, type QuickOpenFile } from './store';
import { walkWorkspaceFiles } from './walk-files';
import { editorHistoryFile, orderByRecent, recentFilesFor, removeRecentFile } from './recent-files';
import { useEditorStore } from '@/stores/editor.store';
import { symbolFuzzyIndices } from '@/lib/fuzzy-symbol';
import { filterQuickOpenFiles } from './quick-open-filter';
import { matchesToIndices, type ItemScore } from '@/lib/fuzzy-scorer';
import { highlightMatches } from '../picker/highlight-matches';
import { FILE_NAME_TEXT_CLASS, FILE_PATH_PRE_STYLE, revealInvisibleChars } from '@/lib/untrusted-text';
import { detectPlatform } from '../command-palette/format-hotkey';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useSettingValue } from '@/plugins/settings/values-store';
import { SEARCH_USE_IGNORE_FILES } from '@/plugins/settings/core-setting-specs';
import { coApi } from '@/lib/co-api';
import { translateCount, useT } from '@/i18n';
import { dirname } from '@/lib/path-cross';
import { openFileByPath, type OpenFileOptions } from '@/panels/Editor/editor-file-actions';
import { preloadCodeEditorEngine } from '@/panels/Editor/editor-engine-loaders';
import { openFileOrNotify } from '@/notifications/notify-open-failed';
import { editorFileDeps } from '@/panels/Editor/editor-file-deps';
import { captureEditorFocusIntent } from '@/panels/Editor/editor-focus-registry';
import { gotoLineTextTarget } from '@/panels/Editor/editor-text-commands';
import { MAX_SEARCH_QUERY_LEN, normalizeSearchQuery } from '@/lib/search-query';
import { useGotoLine } from './use-goto-line';
import { useGotoSymbol } from './use-goto-symbol';
import { useGotoWorkspaceSymbol, workspaceSymbolNameQuery, type WorkspaceSymbol } from './use-goto-workspace-symbol';
import { parseFileLineQuery, type GotoLineRequest } from './goto-line';
import { openFileInEditor, openUntitledInEditor, type EditorRevealOptions } from '@/plugins/co-app';
import { isUntitledPath } from '../../../electron/shared/untitled';
import { takeSideEditorGroup } from '@/shell/dock/explorer-editor-drop';
import { matchesHotkey } from '../command-palette/useCommandHotkeys';
import { fuzzyFilter } from '../command-palette/fuzzy';
import { openRecentItems } from '../open-recent/OpenRecentModal';
import { openRecentRootOrNotify } from '@/panels/Explorer/open-recent-root';
import { recentRootAccessibleName } from '@/panels/Explorer/path-utils';
import { OPEN_FOLDER_COMMAND } from '@/panels/Explorer/explorer-commands';
import { coApp } from '@/plugins/co-app';
import { runRegisteredCommand } from '@/lib/run-contributed-action';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';

/** 在侧边打开:⌥Enter,或 ⌘Enter(Windows / Linux Ctrl+Enter)—— VSCode anythingQuickAccess 常驻打开时 keyMods.alt || keyMods.ctrlCmd。 */
function isOpenToSideEnter(e: KeyboardEvent): boolean {
  return matchesHotkey('mod+enter', e) || matchesHotkey('alt+enter', e);
}

/** 鼠标单击在侧边打开:同上规则,修饰键取自单击(VSCode quickInputController 按 mousedown 记 keyMods:ctrlCmd = ctrlKey || metaKey)。 */
function isOpenToSideClick(e: { readonly altKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean }): boolean {
  return e.altKey || e.ctrlKey || e.metaKey;
}

/** ⌘P 打开为常驻(VSCode workbench.editor.enablePreviewFromQuickOpen 默认 false)。 */
const PINNED: OpenFileOptions = { preview: false };
const CLAMP: EditorRevealOptions = { clampToDocument: true };

// race(R2):稳定空数组引用,跨 root 时 liveResults 返回它,避免每次渲染新建 [] 触发 useMemo。
const EMPTY_RESULTS: readonly QuickOpenFile[] = [];

const NO_HIGHLIGHTS = { name: null, dir: null } as const;

/** 行内命中字符(VSCode Quick Open:文件名与目录分别高亮),取自打分时的命中区段。只为渲染的可见行换算。 */
function matchHighlights(
  score: ItemScore | undefined,
): { readonly name: readonly number[] | null; readonly dir: readonly number[] | null } {
  if (!score) return NO_HIGHLIGHTS;
  return { name: matchesToIndices(score.labelMatch), dir: matchesToIndices(score.descriptionMatch) };
}

/**
 * 轻量 shell(打磨 R33,仿 R32 CommandPalette):QuickOpenModal 常驻挂在 App 顶层。
 * 外层只订阅 isOpen/close 渲染 Modal,**仅 isOpen 时才挂载 QuickOpenBody** —— 关闭
 * 状态下不再订阅 query/results/root/loading、不跑 fuzzyFilter、不创建 virtualizer。
 * results 仍留在 store,支持秒级再开复用。
 */
export function QuickOpenModal() {
  const isOpen = useQuickOpenStore((s) => s.isOpen);
  const close = useQuickOpenStore((s) => s.close);
  if (!isOpen) return null;
  return <QuickOpenDialog close={close} />;
}

interface QuickOpenDialogProps {
  readonly close: () => void;
}

function QuickOpenDialog({ close }: QuickOpenDialogProps) {
  const t = useT(); // a11y(A13):给无标题 dialog 命名
  return (
    <Modal
      visible
      onFocus={focusPickerInput}
      onClose={close}
      size="lg"
      placement="top"
      className="!p-0 !rounded-md"
      // a11y(A13):无可见标题的 dialog → aria-label 命名(复用 input_aria「搜索文件」)。
      aria-label={t('quick_open.input_aria')}
    >
      <QuickOpenBody />
    </Modal>
  );
}

const quickOpenFileKeyOf = (f: QuickOpenFile): string => f.absPath;
const recentItemKeyOf = (item: { readonly path: string }): string => item.path;
const selectQuickOpenIndex = (selectedIndex: number): void => useQuickOpenStore.setState({ selectedIndex });
const NO_RECENT_FOLDERS: readonly { readonly path: string }[] = [];
const NO_FILES: readonly QuickOpenFile[] = [];
const workspaceSymbolKeyOf = (sym: WorkspaceSymbol): string => `${sym.file.absPath}\0${sym.line}\0${sym.name}`;
const NO_WORKSPACE_SYMBOLS: readonly WorkspaceSymbol[] = [];

function QuickOpenBody() {
  const t = useT();
  const query = useQuickOpenStore((s) => s.query);
  const selectedIndex = useQuickOpenStore((s) => s.selectedIndex);
  const results = useQuickOpenStore((s) => s.results);
  const resultsRoot = useQuickOpenStore((s) => s.resultsRoot);
  const skippedDirs = useQuickOpenStore((s) => s.skippedDirs);
  const loading = useQuickOpenStore((s) => s.loading);
  const close = useQuickOpenStore((s) => s.close);
  const setQuery = useQuickOpenStore((s) => s.setQuery);
  const moveSelection = useQuickOpenStore((s) => s.moveSelection);
  const clampSelection = useQuickOpenStore((s) => s.clampSelection);
  const setResults = useQuickOpenStore((s) => s.setResults);
  const setLoading = useQuickOpenStore((s) => s.setLoading);
  const scanFailed = useQuickOpenStore((s) => s.scanFailed);
  const setScanFailed = useQuickOpenStore((s) => s.setScanFailed);

  const root = useWorkspaceStore((s) => s.root);
  const recentRoots = useWorkspaceStore((s) => s.recentRoots);
  const setRoot = useWorkspaceStore((s) => s.setRoot);
  // VSCode:Quick Open 的文件列表同样遵从 search.useIgnoreFiles(.gitignore / .ignore);设置变化 → 重扫
  const useIgnoreFiles = useSettingValue(SEARCH_USE_IGNORE_FILES.id, SEARCH_USE_IGNORE_FILES.default);
  // 重试令牌:walk 失败后用户点"重试"递增 → 重跑 effect。
  const [reloadToken, setReloadToken] = useState(0);
  // 本次打开期间各编辑器视图「打开前」的滚动位置(每个视图首次取时记下):`@` / `:` 共用,任一模式取消都回到它
  //(VSCode 同:取消回到打开前的视图状态;不能在切换模式时重新取 —— 上一模式的恢复滚动尚未落地)。body 只在打开时挂载。
  const [scrollBeforeOpen] = useState(() => {
    const scrolls = new Map<EditorView, StateEffect<unknown>>();
    return (view: EditorView): StateEffect<unknown> => {
      let scroll = scrolls.get(view);
      if (scroll === undefined) {
        scroll = view.scrollSnapshot();
        scrolls.set(view, scroll);
      }
      return scroll;
    };
  });
  // 转到行的目标视图:编辑器组之外获焦的文本视图(冲突比较两侧、搜索编辑器结果)在打开时(首次渲染,Modal 尚未把焦点移进输入框)
  // 取,此后取不到;编辑器组的活动视图仍在进入 `:` 模式时取(打开时可能尚未挂载)。
  const [textTargetAtOpen] = useState(() => {
    const atOpen = gotoLineTextTarget();
    return () => (atOpen && !atOpen.tab ? atOpen : gotoLineTextTarget());
  });
  const inputAriaLabel = t('quick_open.input_aria');
  // VSCode 文件搜索的占位文案(不提 ⇧⌘P:文件模式下它是「选中上一项」quickOpenNavigatePreviousInFilePicker,不切到命令面板;
  // 此前写着「⇧⌘P 切到命令面板」,照做会选中上一项、松开 ⌘ 打开一个文件)
  const placeholderLabel = t('quick_open.placeholder');

  // perf:面板打开即预热 Editor 面板 + CodeEditor chunk(共享 loader 去重、失败不缓存),选中文件回车时引擎
  // 多半已就绪。fire-and-forget,失败吞掉(真正渲染时由引擎错误边界处理)。
  useEffect(() => {
    preloadCodeEditorEngine().catch(() => {});
  }, []);

  // 打开 modal 时(或 root 变化)异步 walk 文件。已有 results 不阻塞 UI,
  // 后台刷新 → setResults。
  useEffect(() => {
    // body 仅在 isOpen 时挂载(打磨 R33),故无需再判 isOpen,挂载即等于打开。
    if (!root) {
      // 没打开文件夹:不扫工作区(VSCode 空窗口只列编辑器历史)→ 上个工作区留下的扫描失败 / 扫描中状态作废
      setScanFailed(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    // race(R2):若 store 里的 results 属于另一个 root(切 workspace 后重开),立即清空并标记
    // 当前 root,否则扫描期间渲染会展示/允许打开旧 workspace 文件(跨 root 泄漏)。同 root 保留
    // 复用优化(不清,后台刷新)。
    if (useQuickOpenStore.getState().resultsRoot !== root) {
      setResults([], root);
    }
    setLoading(true);
    setScanFailed(false);
    void walkWorkspaceFiles({
      rootPath: root,
      listDir: (p, opts) => coApi.fs.scanFiles(p, opts),
      useIgnoreFiles,
    })
      .then((r) => {
        if (cancelled) return;
        if (r.ok) {
          setResults(r.data, root, r.skippedDirs ?? 0);
        } else {
          // walk 失败:置 scanFailed 标志,UI 显式区分"扫描失败 + 重试"与"空 workspace",
          // 不再让失败静默伪装成空列表把用户引向死胡同。见第二十一轮 P1-AY。
          console.warn('[quick-open] walk failed', r.code, r.message);
          setResults([], root);
          setScanFailed(true);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('[quick-open] walk threw', err);
        setResults([], root);
        setScanFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [root, reloadToken, useIgnoreFiles, setResults, setLoading, setScanFailed]);

  // 打分照 VSCode:先对文件名、再对「目录 / 文件名」(能输 'src/foo' 这种路径片段);查询按空格拆段(见 quick-open-filter)。
  // 性能 P16:打分用预计算的 relPathLower(scan 时一次),不每按键对全部候选(≤ QUICK_OPEN_MAX_FILES)重 lowercasing。
  // race(R2):只信任归属当前 root 的 results;effect 异步清理前的一帧也不展示旧 root 结果。
  const liveResults = useMemo(
    () => (root !== null && resultsRoot === root ? results : EMPTY_RESULTS),
    [resultsRoot, root, results],
  );
  // `文件:行[:列]` → 按剥掉行列的部分匹配文件,打开时跳到该行
  const fileLine = useMemo(() => parseFileLineQuery(query), [query]);
  const effectiveQuery = normalizeSearchQuery(fileLine?.filter ?? query);
  // 编辑器历史(VSCode getEditorHistoryPicks):最近打开的记录 + 当前打开的 tab(会话恢复的不在记录里,接在后面),含工作区外的
  // 文件与打开着的无标题编辑器;打开面板时读一次(面板打开期间不会再打开文件)。不在扫描结果里的按 editorHistoryFile 合成
  //(工作区内已删除的略去)。
  const history = useMemo(() => {
    const open = new Set(useEditorStore.getState().tabs.map((tab) => tab.filePath));
    const recent = recentFilesFor(root);
    const known = new Set(recent);
    return { paths: [...recent, ...[...open].filter((p) => !known.has(p))], open };
  }, [root]);
  const ordered = useMemo(
    () => orderByRecent(liveResults, history.paths, (p) => editorHistoryFile(p, root, history.open)),
    [liveResults, history, root],
  );
  const { files: filtered, scores } = useMemo(
    () => filterQuickOpenFiles(ordered.items, ordered.recentCount, effectiveQuery),
    [ordered, effectiveQuery],
  );
  const recentCount = effectiveQuery ? 0 : ordered.recentCount;
  const recentLabel = t('quick_open.recently_opened');
  // 未打开文件夹且编辑器历史无(匹配)项:列最近打开的文件夹(否则 null)
  const recentFolders = useMemo(
    () =>
      root || filtered.length > 0 ? null : fuzzyFilter(openRecentItems(recentRoots, null), effectiveQuery, (i) => i.lower),
    [root, filtered, recentRoots, effectiveQuery],
  );
  // 目录已不存在 → 照常提示(不带「从列表删除」询问:询问框须在关闭后的外层常驻,会让关闭态的 shell 订阅 i18n,见打磨 R33)
  const openRecentFolder = (path: string): void => {
    close();
    void openRecentRootOrNotify(path, setRoot);
  };
  const openFolderLabel = t('panels.explorer.empty.open_folder');
  const openFolder = (): void => {
    close();
    void runRegisteredCommand(coApp.commands, OPEN_FOLDER_COMMAND.id, openFolderLabel);
  };
  // 候选扫描到上限被截断:有结果与无匹配时都提示(第二十四轮:旧实现只在有结果时提示,截断导致的「无匹配」看不出原因)。
  // 读不了的子目录(无权限 / 路径超长):已跳过,其余文件照常可搜(VSCode / ripgrep 同);一条计数提示,不逐个刷屏。
  // 只静态显示(与结果同次出现,自带 role=status 多数读屏不播;VSCode 无此提示,读屏只播常驻结果计数)。
  const liveSkippedDirs = resultsRoot === root ? skippedDirs : 0;
  const limitHint =
    liveResults.length >= QUICK_OPEN_MAX_FILES || liveSkippedDirs > 0 ? (
      <div className="px-3 py-1 text-center text-2xs text-fg-dim">
        {liveResults.length >= QUICK_OPEN_MAX_FILES && (
          <div>{t('quick_open.limit_hint', { max: QUICK_OPEN_MAX_FILES })}</div>
        )}
        {liveSkippedDirs > 0 && <div>{translateCount('quick_open.skipped_unreadable', liveSkippedDirs)}</div>}
      </div>
    ) : null;
  // 扫描失败:与"空 workspace"区分 + 给重试入口,不让失败静默伪装成空(列出编辑器历史时附在列表下方)。
  // a11y(A45,A41 同族):异步插入的扫描失败提示须 role=alert,焦点在搜索框时也能播报;alert 只包失败文案,「重试」在其外
  // (按钮文字不读进警报,同 EditorEngineErrorBoundary)。
  const scanFailedAlert = (
    <div className="flex flex-col items-center gap-2 px-3 py-6 text-center text-xs text-fg-dim">
      <span role="alert">{t('quick_open.scan_failed')}</span>
      <Button size="sm" variant="ghost" onClick={() => setReloadToken((n) => n + 1)}>
        {t('quick_open.retry')}
      </Button>
    </div>
  );

  // 虚拟化列表(打磨 R25):filtered 仍是逻辑全集(最多 QUICK_OPEN_MAX_FILES),但只渲染可视行,
  // DOM 节点只有几十。复用项目已有 @tanstack/react-virtual(同
  // FolderTree)。selectedIndex / Enter 语义不变,键盘移动时 scrollToIndex 跟随。
  const lineTarget = fileLine?.target;
  const openFile = useCallback(
    async (file: QuickOpenFile, at: GotoLineRequest | undefined = lineTarget, toSide = false) => {
      // 先同步关掉弹窗(Modal 卸载时把焦点还给打开前的元素),再记下焦点意图:同 VSCode Quick Input 先 hide 还焦点、再
      // openEditor 记 activeElement。读盘期间用户把焦点移到别处的输入框(⇧⌘F)→ 打开后不抢回。
      flushSync(close);
      const focusIntent = captureEditorFocusIntent();
      // 在侧边打开(VSCode:⌥Enter,或常驻打开时 ⌘Enter / Ctrl+Enter → SIDE_GROUP):右边没有编辑器组就先拆出一个
      const side = toSide ? takeSideEditorGroup() : undefined;
      // 读盘期间被更晚的用户选择超越(只在后台加入)→ 不再把焦点拉进编辑器
      const onSuperseded = (): void => focusIntent.cancel();
      const pinned: OpenFileOptions = side === undefined ? { ...PINNED, onSuperseded } : { ...PINNED, groupId: side, onSuperseded };
      // 打开失败弹 error toast(modal 已关,旧实现只 console.warn → 用户点了没反应;P1-AX),按 code 本地化(I8)。
      // 成功 → 焦点进编辑器(VSCode:回车后可直接打字;否则弹窗还焦点给的旧编辑器随即卸载,焦点掉到 body)。
      // 带行号:与搜索结果同一条「打开并定位」(居中;Markdown 编辑 / 预览按源码行),导航记录只记目标一条。
      // 常驻打开(见 PINNED;已是预览 tab 的转常驻);行列越界夹到文档范围(VSCode 同;同 ⌃G 转到行)
      // 编辑器历史里的无标题编辑器(`untitled:…`,不是磁盘路径)→ 切到该 tab 再定位(见 openUntitledInEditor)
      const openAt = isUntitledPath(file.absPath) ? openUntitledInEditor : openFileInEditor;
      const open = at
        ? () =>
            openAt(file.absPath, { line: at.line, ...(at.column ? { column: at.column } : {}) }, pinned, {
              ...CLAMP,
              focusIntent,
            })
        : () => openFileByPath(file.absPath, editorFileDeps, pinned);
      // 不是 UTF-8 → 弹编码选择器,选定后按该编码打开(带行号时照样定位;BDD: src/__tests__/editor-text-encoding/)
      const withEncoding = (encoding: TextEncodingId): OpenFileOptions => ({ ...pinned, encoding });
      const openWithEncoding = (encoding: TextEncodingId) =>
        (at
          ? openFileInEditor(file.absPath, { line: at.line, ...(at.column ? { column: at.column } : {}) }, withEncoding(encoding), {
              ...CLAMP,
              focusIntent,
            })
          : openFileByPath(file.absPath, editorFileDeps, withEncoding(encoding))
        ).then((r) => {
          if (r.ok) focusIntent.focus();
          return r;
        });
      // 文件已不存在(工作区外的历史条目被外部删除;工作区内的不在扫描结果里、本就不列)→ 从最近记录移除,不再每次排在前面
      //(VSCode HistoryService:打开失败的编辑器从历史移除)
      const openTracked = async () => {
        const r = await open();
        if (!r.ok && r.code === 'FS_NOT_FOUND') removeRecentFile(file.absPath);
        return r;
      };
      if (await openFileOrNotify(openTracked, file.name, undefined, openWithEncoding)) {
        focusIntent.focus();
      }
    },
    [close, lineTarget],
  );

  // 列表机制(virtualizer / 越界钳制 / 滚动跟随 / 键盘导航 / ARIA)走共享 usePickerList。
  // filtered 仍是逻辑全集(最多 QUICK_OPEN_MAX_FILES),只渲染可视行。
  const gotoLine = useGotoLine(query, close, scrollBeforeOpen, textTargetAtOpen);
  const gotoSymbol = useGotoSymbol(query, selectedIndex, close, scrollBeforeOpen);
  const wsSymbol = useGotoWorkspaceSymbol(query, root, liveResults, !loading && resultsRoot === root);
  // 列表重排(扫描结果到达 / 后台刷新 / 最近列表随别的窗口同步)而查询没变、用户已移动过选中项 → 选中项跟着原来那个文件 / 文件夹
  //(此前只按下标记:↓ 选中的被挤走,Enter 打开的是别的文件 / 相邻的另一个文件夹)。只在文件搜索模式下跟:`:` / `@` / `#` 模式的
  // 选中项是行 / 符号列表的(各有自己的跟随),此时不显示的文件 / 文件夹列表变了不该把它拉走。
  const followFiles = !gotoLine.active && !gotoSymbol.active && !wsSymbol.active;
  // 传输入原文(不是去掉 `:行号` / 首尾空白的 effectiveQuery):任何输入都把选中项重置回第一项,hook 据此不再跟着输入前选的
  useFollowSelectedItem(followFiles ? filtered : NO_FILES, query, selectedIndex, quickOpenFileKeyOf, selectQuickOpenIndex);
  useFollowSelectedItem(
    (followFiles ? recentFolders : null) ?? NO_RECENT_FOLDERS,
    query,
    selectedIndex,
    recentItemKeyOf,
    selectQuickOpenIndex,
  );
  // `#` 模式:文件列表重扫(忽略文件设置 / 根变化)后符号列表重算、新符号按名称插入 → 选中项跟着原来那个符号(同文件模式)
  useFollowSelectedItem(
    wsSymbol.active ? wsSymbol.items : NO_WORKSPACE_SYMBOLS,
    query,
    selectedIndex,
    workspaceSymbolKeyOf,
    selectQuickOpenIndex,
  );
  const visibleCount = gotoLine.active
    ? gotoLine.canAccept
      ? 1
      : 0
    : gotoSymbol.active
      ? gotoSymbol.items.length
      : wsSymbol.active
        ? wsSymbol.items.length
        : (recentFolders ?? filtered).length;
  // 无结果时常驻计数读的可见提示(与下方各空态分支一致;扫描失败由 role=alert 播报,计数区不读)。
  const emptyText = gotoLine.active
    ? gotoLine.message
    : gotoSymbol.active
      ? gotoSymbol.message
      : wsSymbol.active
        ? wsSymbol.loading
          ? t('quick_open.scanning')
          : wsSymbol.message
        : recentFolders !== null
          ? t('quick_open.no_workspace')
          : loading && liveResults.length === 0
            ? t('quick_open.scanning')
            : scanFailed && liveResults.length === 0
              ? ''
              : ordered.items.length === 0
                ? t('quick_open.empty')
                : t('quick_open.no_match');
  // 文件搜索模式(VSCode inFilesPicker:默认 provider,不是 `:` / `@` / `#`)
  const fileMode = !gotoLine.active && !gotoSymbol.active && !wsSymbol.active;
  const isMac = detectPlatform() === 'mac';
  const { scrollRef, virtualItems, comboboxProps, listboxProps, getOptionProps } = usePickerList({
    idPrefix: 'quick-open',
    count: visibleCount,
    selectedIndex,
    rowHeight: 28, // li: py-1.5 text-xs ≈ 28px
    overscan: 12,
    moveSelection,
    clampSelection,
    // VSCode quickOpenNavigateNextInFilePicker / PreviousInFilePicker(when inFilesPicker):文件模式下 ⌘P / ⇧⌘P 选中下一 / 上一项,
    // 松开 ⌘ 打开(⌘P ⌘P 松手 = 回到上一个编辑器)
    quickNavigateKey: (e) => (fileMode && isPickerToggleKey(e, isMac) ? (e.shiftKey ? -1 : 1) : null),
    onEnter: (index, e) => {
      if (gotoLine.active) {
        gotoLine.accept();
        return;
      }
      if (gotoSymbol.active) {
        gotoSymbol.accept(index);
        return;
      }
      if (wsSymbol.active) {
        const sym = wsSymbol.items[index];
        if (sym) void openFile(sym.file, { line: sym.line }, isOpenToSideEnter(e.nativeEvent));
        return;
      }
      if (recentFolders) {
        const folder = recentFolders[index];
        if (folder) openRecentFolder(folder.path);
        return;
      }
      const file = filtered[index];
      if (file) void openFile(file, lineTarget, isOpenToSideEnter(e.nativeEvent));
    },
  });

  return (
    <div className="flex flex-col">
      <div className="border-b border-line p-2">
        <Input
          size="sm"
          // 初始焦点用 data-autofocus(Modal 打开时先记下打开前焦点再同步聚焦它),不用 React autoFocus:后者早于
          // Modal 记录就聚焦,记下的「打开前焦点」变成本输入框,Esc 关闭后焦点掉到 body。
          data-autofocus
          // a11y(A2,A1 同族):placeholder 含快捷键参数不适合作可访问名;用专用简洁
          // aria-label,给屏幕阅读器稳定的「搜索文件」名称。
          aria-label={inputAriaLabel}
          {...comboboxProps}
          onKeyDown={(e) => {
            // `:` / `@` / `#` 模式下 ⌘P 切回文件搜索,保留前缀后的文字(VSCode QuickAccessController.show(''):前缀不同 → 换 provider,
            // 沿用去掉旧前缀的过滤文字),不关闭
            if (!fileMode && !isImeComposing(e.nativeEvent) && isPickerToggleKey(e.nativeEvent, isMac, false)) {
              e.preventDefault();
              e.stopPropagation();
              setQuery(query.slice(1));
              return;
            }
            comboboxProps.onKeyDown(e);
          }}
          placeholder={placeholderLabel}
          value={query}
          maxLength={MAX_SEARCH_QUERY_LEN}
          onChange={(e) => setQuery(e.target.value)}
        />
        {/* 读屏经常驻结果计数获知结果变化;下方空态 / 无匹配 / 扫描中提示只静态显示(与内容同次出现的 live region 多数读屏不播) */}
        <PickerVisibleCount count={visibleCount} emptyText={emptyText} />
      </div>
      <div ref={scrollRef} className="max-h-[min(420px,calc(100vh-8rem))] overflow-y-auto py-1">
        {gotoLine.active ? (
          gotoLine.canAccept ? (
            <ul {...listboxProps} aria-label={t('quick_open.list_aria')}>
              {virtualItems.map((vRow) => (
                <li
                  key="goto-line"
                  {...getOptionProps(vRow)}
                  className={pickerRowClassName(vRow.index === selectedIndex)}
                  onClick={gotoLine.accept}
                >
                  <span className="truncate">{gotoLine.message}</span>
                </li>
              ))}
            </ul>
          ) : (
            // 无可跳转目标(只有 `:` / 没有文本编辑器):提示文字
            <div className="px-3 py-4 text-center text-xs text-fg-dim">
              {gotoLine.message}
            </div>
          )
        ) : gotoSymbol.active ? (
          gotoSymbol.items.length > 0 ? (
            <ul {...listboxProps} aria-label={t('quick_open.symbol.list_aria')}>
              {virtualItems.map((vRow) => {
                const idx = vRow.index;
                const sym = gotoSymbol.items[idx]!;
                const container = gotoSymbol.containerOf(sym);
                const match = gotoSymbol.matchOf(sym);
                const symbolFilter = match ? match.symbolFilter : gotoSymbol.filter;
                const hl = symbolFilter ? symbolFuzzyIndices(symbolFilter, sym.name) : null;
                // 「符号名 + 空格 + 上级名」命中:上级名里各段的命中字符也高亮(VSCode 行描述的 highlights)
                const containerHl =
                  match && container !== undefined
                    ? [...new Set(match.containerPieces.flatMap((p) => symbolFuzzyIndices(p, container) ?? []))].sort((a, b) => a - b)
                    : null;
                return (
                  <li
                    key={sym.ordinal}
                    {...getOptionProps(vRow)}
                    className={pickerRowClassName(idx === selectedIndex)}
                    title={sym.name}
                    onClick={() => gotoSymbol.accept(idx)}
                  >
                    {/* 名称(VSCode:`## 标题`)命中字符高亮(匹配源即名称);右侧容器名 + 首行分组标签 */}
                    <span className="min-w-0 shrink truncate font-medium">{highlightMatches(sym.name, hl)}</span>
                    {container !== undefined && (
                      <span className={`min-w-0 flex-1 truncate text-2xs ${pickerRowSecondaryClassName(idx === selectedIndex)}`}>
                        {highlightMatches(container, containerHl)}
                      </span>
                    )}
                    {idx === 0 && (
                      <span className={`ml-auto shrink-0 pl-2 text-2xs ${pickerRowSecondaryClassName(idx === selectedIndex)}`}>
                        {gotoSymbol.groupLabel}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            // 无编辑器 / 不提供符号 / 无符号 / 无匹配(VSCode 同款提示)
            <div className="px-3 py-4 text-center text-xs text-fg-dim">
              {gotoSymbol.message}
            </div>
          )
        ) : wsSymbol.active ? (
          wsSymbol.items.length > 0 ? (
            <ul {...listboxProps} aria-label={t('quick_open.workspace_symbol.list_aria')}>
              {virtualItems.map((vRow) => {
                const idx = vRow.index;
                const sym = wsSymbol.items[idx]!;
                const selected = idx === selectedIndex;
                const hl = wsSymbol.filter ? symbolFuzzyIndices(workspaceSymbolNameQuery(wsSymbol.filter, sym), sym.name, sym.lower) : null;
                return (
                  <li
                    key={`${sym.file.absPath}\0${sym.line}`}
                    {...getOptionProps(vRow)}
                    className={pickerRowClassName(selected)}
                    title={`${sym.name} — ${sym.file.relPath}`}
                    onClick={(e) => void openFile(sym.file, { line: sym.line }, isOpenToSideClick(e))}
                  >
                    {/* 名称(`## 标题`,命中高亮)+ 右侧文件相对路径(VSCode 行描述 = 相对路径) */}
                    <span className="max-w-[60%] shrink-0 truncate font-medium">{highlightMatches(sym.name, hl)}</span>
                    <TruncateStart
                      text={sym.file.relPath}
                      title={sym.file.relPath}
                      style={FILE_PATH_PRE_STYLE}
                      className={`min-w-0 flex-1 text-2xs ${pickerRowSecondaryClassName(selected)}`}
                    >
                      {revealInvisibleChars(sym.file.relPath)}
                    </TruncateStart>
                  </li>
                );
              })}
            </ul>
          ) : wsSymbol.loading ? (
            <div className="flex items-center justify-center gap-2 px-3 py-6 text-xs text-fg-dim">
              <Spinner size="sm" aria-hidden />
              <span>{t('quick_open.scanning')}</span>
            </div>
          ) : (
            <div className="px-3 py-4 text-center text-xs text-fg-dim">
              {wsSymbol.message}
            </div>
          )
        ) : recentFolders !== null && recentFolders.length > 0 ? (
          <ul {...listboxProps} aria-label={t('quick_open.recent_folders')}>
            {virtualItems.map((vRow) => {
              const idx = vRow.index;
              const folder = recentFolders[idx]!;
              const selected = idx === selectedIndex;
              return (
                <li
                  key={folder.path}
                  {...getOptionProps(vRow)}
                  className={pickerRowClassName(selected)}
                  title={folder.path}
                  aria-label={recentRootAccessibleName(folder.path)}
                  data-recent-folder
                  onClick={() => openRecentFolder(folder.path)}
                >
                  <span className={`max-w-[60%] shrink-0 ${FILE_NAME_TEXT_CLASS} font-medium`}>
                    {revealInvisibleChars(folder.name)}
                  </span>
                  {folder.parent !== '' && (
                    <TruncateStart
                      text={folder.parent}
                      title={folder.path}
                      style={FILE_PATH_PRE_STYLE}
                      className={`min-w-0 flex-1 text-2xs ${pickerRowSecondaryClassName(selected)}`}
                    >
                      {revealInvisibleChars(folder.parent)}
                    </TruncateStart>
                  )}
                  {idx === 0 && (
                    <span className={`ml-auto shrink-0 pl-2 text-2xs ${pickerRowSecondaryClassName(selected)}`}>
                      {t('quick_open.recent_folders')}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        ) : recentFolders !== null ? (
          // 未打开文件夹且无编辑器历史 / 最近文件夹(或都不匹配):提示 + 下一步「打开文件夹」(Tab 可达;读屏经常驻结果计数读同一句)。
          <div className="flex flex-col items-center gap-2 px-3 py-4 text-center text-xs text-fg-dim">
            <div>{t('quick_open.no_workspace')}</div>
            <Button size="sm" variant="outlined" onClick={openFolder} data-open-folder>
              {openFolderLabel}
            </Button>
          </div>
        ) : loading && liveResults.length === 0 && filtered.length === 0 ? (
          // 扫描中:只静态显示(VSCode 扫描中只有进度条);Spinner 自带泛化 role=status → aria-hidden 抑制。
          // 编辑器历史里有匹配项时照常先列出(VSCode 历史为 fast picks,文件结果随后到)。
          <div className="flex items-center justify-center gap-2 px-3 py-6 text-xs text-fg-dim">
            <Spinner size="sm" aria-hidden />
            <span>{t('quick_open.scanning')}</span>
          </div>
        ) : scanFailed && liveResults.length === 0 && filtered.length === 0 ? (
          scanFailedAlert
        ) : filtered.length === 0 ? (
          <>
            <div className="px-3 py-4 text-center text-xs text-fg-dim">
              {ordered.items.length === 0 ? t('quick_open.empty') : t('quick_open.no_match')}
            </div>
            {limitHint}
          </>
        ) : (
          <>
            <ul
              {...listboxProps}
              aria-label={t('quick_open.list_aria')}
            >
              {virtualItems.map((vRow) => {
                const idx = vRow.index;
                const f = filtered[idx]!;
                // 无标题 tab 的显示名可能含 `/`(搜索编辑器「搜索: a/b」),不是路径 → 无目录栏
                const dir = f.relPath === f.name ? '' : dirname(f.relPath);
                const hl = matchHighlights(scores.get(f));
                return (
                  <li
                    key={f.absPath}
                    {...getOptionProps(vRow)}
                    // 键盘 selectedIndex 走选中样式(accent 底 + 左竖条),独立于鼠标 hover;最近打开之后的首行加分隔线
                    className={
                      recentCount > 0 && idx === recentCount
                        ? `${pickerRowClassName(idx === selectedIndex)} border-t border-t-line`
                        : pickerRowClassName(idx === selectedIndex)
                    }
                    title={f.relPath}
                    onClick={(e) => void openFile(f, lineTarget, isOpenToSideClick(e))}
                  >
                    {/* 文件名优先(VSCode Quick Open 同款):名称不收缩(上限 60%);右栏只放所在目录(不重复文件名,
                        否则前截断后只剩文件名尾巴、目录信息全丢),占剩余宽度并从前截断保留靠近文件的目录;
                        根下文件无目录则不渲染。完整相对路径在 title。data-quick-open-name:名称元素的稳定定位点(e2e)。 */}
                    <span data-quick-open-name="" className={`max-w-[60%] shrink-0 ${FILE_NAME_TEXT_CLASS} font-medium`}>
                      {highlightMatches(f.name, hl.name)}
                    </span>
                    {dir !== '' && (
                      <TruncateStart
                        text={dir}
                        title={f.relPath}
                        style={FILE_PATH_PRE_STYLE}
                        className={`min-w-0 flex-1 text-2xs ${pickerRowSecondaryClassName(idx === selectedIndex)}`}
                      >
                        {highlightMatches(dir, hl.dir)}
                      </TruncateStart>
                    )}
                    {recentCount > 0 && idx === 0 && (
                      <span className={`ml-auto shrink-0 pl-2 text-2xs ${pickerRowSecondaryClassName(idx === selectedIndex)}`}>
                        {recentLabel}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            {scanFailed && liveResults.length === 0 && scanFailedAlert}
            {limitHint}
          </>
        )}
      </div>
    </div>
  );
}
