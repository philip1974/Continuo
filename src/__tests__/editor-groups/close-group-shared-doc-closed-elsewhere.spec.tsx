// @vitest-environment jsdom
// BDD: editor-groups / 关组确认框开着时共有的脏文档在别组被关 → 再问一次(边界审计第 190 轮)
// 确认框只列发起时「只在本组打开」的脏文档;共有的脏文档不问。框开着时它在另一组(如 popout 子窗里的组)被关 —— 仍在本组,不必确认 ——
// 之后点「不保存」:组关闭,这个没问过的脏文档随之关闭、未保存的修改丢失。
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
      readFile: vi.fn(async (p: string) => ({ ok: true, data: p.endsWith('shared.ts') ? 's' : 'b' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { editorGroupCloseGuard } from '../../panels/Editor/editor-commands';
import { setLocale } from '../../i18n';

const SHARED = '/w/shared.ts';
const B = '/w/b.ts';
const st = () => useEditorStore.getState();
const api = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });

/** editor: SHARED;editor:2: SHARED B(活动组)。 */
function setup(): void {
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
  st().openTab(createTab(B, 'b'));
  render(
    <div>
      <EditorPanel api={api('editor')} />
      <EditorPanel api={api('editor:2')} />
    </div>,
  );
}

beforeEach(() => setLocale('en'));
afterEach(() => cleanup());

describe('关闭编辑器组:确认框开着时共有的脏文档在另一组被关', () => {
  it('框只列 B;框开着时 SHARED 在另一组被关 → 点「不保存」后不放行(或按 SHARED 再问),SHARED 的修改不随组丢掉', async () => {
    setup();
    expect(st().groups.map((g) => g.tabIds)).toEqual([[SHARED], [SHARED, B]]);
    act(() => {
      st().updateContent(SHARED, 's-mine');
      st().updateContent(B, 'b-mine');
    });
    let verdict: Promise<boolean> | boolean = true;
    act(() => {
      verdict = editorGroupCloseGuard('editor:2');
    });
    const dont = await screen.findByRole('button', { name: "Don't Save" });
    expect(document.querySelector('[role=dialog], [role=alertdialog]')?.textContent ?? '').not.toContain('shared.ts');
    act(() => st().closeTab(SHARED, 'editor'));
    expect(st().tabs.find((t) => t.id === SHARED)?.dirty).toBe(true);
    fireEvent.click(dont);
    let settled: boolean | 'pending' = 'pending';
    void Promise.resolve(verdict).then((v) => (settled = v));
    await waitFor(() => {
      const asksShared = (document.querySelector('[role=dialog], [role=alertdialog]')?.textContent ?? '').includes('shared.ts');
      expect(asksShared || settled !== 'pending').toBe(true);
    });
    expect(settled, '没问过 SHARED 就放行关组(随后 removeGroup 关掉它)').not.toBe(true);
  });
});
