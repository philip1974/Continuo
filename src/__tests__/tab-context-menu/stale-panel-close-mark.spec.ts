// @vitest-environment jsdom
// BDD: tab-context-menu / 批量关闭时已被移走的面板跳过:不留「关闭中」标记、不关同 id 的新面板(边界审计第 204 轮)
// 不留下「关闭中」标记 —— 否则之后同 id 的面板一出现就停在退场态,且关不掉(边界审计第 204 轮)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';
import { closePanelsInOrder, isPanelClosing, wrapPanelClose } from '@/shell/dock/wrap-panel-close';
import { useClosingStore } from '@/stores/closing.store';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

let dock: DockviewComponent;
const add = (id: string) => {
  const panel = dock.addPanel({ id, component: 'x' });
  wrapPanelClose(panel);
  return panel;
};
const ids = () => dock.panels.map((p) => p.id);

beforeEach(() => {
  vi.useFakeTimers();
  dock = createDock();
  // 同 DockShell:面板真被移除后摘掉关闭中标记
  dock.onDidRemovePanel((panel) => useClosingStore.getState().unmark(panel.id));
});
afterEach(() => {
  dock.dispose();
  useClosingStore.setState({ ids: new Set() });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('批量关闭的面板快照里有已被移除的面板', () => {
  it('不留下关闭中标记;之后同 id 的面板可正常关闭', async () => {
    add('t1');
    add('t2');
    const t3 = add('t3');
    const snapshot = [...t3.group.panels];
    dock.removePanel(t3);
    await closePanelsInOrder(snapshot.filter((p) => p.id !== 't2'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(ids()).toEqual(['t2']);
    expect(isPanelClosing('t3')).toBe(false);

    const again = add('t3');
    again.api.close();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ids()).toEqual(['t2']);
  });

  it('同 id 的面板已重新加入 → 不关掉新面板', async () => {
    add('t1');
    const t3 = add('t3');
    dock.removePanel(t3);
    const again = add('t3');
    await closePanelsInOrder([t3]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(dock.panels).toContain(again);
  });
});
