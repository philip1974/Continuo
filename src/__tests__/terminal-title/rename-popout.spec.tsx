// @vitest-environment jsdom
// BDD: terminal-title 4 —— 重命名框 portal 进面板当前所在文档:面板在 popout 子窗时画在子窗;子窗关闭、面板随组回到主窗
//(onDidLocationChange)→ 框改画到主窗(否则框留在已关的子窗里看不见,再点「重命名…」也不出框)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { makeChildDocument, type ChildDocument } from '../_helpers/child-document';

const hoisted = vi.hoisted(() => ({ dropRef: { current: null as HTMLElement | null } }));

vi.mock('../../panels/Terminal/useTerminal', () => ({
  useTerminal: () => ({
    containerRef: { current: null },
    isReady: true,
    fit: vi.fn(),
    requestFit: vi.fn(),
    focus: vi.fn(),
    setRendererVisible: vi.fn(),
    reattachWindow: vi.fn(),
    searchApi: { open: vi.fn(), close: vi.fn(), isOpen: false },
    contextMenuActions: {
      hasSelection: () => false,
      copy: vi.fn(),
      paste: vi.fn(),
      selectAll: vi.fn(),
      clear: vi.fn(),
      focus: vi.fn(),
    },
  }),
}));
vi.mock('../../panels/Terminal/useTerminalDragDrop', () => ({
  useTerminalDragDrop: () => ({ ref: hoisted.dropRef }),
}));
vi.mock('../../panels/Terminal/terminal-panel-handles', () => ({
  registerTerminalPanelHandles: () => vi.fn(),
}));
vi.mock('../../panels/Terminal/TerminalSearchBar', () => ({
  TerminalSearchBar: () => null,
}));
vi.mock('../../panels/Terminal/TerminalRenameDialog', () => ({
  TerminalRenameDialog: () => <div data-testid="rename-dialog" />,
}));

import { TerminalPanelView } from '../../panels/Terminal/TerminalPanelView';
import { requestTerminalRename, useTerminalRenameRequest } from '../../panels/Terminal/terminal-rename-request';
import { useTerminalStore } from '../../stores/terminal.store';

let child: ChildDocument;
beforeEach(() => {
  child = makeChildDocument();
  useTerminalRenameRequest.setState({ sessionId: null });
  useTerminalStore.setState({
    sessions: [
      { id: 't1', title: 't1', cwd: '/', originHint: 'user', createdAt: 0, exitCode: null, ownerWindowId: 1 },
    ] as never,
  });
});
afterEach(() => {
  cleanup();
  child.host.remove();
  child.dispose();
});

describe('终端重命名框跟随面板所在窗口', () => {
  it('面板在子窗 → 框画在子窗;子窗关闭、面板回到主窗 → 框改画到主窗', async () => {
    const onLocation = new Set<() => void>();
    const api = {
      id: 'panel-1',
      title: 't1',
      isVisible: true,
      isActive: true,
      close: vi.fn(),
      setTitle: vi.fn(),
      onDidActiveChange: () => ({ dispose: vi.fn() }),
      onDidDimensionsChange: () => ({ dispose: vi.fn() }),
      onDidVisibilityChange: () => ({ dispose: vi.fn() }),
      onDidLocationChange: (cb: () => void) => {
        onLocation.add(cb);
        return { dispose: () => onLocation.delete(cb) };
      },
    };
    render(
      <TerminalPanelView {...({ api, params: { sessionId: 't1' } } as unknown as Parameters<typeof TerminalPanelView>[0])} />,
      { container: child.host },
    );
    act(() => requestTerminalRename('t1'));
    expect(child.doc.querySelector('[data-testid="rename-dialog"]')).not.toBeNull();
    // dockview 关子窗:组 DOM 搬回主窗,随后发 location 变化
    await act(async () => {
      document.body.appendChild(child.host);
      for (const cb of onLocation) cb();
      await Promise.resolve();
    });
    expect(child.doc.querySelector('[data-testid="rename-dialog"]')).toBeNull();
    expect(document.body.querySelector(':scope > [data-testid="rename-dialog"]')).not.toBeNull();
  });
});
