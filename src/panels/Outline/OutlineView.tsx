// 侧栏「大纲」视图(对齐 VSCode outline 视图:资源管理器视图容器里文件树下方的可折叠分区)。
// - 数据:活动编辑器组的活动 tab;Markdown → 标题树(按源码文本解析,编辑时防抖重解析,同一文本走缓存);其它 → 空状态。
//   组被设置页 / 欢迎页 / 冲突比较差异 tab 挡住 → 空状态;被终端 / 输出挡住 → 照常,点击先露出组。
// - 当前节:光标(源码 / 编辑)或视口顶部(预览)所在的节;开「跟随光标」时活动行跟随它(VSCode revealActiveElement:展开折叠的上级、
//   选中它,不在可见区时滚到中央;过滤掉的落在最近的可见祖先)。
// - 过滤期间折叠 / 展开 / 全部折叠作用于临时状态(开始时全部展开),清空过滤回到过滤前的折叠与活动行(见 outline-store filtering)。
// - 树:role=tree + aria-activedescendant(焦点在树容器上),treeitem 带 aria-level / aria-expanded / aria-selected /
//   aria-posinset / aria-setsize;键盘同搜索结果树(↑↓ / Home / End / PageUp / PageDown / ← → / Enter / 空格),虚拟化。
// - 单击:编辑器定位到该标题(焦点留在大纲);双击:选中整节并把焦点交给编辑器;Enter:定位并把焦点交给编辑器;空格:有子项切换展开 / 折叠,
//   叶子定位不移焦点(VSCode list.toggleExpand)。
//   都记进导航历史;标题在视口内不滚,否则滚到靠上(VSCode NearTopIfOutsideViewport)。
// - 标题栏:展开 / 折叠分区;全部折叠;「⋯」里 跟随光标、排序依据(位置 / 名称)。过滤框:模糊匹配标题文字,保留命中项的上级。
// BDD: src/__tests__/markdown-outline/

import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { useVirtualizer, type Range } from '@tanstack/react-virtual';
import { rangeWithPinnedIndex } from '@/lib/virtual-range';
import { Button, IconButton, Input, MenuItem } from '@/design';
import { MAX_SEARCH_QUERY_LEN } from '@/lib/search-query';
import { isImeComposing } from '@/design/ime';
import { useT } from '@/i18n';
import { DropdownMenu } from '@/lib/dropdown-menu';
import { useAnnounceText } from '@/lib/use-announce-text';
import { ChevronDownIcon, MoreActionsIcon } from '@/lib/ui-icons';
import { measurePageNavGeometry, pageNavTarget } from '@/lib/list-page-nav';
import { highlightMatches } from '@/plugins/picker/highlight-matches';
import { treeRowClassName } from '@/plugins/picker/picker-row';
import { isVirtualIndexRendered } from '@/plugins/picker/use-picker-list';
import { getPopoutDocuments, subscribePopoutDocuments } from '@/shell/dock/popout-documents';
import { subscribeDockPanelVisibility } from '@/shell/dock/visible-panel-type';
import { focusWorkbenchPart } from '@/shell/focus-parts';
import { isEditorGroupCoveredByEditorArea } from '@/panels/Editor/editor-groups-actions';
import { groupActiveTabIdOf, useEditorStore } from '@/stores/editor.store';
import { ExplorerVisibleContext } from '@/panels/Explorer/visibility';
import { basename } from '@/panels/Explorer/path-utils';
import { isMarkdownPath } from '@/panels/Editor/editor-path-utils';
import { holdsImageFingerprint } from '@/panels/Editor/editor-image';
import { findEditorFileTabById } from '@/panels/Editor/editor-tab-lookup';
import {
  cachedMarkdownOutline,
  markdownOutlineOf,
  releaseMarkdownOutlineParse,
  type MarkdownOutline,
} from '@/panels/Editor/markdown-outline-model';
import { onMarkdownOutlineHandlesChange } from '@/panels/Editor/markdown-outline-registry';
import { currentSymbolOrdinal, resolveSymbolTarget, revealSymbol, symbolCursorOf } from '@/panels/Editor/markdown-symbol-navigation';
import { ancestorIdsOfOrdinal, buildOutlineRows, outlineKeyAction, rowIndexOfOrdinal, type OutlineRow } from './outline-model';
import { useOutlineStore } from './outline-store';

