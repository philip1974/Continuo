// @vitest-environment jsdom
// BDD: editor-groups / 第 141 轮复审:关闭编辑器组的确认框因文档在别处存好而自动收起 ≠ 同意丢弃(第 140 轮单框修复的兄弟入口)
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ writeFile: vi.fn(), settings: new Map<string, unknown>() }));

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(id: string, fallback: T) => (mocks.settings.has(id) ? (mocks.settings.get(id) as T) : fallback),
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('@/panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('@/panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async (p: string) => ({ ok: true, data: p.endsWith('a.ts') ? 'a' : p.endsWith('b.ts') ? 'b' : 'm' })),
      writeFile: mocks.writeFile,
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, useEditorStore } from '@/stores/editor.store';
import { EditorPanel } from '@/panels/Editor/EditorPanel';
import { editorGroupCloseGuard } from '@/panels/Editor/editor-commands';
import { setLocale } from '@/i18n';

const A = '/w/a.ts';
const B = '/w/b.ts';
const M = '/w/n.md';
const st = () => useEditorStore.getState();
const api = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
const dlgs = () => [...document.querySelectorAll<HTMLElement>('[role=dialog], [role=alertdialog]')].map((d) => d.textContent ?? '');
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

beforeEach(() => {
  setLocale('en');
  mocks.settings.clear();
  mocks.settings.set('files.autoSave', 'onFocusChange');
  mocks.writeFile.mockReset();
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
});
afterEach(() => cleanup());

describe('关闭编辑器组:确认框自动收起不算同意丢弃', () => {
  it('框只列 n.md(b.ts 关闭时自动保存);n.md 在别处存好 → 框自动收起 → b.ts 写盘期间 n.md 又被输入 → 不应放行关组', async () => {
    st().openTab(createTab(A, 'a'));
    st().splitGroup('editor', 'editor:2', null);
    st().openTab(createTab(M, 'm'));
    st().openTab(createTab(B, 'b'));
    st().updateContent(M, 'm!');
    st().updateContent(B, 'b!');
    render(
      <div>
        <EditorPanel api={api('editor')} />
        <EditorPanel api={api('editor:2')} />
      </div>,
    );
    await tick();
    let release!: () => void;
    mocks.writeFile.mockImplementationOnce(() => new Promise((res) => { release = () => res({ ok: true, data: undefined }); }));
    let verdict: boolean | Promise<boolean> = false;
    act(() => { verdict = editorGroupCloseGuard('editor:2'); });
    await tick();
    expect(dlgs().join('|')).toContain('n.md');
    expect(dlgs().join('|')).not.toContain('b.ts');
    act(() => st().markSaved(M));
    await tick();
    expect(dlgs()).toEqual([]);
    expect(mocks.writeFile.mock.calls.map((c) => c[0])).toEqual([B]);
    act(() => st().updateContent(M, 'typed again'));
    await act(async () => release());
    await tick();
    const settled = await Promise.race([Promise.resolve(verdict), new Promise<'pending'>((r) => setTimeout(() => r('pending'), 50))]);
    expect({ approved: settled === true, asked: dlgs().join('|').includes('n.md') }).toEqual({ approved: false, asked: true });
  });
});
