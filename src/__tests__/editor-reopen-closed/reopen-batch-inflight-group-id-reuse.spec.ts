// @vitest-environment jsdom
// BDD: editor-reopen-closed / ⇧⌘T 一次重开一整批(同一同步轮里关掉的 C、D,都记着 editor:2);第一条(D)读盘在途时用户关掉 editor:2,
// 又从 editor 拆出一个组(组 id 按最小空号复用,仍是 editor:2),再回到 editor。期望:同批的 C 与 D 一样落到活动组 editor,不进这个
// 无关的新 editor:2 —— 与 d00aa9270 对「已出栈、读盘在途」条目的规则一致(组关掉即不再记那个组)。
// 现状:d00aa9270 只在 reopenEntry 开始处 holdReopeningEditor,同批里尚未轮到的条目已出栈却没被持有,关组时 forgetRecentlyClosedGroups
// 改不到它 → C 按旧 groupId 落进新拆出的 editor:2。
// VSCode 依据:重新打开最近关闭的编辑器不记原组,总落在活动组(HistoryService.doReopenLastClosedEditor)。(边界审计第 247 轮)(边界审计第 247 轮)
import { beforeEach, expect, it, vi } from 'vitest';
import { createTab, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { reopenClosedEditor } from '../../panels/Editor/reopen-closed-editor';
import { clearRecentlyClosedEditors, recentlyClosedEditorPaths } from '../../panels/Editor/recently-closed-editors';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import type { EditorFileDeps } from '../../panels/Editor/editor-file-actions';

const A = '/w/a.ts';
const B = '/w/b.ts';
const C = '/w/c.ts';
const D = '/w/d.ts';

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

it('同批重开:第一条读盘在途时原组被关、同 id 新组被拆出 → 同批其余条目也落到活动组', async () => {
  st().openTab(createTab(A, 'disk a'));
  expect(st().splitGroup('editor', 'editor:2', A)).toBe(true);
  for (const p of [B, C, D]) st().openTab(createTab(p, `disk ${p}`), { groupId: 'editor:2' });
  // 同一同步轮内关掉 C、D → 同一批
  st().closeTab(C, 'editor:2');
  st().closeTab(D, 'editor:2');
  await Promise.resolve();
  expect(recentlyClosedEditorPaths()).toEqual([C, D]);

  const pending: ((v: { ok: true; data: string }) => void)[] = [];
  const readFile = vi.fn(() => new Promise<{ ok: true; data: string }>((r) => pending.push(r)));
  const deps = { readFile, fs: { readFile, writeFile: vi.fn() } } as unknown as EditorFileDeps;
  const reopening = reopenClosedEditor(deps);
  expect(readFile).toHaveBeenCalledTimes(1);

  st().removeGroup('editor:2', 'none');
  await Promise.resolve();
  expect(st().splitGroup('editor', 'editor:2', A)).toBe(true);
  st().setActiveGroup('editor');

  pending.shift()!({ ok: true, data: 'disk d' });
  await vi.waitFor(() => expect(readFile).toHaveBeenCalledTimes(2));
  pending.shift()!({ ok: true, data: 'disk c' });
  await reopening;

  expect(ids('editor:2')).toEqual([A]);
  expect(ids('editor')).toEqual(expect.arrayContaining([C, D]));
});
