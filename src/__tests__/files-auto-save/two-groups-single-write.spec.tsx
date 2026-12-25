// @vitest-environment jsdom
// BDD: files-auto-save / 同一文档在两个组都是活动 tab 时一次编辑只自动保存一次(边界审计第 181 轮)
// 边界审计第 181 轮 A 线:同一文档在两个组里都是活动 tab(拆分编辑器后的常态)时,每个组的 scheduler 各自排队;到点 / 窗口失焦
// 时两个保存 thunk 在第一次写盘完成前都看到 tab 仍脏 → 经 saveFile 串行链先后各写一遍(第二遍是对已干净 tab 的多余写盘)。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  settings: new Map<string, unknown>(),
}));
vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => (
    <div data-testid="code-editor" tabIndex={0}>
      {value}
    </div>
  ),
}));
vi.mock('../../panels/Editor/MilkdownEditor', () => ({ MilkdownEditor: () => <div data-testid="milkdown-editor" /> }));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(id: string, fallback: T) => (mocks.settings.has(id) ? (mocks.settings.get(id) as T) : fallback),
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: { readFile: mocks.readFile, writeFile: mocks.writeFile, onDirChanged: vi.fn(() => vi.fn()) },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', async (orig) => ({
  ...(await orig<object>()),
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

import { useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';

const A = '/work/a.ts';
const disk = new Map<string, string>();
const api = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) }) as never;
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const writesToA = () => mocks.writeFile.mock.calls.filter((c) => c[0] === A).map((c) => c[1] as string);

beforeEach(() => {
  vi.clearAllMocks();
  disk.clear();
  mocks.settings.clear();
  mocks.settings.set('files.autoSaveDelay', 200);
  disk.set(A, 'orig');
  mocks.readFile.mockImplementation(async (p: string) =>
    disk.has(p) ? { ok: true, data: disk.get(p) } : { ok: false, code: 'FS_NOT_FOUND', message: 'x' },
  );
  // 真实写盘 IPC 有耗时(原子写):第二个 thunk 执行时第一次写盘还没回来
  mocks.writeFile.mockImplementation(async (p: string, c: string) => {
    await new Promise((r) => setTimeout(r, 15));
    disk.set(p, c);
    return { ok: true, data: undefined };
  });
  useWorkspaceStore.setState({ root: '/work' });
  useEditorStore.setState({
    tabs: [{ id: A, filePath: A, content: 'orig', originalContent: 'orig', dirty: false }],
    activeTabId: A,
    groups: [
      { id: 'editor', tabIds: [A], activeTabId: A },
      { id: 'editor:2', tabIds: [A], activeTabId: A },
    ],
    activeGroupId: 'editor',
    mode: 'source',
  } as never);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe.each(['afterDelay', 'onFocusChange', 'onWindowChange'] as const)('%s:同一文档在两个组都是活动 tab', (mode) => {
  it('一次编辑只自动保存一次', async () => {
    mocks.settings.set('files.autoSave', mode);
    render(
      <div>
        <EditorPanel api={api('editor')} />
        <EditorPanel api={api('editor:2')} />
      </div>,
    );
    await wait(50);
    await act(async () => {
      useEditorStore.getState().updateContent(A, 'mine');
    });
    if (mode !== 'afterDelay') {
      await act(async () => {
        window.dispatchEvent(new Event('blur'));
      });
    }
    await wait(600);
    expect(useEditorStore.getState().tabs.find((x) => x.id === A)).toMatchObject({ content: 'mine', dirty: false });
    // 现状:['mine', 'mine']
    expect(writesToA()).toEqual(['mine']);
  });
});
