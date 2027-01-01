// @vitest-environment jsdom
// BDD: editor-groups / 全部关闭:确认后按此刻的状态重算,新变成随之关闭的脏文档再问(边界审计第 191 轮)
// 全部关闭不关固定的编辑器:文档在另一组固定着 → 发起时它不算「随之关闭」,确认框不列它。框开着时它在那个组(如 popout 子窗里的组)
// 被关掉 / 被拖走 —— 仍在本组,不必确认 —— 之后点「不保存」:按发起时算好的计划关掉本组里的它,未保存的修改从未被问到就丢失。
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
      readFile: vi.fn(async () => ({ ok: true, data: 'x' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { closeAllEditors } from '../../panels/Editor/editor-commands';
import { setLocale } from '../../i18n';

const SHARED = '/w/shared.ts';
const B = '/w/b.ts';
const C = '/w/c.ts';
const st = () => useEditorStore.getState();
const api = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
const dialogText = (): string =>
  [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].map((e) => e.textContent ?? '').join('|');

/** editor: SHARED B(活动组);editor:2: SHARED(固定)C。SHARED、B 都脏。返回确认框的「不保存」按钮与命令是否结束。 */
async function openCloseAllDialog(): Promise<{ readonly dont: HTMLElement; readonly done: () => boolean }> {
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
  st().openTab(createTab(C, 'c'));
  st().pinEditor(SHARED, 'editor:2');
  st().setActiveGroup('editor');
  st().openTab(createTab(B, 'b'));
  render(
    <div>
      <EditorPanel api={api('editor')} />
      <EditorPanel api={api('editor:2')} />
    </div>,
  );
  expect(st().groups.map((g) => g.tabIds)).toEqual([[SHARED, B], [SHARED, C]]);
  act(() => {
    st().updateContent(SHARED, 's-mine');
    st().updateContent(B, 'b-mine');
  });
  let finished = false;
  act(() => {
    void closeAllEditors(false).then(() => (finished = true));
  });
  const dont = await screen.findByRole('button', { name: "Don't Save" });
  expect(dialogText()).not.toContain('shared.ts');
  return { dont, done: () => finished };
}

/** 点「不保存」后:要么 SHARED 还开着,要么正在为它再问一次。 */
async function expectSharedNotDroppedUnasked(dont: HTMLElement, done: () => boolean): Promise<void> {
  expect(st().tabs.find((t) => t.id === SHARED)?.dirty).toBe(true);
  fireEvent.click(dont);
  await waitFor(() => expect(done() || dialogText().includes('shared.ts')).toBe(true));
  const open = st().tabs.some((t) => t.id === SHARED);
  expect(open || dialogText().includes('shared.ts'), '没问过 SHARED 就把它关掉').toBe(true);
}

beforeEach(() => setLocale('en'));
afterEach(() => cleanup());

describe('全部关闭:确认框开着时在别的组固定着的共有脏文档离开了那个组', () => {
  it('框只列 B;框开着时 SHARED 在固定它的组里被关 → 点「不保存」后 SHARED 的修改不随之丢掉(留下或再问)', async () => {
    const { dont, done } = await openCloseAllDialog();
    act(() => st().closeTab(SHARED, 'editor:2'));
    await expectSharedNotDroppedUnasked(dont, done);
  });

  it('框开着时 SHARED 从固定它的组被拖到本组(合并成一个 tab)→ 同上', async () => {
    const { dont, done } = await openCloseAllDialog();
    act(() => {
      st().moveTab(SHARED, 'editor:2', 'editor');
    });
    expect(st().groups.map((g) => g.tabIds)).toEqual([[SHARED, B], [C]]);
    await expectSharedNotDroppedUnasked(dont, done);
  });
});
