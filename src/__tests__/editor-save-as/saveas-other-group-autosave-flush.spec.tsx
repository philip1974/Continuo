// @vitest-environment jsdom
// BDD: editor-save-as / 多组下另存为后原文件不再被自动保存写盘(边界审计第 180 轮)
// 边界审计第 180 轮 B 线:原文件还开在别的组、自动保存开着(afterDelay / onFocusChange)时,发起组另存为换路径后,
// 旧 scheduler 的「切走 flush」仍对原文件发起一次自动保存。原文件此时应被还原为磁盘内容(VSCode saveAs 后 revert 原文件),
// 不该再被写盘:现状按读盘回执先后 —— 还原先到 → 把磁盘原文再写一遍(干净 tab 的多余写盘);自动保存的比对读先到 →
// 未保存内容写进原文件,还原被跳过。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  showSaveDialog: vi.fn(),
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
    fs: {
      readFile: mocks.readFile,
      writeFile: mocks.writeFile,
      showSaveDialog: mocks.showSaveDialog,
      onDirChanged: vi.fn(() => vi.fn()),
    },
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
import { detectPlatform } from '../../plugins/command-palette/format-hotkey';

const MOD = detectPlatform() === 'mac' ? { metaKey: true } : { ctrlKey: true };
const A = '/work/a.ts';
const NEW = '/work/new.ts';
const disk = new Map<string, string>();
/** 对原文件 A 的读盘逐个闸住(真实 IPC 回执有先后)。 */
const gates: (() => void)[] = [];

const api = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) }) as never;
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const writesTo = (p: string) => mocks.writeFile.mock.calls.filter((c) => c[0] === p).map((c) => c[1] as string);
const tabOf = (p: string) => useEditorStore.getState().tabs.find((x) => x.id === p);

beforeEach(() => {
  vi.clearAllMocks();
  disk.clear();
  gates.length = 0;
  mocks.settings.clear();
  mocks.settings.set('files.autoSaveDelay', 5000);
  disk.set(A, 'orig');
  mocks.readFile.mockImplementation(async (p: string) => {
    if (p === A) await new Promise<void>((r) => gates.push(r));
    return disk.has(p) ? { ok: true, data: disk.get(p) } : { ok: false, code: 'FS_NOT_FOUND', message: 'x' };
  });
  mocks.writeFile.mockImplementation(async (p: string, c: string) => {
    disk.set(p, c);
    return { ok: true, data: undefined };
  });
  mocks.showSaveDialog.mockResolvedValue({ ok: true, data: NEW });
  useWorkspaceStore.setState({ root: '/work' });
  useEditorStore.setState({
    tabs: [{ id: A, filePath: A, content: 'mine', originalContent: 'orig', dirty: true }],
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

/** 两个组都开着 A;组 1 ⇧⌘S 另存为 NEW,之后按 order 放行对 A 的读盘。 */
async function saveAsInFirstGroup(order: 'fifo' | 'lifo'): Promise<void> {
  render(
    <div>
      <EditorPanel api={api('editor')} />
      <EditorPanel api={api('editor:2')} />
    </div>,
  );
  await wait(50);
  const first = screen.getAllByTestId('code-editor')[0]!;
  await act(async () => {
    fireEvent.keyDown(first, { key: 'S', shiftKey: true, ...MOD });
  });
  await wait(50);
  const pending = gates.splice(0);
  for (const go of order === 'fifo' ? pending : pending.reverse()) {
    go();
    await wait(30);
  }
  for (const go of gates.splice(0)) go();
  await wait(50);
}

describe.each(['afterDelay', 'onFocusChange'] as const)('%s:原文件还开在别的组时另存为', (mode) => {
  beforeEach(() => mocks.settings.set('files.autoSave', mode));

  it.each(['fifo', 'lifo'] as const)('读盘回执 %s → 原文件还原为磁盘内容,不被写盘', async (order) => {
    await saveAsInFirstGroup(order);
    expect(writesTo(NEW)).toEqual(['mine']);
    expect(useEditorStore.getState().groups.map((g) => g.tabIds)).toEqual([[NEW], [A]]);
    // 现状:fifo → ['orig'](干净 tab 的多余写盘);lifo → ['mine'](未保存内容进了原文件)
    expect(writesTo(A)).toEqual([]);
    expect(disk.get(A)).toBe('orig');
    expect(tabOf(A)).toMatchObject({ content: 'orig', dirty: false });
  });
});
