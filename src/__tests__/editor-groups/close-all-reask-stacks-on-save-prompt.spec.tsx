// @vitest-environment jsdom
// BDD: editor-groups / 全部关闭:保存失败的确认框开着时不再叠第二个询问(边界审计第 195 轮)
// 全部关闭:第一轮选「保存」遇写保护弹出覆盖确认框后,外层再问循环又为期间变成「随之关闭」的脏文档弹「是否保存」—— 两个框叠在一起
//(面板内的再问明确不把「是否保存」叠在覆盖 / 写保护确认框上:迟到的只留下)。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ disk: new Map<string, string>() }));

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
      readFile: vi.fn(async (p: string) => ({ ok: true, data: mocks.disk.get(p) ?? '' })),
      writeFile: vi.fn(async (p: string, data: string) => {
        if (p === '/w/k.ts') return { ok: false, code: 'FS_READONLY', message: 'ro' };
        mocks.disk.set(p, data);
        return { ok: true, data: undefined };
      }),
      stat: vi.fn(async () => ({ ok: false, code: 'FS_NOT_FOUND', message: 'x' })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { closeAllEditors } from '../../panels/Editor/editor-commands';
import { setLocale } from '../../i18n';

const K = '/w/k.ts';
const X = '/w/x.ts';
const B = '/w/b.ts';
const st = () => useEditorStore.getState();
const api = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
const openDialogs = (): string[] => [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].map((d) => d.textContent ?? '');
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(() => {
  setLocale('en');
  mocks.disk.clear();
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

describe('全部关闭:保存失败的覆盖确认框开着时不再叠「是否保存」', () => {
  it('K 写保护、X 在另一组固定;框开着时 X 在另一组被关 → 选「保存」后同一时刻至多一个确认框', async () => {
    // editor: K X(活动组);editor:2: X(固定) B
    for (const [id, c] of [[K, 'k'], [X, 'x'], [B, 'b']] as const) mocks.disk.set(id, c);
    st().openTab(createTab(K, 'k'));
    st().openTab(createTab(X, 'x'));
    st().splitGroup('editor', 'editor:2', X);
    st().openTab(createTab(B, 'b'));
    st().pinEditor(X, 'editor:2');
    st().setActiveGroup('editor');
    render(
      <div>
        <EditorPanel api={api('editor')} />
        <EditorPanel api={api('editor:2')} />
      </div>,
    );
    act(() => {
      st().updateContent(K, 'k-mine');
      st().updateContent(X, 'x-mine');
    });
    act(() => void closeAllEditors(false));
    const save = await screen.findByRole('button', { name: 'Save' });
    expect(openDialogs().join('|')).not.toContain('x.ts');
    act(() => st().closeTab(X, 'editor:2'));
    fireEvent.click(save);
    await settle();
    await settle();
    const open = openDialogs();
    expect(open.some((t) => t.includes('write-protected')), '写保护确认框应已弹出').toBe(true);
    expect(open.length, `同时开着的确认框:${open.map((t) => t.slice(0, 60)).join(' || ')}`).toBeLessThanOrEqual(1);
    expect(st().tabs.find((t) => t.id === X)?.dirty, 'X 没被问过,不能关').toBe(true);
  });
});
