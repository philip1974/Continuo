// @vitest-environment jsdom
// BDD: dirty-close-confirm / 关窗 / 重载的原生确认框开着时才变脏、没列进框的文件:选「不保存」不静默丢弃(边界审计第 137 轮)
// r137b:关窗「不保存」确认框(原生,挂主窗)开着时才变脏、没列进框的 tab。
// dockview / co-api mock 骨架参照 dock-layout-restore-feedback/layout-restore-feedback.spec.tsx。见同目录 README.md。
import React from 'react';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

const h = vi.hoisted(() => ({
  writeFile: vi.fn(),
  readFile: vi.fn(),
  reportDirtyState: vi.fn(),
  sendFlushAck: vi.fn(),
  notifyError: vi.fn(),
  flushCb: {
    current: null as
      | ((p?: {
          windowId: number;
          save?: boolean;
          discard?: boolean;
          pendingAutoSave?: string[];
          discarded?: string[];
          requestId?: number;
        }) => Promise<void>)
      | null,
  },
}));

vi.mock('dockview-react', () => ({
  DockviewReact: ({ onReady }: { onReady: (event: { api: unknown }) => void }) => {
    const api = React.useMemo(() => {
      const disposable = vi.fn(() => ({ dispose: () => {} }));
      return {
        totalPanels: 1,
        fromJSON: vi.fn(),
        toJSON: vi.fn(() => ({ panels: {} })),
        getPanel: vi.fn(() => null),
        addPanel: vi.fn(() => ({ api: { setActive: vi.fn() } })),
        onDidLayoutChange: disposable,
        onDidRemovePanel: disposable,
        onDidAddPanel: disposable,
        onDidMaximizedGroupChange: disposable,
        onDidActiveGroupChange: disposable,
        onDidActivePanelChange: disposable,
        // popout 文档跟踪(trackPopoutDocuments)。
        onDidAddGroup: disposable,
        onDidRemoveGroup: disposable,
        onWillDrop: disposable,
        onUnhandledDragOverEvent: disposable,
        onDidDrop: disposable,
        groups: [],
        panels: [],
      };
    }, []);
    React.useEffect(() => {
      onReady({ api });
    }, [api, onReady]);
    return React.createElement('div', { 'data-testid': 'dockview' });
  },
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    layout: {
      read: vi.fn().mockResolvedValue({ ok: true, data: null }),
      write: vi.fn().mockResolvedValue({ ok: true }),
      onFlushRequest: (
        cb: (p?: {
          windowId: number;
          save?: boolean;
          discard?: boolean;
          pendingAutoSave?: string[];
          discarded?: string[];
          requestId?: number;
        }) => Promise<void>,
      ) => {
        h.flushCb.current = cb;
        return () => {};
      },
      sendFlushAck: h.sendFlushAck,
      reportDirtyState: h.reportDirtyState,
    },
    fs: { readFile: h.readFile, writeFile: h.writeFile },
    terminal: { remove: vi.fn().mockResolvedValue({ ok: true }) },
    system: { windowId: 1 },
  },
}));
vi.mock('@/notifications/notify', () => ({
  notify: { error: h.notifyError, warn: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock('@/lib/persist/explorer-persist', () => ({
  flushExplorerPersistence: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/panels/Editor/autosave-flush-registry', () => ({
  flushPendingAutoSave: vi.fn().mockResolvedValue(undefined),
  trackInFlightAutoSave: vi.fn(),
}));

import { DockShell } from '@/shell/dock/DockShell';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { remainingAfterDiscard } from '@/shell/dock/dirty-close';

beforeEach(() => {
  h.writeFile.mockReset();
  h.writeFile.mockResolvedValue({ ok: true, data: undefined });
  h.readFile.mockReset();
  h.readFile.mockResolvedValue({ ok: true, data: 'old' });
  h.reportDirtyState.mockReset();
  h.sendFlushAck.mockReset();
  h.flushCb.current = null;
  useEditorStore.setState({ tabs: [], activeTabId: null });
});
afterEach(() => cleanup());

const g = (id: string): string =>
  `${id}#${useEditorStore.getState().tabs.find((x) => x.id === id)?.dirtyGen ?? 0}`;

describe('关窗「不保存」:确认框开着时才变脏、没列进框的代码文件', () => {
  it('纯函数:未列入框(也不在 pendingAutoSave)的脏 tab 应算 remaining', () => {
    const tabs = [
      { id: '/w/a.ts', filePath: '/w/a.ts', dirty: true, dirtyGen: 1 },
      { id: '/w/b.ts', filePath: '/w/b.ts', dirty: true, dirtyGen: 2 },
    ];
    expect(remainingAfterDiscard(tabs, [], ['/w/a.ts#1'])).not.toBeNull();
  });

  it('DockShell:框列出 a.ts;框开着时 b.ts(popout 子窗里)变脏 → 「不保存」的回执应带 remaining(中止关闭)', async () => {
    render(React.createElement(DockShell));
    await vi.waitFor(() => expect(h.flushCb.current).not.toBeNull());
    act(() => {
      useEditorStore.getState().openTab(createTab('/w/a.ts', 'old'));
      useEditorStore.getState().updateContent('/w/a.ts', 'new');
      useEditorStore.getState().openTab(createTab('/w/b.ts', 'old'));
    });
    const listed = [g('/w/a.ts')]; // main 弹框时的快照
    await vi.waitFor(() => expect(h.reportDirtyState).toHaveBeenLastCalledWith({ dirty: 1, ids: listed }));
    // 框开着:popout 子窗里输入
    act(() => useEditorStore.getState().updateContent('/w/b.ts', 'late edit'));
    await act(async () => {
      await h.flushCb.current!({ windowId: 1, discard: true, discarded: listed, requestId: 1 });
    });
    const ack = h.sendFlushAck.mock.calls.at(-1)![1] as { remaining?: unknown; state: { ids: string[] } };
    expect(ack.state.ids).toContain(g('/w/b.ts'));
    expect(ack.remaining).toBeDefined();
  });
});
