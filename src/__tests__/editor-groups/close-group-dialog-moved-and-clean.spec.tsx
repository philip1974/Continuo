// @vitest-environment jsdom
// BDD: 编辑器组 / 关闭编辑器组的「是否保存」框开着时,列出的文件一个在别处存好、另一个移到别的组(仍脏,不再随本组关闭)
// → 框里已没有会随关组丢掉的修改,应同合并框(按本组看已不在)一样收起并继续关组;之前框残留,问的是两个关组不会丢的文件(边界审计第 216 轮)。
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { EditorPanel } from '@/panels/Editor/EditorPanel';
import { closeActiveGroupEditors, closeEditorGroup } from '@/panels/Editor/editor-commands';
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
  for (const p of [A, B, C]) st().openTab(createTab(p, 'orig'));
  // 第二个组 g2(只有 z.txt),活动组回到 editor
  st().openTab(createTab(Z, 'orig'));
  st().splitGroup('editor', 'g2', Z);
  useEditorStore.setState({ activeGroupId: 'editor' });
  st().updateContent(A, 'a!');
  st().updateContent(C, 'c!');
  render(<EditorPanel />);
  await screen.findByTestId('code-editor');
}

describe('关闭组的确认框:列出的一个变干净、另一个移到别的组 → 框收起', () => {
  it('a 在别处存好、c 移到 g2(仍脏)后,框收起、组关闭,c 在 g2 保持未保存', async () => {
    await setup();
    let pending: Promise<void> | undefined;
    act(() => {
      pending = closeEditorGroup('editor');
    });
    await vi.waitFor(() => expect(dlgText()).toContain(DONT()));
    expect(dlgText()).toContain('a.txt');
    expect(dlgText()).toContain('c.txt');

    act(() => st().moveTab(C, 'editor', 'g2'));
    act(() => st().markSaved(A, 'a!'));
    await settle();

    // c 已不随本组关闭(只在 g2),a 已干净:关组不会丢任何修改
    expect(st().tabs.find((x) => x.id === C)?.dirty).toBe(true);
    expect(dlgText()).not.toContain(DONT());
    await act(async () => {
      await pending;
    });
    expect(st().tabs.some((x) => x.id === A)).toBe(false);
    expect(st().tabs.find((x) => x.id === C)?.dirty).toBe(true);
  });

  it('对照:同样的变化发生在组内「全部关闭」的合并框上 → 框收起', async () => {
    await setup();
    act(() => closeActiveGroupEditors('all'));
    await vi.waitFor(() => expect(dlgText()).toContain(DONT()));
    act(() => st().moveTab(C, 'editor', 'g2'));
    act(() => st().markSaved(A, 'a!'));
    await settle();
    expect(dlgText()).not.toContain(DONT());
    expect(st().tabs.find((x) => x.id === C)?.dirty).toBe(true);
  });
});
