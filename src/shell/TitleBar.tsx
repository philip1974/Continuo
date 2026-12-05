// macOS 顶部窗口标题栏:动态显示 workspace 名 · active file 名,
// 同时承担 -webkit-app-region:drag 让用户拖窗。Windows / Linux 用原生标题栏,不渲染(只同步 document.title)。
// 无 workspace / 无文件 → 兜底"Continuo"。
// 主窗活动的是终端等非编辑器面板 → 显示该面板名(不显示被挡住的文件);窗口标题(document.title)同步。
// 文件取主窗正显示的编辑器组的活动 tab(useMainWindowEditorGroupId),不取全局活动 tab:活动编辑器组可能在 popout 子窗
// (子窗自己的原生标题见 popout-window-titles)。

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { coApi } from '@/lib/co-api';
import { currentZoomFactor } from '@/lib/zoom-factor';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';
import { groupActiveTabIdOf, useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useT } from '@/i18n';
import { SR_ONLY_STYLE } from '@/lib/sr-only';
import { revealInvisibleChars } from '@/lib/untrusted-text';
import { findEditorFileTabById } from '@/panels/Editor/editor-tab-lookup';
import { conflictDiffDirtyOf, conflictDiffFilePathOf } from '@/panels/Editor/conflict-diff-constants';
import { basenameForChrome } from '@/lib/path-label';
import { editorPathTooltip, editorTabTitle } from '@/panels/Editor/untitled';
import { useActiveNonEditorPanel, useMainWindowEditorGroupId } from '@/shell/dock/main-window-active-panel';
import { formatWindowTitle, representedFilenameOf } from '@/shell/window-title';

// 界面缩放(⌘- / ⌘+)由 Chromium 页面缩放实现,变化时视口的 CSS 尺寸随之变化并派发 resize;缩放系数经 preload 的 webFrame 取。
function subscribeResize(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}
const noSubscribe = (): (() => void) => () => {};
const unitZoom = (): number => 1;

/**
 * macOS hiddenInset 的红绿灯是原生控件、不随网页缩放:标题栏随缩小变矮时红绿灯伸出标题栏。标题栏里没有可缩放的自定义项,
 * 照 VSCode titlebarPart 的 counter-zoom(`zoom: calc(1 / var(--zoom-factor))`)按 1 / 缩放系数反向缩放 —— 高度与文字
 * 在任何缩放下都与 100% 时相同。其它平台是原生标题栏,不干预。返回 CSS zoom(无需时 undefined)。
 */
function useTitleBarCounterZoom(): number | undefined {
  const mac = detectPlatform() === 'mac';
  const factor = useSyncExternalStore(mac ? subscribeResize : noSubscribe, mac ? currentZoomFactor : unitZoom);
  return factor === 1 ? undefined : 1 / factor;
}

/**
 * 本窗口是否全屏(只在 macOS 订阅:全屏时红绿灯隐藏)。初值经 main 查询,之后跟随 main 推送;推送先到则不被迟到的初值覆盖。
 * 取不到(无 preload / 旧 preload)按非全屏。
 */
