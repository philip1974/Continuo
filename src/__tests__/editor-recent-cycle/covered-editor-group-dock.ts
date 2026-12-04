// 规范夹具(真实 dockview + 面板 MRU 跟踪):主窗 dock 里编辑器组面板 `editor` 与冲突比较差异 tab 叠在同一 dock 组,差异 tab 是
// 活动面板(编辑器组被挡住、不可见)。
// terminalInFront:之后又在同一 dock 组新建终端并获焦(终端是活动面板,差异 tab 在其后,编辑器组仍被挡住)。
// restored:重启恢复 —— 面板 MRU 跟踪始于布局恢复之后(只收入当时的活动面板),且窗口活动面板在另一 dock 组(搜索)。
// 激活编辑器组面板 → 它成为活动面板并可见。editor-recent-cycle 与 editor-navigation-history 规范共用。
import { onTestFinished } from 'vitest';
import type { DockviewApi } from 'dockview-react';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { trackGroupMru } from '@/shell/dock/group-mru';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

/** 装上被差异 tab 挡住的编辑器组 dock;返回编辑器组面板是否已露出。 */
export function coverEditorGroupWithDiffTab(
  diffOf: string,
  opts: { readonly terminalInFront?: boolean; readonly restored?: boolean } = {},
): { readonly editorShown: () => boolean } {
  const dock = createDock();
  const api = dock.api as DockviewApi;
  setDockApi(api);
  const track = (): void => {
    const mru = trackGroupMru(api);
    onTestFinished(() => {
      mru.dispose();
      dock.dispose();
    });
  };
  if (opts.restored !== true) track();
  const editor = api.addPanel({ id: 'editor', component: 'editor', title: 'editor' });
  const within = { referencePanel: 'editor', direction: 'within' } as const;
  api.addPanel({ id: `conflict-diff:${diffOf}`, component: 'conflict-diff', title: 'diff', position: within });
  if (opts.terminalInFront === true) api.addPanel({ id: 'terminal-1', component: 'terminal', title: 'terminal', position: within });
  if (opts.restored === true) {
    api.addPanel({ id: 'search', component: 'search', title: 'search', position: { referencePanel: 'editor', direction: 'left' } });
    track();
  }
  return { editorShown: () => editor.api.isVisible };
}
