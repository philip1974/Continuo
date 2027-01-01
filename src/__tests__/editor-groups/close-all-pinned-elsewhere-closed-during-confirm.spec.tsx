// @vitest-environment jsdom
// BDD: editor-groups / 全部关闭确认框开着时别组固定的共有脏文档被关 → 再问一次(边界审计第 191 轮)
// 「全部关闭」不关固定的 tab:文档在某组固定 → 发起时算「留下」,不问。框开着时它在固定的那组(如 popout 子窗里的组)被关 ——
// 仍在本组,不必确认 —— 之后点「不保存」:本组里它的 tab 按发起时的计划关掉,这个没问过的脏文档随之关闭、未保存的修改丢失。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: 's' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, editorGroupsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { closeAllEditors } from '../../panels/Editor/editor-commands';
import { setLocale } from '../../i18n';

const SHARED = '/w/shared.ts';
const B = '/w/b.ts';
const st = () => useEditorStore.getState();
const api = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
const layout = () => editorGroupsOf(st()).map((g) => [g.id, ...g.tabIds]);

/** editor: SHARED;editor:2: SHARED(withB 时再加 B;活动组)。 */
function setup(withB: boolean): void {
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
  st().openTab(createTab(SHARED, 's'));
  st().splitGroup('editor', 'editor:2', SHARED);
  if (withB) st().openTab(createTab(B, 'b'));
  render(
    <div>
      <EditorPanel api={api('editor')} />
      <EditorPanel api={api('editor:2')} />
    </div>,
  );
}

beforeEach(() => setLocale('en'));
afterEach(() => cleanup());

const dialogText = () => document.querySelector('[role=dialog], [role=alertdialog]')?.textContent ?? '';

describe('全部关闭:确认框开着时在别的组固定着的脏文档在那个组被关', () => {
  it('框只列 B;框开着时 SHARED 在固定它的组被关 → 点「不保存」后 SHARED 不会没问过就关掉(留下,或按它再问)', async () => {
    setup(true);
    act(() => {
      st().pinEditor(SHARED, 'editor');
      st().updateContent(SHARED, 's-mine');
      st().updateContent(B, 'b-mine');
    });
    expect(layout()).toEqual([['editor', SHARED], ['editor:2', SHARED, B]]);
    let done = false;
    act(() => {
      void closeAllEditors(false).then(() => (done = true));
    });
    const dont = await screen.findByRole('button', { name: "Don't Save" });
    expect(dialogText()).not.toContain('shared.ts');
    act(() => st().closeTab(SHARED, 'editor'));
    expect(st().tabs.find((t) => t.id === SHARED)?.dirty).toBe(true);
    fireEvent.click(dont);
    await waitFor(() => expect(done || dialogText().includes('shared.ts')).toBe(true));
    const shared = st().tabs.find((t) => t.id === SHARED);
    expect(shared?.content, '没问过 SHARED 就把它关了,未保存的修改丢失').toBe('s-mine');
  });
});
