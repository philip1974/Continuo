// @vitest-environment jsdom
// BDD: 编辑器组 / 关组的「是否保存」框因列出的另一个文件在别处存好而自动收起时,列出的 a 已移到别的组(仍脏)——自动收起不算问过 a;
// 之后再问别的文件的框开着时 a 移回本组(又只在本组、仍脏),关组前应再问 a,不能无提示随组关掉(边界审计第 217 轮)。
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';
import { createTab, groupTabsOf, useEditorStore } from '@/stores/editor.store';
import { EditorPanel } from '@/panels/Editor/EditorPanel';
import { closeEditorGroup } from '@/panels/Editor/editor-commands';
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
const C = '/work/c.txt';
const Z = '/work/z.txt';
let dock: DockviewComponent;
const st = () => useEditorStore.getState();
const DONT = () => t('dialog.unsaved_close.dont_save');
const dlgText = () =>
  [...document.querySelectorAll<HTMLElement>('[role=dialog], [role=alertdialog]')].map((d) => d.textContent ?? '').join('|');
const settle = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
};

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

async function setup(): Promise<void> {
  for (const p of [A, C]) st().openTab(createTab(p, 'orig'));
  st().openTab(createTab(Z, 'orig'));
  st().splitGroup('editor', 'g2', Z); // z 同时在 editor 与 g2
  useEditorStore.setState({ activeGroupId: 'editor' });
  st().updateContent(A, 'a!');
  st().updateContent(C, 'c!');
  st().updateContent(Z, 'z!');
  render(<EditorPanel />);
  await screen.findByTestId('code-editor');
}

describe('关组框自动收起时移走的脏文档被记作已问过', () => {
  it('a 移走后框因 c 存好而收起;再问 z 的框开着时 a 移回本组 → 关组前应问到 a', async () => {
    await setup();
    let pending: Promise<void> | undefined;
    act(() => {
      pending = closeEditorGroup('editor');
    });
    await vi.waitFor(() => expect(dlgText()).toContain('a.txt'));
    expect(dlgText()).toContain('c.txt');
    act(() => {
      st().moveTab(A, 'editor', 'g2');
    });
    act(() => st().closeTab(Z, 'g2')); // z 现在只在本组,仍脏
    act(() => st().markSaved(C, 'c!'));
    // 第一个框收起;第二个框问 z
    await vi.waitFor(() => expect(dlgText()).toContain('z.txt'));
    expect(dlgText()).not.toContain('a.txt');
    act(() => {
      st().moveTab(A, 'g2', 'editor');
    });
    await settle();
    expect(groupTabsOf(st(), 'editor').map((x) => x.id)).toContain(A);
    expect(st().tabs.find((x) => x.id === A)?.dirty).toBe(true);
    act(() => screen.getByRole('button', { name: DONT() }).click());
    await settle();
    // a 没被问过(第一个框自动收起时它已不在本组),现在仍脏、只在本组:不能无提示随组关掉
    await vi.waitFor(() => expect(dlgText()).toContain('a.txt'));
    expect(st().tabs.find((x) => x.id === A)?.dirty).toBe(true);
    void pending;
  });
});
