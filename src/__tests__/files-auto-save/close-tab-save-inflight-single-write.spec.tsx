// @vitest-environment jsdom
// BDD: files-auto-save / 关 tab「保存」不重写自动保存在途写完的 tab(边界审计第 185 / 186 轮)
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore, type EditorTab } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { setLocale, t } from '../../i18n';
import { saveAllEditors } from '../../panels/Editor/editor-commands';
import { saveFile } from '../../panels/Editor/editor-file-actions';
import { editorFileDeps } from '../../panels/Editor/editor-file-deps';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  error: vi.fn(),
  disk: new Map<string, string>(),
  gates: [] as (() => void)[],
  gated: false,
  settings: new Map<string, unknown>(),
}));

vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
}));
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
vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: mocks.error, info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/w/a.ts';
const B = '/w/b.ts';

function tab(path: string, dirty: boolean, extra: Partial<EditorTab> = {}): EditorTab {
  return { id: path, filePath: path, content: dirty ? 'mine' : 'orig', originalContent: 'orig', dirty, ...extra };
}
function setup(tabs: EditorTab[]): void {
  for (const x of tabs) mocks.disk.set(x.filePath, 'orig');
  useEditorStore.setState({ tabs, activeTabId: tabs[0]!.id, mode: 'source' });
}

beforeEach(() => {
  setLocale('en');
  vi.clearAllMocks();
  mocks.disk.clear();
  mocks.gates.length = 0;
  mocks.gated = false;
  mocks.settings.clear();
  mocks.settings.set('files.autoSave', 'off');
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

const openIds = () => useEditorStore.getState().tabs.map((x) => x.id);
async function settle() {
  await act(() => new Promise((r) => setTimeout(r, 0)));
  await act(() => new Promise((r) => setTimeout(r, 0)));
}
async function openPanel() {
  render(<EditorPanel />);
  await screen.findByTestId('code-editor');
}
async function closeTab(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t('shell.tab.close', { title: name }) }));
  });
  await settle();
}
async function closeAll() {
  const first = document.querySelector<HTMLElement>('[role=tab]')!;
  first.focus();
  fireEvent.contextMenu(first);
  await act(async () => {
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close All' }));
  });
  await settle();
}
/** 模拟别处(另一组的调度器 / 窗口失焦)发起、写盘在途的自动保存。 */
function inflightAutoSave(path: string): Promise<unknown> {
  mocks.gated = true;
  const p = saveFile(path, editorFileDeps, { recreateMissing: false, onlyIfDirty: true });
  return p;
}
async function releaseAll() {
  mocks.gated = false;
  await act(async () => {
    for (const g of mocks.gates.splice(0)) g();
  });
  await settle();
}
const writesOf = (p: string) => mocks.writeFile.mock.calls.filter((c) => c[0] === p).length;

describe('zz-r186a 关 tab「保存」遇在途自动保存', () => {
  it('单个:确认框「保存」→ 只写一次,tab 照常关闭', async () => {
    setup([tab(A, true)]);
    await openPanel();
    await closeTab('a.ts');
    const auto = inflightAutoSave(A);
    await settle();
    expect(writesOf(A)).toBe(1);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('common.save') }));
    });
    await settle();
    expect(openIds()).toEqual([A]);
    await releaseAll();
    await auto;
    await settle();
    expect(writesOf(A)).toBe(1);
    expect(mocks.disk.get(A)).toBe('mine');
    expect(openIds()).toEqual([]);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('合并框「全部保存」:A 的自动保存在途 → A 只写一次,B 写一次,全部关闭', async () => {
    setup([tab(A, true), tab(B, true)]);
    await openPanel();
    await closeAll();
    const auto = inflightAutoSave(A);
    await settle();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('dialog.unsaved_close.save_all') }));
    });
    await settle();
    await releaseAll();
    await auto;
    await settle();
    expect([writesOf(A), writesOf(B)]).toEqual([1, 1]);
    expect(openIds()).toEqual([]);
  });

  it('确认框「保存」:磁盘已被外部修改 → 仍走覆盖确认(onlyIfDirty 不影响)', async () => {
    setup([tab(A, true)]);
    mocks.disk.set(A, 'theirs');
    await openPanel();
    await closeTab('a.ts');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('common.save') }));
    });
    await settle();
    expect(screen.getByText(t('panels.editor.disk_changed_title'))).toBeTruthy();
    expect(mocks.disk.get(A)).toBe('theirs');
    expect(openIds()).toEqual([A]);
  });

  it('确认框「保存」:pendingEncoding 的 tab(内容没变但待按新编码保存)→ 照常写盘再关', async () => {
    setup([tab(A, false)]);
    useEditorStore.getState().setPendingEncoding?.(A, 'gbk' as never);
    const cur = useEditorStore.getState().tabs[0]!;
    expect(cur.dirty, 'pendingEncoding 应置脏').toBe(true);
    await openPanel();
    await closeTab('a.ts');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('common.save') }));
    });
    await settle();
    expect(writesOf(A)).toBe(1);
    expect(openIds()).toEqual([]);
  });

  it('确认框「保存」:orphaned(已删除)的脏 tab → 重建文件并关闭', async () => {
    setup([tab(A, true, { orphaned: true })]);
    mocks.disk.delete(A);
    await openPanel();
    await closeTab('a.ts');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('common.save') }));
    });
    await settle();
    expect(mocks.disk.get(A)).toBe('mine');
    expect(openIds()).toEqual([]);
  });

  it('数据:全部保存(⌥⌘S)遇 A 的在途自动保存 → A 写盘次数', async () => {
    setup([tab(A, true), tab(B, true)]);
    await openPanel();
    const auto = inflightAutoSave(A);
    await settle();
    let done = false;
    await act(async () => {
      void saveAllEditors().then(() => (done = true));
    });
    await settle();
    await releaseAll();
    await auto;
    await settle();
    await releaseAll();
    expect(done).toBe(true);
    expect([writesOf(A), writesOf(B)], '全部保存 A/B 写盘次数').toEqual([1, 1]);
  });

  it('数据:显式 ⌘S 对干净 tab 仍写盘(saveTabForSaveAll 的显式语义)', async () => {
    setup([tab(A, false)]);
    await openPanel();
    const r = await saveFile(A, editorFileDeps);
    expect(r.ok).toBe(true);
    expect(writesOf(A)).toBe(1);
  });
});
