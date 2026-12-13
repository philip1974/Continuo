// 欢迎页 tab 的打开入口与启动时是否自动打开(VSCode welcomeGettingStarted/browser/startupPage.ts StartupPageRunnerContribution +
// 设置 workbench.startupEditor;命令 workbench.action.openWalkthrough「帮助: 欢迎」见 gettingStarted.contribution.ts)。
//
// 启动时(会话恢复 —— 布局与编辑器 tab —— 都完成后)按设置决定:
//   - workbench.startupEditor = 'welcomePage'(默认)且没有恢复出编辑器 → 打开欢迎页;'none' → 不打开。
//     「编辑器」= 编辑器 tab(各编辑器组)与布局恢复出的编辑器区面板(isEditorAreaPanelType:内置面板注册时声明 editorArea 的
//     设置页 / 保存冲突对比 / 欢迎页,及第三方插件面板);搜索、运行和调试、输出、终端是视图(VSCode 侧栏 / 面板区),不算。
//     同 VSCode `!editorService.activeEditor`。
//   - 窗口重新加载(⌘R)不做启动判断(VSCode StartupKind.ReloadedWindow),但重载前开着的欢迎页照样恢复(VSCode 重载恢复编辑器):
//     页面真正卸载时(pagehide)把欢迎页状态记进本窗口 sessionStorage,重载后读到(读后即删)即是重新加载,欢迎页原先开着就重新打开。
//     没有这条记录 —— 新窗口 / 重启(sessionStorage 为空)、渲染进程崩溃后「重新打开」(sessionStorage 还在但崩溃不经
//     pagehide)、被导航守卫拦下的导航(只跑了 beforeunload)—— 照常判断(VSCode lifecycleService doResolveStartupKind 只认关闭时写下的 RELOAD 原因,没有按 NewWindow)。
//   - E2E 默认跳过(VSCode 冒烟测试的 --skip-welcome / environmentService.skipWelcome),欢迎页专项 e2e 另行打开。
// 欢迎页不进持久化布局(strip-terminal-layout 的 NON_PERSISTED_PANEL_TYPES):重启后有无欢迎页只由上面的判断决定,
// 关掉后不会被恢复成空白面板,降级到不认识该面板类型的旧版本(0.2.15)也不会恢复失败。
// BDD: src/__tests__/welcome-page/

import type { DockviewApi } from 'dockview-react';
import { getDockApi, openOrFocusPanel, openOrFocusPanelNow, runWhenDockLayoutReady, subscribeDockApi } from '@/shell/dock/dock-api-ref';
import { mainWindowAddPosition } from '@/shell/dock/group-mru';
import { coApp } from '@/plugins/co-app';
import { isThirdPartyContribution } from '@/plugins/scoped-app';
import { getStoredSettingValue } from '@/plugins/settings/values-store';
import { WORKBENCH_STARTUP_EDITOR } from '@/plugins/settings/core-setting-specs';
import { useEditorStore } from '@/stores/editor.store';
import { tWithFallback } from '@/i18n/translate';
import { WELCOME_PANEL_ID, WELCOME_PANEL_TYPE } from './welcome-constants';

export { WELCOME_PANEL_ID, WELCOME_PANEL_TYPE };
/** 「帮助: 欢迎」(VSCode 同 id)。 */
export const OPEN_WELCOME_COMMAND_ID = 'workbench.action.openWalkthrough';
export type StartupEditor = 'none' | 'welcomePage';

const WELCOME_TITLE = 'Welcome';
const WELCOME_TITLE_KEY = 'panels.welcome.title';
/**
 * 卸载时(pagehide)欢迎页状态(本窗口 sessionStorage):'active' = 所在组的活动 tab,'open' = 开着但在后台,'closed' = 已关。
 * 启动时有这条记录 = 本次是重新加载(VSCode 关闭时写下的 lastShutdownReason)。
 */
const WELCOME_AT_UNLOAD_KEY = 'continuo.welcome.atUnload';
type WelcomeAtUnload = 'active' | 'open' | 'closed';
/** 编辑器组面板:组本身不算编辑器,其中的 tab 由 editorTabCount 计。 */
const EDITOR_GROUP_PANEL_TYPE = 'editor';

/** 当前设置值(未存 / 非法 → 默认 welcomePage)。 */
export function startupEditorSetting(): StartupEditor {
  return getStoredSettingValue(WORKBENCH_STARTUP_EDITOR.id) === 'none' ? 'none' : 'welcomePage';
}

/** 打开 / 聚焦欢迎页(「帮助: 欢迎」;单例,已开着则激活)。 */
export function openWelcomePage(): void {
  openOrFocusPanel(WELCOME_PANEL_ID, WELCOME_PANEL_TYPE, tWithFallback(WELCOME_TITLE_KEY, WELCOME_TITLE), WELCOME_TITLE_KEY);
}

export interface StartupEditorInput {
  readonly startupEditor: StartupEditor;
  /** E2E 跳过(--skip-welcome)。 */
  readonly skip: boolean;
  /** 窗口是重新加载出来的。 */
  readonly reloaded: boolean;
  /** 恢复出的编辑器 tab 数(所有编辑器组)。 */
  readonly editorTabCount: number;
  /** dock 里各面板的组件类型(布局恢复后)。 */
  readonly panelComponents: readonly string[];
}