const ROW_HEIGHT = 22;
/** 编辑时重解析的防抖(切换 tab 立即解析)。 */
export const OUTLINE_REPARSE_DEBOUNCE_MS = 150;
/** 光标位置变化后多久跟随(VSCode documentSymbolsOutline onDidChangeCursorPosition 同为 150ms)。 */
export const OUTLINE_FOLLOW_CURSOR_DEBOUNCE_MS = 150;
/** 树缩进(每级)。 */
const INDENT_PX = 12;
const CHEVRON_ICON = <ChevronDownIcon size={14} />;
const MORE_ICON = <MoreActionsIcon size={12} />;
const COLLAPSE_ALL_ICON = (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4">
    <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
    <path d="M5.5 8h5" strokeLinecap="round" />
  </svg>
);

/** 侧栏里的大纲分区(标题栏常驻;展开时才挂载内容与监听)。 */
export function OutlineSection() {
  const t = useT();
  const expanded = useOutlineStore((s) => s.expanded);
  const bodyId = useId();
  return (
    <section
      aria-label={t('panels.outline.title')}
      data-testid="outline-view"
      data-sidebar-view="outline"
      className={`group ${expanded ? 'flex min-h-24 basis-2/5 flex-col border-t border-line' : 'shrink-0 border-t border-line'}`}
    >
      <OutlineHeader bodyId={bodyId} />
      {expanded && <OutlineBody id={bodyId} />}
    </section>
  );
}

function OutlineHeader({ bodyId }: { readonly bodyId: string }) {
  const t = useT();
  const expanded = useOutlineStore((s) => s.expanded);
  const followCursor = useOutlineStore((s) => s.followCursor);
  const sortBy = useOutlineStore((s) => s.sortBy);
  const [menuOpen, setMenuOpen] = useState(false);
  // 侧栏保活隐藏时 portal 出去的菜单不随之消失 → 隐藏即关闭(同 ExplorerHeader)
  const visible = useContext(ExplorerVisibleContext);
  if (!visible && menuOpen) setMenuOpen(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const title = t('panels.outline.title');
  const collapseAllLabel = t('panels.outline.collapse_all');
  const moreLabel = t('panels.outline.more_actions');
  return (
    // select-none:标题栏是界面外框,右键不选中文字(同 ExplorerHeader;BDD: src/__tests__/chrome-select-none/)
    <div className="flex h-7 shrink-0 items-center gap-0.5 bg-panel-soft/50 pr-2 select-none">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={expanded}
        aria-controls={expanded ? bodyId : undefined}
        onClick={() => useOutlineStore.getState().setExpanded(!expanded)}
        className="!h-7 min-w-0 flex-1 !justify-start !gap-1 !rounded-none !border-0 !px-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-fg"
      >
        <span className={`shrink-0 text-fg-muted ${expanded ? '' : '-rotate-90'}`} aria-hidden="true">
          {CHEVRON_ICON}
        </span>
        <span className="truncate">{title}</span>
      </Button>
      {expanded && (
        <>
          {/* 悬停大纲分区(含树)或分区内有焦点时显示(VSCode paneview.css `.pane:hover` / `.pane:focus-within`;group 在 section) */}
          <div className="flex items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
            <IconButton
              size="xs"
              title={collapseAllLabel}
              aria-label={collapseAllLabel}
              onClick={() => useOutlineStore.getState().requestCollapseAll()}
            >
              {COLLAPSE_ALL_ICON}
            </IconButton>
          </div>
          <IconButton
            ref={triggerRef}
            size="xs"
            title={moreLabel}
            aria-label={moreLabel}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            {MORE_ICON}
          </IconButton>
          <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen} triggerRef={triggerRef}>
            {({ closeAndRestore }) => (
              <>
                <MenuItem
                  checked={followCursor}
                  onClick={() => {
                    closeAndRestore();
                    useOutlineStore.getState().setFollowCursor(!followCursor);
                  }}
                >
                  {t('panels.outline.follow_cursor')}
                </MenuItem>
                <div role="separator" className="my-1 h-px bg-line" />
                <MenuItem
                  checked={sortBy === 'position'}
                  checkKind="radio"
                  onClick={() => {
                    closeAndRestore();
                    useOutlineStore.getState().setSortBy('position');
                  }}
                >
                  {t('panels.outline.sort_position')}
                </MenuItem>
                <MenuItem
                  checked={sortBy === 'name'}
                  checkKind="radio"
                  onClick={() => {
                    closeAndRestore();
                    useOutlineStore.getState().setSortBy('name');
                  }}
                >
                  {t('panels.outline.sort_name')}
                </MenuItem>
              </>
            )}
          </DropdownMenu>
        </>
      )}
    </div>
  );
}

