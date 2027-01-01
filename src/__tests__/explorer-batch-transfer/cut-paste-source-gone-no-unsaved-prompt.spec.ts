// @vitest-environment jsdom
// BDD: explorer-batch-transfer / 剪切了 q.ts 与 x.ts,q.ts 随后被外部删除(文件监听尚未把它从剪贴板摘掉);目标目录里没有 x.ts,
// 但开着一个「已删除、有未保存修改」的 x.ts 编辑器,源 x.ts 也开着(移动会让它顶掉前者)。粘贴:期望直接报 q.ts 找不到、不弹「会替换未保存的编辑器」确认、
// 不移动任何项。现状:粘贴前只在要替换磁盘上的同名项时才探测源,这里没有磁盘同名项 → 不探测 → 先弹未保存确认,用户确认后才报
// q.ts 找不到、x.ts 也没移(问了一个不会执行的问题,同 ffaea868d 修的替换确认)。VSCode pasteFileHandler 对每个要粘贴的源先
// fileService.stat(Promise.all,任一源不在即整批报错),之后才做任何确认。(边界审计第 260 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { transferEntriesInto, type BatchTransferDeps } from '../../panels/Explorer/batch-transfer';
import { makeNamePicker } from '../../panels/Explorer/FolderTree';
import { createTab, unsavedTabsReplacedByMoves, useEditorStore } from '../../stores/editor.store';

type R<T> = { ok: true; data: T } | { ok: false; code: string; message: string };
const ok = <T,>(data: T): R<T> => ({ ok: true, data });
const notFound = <T,>(): R<T> => ({ ok: false, code: 'FS_NOT_FOUND', message: 'not found' });
const dirOf = (p: string): string => p.slice(0, p.lastIndexOf('/'));
const nameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

function reset(): void {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    stickyTabs: new Map(),
    previewTabs: new Map(),
    viewRefs: new Map(),
  });
}

function makeWorld(initial: readonly string[]) {
  const files = new Set(initial);
  const fs = {
    stat: vi.fn(async (p: string) =>
      files.has(p) ? ok({ mtimeMs: 1, size: 1, ino: [...files].indexOf(p) + 1, dev: 1 }) : notFound(),
    ),
    move: vi.fn(async (src: string, dest: string): Promise<R<undefined>> => {
      if (!files.has(src)) return notFound();
      if (files.has(dest)) return { ok: false, code: 'FS_EEXIST', message: 'exists' };
      files.delete(src);
      files.add(dest);
      return ok(undefined);
    }),
    copy: vi.fn(async (): Promise<R<undefined>> => ok(undefined)),
    trash: vi.fn(async (p: string): Promise<R<undefined>> => (files.delete(p) ? ok(undefined) : notFound())),
  };
  // 用户在「会替换未保存的编辑器」确认框里点了确认
  const confirmMoveOverUnsaved = vi.fn(async () => true);
  const onItemFailed = vi.fn();
  const deps: BatchTransferDeps = {
    fs: fs as unknown as BatchTransferDeps['fs'],
    makeUniqueDestPicker: async (dir) =>
      makeNamePicker(dir, new Set([...files].filter((p) => dirOf(p) === dir).map(nameOf))),
    refreshDir: () => {},
    refreshReplaced: () => {},
    onMoved: () => {},
    onItemFailed,
    onException: (err) => {
      throw err;
    },
    confirmMoveOverUnsaved,
    confirmOverwrite: vi.fn(async () => 'replace' as const),
  };
  return { files, fs, deps, confirmMoveOverUnsaved, onItemFailed };
}

describe('剪切粘贴:同批某个源已不在时不问是否顶掉未保存的编辑器', () => {
  beforeEach(reset);

  it('剪切 q.ts、x.ts,q.ts 已被外部删除,目标开着已删除且未保存的 x.ts → 报 q.ts 找不到,不弹未保存确认,不移动', async () => {
    const st = useEditorStore.getState();
    st.openTab(createTab('/w/dest/x.ts', 'old'));
    st.updateContent('/w/dest/x.ts', 'old // edited');
    st.markPathsDeleted(['/w/dest/x.ts']);
    st.openTab(createTab('/w/src/x.ts', 'new'));
    expect(unsavedTabsReplacedByMoves(useEditorStore.getState().tabs, [{ from: '/w/src/x.ts', to: '/w/dest/x.ts' }])).toHaveLength(1);

    const w = makeWorld(['/w/src/x.ts']);
    await transferEntriesInto('move', ['/w/src/q.ts', '/w/src/x.ts'], '/w/dest', w.deps);
    expect(w.onItemFailed).toHaveBeenCalledWith('/w/src/q.ts', 'FS_NOT_FOUND', expect.any(String));
    expect(w.confirmMoveOverUnsaved).not.toHaveBeenCalled();
    expect(w.fs.move).not.toHaveBeenCalled();
    expect([...w.files]).toEqual(['/w/src/x.ts']);
  });
});
