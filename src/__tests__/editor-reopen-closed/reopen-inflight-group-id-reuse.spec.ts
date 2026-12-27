// @vitest-environment jsdom
// BDD: editor-reopen-closed / ⇧⌘T 读盘在途时原编辑器组被关、同 id 的新组被拆出 → 重开的编辑器仍不落进这个无关的新组。
// 场景:editor:2 里关掉 C(组里还有 B,条目记着 editor:2);按 ⇧⌘T(C 读盘在途)期间用户关掉 editor:2,又从 editor 拆出一个组
// (组 id 按最小空号复用,仍是 editor:2),再回到 editor。期望:C 读完落到当前活动组 editor,不进新的 editor:2 ——
// 与栈里条目的处理(forgetRecentlyClosedGroups:组关掉即不再记那个组)同一规则;VSCode 重新打开总落在活动组。(边界审计第 246 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { reopenClosedEditor } from '../../panels/Editor/reopen-closed-editor';
import { clearRecentlyClosedEditors } from '../../panels/Editor/recently-closed-editors';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import type { EditorFileDeps } from '../../panels/Editor/editor-file-actions';

const A = '/w/a.ts';
const B = '/w/b.ts';
const C = '/w/c.ts';

const st = () => useEditorStore.getState();
const ids = (groupId: string): string[] => groupTabsOf(st(), groupId).map((t) => t.id);

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    mode: 'source',
    viewRefs: new Map(),
  });
  clearRecentlyClosedEditors();
  clearEditorViewStates();
});

it('读盘在途时原组被关、同 id 新组被拆出 → 重开的编辑器落到活动组,不进新组', async () => {
  st().openTab(createTab(A, 'disk a'));
  expect(st().splitGroup('editor', 'editor:2', A)).toBe(true);
  st().openTab(createTab(B, 'disk b'), { groupId: 'editor:2' });
  st().openTab(createTab(C, 'disk c'), { groupId: 'editor:2' });
  st().closeTab(C, 'editor:2');
  await Promise.resolve();

  let resolveRead: (v: { ok: true; data: string }) => void = () => {};
  const readFile = vi.fn(() => new Promise<{ ok: true; data: string }>((r) => (resolveRead = r)));
  const deps = { readFile, fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
  const reopening = reopenClosedEditor(deps);
  expect(readFile).toHaveBeenCalledWith(C);

  st().removeGroup('editor:2', 'none');
  await Promise.resolve();
  expect(st().splitGroup('editor', 'editor:2', A)).toBe(true);
  st().setActiveGroup('editor');

  resolveRead({ ok: true, data: 'disk c' });
  await reopening;

  expect(ids('editor:2')).toEqual([A]);
  expect(ids('editor')).toContain(C);
});