type OutlineData =
  | { readonly status: 'no-editor' }
  | { readonly status: 'loading'; readonly fileName: string }
  /** 解析失败(还没有该文档的结果):显示「无法提供大纲信息」(VSCode 建不出大纲时同一文案)。 */
  | { readonly status: 'error'; readonly fileName: string }
  | { readonly status: 'ready'; readonly fileName: string; readonly outline: MarkdownOutline };

/** 活动编辑器组的活动 tab 的标题树(enabled = 侧栏可见;不可见时不解析)。 */
function useActiveOutline(enabled: boolean): { readonly groupId: string; readonly data: OutlineData } {
  const groupId = useEditorStore((s) => s.activeGroupId);
  const tab = useEditorStore((s) => {
    const id = groupActiveTabIdOf(s, s.activeGroupId);
    return id === null ? null : (findEditorFileTabById(s.tabs, id) ?? null);
  });
  // 编辑器组被设置页 / 欢迎页 / 冲突比较差异 tab 挡住:VSCode 里它们是活动编辑器 → 「活动编辑器无法提供大纲信息」
  //(被终端 / 输出挡住照常列出,点击时先露出组,见 revealSymbol)
  const covered = useSyncExternalStore(
    subscribeDockPanelVisibility,
    () => isEditorGroupCoveredByEditorArea(groupId),
    () => false,
  );
  const markdown = !covered && tab !== null && !holdsImageFingerprint(tab) && isMarkdownPath(tab.filePath);
  const content = markdown ? tab.content : null;
  const tabId = markdown ? tab.id : null;
  // 折叠 / 活动行按文档分别记、过滤词换文档清空(VSCode outlinePane _treeStates)。layout:在绘制前换好,不闪一帧旧文档的折叠
  const documentKey = markdown ? tab.filePath : null;
  // 挂载期间换文档 → 作废尚未兑现的聚焦请求、焦点不动(VSCode 换编辑器时取消旧大纲,focus() 等的那个 promise 照样 resolve,
  // 但旧树已销毁 → `_tree?.domFocus()` 无目标;`super.focus()` 对无 tabindex 的 `.pane` 无效;新文档解析完不再抢焦点)。
  // 挂载时的首次对齐不算换
  const shownKeyRef = useRef<string | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (shownKeyRef.current !== undefined && shownKeyRef.current !== documentKey)
      useOutlineStore.getState().cancelFocusRequest();
    shownKeyRef.current = documentKey;
    useOutlineStore.getState().switchDocument(documentKey);
  }, [documentKey]);
  /** outline 为 null = 该 tab 解析失败。 */
  const [parsed, setParsed] = useState<{ readonly tabId: string; readonly outline: MarkdownOutline | null } | null>(null);
  const parsedTabRef = useRef<string | null>(null);
  parsedTabRef.current = parsed?.tabId ?? null;

  useEffect(() => {
    if (!enabled || content === null || tabId === null) return;
    const cached = cachedMarkdownOutline(content);
    if (cached) {
      setParsed({ tabId, outline: cached });
      return;
    }
    let cancelled = false;
    // 同一 tab 的编辑:防抖(期间沿用上次结果);换 tab:立即解析
    const delay = parsedTabRef.current === tabId ? OUTLINE_REPARSE_DEBOUNCE_MS : 0;
    const timer = setTimeout(() => {
      markdownOutlineOf(content, documentKey ?? undefined).then(
        (outline) => {
          if (!cancelled) setParsed({ tabId, outline });
        },
        // 失败:已有该 tab 的结果(编辑后重解析失败)→ 沿用;没有 → 置为失败,不永远停在解析中
        () => {
          if (!cancelled) setParsed((p) => (p?.tabId === tabId ? p : { tabId, outline: null }));
        },
      );
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, content, tabId, documentKey]);
  // 增量重解析为当前文档保留的语法树(约为文档的 20–90 倍)只在大纲展开且停在该文档时留着:收起 / 卸载 / 换文档或非 Markdown /
  // 关 tab 即放下(关掉的文档的结果缓存由 markdown-outline-model 按 tab 列表丢)
  useEffect(() => {
    if (!enabled || documentKey === null) return;
    return () => void releaseMarkdownOutlineParse(documentKey);
  }, [enabled, documentKey]);

  if (!markdown || tabId === null) return { groupId, data: { status: 'no-editor' } };
  const fileName = basename(tab.filePath);
  if (parsed === null || parsed.tabId !== tabId) return { groupId, data: { status: 'loading', fileName } };
  if (parsed.outline === null) return { groupId, data: { status: 'error', fileName } };
  return { groupId, data: { status: 'ready', fileName, outline: parsed.outline } };
}

/**
 * 光标 / 视口所在的节(符号序号;-1 = 无)与「光标移动」计数(光标位置变了、停 150ms 后加一,同节内移动也算;
 * VSCode documentSymbolsOutline onDidChangeCursorPosition → 150ms 后 onDidChange → outlinePane revealActiveElement)。
 * 监听各窗口的选区 / 按键 / 指针 / 滚动(按帧合并)与编辑器状态。
 */
function useCurrentOrdinal(
  enabled: boolean,
  groupId: string,
  outline: MarkdownOutline | null,
): readonly [number, number] {
  // 序号连同算它的那一版大纲:大纲刚换(重解析)、下方 effect 还没重算的那次渲染里,旧序号对的是上一版的节 —— 按它在新大纲里
  // 定位会展开 / 选中 / 高亮另一节(光标之前多了一个标题时序号整体后移),当 -1 又让当前节的加粗闪一下 → 这次渲染里按新大纲现算
  //(只读光标与视图状态)
  const [ordinalOf, setOrdinalOf] = useState<{ readonly ordinal: number; readonly outline: MarkdownOutline | null }>({
    ordinal: -1,
    outline: null,
  });
  const setOrdinal = useCallback(
    (ordinal: number, of: MarkdownOutline | null): void =>
      setOrdinalOf((prev) => (prev.ordinal === ordinal && prev.outline === of ? prev : { ordinal, outline: of })),
    [],
  );
  const [cursorMoves, setCursorMoves] = useState(0);
  const popoutDocs = useSyncExternalStore(subscribePopoutDocuments, getPopoutDocuments);
  useEffect(() => {
    if (!enabled || !outline) {
      setOrdinal(-1, null);
      return;
    }
    let frame = 0;
    let moveTimer: ReturnType<typeof setTimeout> | undefined;
    let lastCursor: number | null | undefined;
    const update = (): void => {
      frame = 0;
      const target = resolveSymbolTarget(groupId);
      setOrdinal(currentSymbolOrdinal(target, outline), outline);
      const cursor = symbolCursorOf(target);
      if (lastCursor !== undefined && cursor !== null && cursor !== lastCursor) {
        clearTimeout(moveTimer);
        moveTimer = setTimeout(() => setCursorMoves((n) => n + 1), OUTLINE_FOLLOW_CURSOR_DEBOUNCE_MS);
      }
      lastCursor = cursor;
    };
    const schedule = (): void => {
      if (frame === 0) frame = requestAnimationFrame(update);
    };
    const docs = [document, ...popoutDocs];
    const events = ['selectionchange', 'keyup', 'mouseup'] as const;
    for (const doc of docs) {
      for (const type of events) doc.addEventListener(type, schedule);
      doc.addEventListener('scroll', schedule, true);
    }
    const offStore = useEditorStore.subscribe(schedule);
    const offHandles = onMarkdownOutlineHandlesChange(schedule);
    update();
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      clearTimeout(moveTimer);
      for (const doc of docs) {
        for (const type of events) doc.removeEventListener(type, schedule);
        doc.removeEventListener('scroll', schedule, true);
      }
      offStore();
      offHandles();
    };
  }, [enabled, groupId, outline, popoutDocs, setOrdinal]);
  const ordinal =
    !enabled || outline === null
      ? -1
      : ordinalOf.outline === outline
        ? ordinalOf.ordinal
        : currentSymbolOrdinal(resolveSymbolTarget(groupId), outline);
  return [ordinal, cursorMoves];
}

