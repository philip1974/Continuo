// @vitest-environment jsdom
// BDD: chrome-active-panel / 运行时切换界面语言后,popout 子窗原生标题里的无标题文件名随新语言更新(同主窗 document.title)。
// 场景:子窗组的活动 tab 是无标题文件(显示名「Untitled-1」来自 editor.untitled_name 翻译),主窗同时打开着普通文件;切到中文。
// 期望:主窗与子窗标题都按新语言重算 —— 子窗标题变为「无标题-1 · w」,而不是停在切换前的「Untitled-1 · w」直到下一次编辑器变化。
// VSCode 依据:窗口标题按窗口分别计算、由同一套 label 规则生成,主窗与辅助窗口对同一类编辑器显示一致的标题(window.title 不串旧值)。(边界审计第 273 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { DockviewComponent, type DockviewApi, type IDockviewPanel } from 'dockview-react';
import { setDockApi } from '../../shell/dock/dock-api-ref';
import { trackPopoutDocuments } from '../../shell/dock/popout-documents';
import { trackPopoutWindowTitles } from '../../shell/dock/popout-window-titles';
import { trackEditorGroups } from '../../shell/dock/editor-groups-dock-sync';
import { TitleBar } from '../../shell/TitleBar';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { setLocale } from '../../i18n';
import { notifyLocaleChange } from '../../i18n/react';
import { untitledPath } from '../../../electron/shared/untitled';

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const A = '/w/main-file.ts';
const U = untitledPath(1);
const disposers: { dispose(): void }[] = [];

function childWindow(): Window {
  const frame = document.createElement('iframe');
  document.body.appendChild(frame);
  return frame.contentWindow!;
}

function popOut(group: IDockviewPanel['group'], win: Window): void {
  (group as unknown as { model: { location: unknown } }).model.location = { type: 'popout', getWindow: () => win };
}

/** 主窗 editor(A)、popout 子窗 editor:2(无标题文件 U)。 */
function untitledInPopout() {
  useEditorStore.setState({
    tabs: [createTab(A, 'a\n'), createTab(U, '')],
    groups: [
      { id: 'editor', tabIds: [A], activeTabId: A },
      { id: 'editor:2', tabIds: [U], activeTabId: U },
    ],
    activeGroupId: 'editor',
    activeTabId: A,
  });
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const api: DockviewApi = new DockviewComponent(container, {
    createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
  }).api;
  const main = api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
  const child = api.addPanel({ id: 'editor:2', component: 'editor', title: 'Editor', position: { direction: 'right' } });
  const win = childWindow();
  disposers.push(trackPopoutDocuments(api), trackEditorGroups(api));
  act(() => {
    popOut(child.group, win);
    main.api.setActive();
    setDockApi(api);
  });
  return { api, win };
}

function switchLocale(locale: 'en' | 'zh'): void {
  setLocale(locale);
  notifyLocaleChange();
}

beforeEach(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  useWorkspaceStore.setState({ root: '/w' });
  switchLocale('en');
});
afterEach(() => {
  Object.defineProperty(navigator, 'platform', { value: '', configurable: true });
  cleanup();
  for (const d of disposers.splice(0)) d.dispose();
  act(() => setDockApi(null));
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  document.title = '';
  act(() => switchLocale('en'));
});

describe('切换界面语言后 popout 子窗标题随之更新', () => {
  it('子窗活动的是无标题文件 → 切到中文后子窗标题为「无标题-1 · w」', () => {
    const { api, win } = untitledInPopout();
    disposers.push(trackPopoutWindowTitles(api));
    render(<TitleBar />);
    expect(win.document.title).toBe('Untitled-1 · w');

    act(() => switchLocale('zh'));

    expect(win.document.title).toBe('无标题-1 · w');
  });
});
