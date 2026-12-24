// @vitest-environment jsdom
// BDD: editor-groups / 第 142 轮复审:关闭组的再问循环里,「再问层自动收起」与「已保存成功」都不是同意丢弃 —— 之后(下一轮再问的框开着时)
// 又被输入的文档不应随组静默关闭
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ writeFile: vi.fn() }));

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('@/panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      // 磁盘内容 = 打开时的内容
      readFile: vi.fn(async (p: string) => ({ ok: true, data: p.slice(-4, -3) })),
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
const C = '/w/c.ts';
const D = '/w/d.ts';
const st = () => useEditorStore.getState();
const api = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
const dlgs = () => [...document.querySelectorAll<HTMLElement>('[role=dialog], [role=alertdialog]')].map((d) => d.textContent ?? '').join('|');
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const settledOf = (v: unknown) => Promise.race([Promise.resolve(v), new Promise<'pending'>((r) => setTimeout(() => r('pending'), 60))]);
const click = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name }));
  await tick();
};

/** editor: A;editor:2: B C D(活动组)。 */
beforeEach(() => {
  setLocale('en');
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
  st().openTab(createTab(A, 'a'));
  st().splitGroup('editor', 'editor:2', null);
  for (const p of [B, C, D]) st().openTab(createTab(p, p.slice(-4, -3)));
  render(
    <div>
      <EditorPanel api={api('editor')} />
      <EditorPanel api={api('editor:2')} />
    </div>,
  );
});
afterEach(() => cleanup());

describe('关闭编辑器组:再问循环里没被同意丢弃的文档', () => {
  it('再问 c.ts 的框因它在别处存好而自动收起 → 接着问 d.ts 时 c.ts 又被输入 →「不保存」后不应放行,应再问 c.ts', async () => {
    act(() => st().updateContent(B, 'b!'));
    await tick();
    let verdict: boolean | Promise<boolean> = false;
    act(() => { verdict = editorGroupCloseGuard('editor:2'); });
    await tick();
    act(() => st().updateContent(C, 'c!'));
    await click("Don't Save");
    expect(dlgs()).toContain('c.ts');
    act(() => st().updateContent(D, 'd!'));
    act(() => st().markSaved(C));
    await tick();
    expect(dlgs()).toContain('d.ts');
    expect(dlgs()).not.toContain('c.ts');
    act(() => st().updateContent(C, 'c again'));
    await click("Don't Save");
    const settled = await settledOf(verdict);
    expect({ approved: settled === true, asked: dlgs().includes('c.ts') }).toEqual({ approved: false, asked: true });
  });

  it('第一轮「保存」写成 b.ts → 再问 c.ts 的框开着时 b.ts 又被输入 →「不保存」后不应带着 b.ts 的新输入放行', async () => {
    act(() => st().updateContent(B, 'b!'));
    await tick();
    let verdict: boolean | Promise<boolean> = false;
    act(() => { verdict = editorGroupCloseGuard('editor:2'); });
    await tick();
    act(() => st().updateContent(C, 'c!'));
    await click('Save');
    expect(mocks.writeFile.mock.calls.map((c) => c[0])).toEqual([B]);
    expect(dlgs()).toContain('c.ts');
    act(() => st().updateContent(B, 'b typed again'));
    await click("Don't Save");
    const settled = await settledOf(verdict);
    expect({ approved: settled === true, bDirty: st().tabs.find((t) => t.id === B)?.dirty }).toEqual({ approved: false, bDirty: true });
  });
});
