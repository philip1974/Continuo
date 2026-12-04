// 规范夹具:主窗 dock 里编辑器组面板 `editor` 与冲突比较差异 tab 叠在同一 dock 组,差异 tab 是活动面板(编辑器组被挡住、不可见)。
// terminalInFront:之后又在同一 dock 组新建终端并获焦(终端是活动面板,差异 tab 在其后,编辑器组仍被挡住)。
// 激活编辑器组面板(activateDockPanel → setActive)→ 它成为活动面板并可见。editor-recent-cycle 与 editor-navigation-history 规范共用。
// 面板 MRU:dock api.panels 按最近激活在前排列(未跟踪面板 MRU 时 mostRecentPanel 按它排序)。
import { vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';
import { setDockApi } from '@/shell/dock/dock-api-ref';

interface FakePanel {
  id: string;
  view: { contentComponent: string };
  api: { id: string; isActive: boolean; isVisible: boolean; setActive: () => void; location: { type: 'grid' } };
  group: { id: string; api: { location: { type: 'grid' } }; panels: FakePanel[]; activePanel: FakePanel | undefined };
}

/** 装上被差异 tab 挡住的编辑器组 dock;返回编辑器组面板是否已露出。 */
export function coverEditorGroupWithDiffTab(
  diffOf: string,
  opts: { readonly terminalInFront?: boolean } = {},
): { readonly editorShown: () => boolean } {
  const group: FakePanel['group'] = { id: 'g', api: { location: { type: 'grid' } }, panels: [], activePanel: undefined };
  const mru: FakePanel[] = [];
  const mk = (id: string, component: string): FakePanel => ({
    id,
    view: { contentComponent: component },
    api: { id, isActive: false, isVisible: false, setActive: vi.fn(), location: { type: 'grid' } },
    group,
  });
  const activate = (panel: FakePanel): void => {
    for (const p of group.panels) p.api.isActive = p.api.isVisible = p === panel;
    group.activePanel = panel;
    if (mru.includes(panel)) mru.splice(mru.indexOf(panel), 1);
    mru.unshift(panel);
  };
  const add = (id: string, component: string): FakePanel => {
    const panel = mk(id, component);
    panel.api.setActive = vi.fn(() => activate(panel));
    group.panels.push(panel);
    activate(panel);
    return panel;
  };
  const editor = add('editor', 'editor');
  add(`conflict-diff:${diffOf}`, 'conflict-diff');
  if (opts.terminalInFront === true) add('terminal-1', 'terminal');
  setDockApi({
    get activePanel() {
      return group.activePanel;
    },
    get panels() {
      return mru;
    },
    get groups() {
      return [group];
    },
    getPanel: (id: string) => group.panels.find((p) => p.id === id),
    getGroup: (id: string) => (id === group.id ? group : undefined),
  } as unknown as DockviewApi);
  return { editorShown: () => editor.api.isVisible };
}
