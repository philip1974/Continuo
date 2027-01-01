// @vitest-environment jsdom
// BDD: dirty-close-confirm / 关窗「保存」不重写自动保存在途写完的 tab(边界审计第 184 轮)
// 关窗「保存」批量路径:某个脏 tab 的自动保存(窗口失焦 —— 原生确认框弹出即失焦)写盘在途时用户点「保存」→ 轮到它时 tab 已不脏,
// 不应再写一遍(同 a0add29bc 的自动保存口径:轮到执行时 tab 已不脏就不再保存)。
// dockview / co-api mock 骨架同 close-discard-late-dirty.spec.tsx(autosave-flush-registry 用真实实现)。
import React from 'react';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { useRef } from 'react';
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



import { DockShell } from '@/shell/dock/DockShell';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useEditorFile } from '@/panels/Editor/useEditorFile';
import { useAutoSave } from '@/panels/Editor/useAutoSave';
import { DEFAULT_AUTO_SAVE_SETTINGS } from '@/panels/Editor/auto-save-config';

const settings = { ...DEFAULT_AUTO_SAVE_SETTINGS, mode: 'onWindowChange' as const };

/** 一个编辑器组面板的自动保存(真实 saveTab,窗口失焦时保存)。 */
function AutoSaveHost() {
  const { saveTab } = useEditorFile();
  const rootRef = useRef<HTMLDivElement>(null);
  useAutoSave(saveTab, { enabled: true, delayMs: null, saveOn: 'windowChange', settings, rootRef, hostWindow: window });
  return <div ref={rootRef} />;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  h.writeFile.mockReset();
  h.readFile.mockReset();
  h.reportDirtyState.mockReset();
  h.sendFlushAck.mockReset();
  h.notifyError.mockReset();
  h.flushCb.current = null;
  useEditorStore.setState({ tabs: [], activeTabId: null });
});
afterEach(() => cleanup());

describe('关窗「保存」:自动保存写盘在途的 tab 不写第二遍', () => {
  it('窗口失焦的自动保存在途 → 「保存」握手等它落盘,该文件只写一次,回执不带 saveFailed', async () => {
    // 有状态的磁盘:写盘挂起,放行时才落到磁盘;读盘返回当前磁盘内容
    const disk = new Map<string, string>();
    const release: (() => void)[] = [];
    h.readFile.mockImplementation(async (p: string) => ({ ok: true, data: disk.get(p) ?? 'old' }));
    h.writeFile.mockImplementation(
      (p: string, c: string) =>
        new Promise((resolve) =>
          release.push(() => {
            disk.set(p, c);
            resolve({ ok: true, data: undefined });
          }),
        ),
    );
    render(
      <>
        <DockShell />
        <AutoSaveHost />
      </>,
    );
    await vi.waitFor(() => expect(h.flushCb.current).not.toBeNull());
    act(() => {
      useEditorStore.getState().openTab(createTab('/w/a.ts', 'old'));
      useEditorStore.getState().updateContent('/w/a.ts', 'new');
    });
    // 原生确认框弹出 → 窗口失焦 → 自动保存启动(写盘挂起)
    await act(async () => {
      window.dispatchEvent(new FocusEvent('blur'));
      await vi.waitFor(() => expect(h.writeFile).toHaveBeenCalledTimes(1));
    });
    // 用户选「保存」
    let flushing!: Promise<void>;
    await act(async () => {
      flushing = h.flushCb.current!({ windowId: 1, save: true, requestId: 1 });
      await wait(20);
    });
    await act(async () => {
      for (let i = 0; i < 5; i += 1) {
        for (const go of release.splice(0)) go();
        await wait(15);
      }
      await flushing;
    });
    expect(disk.get('/w/a.ts')).toBe('new');
    expect(h.sendFlushAck.mock.calls.at(-1)![1]).toMatchObject({ saveFailed: false, state: { dirty: 0 } });
    expect(h.writeFile.mock.calls.map((c) => c[0])).toEqual(['/w/a.ts']);
  });
});
