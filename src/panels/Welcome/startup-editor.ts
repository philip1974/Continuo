// 欢迎页 tab 的打开入口与启动时是否自动打开(VSCode welcomeGettingStarted/browser/startupPage.ts StartupPageRunnerContribution +
// 设置 workbench.startupEditor;命令 workbench.action.openWalkthrough「帮助: 欢迎」见 gettingStarted.contribution.ts)。
//
// 启动时(会话恢复 —— 布局与编辑器 tab —— 都完成后)按设置决定:
//   - workbench.startupEditor = 'welcomePage'(默认)且没有恢复出编辑器 → 打开欢迎页;'none' → 不打开。
//     「编辑器」= 编辑器 tab(各编辑器组)与布局恢复出的其它面板(设置页、插件面板等,VSCode 的设置也是编辑器);
//     终端不算(VSCode 的终端在面板区,不是编辑器)。同 VSCode `!editorService.activeEditor`。
//   - 窗口重新加载(⌘R)不打开(VSCode StartupKind.ReloadedWindow);新窗口同样判断(VSCode 每个窗口各自运行)。
//   - E2E 默认跳过(VSCode 冒烟测试的 --skip-welcome / environmentService.skipWelcome),欢迎页专项 e2e 另行打开。
// 欢迎页不进持久化布局(strip-terminal-layout 的 NON_PERSISTED_PANEL_TYPES):重启后有无欢迎页只由上面的判断决定,
// 关掉后不会被恢复成空白面板,降级到不认识该面板类型的旧版本(0.2.15)也不会恢复失败。
// BDD: src/__tests__/welcome-page/

import type { DockviewApi } from 'dockview-react';
import { getDockApi, openOrFocusPanel, openOrFocusPanelNow, runWhenDockLayoutReady, subscribeDockApi } from '@/shell/dock/dock-api-ref';
import { mainWindowAddPosition } from '@/shell/dock/group-mru';
import { TERMINAL_PANEL_TYPE } from '@/panels/Terminal/constants';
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
/** 本窗口(渲染进程会话)是否已做过启动判断:sessionStorage 随重新加载保留、新窗口为空。 */
const STARTUP_RAN_KEY = 'continuo.startupEditor.ran';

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

/** 启动时是否打开欢迎页(纯函数)。 */
export function shouldOpenWelcomeOnStartup(input: StartupEditorInput): boolean {
  if (input.skip || input.reloaded || input.startupEditor !== 'welcomePage') return false;
  if (input.editorTabCount > 0) return false;
  // 编辑器组面板(空的)与终端不算「恢复出的编辑器」;其它面板(设置、插件面板、已开着的欢迎页)算。
  return input.panelComponents.every((c) => c === 'editor' || c === TERMINAL_PANEL_TYPE);
}

function readReloadedAndMark(): boolean {
  try {
    const reloaded = window.sessionStorage.getItem(STARTUP_RAN_KEY) === '1';
    window.sessionStorage.setItem(STARTUP_RAN_KEY, '1');
    return reloaded;
  } catch {
    return false;
  }
}

function e2eSkipWelcome(): boolean {
  return (window as { __continuoE2ESkipWelcome?: boolean }).__continuoE2ESkipWelcome === true;
}

function openOnStartup(api: DockviewApi): void {
  const input: StartupEditorInput = {
    startupEditor: startupEditorSetting(),
    skip: e2eSkipWelcome(),
    reloaded: readReloadedAndMark(),
    editorTabCount: useEditorStore.getState().tabs.length,
    panelComponents: api.panels.map((p) => p.view.contentComponent),
  };
  if (!shouldOpenWelcomeOnStartup(input)) return;
  // VSCode shouldPreserveFocus:焦点在别处(用户已开始操作)→ 不抢;否则欢迎页接过焦点。
  const doc = document;
  const focusIdle = doc.activeElement === null || doc.activeElement === doc.body;
  if (focusIdle) {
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
  });
}

/**
 * 会话恢复(编辑器 tab 读盘)完成后调用一次:dock 尚未就绪 → 等它出现;布局待恢复 → 排队到恢复完成后按届时状态判断。
 */
export function runStartupEditor(): void {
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
