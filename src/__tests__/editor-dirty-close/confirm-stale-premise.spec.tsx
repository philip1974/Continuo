// @vitest-environment jsdom
// BDD: editor-dirty-close / 确认框开着时前提变了:冲突框在文档已于别处解决后收起;合并关闭框「不保存」不丢框里没列的新脏 tab(边界审计第 137 轮)
// r137b:编辑器确认框(冲突覆盖 / 关闭脏 tab / 组内批量关闭合并框)开着时前提改变。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';
import { createTab, groupTabsOf, useEditorStore } from '@/stores/editor.store';
import { EditorPanel } from '@/panels/Editor/EditorPanel';
import { closeActiveEditor, closeActiveGroupEditors, saveActiveEditor } from '@/panels/Editor/editor-commands';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { setLocale, t } from '@/i18n';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

const mocks = vi.hoisted(() => ({ readFile: vi.fn(), writeFile: vi.fn(), notifyError: vi.fn() }));

vi.mock('@/panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('@/panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: { readFile: mocks.readFile, writeFile: mocks.writeFile, onDirChanged: vi.fn(() => vi.fn()) },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('@/notifications/notify', () => ({
  notify: { warn: vi.fn(), error: mocks.notifyError, info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.txt';
const B = '/work/b.txt';
const C = '/work/c.txt';
let dock: DockviewComponent;
const st = () => useEditorStore.getState();
const tabOf = (id: string) => st().tabs.find((x) => x.id === id);

beforeEach(() => {
  vi.clearAllMocks();
  setLocale('zh');
  mocks.readFile.mockResolvedValue({ ok: true, data: 'theirs' });
  mocks.writeFile.mockResolvedValue({ ok: true, data: undefined });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    stickyTabs: new Map(),
    previewTabs: new Map(),
    tabMru: new Map(),
    mode: 'source',
    viewRefs: new Map(),
  });
  dock = createDock();
  dock.api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
  setDockApi(dock.api);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
});
afterEach(() => {
  cleanup();
  setDockApi(null);
  dock.dispose();
  vi.restoreAllMocks();
});

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const dlg = () => document.querySelector<HTMLElement>('[role=dialog], [role=alertdialog]');
const findDlg = () => vi.waitFor(() => { const d = dlg(); if (!d) throw new Error('no dialog'); return d; });
const btn = (name: string) => screen.getByRole('button', { name });

async function conflict() {
  st().openTab(createTab(A, 'orig'));
  st().updateContent(A, 'mine');
  render(<EditorPanel />);
  await screen.findByTestId('code-editor');
  await act(async () => {
    await saveActiveEditor();
  });
  return dlg()!;
}

describe('冲突覆盖确认框开着时', () => {
  it('b1 文档在别处被「放弃并重新加载」变干净 → 框应收起(VSCode onDidRevert / onDidSave 关掉冲突提示)', async () => {
    await conflict();
    act(() => st().reloadFromDisk(A, 'theirs', undefined, { discardChanges: true }));
    await tick();
    expect(tabOf(A)?.dirty).toBe(false);
    expect(dlg()).toBeNull();
  });

  it('b2 变干净后又输入;点「放弃更改并重新加载」丢的是框弹出后才有的输入(记录)', async () => {
    await conflict();
    act(() => st().reloadFromDisk(A, 'theirs', undefined, { discardChanges: true }));
    act(() => st().updateContent(A, 'theirs + new work'));
    await tick();
    const open = dlg() !== null;
    if (open) {
      await act(async () => { fireEvent.click(btn(t('panels.editor.disk_changed_revert'))); });
      await tick();
    }
    expect({ open, content: tabOf(A)?.content }).toEqual({ open: false, content: 'theirs + new work' });
  });

  it('b3 tab 已被关闭 → 点「覆盖」不写盘、不报错', async () => {
    await conflict();
    act(() => st().closeTab(A));
    await tick();
    const open = dlg() !== null;
    if (open) {
      await act(async () => { fireEvent.click(btn(t('panels.editor.disk_changed_confirm'))); });
      await tick();
    }
    expect({ writes: mocks.writeFile.mock.calls.length, errors: mocks.notifyError.mock.calls.length, open }).toEqual({ writes: 0, errors: 0, open: false });
  });
});

describe('关闭脏 tab 的确认框开着时', () => {
  it('a1 文档被别处保存干净 → 框自动收起并关闭 tab,不重复写', async () => {
    st().openTab(createTab(A, 'orig'));
    st().updateContent(A, 'mine');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveEditor());
    await findDlg();
    act(() => st().markSaved(A));
    await tick();
    expect({ open: dlg() !== null, tab: tabOf(A) !== undefined, writes: mocks.writeFile.mock.calls.length }).toEqual({ open: false, tab: false, writes: 0 });
  });

  it('a2 框开着时又输入(popout 同文档)→ 点「保存」写的是最新内容', async () => {
    st().openTab(createTab(A, 'orig'));
    st().updateContent(A, 'mine');
    mocks.readFile.mockResolvedValue({ ok: true, data: 'orig' });
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveEditor());
    await findDlg();
    act(() => st().updateContent(A, 'mine + more'));
    await act(async () => { fireEvent.click(btn(t('common.save'))); });
    await tick();
    expect(mocks.writeFile.mock.calls.map((c) => c[1])).toEqual(['mine + more']);
    expect(tabOf(A)).toBeUndefined();
  });
});

describe('组内批量关闭的合并框开着时', () => {
  it('m1 没列进框的干净 tab 变脏 → 点「不保存」不应静默丢弃它', async () => {
    st().openTab(createTab(A, 'a'));
    st().openTab(createTab(B, 'b'));
    st().openTab(createTab(C, 'c'));
    st().updateContent(A, 'a!');
    st().updateContent(B, 'b!');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveGroupEditors('all'));
    const dialog = await findDlg();
    const listedC = dialog.textContent?.includes('c.txt');
    act(() => st().updateContent(C, 'c late'));
    await act(async () => { fireEvent.click(btn(t('dialog.unsaved_close.dont_save'))); });
    await tick();
    const after = dlg()?.textContent ?? '';
    expect({
      listedC,
      keptOrAsked: groupTabsOf(st(), 'editor').some((x) => x.id === C) || after.includes('c.txt'),
    }).toEqual({ listedC: false, keptOrAsked: true });
  });
});
