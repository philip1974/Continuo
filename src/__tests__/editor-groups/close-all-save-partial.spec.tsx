// BDD: editor-groups —— 全部关闭 / 关闭编辑器组时选「保存」:无标题的另存后照常关、一个保存失败不影响其余(VSCode AbstractCloseAllAction)
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ writeFile: vi.fn(), showSaveDialog: vi.fn(), notifySaveFailed: vi.fn() }));

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/notifications/notify-open-failed', async (orig) => ({
  ...(await orig<typeof import('@/notifications/notify-open-failed')>()),
  notifySaveFailed: mocks.notifySaveFailed,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async (p: string) => ({ ok: true, data: p.endsWith('a.ts') ? 'a' : 'b' })),
      writeFile: mocks.writeFile,
      showSaveDialog: mocks.showSaveDialog,
      stat: vi.fn(async () => ({ ok: false, code: 'FS_NOT_FOUND', message: 'x' })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { closeAllEditors, editorGroupCloseGuard } from '../../panels/Editor/editor-commands';
import { newUntitledFile } from '../../panels/Editor/untitled';
import { setLocale } from '../../i18n';

const A = '/w/a.ts';
const st = () => useEditorStore.getState();

beforeEach(() => {
  setLocale('en');
  mocks.writeFile.mockReset();
  mocks.writeFile.mockResolvedValue({ ok: true, data: undefined });
  mocks.showSaveDialog.mockReset();
  mocks.notifySaveFailed.mockReset();
  mocks.showSaveDialog.mockResolvedValue({ ok: true, data: '/w/saved.txt' });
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
});
afterEach(() => cleanup());

describe('关闭全部 / 关闭编辑器组时选「保存」', () => {
  it('全部关闭 + 改过的无标题文件 → 另存为后全部关闭', async () => {
    st().openTab(createTab(A, 'a'));
    const u = newUntitledFile();
    st().updateContent(u, 'hello');
    render(<EditorPanel api={{ id: 'editor', onDidLocationChange: () => ({ dispose: () => {} }) }} />);
    let p: Promise<void> | undefined;
    act(() => {
      p = closeAllEditors(false);
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await act(async () => {
      await p;
    });
    expect(mocks.showSaveDialog).toHaveBeenCalledTimes(1);
    expect(mocks.writeFile.mock.calls.map((c) => c[0])).toContain('/w/saved.txt');
    expect(groupTabsOf(st(), 'editor')).toEqual([]);
  });

  it('关闭编辑器组 + 组里只有改过的无标题文件 → 另存为后组关闭', async () => {
    st().openTab(createTab(A, 'a'));
    st().splitGroup('editor', 'editor:2', null);
    const u = newUntitledFile('editor:2');
    st().updateContent(u, 'hello');
    const mk = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
    render(
      <div>
        <EditorPanel api={mk('editor')} />
        <EditorPanel api={mk('editor:2')} />
      </div>,
    );
    let verdict: Promise<boolean> | boolean = false;
    act(() => {
      verdict = editorGroupCloseGuard('editor:2');
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    let res: boolean | undefined;
    await act(async () => {
      res = await verdict;
    });
    expect(res).toBe(true);
  });

  it('全部保存时一个写盘失败 → 其余照常保存并关闭,只留下失败的', async () => {
    st().openTab(createTab(A, 'a'));
    st().openTab(createTab('/w/b.ts', 'b'));
    st().openTab(createTab('/w/c.ts', 'b'));
    st().updateContent(A, 'a2');
    st().updateContent('/w/b.ts', 'b2');
    mocks.writeFile.mockImplementation(async (p: string) =>
      p === A ? { ok: false, code: 'FS_DENIED', message: 'denied' } : { ok: true, data: undefined },
    );
    render(<EditorPanel api={{ id: 'editor', onDidLocationChange: () => ({ dispose: () => {} }) }} />);
    let p: Promise<void> | undefined;
    act(() => {
      p = closeAllEditors(false);
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save All' }));
    await act(async () => {
      await p;
    });
    expect(mocks.writeFile.mock.calls.map((c) => c[0])).toEqual([A, '/w/b.ts']);
    expect(groupTabsOf(st(), 'editor').map((t) => `${t.id}:${t.dirty}`)).toEqual([`${A}:true`]);
  });

  // 已为第一个弹过写保护确认框:其余的按 code 提示(此前静默吞掉)
  it('两个都写保护 → 第一个弹框,第二个给提示;两个都留下', async () => {
    st().openTab(createTab(A, 'a'));
    st().openTab(createTab('/w/b.ts', 'b'));
    st().updateContent(A, 'a2');
    st().updateContent('/w/b.ts', 'b2');
    mocks.writeFile.mockResolvedValue({ ok: false, code: 'FS_READONLY', message: 'ro' });
    render(<EditorPanel api={{ id: 'editor', onDidLocationChange: () => ({ dispose: () => {} }) }} />);
    let p: Promise<void> | undefined;
    act(() => {
      p = closeAllEditors(false);
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save All' }));
    await act(async () => {
      await p;
    });
    expect(mocks.notifySaveFailed).toHaveBeenCalledTimes(1);
    expect(mocks.notifySaveFailed.mock.calls[0]![3]).toBe('/w/b.ts');
    expect(groupTabsOf(st(), 'editor').map((t) => t.id)).toEqual([A, '/w/b.ts']);
  });
});
