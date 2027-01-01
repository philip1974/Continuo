// @vitest-environment jsdom
// BDD: editor-groups / 「全部关闭」确认框开着时,没列进框的文档才变脏:点「不保存」不丢弃它(边界审计第 135 轮)
// BDD: editor-groups —— 全部关闭 / 关闭编辑器组时选「保存」:无标题的另存后照常关、一个保存失败不影响其余(VSCode AbstractCloseAllAction)
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
import { closeAllEditors } from '../../panels/Editor/editor-commands';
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
afterEach(() => cleanup());

// 3:「全部关闭」(跨组)确认框开着时,未列入框的干净文档在另一个组(popout 子窗:主窗的 Modal 不拦它)里被编辑变脏。
describe('3 全部关闭确认框开着时另一组里的干净文档变脏', () => {
  const B = '/w/b.ts';
  const mk = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
  async function setup() {
    st().openTab(createTab(A, 'a'));
    st().updateContent(A, 'a-dirty');
    st().splitGroup('editor', 'editor:2', null);
    st().openTab(createTab(B, 'b'), { groupId: 'editor:2' } as never);
    const g2 = groupTabsOf(st(), 'editor:2').map((x) => x.id);
    render(
      <div>
        <EditorPanel api={mk('editor')} />
        <EditorPanel api={mk('editor:2')} />
      </div>,
    );
    return g2;
  }
  it('点「不保存」:B 的迟到修改不应被静默丢弃(保留 tab 或再确认)', async () => {
    const g2 = await setup();
    expect(g2).toContain(B); // B 只在第二组
    expect(groupTabsOf(st(), 'editor').map((x) => x.id)).not.toContain(B);
    let p: Promise<void> | undefined;
    act(() => {
      p = closeAllEditors(true);
    });
    const dont = await screen.findByRole('button', { name: /Don.t Save/ });
    const listed = document.querySelector('[role=dialog], [role=alertdialog]')?.textContent ?? '';
    act(() => st().updateContent(B, 'late edit in popout'));
    expect(st().tabs.find((x) => x.id === B)?.dirty).toBe(true);
    fireEvent.click(dont);
    // 按 B 再问一次(第 137 轮:只留下不问的话,关闭组会毫无反应)
    await waitFor(() => expect(document.querySelector('[role=dialog], [role=alertdialog]')?.textContent ?? '').toContain('b.ts'));
    expect(listed.includes('b.ts')).toBe(false);
    expect(st().tabs.find((x) => x.id === B)?.content).toBe('late edit in popout');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await act(async () => {
      await p;
    });
    // 第二个框取消 → 整个关闭不执行
    expect({ tabs: st().tabs.map((x) => x.id).sort(), writes: mocks.writeFile.mock.calls.length }).toEqual({ tabs: [A, B], writes: 0 });
  });
});