/**
 * 该类型的 dock 面板算不算「编辑器」(VSCode 编辑器区的东西,而非视图)。按注册信息白名单:内置面板声明 `editorArea`
 * (设置页、保存冲突对比、欢迎页);第三方插件面板与尚未注册的类型(插件晚到 / 已卸载插件的占位 —— 内置面板都在 dock 挂载前
 * 同步注册)算;其余内置面板(搜索、运行和调试、输出、终端)是视图,不算;编辑器组面板本身不算。
 */
export function isEditorAreaPanelType(type: string): boolean {
  if (type === EDITOR_GROUP_PANEL_TYPE) return false;
  const spec = coApp.panels.get(type);
  return spec === undefined || spec.editorArea === true || isThirdPartyContribution(spec);
}

/** 启动时是否打开欢迎页。 */
export function shouldOpenWelcomeOnStartup(input: StartupEditorInput): boolean {
  if (input.skip || input.reloaded || input.startupEditor !== 'welcomePage') return false;
  if (input.editorTabCount > 0) return false;
  return !input.panelComponents.some(isEditorAreaPanelType);
}

function e2eSkipWelcome(): boolean {
  return (window as { __continuoE2ESkipWelcome?: boolean }).__continuoE2ESkipWelcome === true;
}

/**
 * 页面真正卸载时(含重新加载)记下欢迎页状态;每个渲染进程只挂一次。用 pagehide 而非 beforeunload:跨文档导航被
 * will-frame-navigate 守卫拦下时 beforeunload 已跑、页面却没卸载,记录残留会让之后的崩溃「重新打开」被当成重新加载
 * (VSCode 只在 onBeforeUnload 未被否决、真正关闭时写 lastShutdownReason)。
 */
let unloadHooked = false;
function rememberWelcomeAtUnload(): void {
  if (unloadHooked) return;
  unloadHooked = true;
  window.addEventListener('pagehide', () => {
    try {
      const panel = getDockApi()?.getPanel(WELCOME_PANEL_ID);
      const state: WelcomeAtUnload = panel ? (panel.group.activePanel === panel ? 'active' : 'open') : 'closed';
      window.sessionStorage.setItem(WELCOME_AT_UNLOAD_KEY, state);
    } catch {
      // sessionStorage 不可用:重载后按新启动判断,无害
    }
  });
}

/**
 * 读出并删掉卸载前记录:只对紧接着的这次加载有效。null = 不是重新加载(新窗口 / 重启 / 崩溃后重新打开,
 * 崩溃不经 pagehide)。
 */
function consumeWelcomeAtUnload(): WelcomeAtUnload | null {
  try {
    const value = window.sessionStorage.getItem(WELCOME_AT_UNLOAD_KEY);
    window.sessionStorage.removeItem(WELCOME_AT_UNLOAD_KEY);
    return value === 'active' || value === 'open' || value === 'closed' ? value : null;
  } catch {
    return null;
  }
}

function addWelcome(api: DockviewApi, active: boolean): void {
  if (api.getPanel(WELCOME_PANEL_ID)) return;
  // VSCode shouldPreserveFocus:焦点在别处(用户已开始操作)→ 不抢;否则欢迎页接过焦点。
  const doc = document;
  const focusIdle = doc.activeElement === null || doc.activeElement === doc.body;
  if (active && focusIdle) {
    openOrFocusPanelNow(api, WELCOME_PANEL_ID, WELCOME_PANEL_TYPE, tWithFallback(WELCOME_TITLE_KEY, WELCOME_TITLE), WELCOME_TITLE_KEY);
    return;
  }
  const position = mainWindowAddPosition(api);
  api.addPanel({
    id: WELCOME_PANEL_ID,
    component: WELCOME_PANEL_TYPE,
    title: tWithFallback(WELCOME_TITLE_KEY, WELCOME_TITLE),
    params: { titleKey: WELCOME_TITLE_KEY },
    ...(position ? { position } : {}),
    // 重载前在后台 → 照样在后台,不抢恢复出的活动 tab
    ...(active ? {} : { inactive: true }),
  });
}

function openOnStartup(api: DockviewApi): void {
  const atUnload = consumeWelcomeAtUnload();
  const input: StartupEditorInput = {
    startupEditor: startupEditorSetting(),
    skip: e2eSkipWelcome(),
    reloaded: atUnload !== null,
    editorTabCount: useEditorStore.getState().tabs.length,
    panelComponents: api.panels.map((p) => p.view.contentComponent),
  };
  if (input.reloaded) {
    // 重新加载:恢复重载前开着的欢迎页(VSCode 重载恢复编辑器),不看设置 / E2E 跳过
    if (atUnload !== 'closed') addWelcome(api, atUnload === 'active');
    return;
  }
  if (shouldOpenWelcomeOnStartup(input)) addWelcome(api, true);
}

/**
 * 会话恢复(编辑器 tab 读盘)完成后调用一次:dock 尚未就绪 → 等它出现;布局待恢复 → 排队到恢复完成后按届时状态判断。
 */
export function runStartupEditor(): void {
  rememberWelcomeAtUnload();
  if (getDockApi()) {
    runWhenDockLayoutReady(openOnStartup);
    return;
  }
  const unsub = subscribeDockApi((api) => {
    if (!api) return;
    unsub();
    runWhenDockLayoutReady(openOnStartup);
  });
}
