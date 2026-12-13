// @vitest-environment jsdom
// BDD:dock 不产生浮动组(Shift + 单击 tab 只激活,不弹成浮动窗口)。见同目录 README。
import React from 'react';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { DockviewComponent } from 'dockview-react';

// 只取 DockShell 传给 dockview 的选项:dockview 本体换成占位,onReady 不触发(布局 / 终端逻辑与本主题无关)。
const captured: { props: Record<string, unknown> | null } = { props: null };
vi.mock('dockview-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('dockview-react')>()),
  DockviewReact: (props: Record<string, unknown>) => {
    captured.props = props;
    return React.createElement('div', { 'data-testid': 'dockview' });
  },
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    layout: { read: () => new Promise(() => {}), write: vi.fn() },
    system: { windowId: 1 },
  },
}));

import { DockShell } from '@/shell/dock/DockShell';

// jsdom 无 ResizeObserver,dockview 构造时需要;尺寸与本规范无关,给空实现。
class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** 用 DockShell 实际传给 dockview 的浮动组选项建一个真实 dockview,一组两个面板(b 活动)。 */
function createDockWithShellOptions() {
  render(React.createElement(DockShell));
  const disableFloatingGroups = captured.props?.disableFloatingGroups as boolean | undefined;
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dock = new DockviewComponent(container, {
    disableFloatingGroups,
    createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
  });
  dock.layout(1000, 600);
  dock.addPanel({ id: 'a', component: 'x', title: 'A' });
  dock.addPanel({ id: 'b', component: 'x', title: 'B' });
  return { dock, container };
}

const shiftPointerDown = (el: Element) =>
  el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, shiftKey: true }));

describe('dock 不产生浮动组', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
    captured.props = null;
  });

  it('DockShell 给 dockview 传 disableFloatingGroups', () => {
    render(React.createElement(DockShell));
    expect(captured.props?.disableFloatingGroups).toBe(true);
  });

  it('Shift + 按下非活动 tab:不弹成浮动组,面板留在原组并被激活', () => {
    const { dock, container } = createDockWithShellOptions();
    const tabA = [...container.querySelectorAll('.dv-tab')].find((t) => t.textContent?.includes('A'))!;
    shiftPointerDown(tabA);
    expect(container.querySelector('.dv-resize-container')).toBeNull();
    expect(dock.groups).toHaveLength(1);
    expect(dock.groups[0]!.api.location.type).toBe('grid');
    expect(dock.activePanel?.id).toBe('a');
  });

  it('Shift + 按下组标题栏空白处:整组不弹成浮动组', () => {
    const { dock, container } = createDockWithShellOptions();
    shiftPointerDown(container.querySelector('.dv-void-container')!);
    expect(container.querySelector('.dv-resize-container')).toBeNull();
    expect(dock.groups[0]!.api.location.type).toBe('grid');
  });
});
