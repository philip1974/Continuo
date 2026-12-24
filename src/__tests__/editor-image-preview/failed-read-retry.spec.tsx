// @vitest-environment jsdom
// BDD: 图片 tab 首次读失败停在错误页,文件恢复可读而指纹不变:再次打开 / 目录事件时重试(边界审计第 135 轮)
// 打开图片文件 → 只读图片视图(不读成文本);⌘S no-op;超限提示;外部修改按 stat 指纹重载;视图可聚焦且有名称。
// 行为见同目录 README。被测:editor-file-actions / editor-file-deps / editor-image / ImageViewer / EditorPanel / useExternalFileSync。
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { openFileByPath } from '../../panels/Editor/editor-file-actions';
import { editorFileDeps } from '../../panels/Editor/editor-file-deps';
import { useExternalFileSync } from '../../panels/Editor/useExternalFileSync';


const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  stat: vi.fn(),
  readImage: vi.fn(),
  dirChanged: [] as Array<(dir: string, files?: readonly string[]) => void>,
  error: vi.fn(),
}));

vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: () => <div data-testid="code-editor" />,
}));
vi.mock('../../panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: mocks.readFile,
      writeFile: mocks.writeFile,
      stat: mocks.stat,
      readImage: mocks.readImage,
      onDirChanged: (cb: (dir: string, files?: readonly string[]) => void) => {
        mocks.dirChanged.push(cb);
        return () => {};
      },
      onRootPresenceChanged: () => () => {},
    },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: mocks.error, info: vi.fn(), success: vi.fn() },
}));

const PATH = '/w/a.png';
const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';
const NOT_UTF8 = { ok: false, code: 'FS_NOT_UTF8', message: 'file is not valid UTF-8' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.dirChanged.length = 0;
  mocks.readFile.mockResolvedValue(NOT_UTF8);
  mocks.writeFile.mockResolvedValue({ ok: true, data: undefined });
  mocks.stat.mockResolvedValue({ ok: true, data: { mtimeMs: 1.5, size: 2048, ino: 7 } });
  mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: DATA_URL, size: 2048 } });
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// 1a:图片 tab 首次读失败后,文件恢复可读(指纹不变)。
const hasImage = () => document.querySelector('img[src^="data:"]') !== null;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const OTHER = '/w/b.txt';

describe('1a 首次读图失败后恢复', () => {
  for (const [label, fail] of [
    ['返回 FS_DENIED', () => mocks.readImage.mockResolvedValueOnce({ ok: false, code: 'FS_DENIED', message: 'EACCES' })],
    ['IPC reject(瞬时)', () => mocks.readImage.mockRejectedValueOnce(new Error('ipc gone'))],
  ] as const) {
    it(`${label}:切走再切回 tab → 重新读图(恢复)`, async () => {
      fail();
      await openFileByPath(PATH, editorFileDeps);
      render(<EditorPanel />);
      await flush();
      expect(hasImage()).toBe(false);
      expect(mocks.readImage).toHaveBeenCalledTimes(1);
      mocks.readFile.mockResolvedValue({ ok: true, data: 'text' });
      await act(async () => { await openFileByPath(OTHER, editorFileDeps); });
      await flush();
      act(() => useEditorStore.getState().switchTab(PATH));
      await flush();
      expect(mocks.readImage).toHaveBeenCalledTimes(2);
      expect(hasImage()).toBe(true);
    });
    it(`${label}:tab 仍是活动 tab,从资源管理器再点开一次 → 应重新读图`, async () => {
      fail();
      await openFileByPath(PATH, editorFileDeps);
      render(<EditorPanel />);
      await flush();
      expect(hasImage()).toBe(false);
      await act(async () => { await openFileByPath(PATH, editorFileDeps); });
      await flush();
      expect({ calls: mocks.readImage.mock.calls.length, shown: hasImage() }).toEqual({ calls: 2, shown: true });
    });
    it(`${label}:tab 仍是活动 tab,文件目录变更事件(chmod:指纹不变)→ 应重新读图`, async () => {
      fail();
      await openFileByPath(PATH, editorFileDeps);
      render(<EditorPanel />);
      renderHook(() => useExternalFileSync());
      await flush();
      expect(hasImage()).toBe(false);
      await act(async () => {
        for (const cb of mocks.dirChanged) cb('/w', ['a.png']);
        await new Promise((r) => setTimeout(r, 400)); // 目录事件的重试有 300ms 尾随防抖
      });
      await flush();
      expect(mocks.stat.mock.calls.length).toBeGreaterThanOrEqual(2); // 外部同步确实复查了磁盘
      expect({ calls: mocks.readImage.mock.calls.length, shown: hasImage() }).toEqual({ calls: 2, shown: true });
    });
  }

  it('持续读不出时,连续的目录事件只重试一次(尾随防抖)', async () => {
    mocks.readImage.mockResolvedValue({ ok: false, code: 'FS_DENIED', message: 'denied' });
    await openFileByPath(PATH, editorFileDeps);
    render(<EditorPanel />);
    await flush();
    expect(mocks.readImage).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        for (const cb of mocks.dirChanged) cb('/w', ['a.png']);
        await new Promise((r) => setTimeout(r, 20));
      });
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    await flush();
    expect(mocks.readImage).toHaveBeenCalledTimes(2);
  });
});