function useMacFullScreen(mac: boolean): boolean {
  const [fullScreen, setFullScreen] = useState(false);
  useEffect(() => {
    if (!mac) return;
    let alive = true;
    let pushed = false;
    let unsubscribe = (): void => {};
    try {
      unsubscribe = coApi.window.onFullScreenChange((v) => {
        pushed = true;
        setFullScreen(v);
      });
      coApi.window.isFullScreen().then(
        (r) => {
          if (alive && !pushed && r.ok) setFullScreen(r.data);
        },
        () => {},
      );
    } catch {
      // 无 preload(测试 / 非 Electron):按非全屏
    }
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [mac]);
  return fullScreen;
}

/**
 * 标题两侧留白。macOS 非全屏:左侧是原生红绿灯,两侧各留 80px —— 对称保持标题居中,长标题截断时也不压红绿灯(VSCode mac 给
 * window-controls-container 留 70px,对应 titleBarStyle hidden;这里是 hiddenInset,红绿灯更靠里,多留 10px)。全屏(红绿灯
 * 隐藏,VSCode .fullscreen 同样隐藏该容器)与其它平台(原生标题栏)保持 48px。
 */
const TITLE_PAD_MAC_TRAFFIC_LIGHTS = 'px-20';
const TITLE_PAD_DEFAULT = 'px-12';

/**
 * 顶部对齐的选择器(Modal placement="top")从标题栏底边开始(VSCode layout.ts quickPickTop:无命令中心时 = 标题栏高度):把标题栏
 * 底边写进本文档的 --wm-modal-top-offset,随标题栏尺寸(缩放 / counter-zoom)更新;卸载时移除(无应用内标题栏 → 缺省 0)。
 * counterZoom 作依赖:改缩放级别时 resize 先于标题栏 zoom 更新(读到旧反向缩放下的底边),而标题栏自身坐标尺寸不变、
 * ResizeObserver 不再触发 —— zoom 提交后须重新测量。
 */
function useModalTopOffset(ref: RefObject<HTMLElement | null>, rendered: boolean, counterZoom: number | undefined): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!rendered || el === null) return;
    const root = el.ownerDocument.documentElement;
    const update = (): void => {
      root.style.setProperty('--wm-modal-top-offset', `${String(Math.max(0, el.getBoundingClientRect().bottom))}px`);
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(el);
    const view = el.ownerDocument.defaultView;
    view?.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      view?.removeEventListener('resize', update);
      root.style.removeProperty('--wm-modal-top-offset');
    };
  }, [ref, rendered, counterZoom]);
}

function showTitlePathMenu(): void {
  void Promise.resolve()
    .then(() => coApi.window.showTitlePathMenu())
    .catch(() => undefined);
}

