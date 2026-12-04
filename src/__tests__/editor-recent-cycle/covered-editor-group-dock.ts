// 规范夹具:主窗 dock 里编辑器组面板 `editor` 与冲突比较差异 tab 叠在同一 dock 组,差异 tab 是活动面板(编辑器组被挡住、不可见)。
// 激活编辑器组面板(activateDockPanel → setActive)→ 它成为活动面板并可见。editor-recent-cycle 与 editor-navigation-history 规范共用。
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
export function coverEditorGroupWithDiffTab(diffOf: string): { readonly editorShown: () => boolean } {
  const group: FakePanel['group'] = { id: 'g', api: { location: { type: 'grid' } }, panels: [], activePanel: undefined };
  const mk = (id: string, component: string): FakePanel => ({
    id,
    view: { contentComponent: component },
    api: { id, isActive: false, isVisible: false, setActive: vi.fn(), location: { type: 'grid' } },
    group,
  });
  const editor = mk('editor', 'editor');
  const diff = mk(`conflict-diff:${diffOf}`, 'conflict-diff');
  const activate = (panel: FakePanel): void => {
    for (const p of group.panels) p.api.isActive = p.api.isVisible = p === panel;
    group.activePanel = panel;
  };
  editor.api.setActive = vi.fn(() => activate(editor));
  diff.api.setActive = vi.fn(() => activate(diff));
  group.panels.push(editor, diff);
  activate(diff);
  setDockApi({
    get activePanel() {
      return group.activePanel;
    },
    get panels() {
      return group.panels;
    },
    get groups() {
      return [group];
    },
    getPanel: (id: string) => group.panels.find((p) => p.id === id),
    getGroup: (id: string) => (id === group.id ? group : undefined),
  } as unknown as DockviewApi);
  return { editorShown: () => editor.api.isVisible };
}
