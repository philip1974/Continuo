// @vitest-environment jsdom
// BDD: 编辑器关闭未保存确认 / 合并确认框列出的文件一个变干净、一个已不在 → 框收起(边界审计第 215 轮)
// 合并「是否保存」框开着时,框里列出的文件一个在别处存好(变干净)、另一个已不在本组(另存为 / 移动换了 id):
// 框里已没有任何未保存的修改,框应收起(全部变干净 / 全部不在时都会收起;两者混合时框残留,问的是 2 个已没有修改的文件)。
import { act, cleanup, render, screen } from '@testing-library/react';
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
vi.mock('@/panels/Editor/MilkdownEditor', () => ({ MilkdownEditor: () => <div data-testid="milkdown-editor" /> }));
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
const C = '/work/c.txt';
let dock: DockviewComponent;
const st = () => useEditorStore.getState();
const dlgText = () =>
  [...document.querySelectorAll<HTMLElement>('[role=dialog], [role=alertdialog]')].map((d) => d.textContent ?? '').join('|');

beforeEach(() => {
  setLocale('en');
  mocks.readFile.mockResolvedValue({ ok: true, data: 'orig' });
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

describe('合并确认框:列出的文件一个变干净、一个已不在 → 框收起', () => {
  it('a 在别处存好、c 被另存为到新路径后,不再残留「是否保存 2 个文件」', async () => {
    for (const p of [A, B, C]) st().openTab(createTab(p, 'orig'));
    st().updateContent(A, 'a!');
    st().updateContent(C, 'c!');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveGroupEditors('all'));
    await vi.waitFor(() => expect(dlgText()).toContain(t('dialog.unsaved_close.dont_save')));
    expect(dlgText()).toContain('a.txt');
    expect(dlgText()).toContain('c.txt');

    // 框开着时:a 的保存在别处写完(变干净);c 被另存为 / 移动到新路径(tab id 随路径换,本组已没有 c.txt)
    act(() => st().markSaved(A, 'a!'));
    expect(st().tabs.find((x) => x.id === A)?.dirty).toBe(false);
    act(() => st().renamePath(C, '/work/c2.txt'));
    expect(st().tabs.some((x) => x.id === C)).toBe(false);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    // 继续这批关闭:已干净的 a 关掉;c 换路径后不在这批里,保留(仍是脏的)
    expect(st().tabs.some((x) => x.id === A)).toBe(false);
    expect(st().tabs.find((x) => x.id === '/work/c2.txt')?.dirty).toBe(true);
    // 框里列出的 a.txt / c.txt 已没有可保存的修改 → 框应已收起
    expect(dlgText()).not.toContain(t('dialog.unsaved_close.dont_save'));
  });

  it('对照:两个都变干净 → 框收起', async () => {
    for (const p of [A, B, C]) st().openTab(createTab(p, 'orig'));
    st().updateContent(A, 'a!');
    st().updateContent(C, 'c!');
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    act(() => closeActiveGroupEditors('all'));
    await vi.waitFor(() => expect(dlgText()).toContain(t('dialog.unsaved_close.dont_save')));
    act(() => st().markSaved(A, 'a!'));
    act(() => st().markSaved(C, 'c!'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(dlgText()).not.toContain(t('dialog.unsaved_close.dont_save'));
  });
});
