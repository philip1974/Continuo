// @vitest-environment jsdom
// BDD: editor-dirty-close / 单 tab 关闭框开着时被这批跳过的 tab 变脏;冲突框与写保护框并存时各收各的(边界审计第 138 轮复审)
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
const dlgs = () => [...document.querySelectorAll<HTMLElement>('[role=dialog], [role=alertdialog]')].map((d) => d.textContent ?? '');
const findDlg = () => vi.waitFor(() => { const d = dlg(); if (!d) throw new Error('no dialog'); return d; });
const btn = (name: string) => screen.getByRole('button', { name });


describe('单个 tab 的关闭确认框(批量关闭里只有一个脏的)开着时', () => {
  for (const order of ['late-before', 'late-after'] as const) {
    it(`没列进框的干净 tab 变脏(${order})→ 点「不保存」不应静默关掉它`, async () => {
      if (order === 'late-before') st().openTab(createTab(C, 'c'));
      st().openTab(createTab(A, 'a'));
      if (order === 'late-after') st().openTab(createTab(C, 'c'));
      st().updateContent(A, 'a!');
      render(<EditorPanel />);
      await screen.findByTestId('code-editor');
      act(() => closeActiveGroupEditors('all'));
      const dialog = await findDlg();
      expect(dialog.textContent).not.toContain('c.txt');
      act(() => st().updateContent(C, 'c late'));
      await act(async () => { fireEvent.click(btn(t('dialog.unsaved_close.dont_save'))); });
      await tick();
      const after = dlgs().join('|');
      expect(groupTabsOf(st(), 'editor').some((x) => x.id === C) || after.includes('c.txt')).toBe(true);
    });
  }

  it('合并框正常「不保存」(无迟到)→ 全部关闭、不写盘', async () => {
    st().openTab(createTab(A, 'a'));
    st().openTab(createTab(B, 'b'));
    st().openTab(createTab(C, 'c'));
    st().updateContent(A, 'a!');
    st().updateContent(B, 'b!');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveGroupEditors('all'));
    await findDlg();
    await act(async () => { fireEvent.click(btn(t('dialog.unsaved_close.dont_save'))); });
    await tick();
    expect({ tabs: st().tabs.length, writes: mocks.writeFile.mock.calls.length, open: dlgs().length }).toEqual({ tabs: 0, writes: 0, open: 0 });
  });

  it('合并框「不保存」后迟到的 C 弹单框,点取消 → C 的内容还在、无写盘', async () => {
    st().openTab(createTab(A, 'a'));
    st().openTab(createTab(B, 'b'));
    st().openTab(createTab(C, 'c'));
    st().updateContent(A, 'a!');
    st().updateContent(B, 'b!');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveGroupEditors('all'));
    await findDlg();
    act(() => st().updateContent(C, 'c late'));
    await act(async () => { fireEvent.click(btn(t('dialog.unsaved_close.dont_save'))); });
    await tick();
    expect(dlgs().join('|')).toContain('c.txt');
    await act(async () => { fireEvent.click(btn(t('common.cancel'))); });
    await tick();
    expect({ c: tabOf(C)?.content, writes: mocks.writeFile.mock.calls.length, open: dlgs().length }).toEqual({ c: 'c late', writes: 0, open: 0 });
  });
});

describe('冲突 / 写保护框', () => {
  it('关闭脏 tab → 保存 → 冲突框(带 batch)→ 点「覆盖」:只写一次、tab 关闭、无残留框', async () => {
    st().openTab(createTab(A, 'orig'));
    st().updateContent(A, 'mine');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveEditor());
    await findDlg();
    await act(async () => { fireEvent.click(btn(t('common.save'))); });
    await tick();
    expect(dlgs().join('|')).toContain(t('panels.editor.disk_changed_confirm'));
    await act(async () => { fireEvent.click(btn(t('panels.editor.disk_changed_confirm'))); });
    await tick();
    expect({ writes: mocks.writeFile.mock.calls.length, tab: tabOf(A) !== undefined, open: dlgs().length, errors: mocks.notifyError.mock.calls.length }).toEqual({ writes: 1, tab: false, open: 0, errors: 0 });
  });

  it('带 batch 的冲突框开着时文档在别处保存干净 → 框收起并关闭 tab(一次),不写盘', async () => {
    st().openTab(createTab(A, 'orig'));
    st().openTab(createTab(B, 'theirs'));
    st().switchTab(A);
    st().updateContent(A, 'mine');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveEditor());
    await findDlg();
    await act(async () => { fireEvent.click(btn(t('common.save'))); });
    await tick();
    expect(dlgs()).toHaveLength(1);
    act(() => st().markSaved(A));
    await tick();
    expect({ writes: mocks.writeFile.mock.calls.length, a: tabOf(A) !== undefined, b: tabOf(B) !== undefined, open: dlgs().length }).toEqual({ writes: 0, a: false, b: true, open: 0 });
  });

  it('写保护框:点覆盖 → 强制写成功,只再写一次', async () => {
    st().openTab(createTab(A, 'theirs'));
    st().updateContent(A, 'mine');
    mocks.writeFile.mockResolvedValueOnce({ ok: false, code: 'FS_READONLY', message: 'ro' });
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    await act(async () => { await saveActiveEditor(); });
    await tick();
    const texts = dlgs();
    expect(texts).toHaveLength(1);
    await act(async () => { fireEvent.click(btn(t('panels.editor.readonly_confirm'))); });
    await tick();
    expect({ writes: mocks.writeFile.mock.calls.length, dirty: tabOf(A)?.dirty, open: dlgs().length }).toEqual({ writes: 2, dirty: false, open: 0 });
  });

  it('同时有冲突框(A)与写保护框(B)时,A 在别处保存干净 → 不应连 B 的写保护框一起收掉', async () => {
    st().openTab(createTab(A, 'orig'));
    st().openTab(createTab(B, 'b'));
    st().updateContent(A, 'mine');
    st().updateContent(B, 'b!');
    mocks.readFile.mockImplementation(async (p: string) => ({ ok: true, data: p === B ? 'b' : 'theirs' }));
    mocks.writeFile.mockResolvedValue({ ok: false, code: 'FS_READONLY', message: 'ro' });
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => st().switchTab(A));
    await act(async () => { await saveActiveEditor(); });
    await tick();
    act(() => st().switchTab(B));
    await act(async () => { await saveActiveEditor(); });
    await tick();
    const both = dlgs().length;
    act(() => st().markSaved(A));
    await tick();
    expect({ both, after: dlgs().length, bDirty: tabOf(B)?.dirty }).toEqual({ both: 2, after: 1, bDirty: true });
  });
});