export function TitleBar() {
  const t = useT();
  const root = useWorkspaceStore((s) => s.root);
  // 标题只依赖 active tab 的有无 / filePath / dirty(打磨 R22/R44 + 性能 P13)。
  // 旧实现每次 store 更新都 `tabs.find(...)+JSON.stringify`(O(tab 数)+小分配),虽阻止
  // 重渲但每按键计算照跑。现复用 P12 的 chromeVersion:订阅 activeTabId + chromeVersion
  // (均 O(1) 比较),仅 active 切换或 chrome 真变化(filePath/dirty/增删)时才从
  // getState() 读 active tab。持续输入已脏 tab(dirty 不变)→ 两 selector 都不变 → O(1) 跳过。
  const mainGroupId = useMainWindowEditorGroupId();
  const activeTabId = useEditorStore((s) => (mainGroupId === null ? null : groupActiveTabIdOf(s, mainGroupId)));
  const chromeVersion = useEditorStore((s) => s.chromeVersion);
  const { activeFilePath, activeDirty } = useMemo(() => {
    const found =
      findEditorFileTabById(useEditorStore.getState().tabs, activeTabId);
    return {
      activeFilePath: found?.filePath ?? null,
      activeDirty: found?.dirty ?? false,
    };
    // chromeVersion 作失效键:active tab 的 filePath/dirty 变化即 bump。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId, chromeVersion]);

  const otherPanel = useActiveNonEditorPanel();
  const otherPanelId = otherPanel?.id ?? null;
  // 活动的是保存冲突差异 tab → 未保存标记与文件路径(悬停提示、代理图标、⌘ 点击路径菜单)取它比较的文档(VSCode DiffEditorInput.isDirty
  // 与窗口标题都取修改侧);其它非编辑器面板无
  const { otherDirty, otherFilePath } = useMemo(() => {
    const tabs = useEditorStore.getState().tabs;
    return otherPanelId === null
      ? { otherDirty: false, otherFilePath: null }
      : { otherDirty: conflictDiffDirtyOf(tabs, otherPanelId), otherFilePath: conflictDiffFilePathOf(tabs, otherPanelId) };
    // chromeVersion 作失效键(文档 dirty 翻转 / 改名即 bump)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otherPanelId, chromeVersion]);
  const filePath = otherPanel ? otherFilePath : activeFilePath;
  const dirty = otherPanel ? otherDirty : activeDirty;
  const fileName = otherPanel ? otherPanel.title || null : filePath !== null ? editorTabTitle(filePath) : null;
  const wsLabel = root ? basenameForChrome(root) : null;
  // 拼接:[file ●] · [workspace] || Continuo。dirty ● 仅视觉(aria-hidden),
  // 未保存语义改由视觉隐藏的本地化文本承载(a11y A40,同 A35/A37 dirty 族)。
  const sep = fileName && wsLabel ? '  ·  ' : '';
  const fallback = !fileName && !wsLabel ? 'Continuo' : '';
  // 窗口标题(Dock / 窗口菜单 / 任务切换器里显示)与标题栏一致
  const windowTitle = formatWindowTitle(fileName, dirty, wsLabel);
  useEffect(() => {
    document.title = windowTitle;
  }, [windowTitle]);
  const counterZoom = useTitleBarCounterZoom();
  const mac = detectPlatform() === 'mac';
  const fullScreen = useMacFullScreen(mac);
  const titlePad = mac && !fullScreen ? TITLE_PAD_MAC_TRAFFIC_LIGHTS : TITLE_PAD_DEFAULT;
  // macOS 标题栏代理图标 = 标题里显示的磁盘文件(VSCode setRepresentedFilename;差异 tab = 它比较的文件;终端等非编辑器面板活动 /
  // 无标题文件 → 清除)。
  const represented = representedFilenameOf(filePath);
  const headerRef = useRef<HTMLElement>(null);
  useModalTopOffset(headerRef, mac, counterZoom);
  useEffect(() => {
    if (!mac) return;
    // 推送失败只影响代理图标,不打扰用户(测试替身可能没有该方法:同样吞掉)
    void Promise.resolve()
      .then(() => coApi.window.setRepresentedFilename(represented))
      .catch(() => undefined);
  }, [mac, represented]);
  // Windows / Linux 是原生标题栏(titleBarStyle: 'default',显示 document.title)+ 原生菜单栏:不再画应用内标题栏,否则窗口顶部
  // 两条标题(VSCode window.titleBarStyle = native 时同样只有原生标题栏)。窗口标题照常同步(上面的 effect)。
  // BDD: src/__tests__/win-linux-parity/
  if (!mac) return null;

  return (
    <header
      ref={headerRef}
      // 通知 toast 的可用高度量到标题栏底边为止(ToastViewport layoutToastViewport)
      data-titlebar=""
      style={counterZoom === undefined ? undefined : { zoom: counterZoom }}
      className="flex h-9 shrink-0 items-center justify-center border-b border-line bg-panel/40 text-xs text-fg-muted select-none [-webkit-app-region:drag]">
      {/* ⌘ 点击 / 右键标题 → 代理文件的逐级路径菜单(原生菜单,点一级在 Finder 中显示;VSCode browserTitlebarPart:mac 上
          标题的 contextmenu 与捕获阶段 ⌘+mousedown 弹 TitleBarTitleContext)。没有代理文件时 main 不弹。 */}
      <span
        className={`truncate ${titlePad}`}
        title={filePath !== null ? editorPathTooltip(filePath) : (root ?? undefined)}
        data-title-text=""
        onMouseDownCapture={(e) => {
          if (!e.metaKey || e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          showTitlePathMenu();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          showTitlePathMenu();
        }}>
        {/* 文件名 / 文件夹名开头 / 结尾 / 连续空格照原样显示(VSCode iconlabel white-space: pre);分隔符不受影响 */}
        {fileName !== null && <span className="whitespace-pre">{fileName}</span>}
        {dirty && (
          <>
            <span aria-hidden="true"> ●</span>
            <span style={SR_ONLY_STYLE}> {t('statusbar.unsaved_changes')}</span>
          </>
        )}
        {sep}
        {wsLabel !== null && <span className="whitespace-pre">{revealInvisibleChars(wsLabel)}</span>}
        {fallback}
      </span>
    </header>
  );
}
