// @vitest-environment jsdom
// BDD: editor-groups / 关闭组的再问:再问的框开着时又有别的变脏 → 继续问;已弹覆盖框时不叠「是否保存」(边界审计第 138 轮复审)
// BDD:关闭含脏文件的编辑器组(dock tab × 等所有 api.close 入口)照 VSCode 先确认保存:保存 / 不保存 / 取消,多个脏文件合并一个框;
// 取消 → 组不关;不保存 → 组关闭、脏文档随之关闭(不再移到相邻组);只为只在本组打开的文档确认。见同目录 README。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ writeFile: vi.fn() }));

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
      // 磁盘内容 = 打开时的内容(保存前比对磁盘未被外部修改)
      readFile: vi.fn(async (p: string) => ({ ok: true, data: p.endsWith('a.ts') ? 'a' : p.endsWith('b.ts') ? 'b' : 'c' })),
      writeFile: mocks.writeFile,
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { editorGroupCloseGuard } from '../../panels/Editor/editor-commands';
import { setLocale } from '../../i18n';

const A = '/w/a.ts';
const B = '/w/b.ts';
const C = '/w/c.ts';
const D = '/w/d.ts';
const st = () => useEditorStore.getState();

function api(id: string) {
  return { id, onDidLocationChange: () => ({ dispose: () => {} }) };
}

/** editor: A;editor:2: B C(活动组)。 */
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
  st().openTab(createTab(A, 'a'));
  st().splitGroup('editor', 'editor:2', null);
  st().openTab(createTab(B, 'b'));
  st().openTab(createTab(C, 'c'));
  st().openTab(createTab(D, 'c'));
  render(
    <div>
      <EditorPanel api={api('editor')} />
      <EditorPanel api={api('editor:2')} />
    </div>,
  );
}

beforeEach(() => {
  setLocale('en');
  mocks.writeFile.mockReset();
  mocks.writeFile.mockResolvedValue({ ok: true, data: undefined });
});
afterEach(() => cleanup());



const dialogText = (): string => document.querySelector('[role=dialog], [role=alertdialog]')?.textContent ?? '';

describe('关闭编辑器组:迟到变脏的再问', () => {
  it('第二个框开着时第三个文档 D 才变脏 → 「不保存」后应再问 D(不该带着没问过的 D 放行)', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    let verdict: Promise<boolean> | boolean = true;
    act(() => {
      verdict = editorGroupCloseGuard('editor:2');
    });
    const dont = await screen.findByRole('button', { name: "Don't Save" });
    act(() => st().updateContent(C, 'late'));
    fireEvent.click(dont);
    await waitFor(() => expect(dialogText()).toContain('c.ts'));
    act(() => st().updateContent(D, 'later'));
    fireEvent.click(await screen.findByRole('button', { name: "Don't Save" }));
    const settled = await Promise.race([
      Promise.resolve(verdict).then((v) => `verdict:${String(v)}`),
      waitFor(() => expect(dialogText()).toContain('d.ts')).then(() => 'asked-d'),
    ]);
    expect(settled).toBe('asked-d');
  });

  it('第一轮「保存」遇磁盘冲突弹覆盖框 + 有迟到变脏 → 不应同时叠两个框', async () => {
    setup();
    const { coApi } = await import('../../lib/co-api');
    vi.mocked(coApi.fs.readFile).mockImplementation(async (p: string) => ({ ok: true, data: p.endsWith('b.ts') ? 'EXTERNAL' : 'c' }) as never);
    act(() => st().updateContent(B, 'changed'));
    let verdict: Promise<boolean> | boolean = true;
    act(() => {
      verdict = editorGroupCloseGuard('editor:2');
    });
    const save = await screen.findByRole('button', { name: 'Save' });
    act(() => st().updateContent(C, 'late'));
    fireEvent.click(save);
    await waitFor(() => expect(dialogText()).not.toBe(''));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    const dialogs = [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].map((d) => d.textContent ?? '');
    void verdict;
    expect(dialogs).toHaveLength(1);
  });
});
