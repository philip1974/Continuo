// @vitest-environment jsdom
// BDD: editor-groups / 因「保存期间又输入」留下的文档,在再问的框开着时已于别处存好 → 不再拦着关组(边界审计第 143 轮复审)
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

describe('关闭编辑器组:再问期间留下的文档在别处存好', () => {
  it('b.ts 保存期间又被输入(留下)→ 再问 c.ts 的框开着时 b.ts 在别处存好 → c.ts「不保存」后全部干净 / 已同意,应放行', async () => {
    act(() => st().updateContent(B, 'b!'));
    await tick();
    let release: (v: unknown) => void = () => {};
    mocks.writeFile.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    let verdict: boolean | Promise<boolean> = false;
    act(() => { verdict = editorGroupCloseGuard('editor:2'); });
    await tick();
    act(() => st().updateContent(C, 'c!'));
    await click('Save');
    act(() => st().updateContent(B, 'b typed during save'));
    await act(async () => { release({ ok: true, data: undefined }); });
    await tick();
    expect(dlgs()).toContain('c.ts');
    act(() => st().markSaved(B));
    await click("Don't Save");
    expect({ verdict: await settledOf(verdict), bDirty: st().tabs.find((t) => t.id === B)?.dirty }).toEqual({ verdict: true, bDirty: false });
  });
});
