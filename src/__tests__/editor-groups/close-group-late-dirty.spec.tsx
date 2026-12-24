// @vitest-environment jsdom
// BDD: editor-groups / 关闭编辑器组的确认框开着时才变脏的文档:按新集合再问,不是毫无反应(边界审计第 137 轮复审)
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


describe('关闭编辑器组:确认框开着时才变脏的文档', () => {
  it('框只列 B;框开着时同组的干净文档 C 变脏 → 点「不保存」后按 C 再问一次;再点「不保存」才放行', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    let verdict: Promise<boolean> | boolean = true;
    act(() => {
      verdict = editorGroupCloseGuard('editor:2');
    });
    const dont = await screen.findByRole('button', { name: "Don't Save" });
    act(() => st().updateContent(C, 'late'));
    fireEvent.click(dont);
    await waitFor(() => expect(document.querySelector('[role=dialog], [role=alertdialog]')?.textContent ?? '').toContain('c.ts'));
    expect(st().tabs.find((t) => t.id === C)?.content).toBe('late');
    fireEvent.click(await screen.findByRole('button', { name: "Don't Save" }));
    expect(await verdict).toBe(true);
  });

  it('第二个框点取消 → 不关组,B、C 的修改都还在', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    let verdict: Promise<boolean> | boolean = true;
    act(() => {
      verdict = editorGroupCloseGuard('editor:2');
    });
    const dont = await screen.findByRole('button', { name: "Don't Save" });
    act(() => st().updateContent(C, 'late'));
    fireEvent.click(dont);
    await waitFor(() => expect(document.querySelector('[role=dialog], [role=alertdialog]')?.textContent ?? '').toContain('c.ts'));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await verdict).toBe(false);
    expect([st().tabs.find((t) => t.id === B)?.content, st().tabs.find((t) => t.id === C)?.content]).toEqual(['changed', 'late']);
  });
});
