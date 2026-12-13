// @vitest-environment jsdom
// BDD:终端面板把 dockview 显隐 / location 变化告知 WebGL 渲染器(切 tab 不卸载组件,只能靠事件),创建时询问的可见性取 api.isVisible;
// location 变化先让 xterm 改用新窗口(reattachWindow)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';

const hoisted = vi.hoisted(() => ({
  setRendererVisible: vi.fn(),
  reattachWindow: vi.fn(),
  calls: [] as string[],
  options: null as null | { isVisible?: () => boolean },
  isReady: true,
}));

vi.mock('../../panels/Terminal/useTerminal', () => ({
  useTerminal: (_id: string, options: { isVisible?: () => boolean }) => {
    hoisted.options = options;
    return {
      containerRef: { current: null },
      isReady: hoisted.isReady,
      fit: vi.fn(),
      requestFit: vi.fn(),
      focus: vi.fn(),
      setRendererVisible: hoisted.setRendererVisible,
      reattachWindow: hoisted.reattachWindow,
      searchApi: { open: vi.fn(), close: vi.fn(), isOpen: false },
      contextMenuActions: {
        hasSelection: () => false,
        copy: vi.fn(),
        paste: vi.fn(),
        selectAll: vi.fn(),
        clear: vi.fn(),
        focus: vi.fn(),
      },
    };
  },
}));
vi.mock('../../panels/Terminal/useTerminalDragDrop', () => ({
  useTerminalDragDrop: () => ({ ref: { current: null } }),
}));
vi.mock('../../panels/Terminal/terminal-panel-handles', () => ({
  registerTerminalPanelHandles: () => vi.fn(),
}));
vi.mock('../../panels/Terminal/TerminalSearchBar', () => ({
  TerminalSearchBar: () => null,
}));

import { TerminalPanelView } from '../../panels/Terminal/TerminalPanelView';
import { useTerminalStore } from '../../stores/terminal.store';
import { t } from '../../i18n';

beforeEach(() => {
  hoisted.setRendererVisible.mockReset();
  hoisted.reattachWindow.mockReset();
  hoisted.calls = [];
  hoisted.isReady = true;
  hoisted.setRendererVisible.mockImplementation(() => void hoisted.calls.push('renderer'));
  hoisted.reattachWindow.mockImplementation(() => void hoisted.calls.push('reattach'));
  useTerminalStore.setState({
    sessions: [
      { id: 't1', title: 't1', cwd: '/', originHint: 'user', createdAt: 0, exitCode: null, ownerWindowId: 1 },
    ] as never,
  });
});
afterEach(() => cleanup());

describe('终端面板显隐 → WebGL 渲染器', () => {
  it('onDidVisibilityChange 转给 setRendererVisible;location 变化(进出 popout)落定后按当前可见性告知;创建时可见性读 api.isVisible', async () => {
    let onVisibility: ((e: { isVisible: boolean }) => void) | null = null;
    let onLocation: (() => void) | null = null;
    const api = {
      id: 'panel-1',
      title: 't1',
      isVisible: false,
      isActive: false,
      close: vi.fn(),
      setTitle: vi.fn(),
      onDidActiveChange: () => ({ dispose: vi.fn() }),
      onDidDimensionsChange: () => ({ dispose: vi.fn() }),
      onDidVisibilityChange: (cb: (e: { isVisible: boolean }) => void) => {
        onVisibility = cb;
        return { dispose: vi.fn() };
      },
      onDidLocationChange: (cb: () => void) => {
        onLocation = cb;
        return { dispose: vi.fn() };
      },
    };
    render(<TerminalPanelView {...({ api, params: { sessionId: 't1' } } as unknown as Parameters<typeof TerminalPanelView>[0])} />);
    expect(hoisted.options?.isVisible?.()).toBe(false);
    api.isVisible = true;
    expect(hoisted.options?.isVisible?.()).toBe(true);

    onVisibility!({ isVisible: false });
    expect(hoisted.setRendererVisible).toHaveBeenLastCalledWith(false);
    onVisibility!({ isVisible: true });
    expect(hoisted.setRendererVisible).toHaveBeenLastCalledWith(true);

    hoisted.setRendererVisible.mockClear();
    hoisted.calls = [];
    onLocation!();
    expect(hoisted.setRendererVisible).not.toHaveBeenCalled(); // 等 location 落定(微任务)
    expect(hoisted.reattachWindow).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(hoisted.setRendererVisible).toHaveBeenCalledWith(true);
    // xterm 先改用新窗口,再按新窗口重建 WebGL
    expect(hoisted.calls).toEqual(['reattach', 'renderer']);
    hoisted.setRendererVisible.mockClear();
    hoisted.reattachWindow.mockClear();
    api.isVisible = false;
    onLocation!();
    await Promise.resolve();
    expect(hoisted.setRendererVisible).not.toHaveBeenCalled();
    // 隐藏时也换窗口(DPR / 行列按所在窗口算,重新可见前就对)
    expect(hoisted.reattachWindow).toHaveBeenCalledTimes(1);
  });
});

describe('启动遮罩', () => {
  it('「正在启动 shell」遮罩与面板同次出现:不作 live region(VSCode 新建终端也不播报启动中),Spinner 不读', () => {
    hoisted.isReady = false;
    const api = {
      id: 'panel-1',
      title: 't1',
      isVisible: true,
      isActive: false,
      close: vi.fn(),
      setTitle: vi.fn(),
      onDidActiveChange: () => ({ dispose: vi.fn() }),
      onDidDimensionsChange: () => ({ dispose: vi.fn() }),
      onDidVisibilityChange: () => ({ dispose: vi.fn() }),
      onDidLocationChange: () => ({ dispose: vi.fn() }),
    };
    const { container } = render(
      <TerminalPanelView {...({ api, params: { sessionId: 't1' } } as unknown as Parameters<typeof TerminalPanelView>[0])} />,
    );
    expect(container.textContent).toContain(t('panels.terminal.starting_shell'));
    // Spinner 自带 role=status,但 aria-hidden(读屏不可见)
    expect(container.querySelector('[role=status]:not([aria-hidden="true"]), [aria-live]')).toBeNull();
  });
});
