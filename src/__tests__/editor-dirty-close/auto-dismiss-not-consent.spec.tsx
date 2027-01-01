// @vitest-environment jsdom
// BDD: editor-dirty-close / 第 140 轮复审:单框因文档在别处存好而自动收起 ≠ 用户同意丢弃 —— 之后它又变脏,批末不应静默关掉
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { EditorPanel } from '@/panels/Editor/EditorPanel';
import { closeActiveGroupEditors } from '@/panels/Editor/editor-commands';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { setLocale, t } from '@/i18n';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

const mocks = vi.hoisted(() => ({ readFile: vi.fn(), writeFile: vi.fn() }));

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
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.txt';
const B = '/work/b.txt';
let dock: DockviewComponent;
const st = () => useEditorStore.getState();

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
const dlgs = () => [...document.querySelectorAll<HTMLElement>('[role=dialog], [role=alertdialog]')].map((d) => d.textContent ?? '');
const findDlg = () => vi.waitFor(() => { if (dlgs().length === 0) throw new Error('no dialog'); });

describe('批量关闭:确认框自动收起不算同意丢弃', () => {
  it('单框 A 因别处存好自动收起 → 迟到变脏的 B 的框开着时 A 又被输入 → B「不保存」→ 应确认 A,不静默关掉', async () => {
    st().openTab(createTab(B, 'b'));
    st().openTab(createTab(A, 'a'));
    st().updateContent(A, 'a!');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveGroupEditors('all'));
    await findDlg();
    expect(dlgs().join('|')).toContain('a.txt');
    act(() => st().updateContent(B, 'b late'));
    // A 在别处(另一个窗口 / 在途的保存)存好 → 它的框自动收起,轮到迟到变脏的 B
    act(() => st().markSaved(A));
    await tick();
    expect(dlgs().join('|')).toContain('b.txt');
    act(() => st().updateContent(A, 'a typed again'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('dialog.unsaved_close.dont_save') })); });
    await tick();
    expect({ aOpen: st().tabs.some((x) => x.id === A), asked: dlgs().join('|').includes('a.txt') }).toEqual({ aOpen: true, asked: true });
  });
});
