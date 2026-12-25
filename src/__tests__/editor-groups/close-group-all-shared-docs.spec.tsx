// @vitest-environment jsdom
// BDD: editor-groups / 关闭没有独占文档的编辑器组:直接关闭,不死循环(边界审计第 191 轮)
// confirmExclusiveDocs 第一轮按空列表确认(立即通过)后「已问过」仍为空,下一轮又当成第一轮 → 只走微任务的死循环,渲染进程卡死。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 断路器:死循环只走微任务(定时器轮不到),每轮都会回写一次未上抛的输入 → 超过上限就抛错,让规范失败而不是挂住整个进程
const flushes = vi.hoisted(() => ({ n: 0 }));
vi.mock('../../panels/Editor/editor-writeback-registry', async (orig) => {
  const real = await orig<typeof import('../../panels/Editor/editor-writeback-registry')>();
  return {
    ...real,
    flushEditorWriteBacks: (ids: readonly string[]) => {
      flushes.n += 1;
      if (flushes.n > 200) throw new Error('confirm loop does not terminate');
      return real.flushEditorWriteBacks(ids);
    },
  };
});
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
      readFile: vi.fn(async () => ({ ok: true, data: 's' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, editorGroupsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { closeEditorGroup } from '../../panels/Editor/editor-commands';
import { setLocale } from '../../i18n';

const SHARED = '/w/shared.ts';
const B = '/w/b.ts';
const st = () => useEditorStore.getState();
const api = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
const layout = () => editorGroupsOf(st()).map((g) => [g.id, ...g.tabIds]);

/** editor: SHARED;editor:2: SHARED(withB 时再加 B;活动组)。 */
function setup(withB: boolean): void {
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
  if (withB) st().openTab(createTab(B, 'b'));
  render(
    <div>
      <EditorPanel api={api('editor')} />
      <EditorPanel api={api('editor:2')} />
    </div>,
  );
}

beforeEach(() => setLocale('en'));
afterEach(() => cleanup());

describe('关闭编辑器组:组里没有只在本组打开的文档', () => {
  it('两个组都只开着同一个文档 → 关闭编辑器组结束(不死循环),本组关闭、文档留在另一组', async () => {
    flushes.n = 0;
    setup(false);
    expect(layout()).toEqual([['editor', SHARED], ['editor:2', SHARED]]);
    let error: unknown = null;
    await act(async () => {
      await closeEditorGroup('editor:2').catch((e: unknown) => (error = e));
    });
    expect(error).toBeNull();
    expect(st().tabs.map((t) => t.id)).toEqual([SHARED]);
    expect(layout()).toEqual([['editor', SHARED]]);
  });

  it('共有的文档是脏的也一样(仍在另一组,不必确认)', async () => {
    flushes.n = 0;
    setup(false);
    act(() => st().updateContent(SHARED, 's-mine'));
    let error: unknown = null;
    await act(async () => {
      await closeEditorGroup('editor:2').catch((e: unknown) => (error = e));
    });
    expect(error).toBeNull();
    expect(st().tabs.map((t) => [t.id, t.dirty])).toEqual([[SHARED, true]]);
    expect(layout()).toEqual([['editor', SHARED]]);
  });
});
