// @vitest-environment jsdom
// BDD: editor-text-encoding / 「恢复失败」提示的「通过编码重新打开」:换了文件夹之后不再打开上一个工作区的文件(边界审计第 128 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

vi.mock('@/lib/co-api', () => ({
  coApi: { search: { start: vi.fn(async () => ({ ok: true })), cancel: vi.fn(async () => ({ ok: true })), onEvent: () => () => {} } },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() } } }));

import { useEditorStore } from '@/stores/editor.store';
import { setBeforeWorkspaceRootSwitch, useWorkspaceStore } from '@/stores/workspace.store';
import { initExplorerPersistence, type ExplorerPersistApi, type ExplorerSnapshot } from '@/lib/persist/explorer-persist';
import { notifyRestoreEncodingFailed, openFileOrNotify } from '@/notifications/notify-open-failed';
import { NotificationsProvider } from '@/notifications/NotificationsProvider';
import { ToastViewport } from '@/notifications/ToastViewport';
import { useEncodingPickerStore } from '@/plugins/editor-encoding/store';
import { acceptEncodingPick } from '@/plugins/editor-encoding/encoding-actions';
import { openFileByPath, type EditorFileDeps } from '@/panels/Editor/editor-file-actions';
import type { WorkspaceSnapshotState } from '../../../electron/shared/explorer-persistence-schema';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';
import { flushMicrotasks } from '../_helpers/async';
import { stubAppWindowFocus } from '../_helpers/app-window-focus';

stubAppWindowFocus();
const SORT = { by: 'name', reverse: false } as const;

beforeEach(() => {
  useEditorStore.setState({
    tabs: [], activeTabId: null, groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor', mode: 'source',
  });
  useWorkspaceStore.setState({ root: null, recentRoots: [], rootRestored: false });
  useEncodingPickerStore.getState().close();
});
afterEach(() => {
  setBeforeWorkspaceRootSwitch(null);
  cleanup();
});

