// @vitest-environment jsdom
// BDD: editor-dirty-close / 第 139 轮复审:单框「不保存」来回问、单框「保存」静默关掉迟到变脏的 tab、冲突框「放弃更改」读盘在途输入
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { EditorPanel } from '@/panels/Editor/EditorPanel';
import { closeActiveEditor, closeActiveGroupEditors } from '@/panels/Editor/editor-commands';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';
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



const DONT = () => t('dialog.unsaved_close.dont_save');
const snapshot = () => ({ tabs: st().tabs.map((x) => x.id), open: dlgs().length, writes: mocks.writeFile.mock.calls.length });

describe('批量关闭:关闭前复查没同意丢弃的脏 tab', () => {
  it('3a 单框 A 开着时 C 变脏 →「不保存」→ C 的框「不保存」→ 应全部关闭、不再问 A', async () => {
    st().openTab(createTab(C, 'c'));
    st().openTab(createTab(A, 'a'));
    st().updateContent(A, 'a!');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveGroupEditors('all'));
    await findDlg();
    act(() => st().updateContent(C, 'c late'));
    await act(async () => { fireEvent.click(btn(DONT())); });
    await tick();
    expect(dlgs().join('|')).toContain('c.txt');
    await act(async () => { fireEvent.click(btn(DONT())); });
    await tick();
    expect({ ...snapshot(), text: dlgs().join('|') }).toEqual({ tabs: [], open: 0, writes: 0, text: '' });
  });

  it('3a2 来回问是否有尽头:连点 8 次「不保存」后应已全部关闭', async () => {
    st().openTab(createTab(C, 'c'));
    st().openTab(createTab(A, 'a'));
    st().updateContent(A, 'a!');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveGroupEditors('all'));
    await findDlg();
    act(() => st().updateContent(C, 'c late'));
    const seen: string[] = [];
    for (let i = 0; i < 8 && dlg(); i += 1) {
      seen.push(/a\.txt/.test(dlg()!.textContent ?? '') ? 'A' : 'C');
      await act(async () => { fireEvent.click(btn(DONT())); });
      await tick();
    }
    expect({ seen: seen.join(''), tabs: st().tabs.length }).toEqual({ seen: 'AC', tabs: 0 });
  });

  it('3b 合并框(A、B)开着时 C 变脏 →「不保存」→ C 的框「不保存」→ 应全部关闭、不再问 A / B', async () => {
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
    await act(async () => { fireEvent.click(btn(DONT())); });
    await tick();
    expect(dlgs().join('|')).toContain('c.txt');
    await act(async () => { fireEvent.click(btn(DONT())); });
    await tick();
    expect({ ...snapshot(), text: dlgs().join('|') }).toEqual({ tabs: [], open: 0, writes: 0, text: '' });
  });

  it('3d 单框 A 开着时 C 变脏 →「保存」→ C 不应被静默关掉', async () => {
    st().openTab(createTab(C, 'c'));
    st().openTab(createTab(A, 'theirs'));
    st().updateContent(A, 'a!');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveGroupEditors('all'));
    await findDlg();
    act(() => st().updateContent(C, 'c late'));
    await act(async () => { fireEvent.click(btn(t('common.save'))); });
    await tick();
    expect(tabOf(C)?.content === 'c late' || dlgs().join('|').includes('c.txt')).toBe(true);
  });

});

describe('冲突框「放弃更改并重新加载」读盘在途时输入', () => {
  it('1a 来自关闭批次:读盘期间输入 → 不应把 tab 连同新输入关掉', async () => {
    st().openTab(createTab(A, 'orig'));
    st().updateContent(A, 'mine');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveEditor());
    await findDlg();
    await act(async () => { fireEvent.click(btn(t('common.save'))); });
    await tick();
    expect(dlgs().join('|')).toContain(t('panels.editor.disk_changed_confirm'));
    let release!: (r: FsReadFileResult) => void;
    mocks.readFile.mockImplementationOnce(() => new Promise<FsReadFileResult>((res) => (release = res)));
    await act(async () => { fireEvent.click(btn(t('panels.editor.disk_changed_revert'))); });
    act(() => st().updateContent(A, 'mine + typed while reading'));
    await act(async () => { release({ ok: true, data: 'theirs', encoding: 'utf8' }); });
    await tick();
    expect(tabOf(A)?.content === 'mine + typed while reading' || dlgs().join('|').includes('a.txt')).toBe(true);
  });

});

