// BDD: editor-external-append-cursor / 持续被写入的文件:被尾随事件取代的读盘结果也落地,标签不会一直停在旧内容(边界审计第 160 轮)
// @vitest-environment jsdom
// 持续被追加的文件(日志):每次读盘在途期间都又来一个 dir-changed → 读到的结果一律被当成「已被取代」丢弃再重读,
// 只要写入不停,干净 tab 的内容永远不更新(VSCode 每次读到都落地)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';

vi.mock('@/notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), dismissKey: vi.fn() },
}));

import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { useExternalFileSync } from '../../panels/Editor/useExternalFileSync';
import { useEditorStore } from '../../stores/editor.store';
import { flushMicrotasks } from '../_helpers/async';

type Read = { ok: true; data: string };
const P = '/logs/app.log';
let dirCb: ((dir: string, files?: readonly string[]) => void) | null = null;
let reads: ((r: Read) => void)[] = [];

beforeEach(() => {
  _resetLmApiForTest();
  dirCb = null;
  reads = [];
  Object.defineProperty(window, 'api', {
    value: {
      fs: {
        onDirChanged: (cb: typeof dirCb) => {
          dirCb = cb;
          return () => {};
        },
        onWatchLost: () => () => {},
        onRootPresenceChanged: () => () => {},
        readFile: vi.fn(() => new Promise<Read>((res) => reads.push(res))),
        stat: vi.fn(async () => ({ ok: false, code: 'FS_IO' })),
      },
    },
    writable: true,
    configurable: true,
  });
  captureLmApi();
  useEditorStore.setState({
    tabs: [{ id: P, filePath: P, content: 'line 0\n', originalContent: 'line 0\n', dirty: false }],
    activeTabId: P,
  });
});
afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
});

describe('持续被追加写入的文件', () => {
  it('每次读盘在途期间都有新的改动事件:内容仍随读到的结果前进,不会一直停在旧内容', async () => {
    renderHook(() => useExternalFileSync());
    dirCb!('/logs', ['app.log']);
    await flushMicrotasks(6);
    let disk = 'line 0\n';
    for (let i = 1; i <= 50; i++) {
      disk += `line ${i}\n`;
      dirCb!('/logs', ['app.log']); // 读在途期间文件又被追加
      reads.shift()!({ ok: true, data: disk });
      await flushMicrotasks(6);
    }
    // 已完成 50 次整文件读盘,每次都读到了更新的内容
    expect(useEditorStore.getState().tabs[0]!.content).not.toBe('line 0\n');
  });
});