async function restoreWithBadFile() {
  const readFile = vi.fn(async (p: string, opts?: { readonly encoding: TextEncodingId }): Promise<FsReadFileResult> => {
    if (p === '/ws/bad.txt') {
      if (opts?.encoding === 'shiftjis') return { ok: true, data: 'OLD-ROOT', encoding: 'shiftjis' };
      return { ok: false, code: 'FS_DECODE_FAILED', message: 'lossy' };
    }
    if (p === '/ws/ok.txt') return { ok: true, data: 'ok' };
    return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
  });
  const deps = { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
  const snap: ExplorerSnapshot = {
    version: 3, workspace: { recentRoots: [] }, pinned: { paths: [] }, nextWindowSeq: 1,
    windows: [{ windowSeq: 0, workspace: { root: '/ws' }, explorer: { activePath: null, expandedPaths: [], sort: SORT },
      editor: { openFilePaths: ['/ws/ok.txt', '/ws/bad.txt'], activePath: '/ws/ok.txt', encodings: [{ path: '/ws/bad.txt', encoding: 'gbk' }] } }],
  };
  const switchWorkspace = vi.fn(async (_i: { save: WorkspaceSnapshotState | null; open: string | null }) => ({ ok: true as const, data: null }));
  const api: ExplorerPersistApi = {
    read: async () => ({ ok: true, data: snap }),
    write: vi.fn(async () => ({ ok: true as const, data: undefined })),
    switchWorkspace: switchWorkspace as unknown as ExplorerPersistApi['switchWorkspace'],
  };
  const view = render(<NotificationsProvider><ToastViewport /></NotificationsProvider>);
  await act(async () => {
    // 与 main-app.ts:314 同一接线
    await initExplorerPersistence(api, {
      fs: { readFile },
      windowSeq: 0,
      onRestoreEncodingFailed: (path, failure) =>
        notifyRestoreEncodingFailed('bad.txt', failure, (encoding) => openFileByPath(path, deps, { encoding })),
    });
  });
  const btn = () => Array.from(view.baseElement.querySelectorAll('button')).find((b) => b.textContent?.includes('重新打开'));
  expect(btn(), 'toast 出现').toBeDefined();
  expect(useWorkspaceStore.getState().root).toBe('/ws');

  return { btn };
}

describe('「恢复失败」提示的「通过编码重新打开」与换文件夹', () => {
  it('换了文件夹之后点 → 不弹编码选择器、不打开上一个工作区的文件', async () => {
    const { btn } = await restoreWithBadFile();
    // 换文件夹(真实 store 动作)
    await act(async () => {
      useWorkspaceStore.getState().setRoot('/ws2');
      await flushMicrotasks(10);
    });
    expect(useWorkspaceStore.getState().root).toBe('/ws2');
    expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual([]);
    const b = btn();
    if (b !== undefined) {
      await act(async () => {
        fireEvent.click(b);
      });
    }
    expect(useEncodingPickerStore.getState().request).toBeNull();
    expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual([]);
  });

  it('不换文件夹:点「通过编码重新打开」并选编码 → 照常打开', async () => {
    const { btn } = await restoreWithBadFile();
    await act(async () => {
      fireEvent.click(btn()!);
    });
    const request = useEncodingPickerStore.getState().request;
    expect(request).toMatchObject({ kind: 'open', name: 'bad.txt' });
    await act(async () => {
      acceptEncodingPick(request!, 'shiftjis');
      await flushMicrotasks(10);
    });
    expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toContain('/ws/bad.txt');
  });

  it('选择器开着时换了文件夹再选编码 → 不打开', async () => {
    const { btn } = await restoreWithBadFile();
    await act(async () => {
      fireEvent.click(btn()!);
    });
    const request = useEncodingPickerStore.getState().request;
    await act(async () => {
      useWorkspaceStore.getState().setRoot('/ws2');
      await flushMicrotasks(10);
    });
    await act(async () => {
      acceptEncodingPick(request!, 'shiftjis');
      await flushMicrotasks(10);
    });
    expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual([]);
  });

  // 兄弟入口:打开非 UTF-8 文件时弹的编码选择器(Explorer / Quick Open / Markdown 内链)
  function depsFor(bad: string): EditorFileDeps {
    const readFile = vi.fn(async (p: string, opts?: { readonly encoding: TextEncodingId }): Promise<FsReadFileResult> => {
      if (p !== bad) return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
      if (opts?.encoding === 'shiftjis') return { ok: true, data: 'X', encoding: 'shiftjis' };
      return { ok: false, code: 'FS_UNKNOWN_ENCODING', message: 'not utf-8' };
    });
    return { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
  }
  async function openBad(bad: string) {
    const deps = depsFor(bad);
    await act(async () => {
      await openFileOrNotify(() => openFileByPath(bad, deps), 'bad.txt', 'explorer', (encoding) => openFileByPath(bad, deps, { encoding }));
    });
    const request = useEncodingPickerStore.getState().request;
    expect(request).toMatchObject({ kind: 'open', name: 'bad.txt' });
    return request!;
  }

  it('打开非 UTF-8 文件的编码选择器开着时换了文件夹再选编码 → 不打开(第 129 轮复审)', async () => {
    useWorkspaceStore.setState({ root: '/ws' });
    const request = await openBad('/ws/bad.txt');
    await act(async () => {
      useWorkspaceStore.getState().setRoot('/ws2');
      await flushMicrotasks(10);
    });
    await act(async () => {
      acceptEncodingPick(request, 'shiftjis');
      await flushMicrotasks(20);
    });
    expect(useEditorStore.getState().tabs.map((t) => t.filePath)).toEqual([]);
  });

  it('Windows:同一文件夹换大小写重设不算换文件夹 → 选编码后照常打开', async () => {
    const orig = window.navigator.platform;
    Object.defineProperty(window.navigator, 'platform', { value: 'Win32', configurable: true });
    try {
      useWorkspaceStore.setState({ root: 'C:\\ws' });
      const request = await openBad('C:\\ws\\bad.txt');
      await act(async () => {
        useWorkspaceStore.getState().setRoot('c:\\ws');
        await flushMicrotasks(10);
      });
      expect(useWorkspaceStore.getState().root).toBe('c:\\ws');
      await act(async () => {
        acceptEncodingPick(request, 'shiftjis');
        await flushMicrotasks(20);
      });
      expect(useEditorStore.getState().tabs).toHaveLength(1);
    } finally {
      Object.defineProperty(window.navigator, 'platform', { value: orig, configurable: true });
    }
  });
});
