// @vitest-environment jsdom
// BDD: files-auto-save / 全部保存不重写自动保存在途写完的 tab(边界审计第 186 轮)
// 边界审计第 186 轮 A 线:全部保存(⌥⌘S)轮到某个 tab 时它已被在途的自动保存写干净 → 不再写一遍(VSCode:保存在途且版本相同
// 的文件不重复写盘;同关 tab / 关窗「保存」的 onlyIfDirty)。显式保存单个文件(saveTabWithPrompts)不受影响。
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore, type EditorTab } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { setLocale } from '../../i18n';
import { saveAllEditors } from '../../panels/Editor/editor-commands';
import { saveFile } from '../../panels/Editor/editor-file-actions';
import { editorFileDeps } from '../../panels/Editor/editor-file-deps';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  disk: new Map<string, string>(),
  gates: [] as (() => void)[],
  gated: false,
}));

vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(id: string, fallback: T) => (id === 'files.autoSave' ? ('off' as T) : fallback),
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: { readFile: mocks.readFile, writeFile: mocks.writeFile, onDirChanged: vi.fn(() => vi.fn()) },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/w/a.ts';
const B = '/w/b.ts';

function dirtyTab(path: string): EditorTab {
  return { id: path, filePath: path, content: 'mine', originalContent: 'orig', dirty: true };
}

beforeEach(() => {
  setLocale('en');
  vi.clearAllMocks();
  mocks.disk.clear();
  mocks.gates.length = 0;
  mocks.gated = false;
  // 有状态的磁盘:写盘放行后读回新内容(否则得到假的「磁盘已更改」)
  mocks.readFile.mockImplementation(async (p: string) =>
    mocks.disk.has(p) ? { ok: true, data: mocks.disk.get(p) } : { ok: false, code: 'FS_NOT_FOUND', message: 'missing' },
  );
  mocks.writeFile.mockImplementation(async (p: string, c: string) => {
    if (mocks.gated) await new Promise<void>((r) => mocks.gates.push(r));
    mocks.disk.set(p, c);
    return { ok: true, data: undefined };
  });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  await act(() => new Promise((r) => setTimeout(r, 0)));
  await act(() => new Promise((r) => setTimeout(r, 0)));
}
const writesOf = (p: string): number => mocks.writeFile.mock.calls.filter((c) => c[0] === p).length;

describe('全部保存遇在途的自动保存写盘', () => {
  it('A 的自动保存写盘在途时按 ⌥⌘S → A 只写一次,B 照常写一次', async () => {
    const tabs = [dirtyTab(A), dirtyTab(B)];
    for (const x of tabs) mocks.disk.set(x.filePath, 'orig');
    useEditorStore.setState({ tabs, activeTabId: A, mode: 'source' });
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    // 写盘在途的自动保存(与 useAutoSave 同一组选项、同一条按文件串行的保存队列)
    mocks.gated = true;
    const auto = saveFile(A, editorFileDeps, { recreateMissing: false, onlyIfDirty: true });
    await settle();
    expect(writesOf(A)).toBe(1);
    mocks.gated = false;
    let done = false;
    await act(async () => {
      void saveAllEditors().then(() => (done = true));
    });
    await settle();
    await act(async () => {
      for (const release of mocks.gates.splice(0)) release();
    });
    await auto;
    await settle();
    expect(done).toBe(true);
    expect(mocks.disk.get(A)).toBe('mine');
    // 现状:A 写了两次(第二次是对已干净 tab 的多余写盘)
    expect([writesOf(A), writesOf(B)]).toEqual([1, 1]);
  });
});