function OutlineBody({ id }: { readonly id: string }) {
  const t = useT();
  const visible = useContext(ExplorerVisibleContext);
  const { groupId, data } = useActiveOutline(visible);
  const outline = data.status === 'ready' ? data.outline : null;
  const filter = useOutlineStore((s) => s.filter);
  // 过滤期间用过滤的临时折叠状态(见 outline-store filtering)
  const collapsed = useOutlineStore((s) => s.filtering?.collapsed ?? s.collapsed);
  const sortBy = useOutlineStore((s) => s.sortBy);
  const followCursor = useOutlineStore((s) => s.followCursor);
  const activeId = useOutlineStore((s) => s.activeId);
  const focusRequest = useOutlineStore((s) => s.focusRequest);
  const treeRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const idPrefix = useId();

  const model = useMemo(
    () => buildOutlineRows(outline?.roots ?? [], { collapsed, filter: filter.trim(), sortBy }),
    [outline, collapsed, filter, sortBy],
  );
  const { rows } = model;
  // 「全部折叠」(标题栏按钮):按当前符号树折叠所有有子项的节
  const collapseAllRequest = useOutlineStore((s) => s.collapseAllRequest);
  const handledCollapseRef = useRef(collapseAllRequest);
  useEffect(() => {
    if (collapseAllRequest === handledCollapseRef.current) return;
    handledCollapseRef.current = collapseAllRequest;
    useOutlineStore.getState().collapseAll(model.collapsibleIds);
  }, [collapseAllRequest, model]);

  const [current, cursorMoves] = useCurrentOrdinal(visible, groupId, outline);
  const currentRow = rowIndexOfOrdinal(model, current);
  const activeIndex = activeId === null ? -1 : (model.indexOf.get(activeId) ?? -1);

  // 活动行常驻渲染(rangeWithPinnedIndex,同资源管理器焦点行):滚轮把它滚出视口后 aria-activedescendant 仍指向它
  const keepActiveRowRange = useCallback((range: Range) => rangeWithPinnedIndex(range, activeIndex), [activeIndex]);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => treeRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    rangeExtractor: keepActiveRowRange,
  });
  /** 跟随光标选中、等新行渲染后再滚动的行 id(活动行随之变化时不按「最近边」滚,由下方跟随的滚动处理)。 */
  const followScrollRef = useRef<string | null>(null);
  useEffect(() => {
    if (activeIndex < 0 || followScrollRef.current === activeId) return;
    virtualizer.scrollToIndex(activeIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只随活动行位置变化;activeId 只用于识别跟随的滚动
  }, [activeIndex, virtualizer]);

  // 跟随光标(VSCode outlinePane revealActiveElement,在大纲内容变化、当前节变化、光标位置变化后 150ms(同节内移动也算)与打开
  // 「跟随光标」时):展开当前节的上级(tree.reveal → expandTo),选中它;不在可见区时滚到中央(reveal(item, 0.5));过滤掉的落在
  // 最近的可见祖先。手动折叠当前节所在的上级后,光标不动就不展开回来,光标一动(含同节内)就展开回来(VSCode 同)。
  // 展开与选中同步完成(按展开后的状态现算行:之后的按键不被迟到的选中覆盖);滚动要等新行渲染 → 下一次渲染再做。
  const [followTick, setFollowTick] = useState(0);
  useEffect(() => {
    if (!followCursor || current < 0 || !outline) return;
    const store = useOutlineStore.getState();
    store.expandIds(ancestorIdsOfOrdinal(model, current)); // 行 id / 上级关系与折叠、过滤无关
    const s = useOutlineStore.getState();
    const next = buildOutlineRows(outline.roots, { collapsed: s.filtering?.collapsed ?? s.collapsed, filter: s.filter.trim(), sortBy });
    const at = rowIndexOfOrdinal(next, current);
    if (at < 0) return;
    followScrollRef.current = next.rows[at]!.id;
    s.setActiveId(followScrollRef.current);
    setFollowTick((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在光标 / 大纲变化与打开「跟随光标」时跟随(VSCode 同),不随折叠 / 排序
  }, [followCursor, current, cursorMoves, outline]);
  const handledFollowRef = useRef(followTick);
  useEffect(() => {
    if (handledFollowRef.current === followTick) return;
    handledFollowRef.current = followTick;
    const id = followScrollRef.current;
    followScrollRef.current = null;
    const at = id === null ? undefined : model.indexOf.get(id);
    if (at === undefined) return;
    const el = treeRef.current;
    const top = at * ROW_HEIGHT;
    const visible = el !== null && top + ROW_HEIGHT > el.scrollTop && top < el.scrollTop + el.clientHeight;
    if (!visible) virtualizer.scrollToIndex(at, { align: 'center' });
  }, [followTick, model, virtualizer]);
  const virtualItems = virtualizer.getVirtualItems();
  const rowDomId = (i: number) => `${idPrefix}-row-${i}`;
  const activeRendered = activeIndex >= 0 && isVirtualIndexRendered(virtualItems, activeIndex);

  // 「聚焦到大纲视图」:有行 → 树;否则过滤框。兑现尚未兑现的请求(含大纲收起 / 侧栏隐藏时发出、随展开挂载的),
  // 解析中先等本次解析的结果(不设超时:大文档首次解析可达数秒);已兑现 / 已作废的(手动收起再展开、重挂载、隐藏侧栏)不再聚焦。
  // 解析失败 / 无大纲(非 Markdown 或没有标题:既无树也无过滤框)→ 请求作废、焦点不动(VSCode outlinePane.focus():
  // `_editorControlChangePromise.then(() => { super.focus(); this._tree?.domFocus(); })` —— 建不出大纲时 `_tree` 为 undefined,
  // 无符号时树 display:none;`super.focus()` = ViewPane.focus → `.pane` 元素 focus(),它没有 tabindex,不获焦)。
  // 例外:请求来自解析中被聚焦的树(⇧⌘E / ⌘0 / F6 回到上次获焦的大纲,见树的 onFocus)而结果确定无内容 / 解析失败 → 树被空状态
  // 替换、卸载,焦点仍在它上面或已随卸载落 body 时回退侧栏落点(文件树;同 focus-parts lastViewTarget「确定无内容 → 文件树」),
  // 焦点已被移走则不动。
  const loading = data.status === 'loading';
  const failed = data.status === 'error';
  const busyFocusRef = useRef<{ readonly request: number; readonly tree: HTMLElement } | null>(null);
  useEffect(() => {
    if (loading || focusRequest === useOutlineStore.getState().focusHandled) return;
    useOutlineStore.getState().cancelFocusRequest();
    const busy = busyFocusRef.current?.request === focusRequest ? busyFocusRef.current : null;
    busyFocusRef.current = null;
    let target: HTMLElement | null = null;
    if (!failed && rows.length > 0) {
      if (activeIndex < 0) useOutlineStore.getState().setActiveId(rows[0]!.id);
      target = treeRef.current;
    } else if (!failed) target = filterRef.current;
    target?.focus();
    const lost = document.activeElement;
    if (!target && busy && (lost === null || lost === document.body || lost === busy.tree)) focusWorkbenchPart('sidebar');
  }, [focusRequest, loading, failed, rows, activeIndex]);

  // VSCode documentSymbolsOutline.reveal:光标到标题开头(双击 = 选中整节 symbol.range),NearTopIfOutsideViewport
  const open = (row: OutlineRow, focus: boolean, select: 'start' | 'section' = 'start'): void => {
    useOutlineStore.getState().setActiveId(row.id);
    if (!outline) return;
    void revealSymbol(resolveSymbolTarget(groupId), row.symbol, { focus, record: true, select, reveal: 'nearTopIfOutside', outline });
  };

  const onTreeKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (isImeComposing(e.nativeEvent) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'PageDown' || e.key === 'PageUp') {
      const el = treeRef.current;
      if (!el || rows.length === 0) return;
      e.preventDefault();
      const target = pageNavTarget(
        e.key === 'PageDown' ? 1 : -1,
        activeIndex,
        rows.length,
        measurePageNavGeometry(el, el.firstElementChild as HTMLElement | null, ROW_HEIGHT),
      );
      useOutlineStore.getState().setActiveId(rows[target]!.id);
      return;
    }
    // 指针获焦后没有活动行(拖动按下获焦):Enter / 空格 / ← / → 消费但不作用于任何行(同搜索结果树;VSCode list.select /
    // toggleExpand / expand / collapse 无焦点项时不做事)
    if (activeIndex < 0 && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      return;
    }
    const action = outlineKeyAction(rows, activeIndex, e.key);
    if (!action) return;
    e.preventDefault();
    if (action.kind === 'move') useOutlineStore.getState().setActiveId(rows[action.index]!.id);
    else if (action.kind === 'toggle') useOutlineStore.getState().setCollapsed(action.id, !action.expand);
    else open(rows[action.index]!, e.key === 'Enter');
  };

  // 树上按下指针:随后的获焦来自指针(获焦是 mousedown 的默认动作,同一任务内),本任务结束后复位
  const pointerDownRef = useRef(false);
  const onTreeMouseDown = (): void => {
    pointerDownRef.current = true;
    setTimeout(() => {
      pointerDownRef.current = false;
    }, 0);
  };

  const onFilterKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (isImeComposing(e.nativeEvent)) return;
    if (e.key === 'ArrowDown' && rows.length > 0) {
      e.preventDefault();
      if (activeIndex < 0) useOutlineStore.getState().setActiveId(rows[0]!.id);
      treeRef.current?.focus();
    } else if (e.key === 'Escape' && filter !== '') {
      e.preventDefault();
      useOutlineStore.getState().setFilter('');
    }
  };

  let empty: string | null = null;
  if (data.status === 'no-editor' || data.status === 'error') empty = t('panels.outline.no_editor');
  else if (data.status === 'ready' && data.outline.flat.length === 0)
    empty = t('panels.outline.no_symbols', { name: data.fileName });
  else if (data.status === 'ready' && rows.length === 0) empty = t('panels.outline.no_match');
  const noMatch = data.status === 'ready' && data.outline.flat.length > 0 && rows.length === 0;
  // a11y:过滤到无匹配时焦点在过滤框,经常驻播报区 assertive 播一次(VSCode 大纲的树内查找无结果:InputBox.showMessage →
  // aria.alert「No results found.」,同一消息不重播)。无编辑器 / 无符号是静态说明,VSCode outlinePane _showMessage 不播报。
  useAnnounceText(noMatch ? empty : null, {
    politeness: 'assertive',
    docRef: filterRef,
  });

  const hasSymbols = data.status === 'ready' && data.outline.flat.length > 0;
  return (
    <div id={id} className="flex min-h-0 flex-1 flex-col">
      {hasSymbols && (
        <div className="px-2 pb-1">
          <Input
            ref={filterRef}
            size="sm"
            value={filter}
            maxLength={MAX_SEARCH_QUERY_LEN}
            placeholder={t('panels.outline.filter')}
            aria-label={t('panels.outline.filter')}
            onChange={(e) => useOutlineStore.getState().setFilter(e.target.value)}
            onKeyDown={onFilterKeyDown}
            // 无匹配:错误描边 + aria-invalid(同资源管理器树内查找;VSCode 两者同一树查找控件,无结果时输入框带校验描边)
            aria-invalid={noMatch ? true : undefined}
          />
        </div>
      )}
      {empty !== null ? (
        // 空状态(VSCode 同款文案):只静态显示,与内容同次出现的 live region 多数读屏不播;无匹配的播报见上方 useAnnounceText。
        <div data-outline-empty="" className="px-3 py-2 text-xs text-fg-dim">
          {empty}
        </div>
      ) : (
        <div
          ref={treeRef}
          role="tree"
          aria-label={t('panels.outline.title')}
          data-selection-tree=""
          tabIndex={rows.length > 0 ? 0 : -1}
          // 解析中:⇧⌘E / ⌘0 / F6 回到上次获焦的大纲时落到这里(focus-parts lastViewTarget),由下方 onFocus 转成聚焦请求
          aria-busy={loading || undefined}
          aria-activedescendant={activeRendered ? rowDomId(activeIndex) : undefined}
          onKeyDown={onTreeKeyDown}
          onMouseDown={onTreeMouseDown}
          onFocus={(e) => {
            // 指针按下引起的获焦不设默认行:否则滚到第一行,click 落到别处(由点到的行设活动行;同搜索结果树)
            if (pointerDownRef.current) return;
            // 解析中被聚焦(回到上次获焦的大纲)→ 走「聚焦到大纲视图」的兑现机制:解析完聚焦树(VSCode outlinePane.focus() 等
            // _editorControlChangePromise 再 domFocus);解析失败 / 换文档 / 收起 / 隐藏侧栏时作废,不永远挂起;确定无内容 /
            // 解析失败回退文件树(见上方兑现 effect)
            if (loading) {
              useOutlineStore.getState().requestFocus();
              busyFocusRef.current = { request: useOutlineStore.getState().focusRequest, tree: e.currentTarget };
            }
            if (activeIndex < 0 && rows.length > 0) useOutlineStore.getState().setActiveId(rows[0]!.id);
          }}
          className="relative min-h-0 flex-1 overflow-auto outline-none focus-visible:outline-solid focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-focus-ring"
        >
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualItems.map((item) => {
              const row = rows[item.index]!;
              const selected = item.index === activeIndex;
              const isCurrent = item.index === currentRow;
              const sym = row.symbol;
              return (
                <div
                  key={row.id}
                  id={rowDomId(item.index)}
                  data-row-index={item.index}
                  data-current={isCurrent ? '' : undefined}
                  role="treeitem"
                  aria-level={row.level}
                  aria-expanded={row.hasChildren ? row.expanded : undefined}
                  aria-selected={selected}
                  aria-posinset={row.posInSet}
                  aria-setsize={row.setSize}
                  aria-label={sym.text || sym.name}
                  title={sym.name}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    height: ROW_HEIGHT,
                    transform: `translateY(${item.start}px)`,
                    paddingLeft: 4 + (row.level - 1) * INDENT_PX,
                  }}
                  className={`${treeRowClassName(selected)} min-w-0 !gap-1`}
                  onClick={(e) => (e.detail >= 2 ? open(row, true, 'section') : open(row, false))}
                >
                  <span
                    aria-hidden="true"
                    className={`shrink-0 text-fg-muted ${row.hasChildren ? '' : 'invisible'} ${row.expanded ? '' : '-rotate-90'}`}
                    onClick={(e) => {
                      // 展开 / 折叠只认箭头(VSCode expandOnlyOnTwistieClick);不触发定位
                      e.stopPropagation();
                      if (row.hasChildren) useOutlineStore.getState().setCollapsed(row.id, row.expanded);
                    }}
                  >
                    {CHEVRON_ICON}
                  </span>
                  <span className={`min-w-0 truncate ${isCurrent ? 'font-semibold text-fg' : ''}`}>
                    {highlightMatches(sym.name, row.matches)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
