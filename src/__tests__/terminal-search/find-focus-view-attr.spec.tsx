// @vitest-environment jsdom
// BDD: terminal-search / S1d 终端面板根带 TERMINAL_VIEW_ATTR:终端查找框获焦时 terminalViewFocus 成立(⌘F 重新聚焦并全选查找框)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

vi.mock('../../panels/Terminal/useTerminal', () => ({
  useTerminal: () => ({
    containerRef: { current: null },
    isReady: true,
    fit: vi.fn(),
    focus: vi.fn(),
    searchApi: { open: vi.fn(), close: vi.fn(), isOpen: true },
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
  useTerminalDragDrop: () => ({ ref: { current: null } }),
}));
vi.mock('../../panels/Terminal/terminal-panel-handles', () => ({
  registerTerminalPanelHandles: () => vi.fn(),
}));
vi.mock('../../panels/Terminal/TerminalSearchBar', () => ({
  TerminalSearchBar: () => <input data-testid="find-input" />,
}));

import { TerminalPanelView } from '../../panels/Terminal/TerminalPanelView';
import { useTerminalStore } from '../../stores/terminal.store';
import { TERMINAL_VIEW_ATTR, whenHoldsInDocument } from '../../lib/editor-text-focus';

function makeProps(sessionId: string): Parameters<typeof TerminalPanelView>[0] {
  return {
    api: {
      id: 'panel-1',
      title: '',
      close: vi.fn(),
      setTitle: vi.fn(),
      onDidActiveChange: () => ({ dispose: vi.fn() }),
      onDidDimensionsChange: () => ({ dispose: vi.fn() }),
      onDidVisibilityChange: () => ({ dispose: vi.fn() }),
      onDidLocationChange: () => ({ dispose: vi.fn() }),
    },
    params: { sessionId },
  } as unknown as Parameters<typeof TerminalPanelView>[0];
}

afterEach(() => cleanup());

describe('S1d 终端查找框在终端面板(TERMINAL_VIEW_ATTR)内', () => {
  it('查找框获焦 → terminalViewFocus 成立;焦点在面板外 → 不成立', () => {
    useTerminalStore.setState({
      sessions: [{ id: 't1', title: 't1', cwd: '/', originHint: 'user', createdAt: 0, exitCode: null, ownerWindowId: 1 }],
    } as never);
    const { getByTestId } = render(<TerminalPanelView {...makeProps('t1')} />);
    const input = getByTestId('find-input') as HTMLInputElement;
    expect(input.closest(`[${TERMINAL_VIEW_ATTR}]`)).not.toBeNull();
    input.focus();
    expect(whenHoldsInDocument('terminalViewFocus', document)).toBe(true);
    const outside = document.body.appendChild(document.createElement('input'));
    outside.focus();
    expect(whenHoldsInDocument('terminalViewFocus', document)).toBe(false);
    outside.remove();
  });
});
