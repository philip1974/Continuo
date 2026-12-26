// @vitest-environment jsdom
// BDD: 编辑器组 / 关组的「是否保存」框开着时,唯一列出的脏文件移到别的组(仍脏,不再随本组关闭)→ 关组已不会丢任何修改,应同
// 「一个存好、另一个移走」一样收起并继续关组;此前按取消收起,组无声地不关(边界审计第 217 轮)。
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { EditorPanel } from '@/panels/Editor/EditorPanel';
import { closeEditorGroup } from '@/panels/Editor/editor-commands';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { setLocale } from '@/i18n';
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
const Z = '/work/z.txt';
let dock: DockviewComponent;
const st = () => useEditorStore.getState();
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
  for (const p of [A, B]) st().openTab(createTab(p, 'orig'));
  st().openTab(createTab(Z, 'orig'));
  st().splitGroup('editor', 'g2', Z);
  useEditorStore.setState({ activeGroupId: 'editor' });
  st().updateContent(A, 'a!');
  render(<EditorPanel />);
  await screen.findByTestId('code-editor');
}

describe('关组框开着时唯一列出的脏文件移到别的组', () => {
  it('a 移到 g2 后框收起、组关闭(b 随之关闭),a 在 g2 保持未保存', async () => {
    await setup();
    let pending: Promise<void> | undefined;
    act(() => {
      pending = closeEditorGroup('editor');
    });
    await vi.waitFor(() => expect(dlgText()).toContain('a.txt'));
    act(() => {
      st().moveTab(A, 'editor', 'g2');
    });
    await settle();
    await act(async () => {
      await pending;
    });
    expect(dlgText()).toBe('');
    expect(st().tabs.find((x) => x.id === A)?.dirty).toBe(true);
    expect(st().groups.map((g) => g.id)).not.toContain('editor');
    expect(st().tabs.some((x) => x.id === B)).toBe(false);
  });
});
