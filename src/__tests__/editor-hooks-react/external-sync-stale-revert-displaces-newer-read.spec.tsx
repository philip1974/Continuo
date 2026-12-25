// @vitest-environment jsdom
// BDD: editor-hooks-react / 外部连写两次之间还原:还原带回的旧内容不顶掉之后更新的磁盘内容(边界审计第 211 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

vi.mock('@/notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), dismissKey: vi.fn() },
}));

import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { useExternalFileSync } from '../../panels/Editor/useExternalFileSync';
import { revertFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';

type DirCb = (dir: string, files?: readonly string[]) => void;
const P = '/w/a.txt';
let dirCbs: DirCb[] = [];
let disk = 'v0';
const reads: Array<() => void> = [];
const readFile = vi.fn(
  () =>
    new Promise<FsReadFileResult>((res) => {
      const snapshot = disk; // 读到的是请求发出那一刻的磁盘
      reads.push(() => res({ ok: true, data: snapshot, encoding: 'utf8' } as FsReadFileResult));
    }),
);
const emit = (): void => dirCbs.forEach((cb) => cb('/w', ['a.txt']));

beforeEach(() => {
  _resetLmApiForTest();
  dirCbs = [];
  disk = 'v0';
  reads.length = 0;
  Object.defineProperty(window, 'api', {
    value: {
      fs: {
        onDirChanged: (cb: DirCb) => {
          dirCbs.push(cb);
          return () => {
            dirCbs = dirCbs.filter((c) => c !== cb);
          };
        },
        onWatchLost: () => () => {},
        onRootPresenceChanged: () => () => {},
        readFile,
        stat: vi.fn(async () => ({ ok: false, code: 'FS_IO', message: 'io' })),
      },
    },
    writable: true,
    configurable: true,
  });
  captureLmApi();
  useWorkspaceStore.setState({ root: '/w' });
  useEditorStore.setState({ tabs: [createTab(P, 'v0')], activeTabId: P, mode: 'source' });
});
afterEach(() => {
  cleanup();
  delete (window as { api?: unknown }).api;
  useWorkspaceStore.setState({ root: null });
});

describe('外部同步:还原读盘先发后到,不顶掉之后更新的磁盘内容', () => {
  it('外部连写两次之间按了「还原文件」:最终干净 tab 是磁盘最新内容', async () => {
    renderHook(() => useExternalFileSync());
    const deps = { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
    disk = 'v1';
    emit(); // 外部同步读 #1(读到 v1)
    const reverted = revertFile(P, deps); // 还原读(读到 v1)
    disk = 'v2';
    emit(); // 并入尾随重读
    expect(reads).toHaveLength(2);
    reads.shift()!(); // 同步读 #1 回来(被尾随取代,发起尾随读:读到 v2)
    await waitFor(() => expect(reads).toHaveLength(2));
    reads.shift()!(); // 还原读回来:套用 v1
    await reverted;
    reads.shift()!(); // 尾随读回来:v2(它在途时 tab 被还原重载过 → 不直接套用、再读一次)
    // 之后的重读照常放行(读到的都是磁盘当前内容 v2)
    await waitFor(() => {
      reads.splice(0).forEach((release) => release());
      expect(useEditorStore.getState().tabs[0]!.content).toBe('v2');
    });
    expect(useEditorStore.getState().tabs[0]!.dirty).toBe(false);
  });
});
