// @vitest-environment jsdom
// BDD: editor-hooks-react / 脏 tab 还原读盘在途时文件被外部改写:还原后干净 tab 最终是磁盘最新内容(边界审计第 252 轮)
// 有未保存修改时「还原文件」,读盘已读到旧版本 v1、回到渲染端之前外部又写成 v2:v2 的变更事件到达时 tab 仍脏(还原还没落地)→
// 外部同步只查存在性、不重读;还原随后套用 v1 并标干净 → 干净 tab 停在 v1,之后没有新事件,一直与磁盘不符(随后编辑保存还会报
// 「磁盘已更改」)。VSCode TextFileEditorModel.revert 先 setDirty(false) 再读盘,读盘期间的文件变更按不脏的模型排队重载 → 最终是 v2。(边界审计第 252 轮)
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
const stat = vi.fn(async () => ({ ok: true, data: { mtimeMs: 1.5, size: disk.length, ino: 1, isFile: true } }));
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
        stat,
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

describe('外部同步:脏 tab 还原读盘在途时的外部改写不被漏掉', () => {
  it('还原读到 v1 后外部写成 v2(事件到达时 tab 仍脏):最终干净 tab 是 v2', async () => {
    renderHook(() => useExternalFileSync());
    const deps = { fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
    useEditorStore.getState().updateContent(P, 'typed');
    expect(useEditorStore.getState().tabs[0]!.dirty).toBe(true);
    disk = 'v1';
    const reverted = revertFile(P, deps); // 还原读(读到 v1)
    await waitFor(() => expect(reads).toHaveLength(1));
    disk = 'v2';
    emit(); // tab 仍脏:外部同步只查存在性
    await new Promise((r) => setTimeout(r, 20));
    reads.shift()!(); // 还原读回来:套用 v1、标干净
    await reverted;
    // 之后的重读照常放行(读到的都是磁盘当前内容 v2)
    await waitFor(() => {
      reads.splice(0).forEach((release) => release());
      expect(useEditorStore.getState().tabs[0]!.content).toBe('v2');
    });
    expect(useEditorStore.getState().tabs[0]!.dirty).toBe(false);
  });
});
