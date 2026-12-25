// @vitest-environment jsdom
// BDD: editor-hooks-react / 外部修改的重读在途时文件被改名:改名后的干净 tab 取到磁盘新内容(边界审计第 200 轮)
// 外部修改的重读在途时文件被改名(资源管理器改名 / 移动),且改名的 dir-changed 先于 store 换路径到达:
// 该事件按旧路径并入尾随重读,之后旧路径已不存在、tab 已换成新路径 → 外部新内容不能就此丢掉(干净 tab 停在旧内容、与磁盘不同)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';

vi.mock('@/notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), dismissKey: vi.fn() },
}));

import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { EXTERNAL_DELETE_CONFIRM_MS, useExternalFileSync } from '../../panels/Editor/useExternalFileSync';
import { useEditorStore } from '../../stores/editor.store';
import { deferred } from '../_helpers/async';

type Read = { ok: true; data: string } | { ok: false; code: string };
type DirCb = (dir: string, files?: readonly string[]) => void;

const OLD = '/w/a.txt';
const NEW = '/w/b.txt';
let dirCbs: DirCb[] = [];
let readImpl: (p: string) => Promise<Read> = async () => ({ ok: true, data: 'old' });

beforeEach(() => {
  vi.useFakeTimers();
  _resetLmApiForTest();
  dirCbs = [];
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
        readFile: vi.fn((p: string) => readImpl(p)),
        stat: vi.fn(async () => ({ ok: false, code: 'FS_IO' })),
      },
    },
    writable: true,
    configurable: true,
  });
  captureLmApi();
  useEditorStore.setState({
    tabs: [{ id: OLD, filePath: OLD, content: 'old', originalContent: 'old', dirty: false }],
    activeTabId: OLD,
  });
});
afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
  vi.useRealTimers();
});

const emit = (dir: string, files: readonly string[]): void => dirCbs.forEach((cb) => cb(dir, files));

describe('外部修改的重读在途时文件被改名', () => {
  it('改名事件先于 store 换路径到达:改名后的干净 tab 仍取到磁盘上的新内容', async () => {
    renderHook(() => useExternalFileSync());
    const first = deferred<Read>();
    let calls = 0;
    // 磁盘:外部已把内容改成 external-new;改名后只有新路径读得到
    readImpl = (p) => {
      if (calls++ === 0) return first.promise;
      return Promise.resolve(p === NEW ? { ok: true, data: 'external-new' } : { ok: false, code: 'FS_NOT_FOUND' });
    };
    emit('/w', ['a.txt']); // 外部修改 → 重读在途
    await vi.advanceTimersByTimeAsync(1);
    emit('/w', ['a.txt', 'b.txt']); // 改名的 watcher 事件(此刻 tab 还是旧路径)
    await vi.advanceTimersByTimeAsync(1);
    useEditorStore.getState().renamePath(OLD, NEW); // 改名 IPC 回复 → tab 换路径
    first.resolve({ ok: true, data: 'external-new' });
    await vi.advanceTimersByTimeAsync(EXTERNAL_DELETE_CONFIRM_MS * 3);

    const tab = useEditorStore.getState().tabs[0]!;
    expect(tab.filePath).toBe(NEW);
    expect(tab.dirty).toBe(false);
    expect(tab.content).toBe('external-new');
  });
});
