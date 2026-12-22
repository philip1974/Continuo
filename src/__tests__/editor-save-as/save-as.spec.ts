// 另存为流程(行为见同目录 README)。被测:panels/Editor/save-as.ts、stores/editor.store.ts retargetTab、navigation-history。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, groupPreviewTabIdOf, useEditorStore, type EditorTab } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { saveAsDefaultPath, saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';
import { suggestedUntitledFileName } from '../../panels/Editor/untitled';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';
import {
  installNavigationHistory,
  navigationStack,
  resetNavigationHistory,
} from '../../panels/Editor/navigation-history';

const A = '/work/a.ts';
const B = '/work/b.ts';

function tab(path: string, content: string, originalContent = content): EditorTab {
  return { ...createTab(path, originalContent), content, dirty: content !== originalContent };
}

function deps(
  picked: string | null,
  write: SaveAsDeps['writeFile'] = async () => ({ ok: true, data: undefined }),
  read: SaveAsDeps['readFile'] = async () => ({ ok: false, code: 'FS_IO', message: 'unused' }),
) {
  return {
    showSaveDialog: vi.fn(async (_p: string) => ({ ok: true as const, data: picked })),
    writeFile: vi.fn(write),
    copyFile: vi.fn<SaveAsDeps['copyFile']>(async () => ({ ok: true, data: undefined })),
    readFile: vi.fn(read),
  };
}

const ids = () => useEditorStore.getState().tabs.map((t) => t.id);
const get = (id: string) => useEditorStore.getState().tabs.find((t) => t.id === id);

beforeEach(() => {
  useEditorStore.setState({
    tabs: [tab(A, 'mine', 'orig'), tab('/work/c.ts', 'c')],
    activeTabId: A,
    groups: [{ id: PRIMARY_EDITOR_GROUP_ID, tabIds: [], activeTabId: null }],
    activeGroupId: PRIMARY_EDITOR_GROUP_ID,
    tabMru: new Map(),
    previewTabs: new Map(),
    mode: 'source',
  });
  useWorkspaceStore.setState({ root: '/work' });
});

describe('另存为已有文件', () => {
  it('默认位置 = 文件自己的路径;写入当前内容到选定路径;原 tab 换到新路径(同位置、仍活动、变干净),原文件不写', async () => {
    const d = deps(B);
    const r = await saveTabAs(A, d);
    expect(r).toEqual({ ok: true, data: B });
    expect(d.showSaveDialog).toHaveBeenCalledWith(A);
    expect(d.writeFile).toHaveBeenCalledTimes(1);
    expect(d.writeFile).toHaveBeenCalledWith(B, 'mine');
    expect(ids()).toEqual([B, '/work/c.ts']);
    expect(useEditorStore.getState().activeTabId).toBe(B);
    expect(get(B)).toMatchObject({ filePath: B, content: 'mine', originalContent: 'mine', dirty: false });
  });

  it('取消 → 不写盘,tab 不变', async () => {
    const d = deps(null);
    expect(await saveTabAs(A, d)).toEqual({ ok: true, data: null });
    expect(d.writeFile).not.toHaveBeenCalled();
    expect(ids()).toEqual([A, '/work/c.ts']);
    expect(get(A)?.dirty).toBe(true);
  });

  it('写盘失败 → 原样返回失败,tab 不变(仍脏、仍是原路径)', async () => {
    const d = deps(B, async () => ({ ok: false, code: 'FS_NO_SPACE', message: 'ENOSPC' }));
    const r = await saveTabAs(A, d);
    expect(r).toMatchObject({ ok: false, code: 'FS_NO_SPACE' });
    expect(ids()).toEqual([A, '/work/c.ts']);
    expect(get(A)?.dirty).toBe(true);
  });

  it('对话框 IPC 失败 → 原样返回,不写盘', async () => {
    const d = {
      ...deps(null),
      showSaveDialog: vi.fn(async () => ({ ok: false as const, code: 'NO_WINDOW', message: 'x' })),
    };
    expect(await saveTabAs(A, d)).toMatchObject({ ok: false, code: 'NO_WINDOW' });
    expect(d.writeFile).not.toHaveBeenCalled();
  });

  it('选的就是原路径 → 等同保存:tab id 不变,变干净', async () => {
    const d = deps(A);
    await saveTabAs(A, d);
    expect(ids()).toEqual([A, '/work/c.ts']);
    expect(get(A)?.dirty).toBe(false);
  });

  // 大小写不敏感的卷(macOS / Windows 默认)上只差大小写的两条路径是同一个文件(dev + ino 相同):原地写不改名 → 此前磁盘仍是 a.ts、
  // tab 却叫 A.ts。VSCode textFileService.saveAs:同一身份 → 改名到目标。大小写敏感的卷上是两个文件,照常另存为
  describe('只差大小写', () => {
    const UPPER = '/work/A.ts';
    const sameInode: SaveAsDeps['stat'] = async () => ({ ok: true, data: { mtimeMs: 1, size: 1, ino: 7, dev: 1 } });
    // 磁盘上的拼写(大小写不敏感的卷列出的是磁盘上的那个写法)
    let listing: Record<string, string[]> = {};
    beforeEach(() => {
      listing = { '/': ['work'], '/work': ['a.ts', 'c.ts', 'q.png'] };
    });
    const listDir: SaveAsDeps['listDir'] = async (p) => ({
      ok: true,
      data: (listing[p] ?? []).map((name) => ({ name, path: `${p}/${name}`, isDirectory: false })),
    });
    const setupCase = (picked: string, stat: SaveAsDeps['stat'], rename = vi.fn(async () => ({ ok: true as const, data: UPPER }))) => ({
      ...deps(picked),
      stat: vi.fn(stat),
      listDir: vi.fn(listDir),
      rename,
    });

    it('同一文件、文件名只差大小写 → 写原文件后改名,tab 在所有组换到新名(只一个)', async () => {
      const d = setupCase(UPPER, sameInode);
      expect(await saveTabAs(A, d)).toEqual({ ok: true, data: UPPER });
      expect(d.writeFile).toHaveBeenCalledWith(A, 'mine');
      expect(d.rename).toHaveBeenCalledWith(A, 'A.ts');
      expect(ids()).toEqual([UPPER, '/work/c.ts']);
      expect(get(UPPER)?.dirty).toBe(false);
    });

    it('改名失败 → 内容已存进原文件,tab 不换名', async () => {
      const d = setupCase(UPPER, sameInode, vi.fn(async () => ({ ok: false as const, code: 'FS_IO', message: 'x' })) as never);
      expect(await saveTabAs(A, d)).toEqual({ ok: true, data: A });
      expect(d.writeFile).toHaveBeenCalledWith(A, 'mine');
      expect(ids()).toEqual([A, '/work/c.ts']);
    });

    it('写盘失败 → 不改名(磁盘与 tab 都还是原名)', async () => {
      const d = { ...setupCase(UPPER, sameInode), writeFile: vi.fn(async () => ({ ok: false as const, code: 'FS_NO_SPACE', message: 'x' })) };
      expect(await saveTabAs(A, d)).toMatchObject({ ok: false, code: 'FS_NO_SPACE' });
      expect(d.rename).not.toHaveBeenCalled();
      expect(ids()).toEqual([A, '/work/c.ts']);
    });

    it('只有目录段大小写不同(同一文件)→ 原地保存,tab 不换名', async () => {
      const d = setupCase('/WORK/a.ts', sameInode);
      expect(await saveTabAs(A, d)).toEqual({ ok: true, data: A });
      expect(d.writeFile).toHaveBeenCalledWith(A, 'mine');
      expect(d.rename).not.toHaveBeenCalled();
      expect(ids()).toEqual([A, '/work/c.ts']);
    });

    it('大小写敏感的卷:A.ts 是另一个文件(inode 不同)或不存在 → 照常另存为到 A.ts,原文件不改名', async () => {
      for (const stat of [
        async (p: string) => ({ ok: true as const, data: { mtimeMs: 1, size: 1, ino: p === A ? 7 : 8, dev: 1 } }),
        async (p: string) =>
          p === A ? { ok: true as const, data: { mtimeMs: 1, size: 1, ino: 7, dev: 1 } } : { ok: false as const, code: 'FS_NOT_FOUND', message: 'x' },
      ] as SaveAsDeps['stat'][]) {
        useEditorStore.setState({ tabs: [tab(A, 'mine', 'orig')], activeTabId: A });
        const d = setupCase(UPPER, stat);
        expect(await saveTabAs(A, d)).toEqual({ ok: true, data: UPPER });
        expect(d.writeFile).toHaveBeenCalledWith(UPPER, 'mine');
        expect(d.rename).not.toHaveBeenCalled();
        expect(ids()).toEqual([UPPER]);
      }
    });

    // 大小写敏感的卷上 a.ts 与 A.ts 互为硬链接:dev + ino 相同,但目标拼写原样在磁盘上 → 两个资源(VSCode 同),照常另存为
    it('互为硬链接的两个拼写(目标拼写原样在磁盘上)→ 照常另存为到 A.ts,不改名', async () => {
      listing['/work'] = ['A.ts', 'a.ts', 'c.ts'];
      const d = setupCase(UPPER, sameInode);
      expect(await saveTabAs(A, d)).toEqual({ ok: true, data: UPPER });
      expect(d.writeFile).toHaveBeenCalledWith(UPPER, 'mine');
      expect(d.rename).not.toHaveBeenCalled();
    });

    it('图片 tab:同一文件只差文件名大小写 → 改名、不复制,tab 换到新名', async () => {
      const P = '/work/q.png';
      useEditorStore.setState({ tabs: [createTab(P, '1700000000000:1234:42')], activeTabId: P });
      const d = setupCase('/work/Q.png', sameInode, vi.fn(async () => ({ ok: true as const, data: '/work/Q.png' })));
      expect(await saveTabAs(P, d)).toEqual({ ok: true, data: '/work/Q.png' });
      expect(d.copyFile).not.toHaveBeenCalled();
      expect(d.writeFile).not.toHaveBeenCalled();
      expect(d.rename).toHaveBeenCalledWith(P, 'Q.png');
      expect(ids()).toEqual(['/work/Q.png']);
    });
  });

  it('目标路径已在另一个 tab 打开 → 只留一个该路径的 tab,内容是另存的内容', async () => {
    useEditorStore.setState({ tabs: [tab(A, 'mine', 'orig'), tab(B, 'b-unsaved', 'b')], activeTabId: A });
    await saveTabAs(A, deps(B));
    expect(ids()).toEqual([B]);
    expect(get(B)).toMatchObject({ content: 'mine', dirty: false });
    expect(useEditorStore.getState().activeTabId).toBe(B);
  });

  it('写盘期间继续输入 → 基线推进到写入内容但仍脏', async () => {
    let finish!: () => void;
    const d = deps(B, () => new Promise((res) => (finish = () => res({ ok: true, data: undefined }))));
    const p = saveTabAs(A, d);
    await vi.waitFor(() => expect(d.writeFile).toHaveBeenCalled());
    useEditorStore.getState().updateContent(A, 'mine+more');
    finish();
    await p;
    expect(get(B)).toMatchObject({ content: 'mine+more', originalContent: 'mine', dirty: true });
  });

  it('对话框开着时再次另存为同一 tab → 不叠第二个对话框', async () => {
    let answer!: (v: { ok: true; data: string | null }) => void;
    const d = {
      ...deps(null),
      showSaveDialog: vi.fn(() => new Promise<{ ok: true; data: string | null }>((res) => (answer = res))),
    };
    const first = saveTabAs(A, d);
    expect(await saveTabAs(A, d)).toEqual({ ok: true, data: null });
    expect(d.showSaveDialog).toHaveBeenCalledTimes(1);
    answer({ ok: true, data: null });
    await first;
  });

  // 第 262 轮:此前两个组里的这个 tab 都换到新路径。VSCode editorService.save:非无标题文件 targetGroups = [groupId],只替换发起组;
  // textFileService.doSaveAs 成功后 revert(source),别的组继续显示原文件(磁盘版本、干净)
  it('多编辑器组:只有发起组的 tab 换到新路径(带另存的内容、干净);别的组仍是原文件,还原成磁盘版本、干净', async () => {
    useEditorStore.setState({
      tabs: [tab(A, 'mine', 'orig'), tab('/work/c.ts', 'c')],
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: ['/work/c.ts', A], activeTabId: A },
        { id: 'editor:2', tabIds: [A], activeTabId: A },
      ],
      activeGroupId: 'editor:2',
      activeTabId: A,
    });
    const revert = vi.fn(async (id: string) => {
      useEditorStore.getState().reloadFromDisk(id, 'disk', undefined, { discardChanges: true });
    });
    await saveTabAs(A, { ...deps(B), revert }, 'editor:2');
    const s = useEditorStore.getState();
    expect(s.groups.map((g) => g.tabIds)).toEqual([['/work/c.ts', A], [B]]);
    expect(s.groups.map((g) => g.activeTabId)).toEqual([A, B]);
    expect(get(B)).toMatchObject({ content: 'mine', originalContent: 'mine', dirty: false });
    expect(revert).toHaveBeenCalledWith(A);
    expect(get(A)).toMatchObject({ content: 'disk', dirty: false });
  });

  it('多编辑器组:原文件只在发起组打开 → 照常换到新路径,不还原', async () => {
    useEditorStore.setState({
      tabs: [tab(A, 'mine', 'orig'), tab('/work/c.ts', 'c')],
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: ['/work/c.ts'], activeTabId: '/work/c.ts' },
        { id: 'editor:2', tabIds: [A], activeTabId: A },
      ],
      activeGroupId: 'editor:2',
      activeTabId: A,
    });
    const revert = vi.fn(async () => undefined);
    await saveTabAs(A, { ...deps(B), revert }, 'editor:2');
    const s = useEditorStore.getState();
    expect(s.groups.map((g) => g.tabIds)).toEqual([['/work/c.ts'], [B]]);
    expect(get(A)).toBeUndefined();
    expect(revert).not.toHaveBeenCalled();
  });

  it('多编辑器组:无标题文件另存为 → 所有组都换到新路径(VSCode untitled replaces across all groups)', async () => {
    const U = 'untitled:Untitled-1';
    useEditorStore.setState({
      tabs: [tab(U, 'hello', ''), tab('/work/c.ts', 'c')],
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: ['/work/c.ts', U], activeTabId: U },
        { id: 'editor:2', tabIds: [U], activeTabId: U },
      ],
      activeGroupId: 'editor:2',
      activeTabId: U,
    });
    await saveTabAs(U, deps(B), 'editor:2');
    const s = useEditorStore.getState();
    expect(s.groups.map((g) => g.tabIds)).toEqual([['/work/c.ts', B], [B]]);
    expect(s.tabs.map((t) => t.id).sort()).toEqual([B, '/work/c.ts'].sort());
  });

  // 第 265 轮:此前只换发起组时别的组里已开着的目标文件 tab 被关掉。VSCode textFileService.doSaveAsTextFile 目标模型已加载 →
  // updateModel 改其内容;editorService.save 只在发起组 replaceEditors,别的组里目标文件的编辑器保留并显示新内容
  it('多编辑器组:目标文件在别的组开着 → 那个 tab 留下(位置 / 活动 / 组内最近使用不变),显示另存的内容、干净', async () => {
    useEditorStore.setState({
      tabs: [tab(A, 'mine', 'orig'), tab(B, 'b')],
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: [A], activeTabId: A },
        { id: 'editor:2', tabIds: [A, B], activeTabId: B },
      ],
      activeGroupId: PRIMARY_EDITOR_GROUP_ID,
      activeTabId: A,
      tabMru: new Map([['editor:2', [B, A]]]),
    });
    const revert = vi.fn(async (id: string) => {
      useEditorStore.getState().reloadFromDisk(id, 'orig', undefined, { discardChanges: true });
    });
    await saveTabAs(A, { ...deps(B), revert }, PRIMARY_EDITOR_GROUP_ID);
    const s = useEditorStore.getState();
    expect(s.groups.map((g) => g.tabIds)).toEqual([[B], [A, B]]);
    expect(s.groups.map((g) => g.activeTabId)).toEqual([B, B]);
    expect(s.tabMru?.get('editor:2')).toEqual([B, A]);
    expect(get(B)).toMatchObject({ content: 'mine', dirty: false });
    expect(get(A)).toMatchObject({ content: 'orig', dirty: false });
  });

  it('多编辑器组:原文件只在发起组、目标文件在别的组开着 → 别的组的目标 tab 留下(组内最近使用不变),显示另存的内容', async () => {
    useEditorStore.setState({
      tabs: [tab(A, 'mine', 'orig'), tab(B, 'b'), tab('/work/c.ts', 'c')],
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: [A], activeTabId: A },
        { id: 'editor:2', tabIds: [B, '/work/c.ts'], activeTabId: '/work/c.ts' },
      ],
      activeGroupId: PRIMARY_EDITOR_GROUP_ID,
      activeTabId: A,
      tabMru: new Map([['editor:2', ['/work/c.ts', B]], [PRIMARY_EDITOR_GROUP_ID, [A]]]),
    });
    await saveTabAs(A, deps(B), PRIMARY_EDITOR_GROUP_ID);
    const s = useEditorStore.getState();
    expect(s.groups.map((g) => g.tabIds)).toEqual([[B], [B, '/work/c.ts']]);
    expect(s.tabMru?.get('editor:2')).toEqual(['/work/c.ts', B]);
    expect(get(B)).toMatchObject({ content: 'mine', dirty: false });
  });

  it('另存为 .md:同一内容,按 Markdown 重算派生判定(unsafe 内容在新路径下才算 Markdown)', async () => {
    useEditorStore.setState({ tabs: [tab(A, '---\ntitle: x\n---\n# T', 'orig')], activeTabId: A });
    await saveTabAs(A, deps('/work/notes.md'));
    expect(get('/work/notes.md')).toMatchObject({ content: '---\ntitle: x\n---\n# T', milkdownUnsafe: true, dirty: false });
    expect(useEditorStore.getState().mode).toBe('source');
  });
});

describe('另存为沿用 tab 的编码(BDD: editor-text-encoding)', () => {
  it.each(['utf16le', 'gbk', 'utf8bom'] as const)('%s tab:按该编码写入(BOM 由编码决定),新路径的 tab 保留编码与「用户选定」标记', async (encoding) => {
    useEditorStore.setState({
      tabs: [{ ...tab(A, '中文\r\nline\r\n', 'orig'), encoding, encodingPinned: true }],
      activeTabId: A,
    });
    const d = deps(B);
    await saveTabAs(A, d);
    expect(d.writeFile).toHaveBeenCalledWith(B, '中文\r\nline\r\n', { encoding });
    expect(get(B)).toMatchObject({ encoding, encodingPinned: true, dirty: false });
  });

  it('UTF-8 tab:不带 encoding(写入载荷同普通保存)', async () => {
    const d = deps(B);
    await saveTabAs(A, d);
    expect(d.writeFile.mock.calls[0]).toEqual([B, 'mine']);
  });

  it('编码表示不了内容(FS_UNENCODABLE)→ 不换 tab,编码不变', async () => {
    useEditorStore.setState({ tabs: [{ ...tab(A, '😀', 'orig'), encoding: 'gbk' }], activeTabId: A });
    const d = deps(B, async () => ({ ok: false, code: 'FS_UNENCODABLE', message: 'x' }));
    expect(await saveTabAs(A, d)).toMatchObject({ ok: false, code: 'FS_UNENCODABLE' });
    expect(get(A)).toMatchObject({ encoding: 'gbk', dirty: true });
  });

  // 第一百三十四轮:选同一路径 = 普通保存,待写编码表示不了内容时同 ⌘S 丢弃它(否则之后 ⌘S / 自动保存一直按它写、反复失败)
  it('选同一路径、待写编码(pendingEncoding)表示不了内容 → 丢弃待写编码(同普通保存);另存到别的路径不丢', async () => {
    const unencodable = async () => ({ ok: false as const, code: 'FS_UNENCODABLE', message: 'x' });
    useEditorStore.setState({ tabs: [{ ...tab(A, '😀', '😀'), pendingEncoding: 'gbk', dirty: true }], activeTabId: A });
    expect(await saveTabAs(A, deps(B, unencodable))).toMatchObject({ ok: false, code: 'FS_UNENCODABLE' });
    expect(get(A)).toMatchObject({ pendingEncoding: 'gbk', dirty: true });

    expect(await saveTabAs(A, deps(A, unencodable))).toMatchObject({ ok: false, code: 'FS_UNENCODABLE' });
    expect(get(A)?.pendingEncoding).toBeUndefined();
    expect(get(A)?.dirty).toBe(false);
  });
});

// 第 263 轮:此前另存为已有文件也把各组指向原文件的条目改指新路径,别的组后退开出新文件而不回原文件。VSCode historyService
// EditorNavigationStack 文件条目是资源输入(preferResourceEditorInput),只在 FileOperation.MOVE / 删除时改写 / 剔除;另存为不改,
// 发起组换到新文件 = 换编辑器,新记一条(后退回到原文件)。无标题文件没有磁盘文件可回:条目改指新路径(刻意差异见 README)。
describe('另存为后导航历史', () => {
  const nav = () => navigationStack().entries.map((e) => [e.groupId, e.path]);
  let off: () => void = () => undefined;
  beforeEach(() => {
    resetNavigationHistory();
    off = installNavigationHistory();
  });
  afterEach(() => {
    off();
    resetNavigationHistory();
  });

  it('已有文件:指向原文件的条目不改,换到新文件新记一条(后退回到原文件)', async () => {
    useEditorStore.setState({ tabs: [], activeTabId: null });
    useEditorStore.getState().openTab(createTab('/work/c.ts', 'c'));
    useEditorStore.getState().openTab({ ...createTab(A, 'orig'), content: 'mine', dirty: true });
    expect(navigationStack().entries.map((e) => e.path)).toEqual(['/work/c.ts', A]);
    await saveTabAs(A, deps(B));
    expect(navigationStack().entries.map((e) => e.path)).toEqual(['/work/c.ts', A, B]);
  });

  it('多编辑器组:别的组与发起组里指向原文件的条目都不改指新路径', async () => {
    const G2 = 'editor:2';
    const C = '/work/c.ts';
    useEditorStore.setState({
      tabs: [tab(A, 'orig'), tab(C, 'c')],
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: [A, C], activeTabId: C },
        { id: G2, tabIds: [], activeTabId: null },
      ],
      activeGroupId: PRIMARY_EDITOR_GROUP_ID,
      activeTabId: C,
    });
    useEditorStore.getState().switchTab(A, { groupId: PRIMARY_EDITOR_GROUP_ID });
    useEditorStore.getState().switchTab(A, { groupId: G2 });
    useEditorStore.getState().switchTab(C, { groupId: PRIMARY_EDITOR_GROUP_ID });
    useEditorStore.getState().switchTab(A, { groupId: G2 });
    useEditorStore.getState().updateContent(A, 'mine');
    const before = nav();
    expect(before.some(([g, p]) => g === PRIMARY_EDITOR_GROUP_ID && p === A)).toBe(true);
    await saveTabAs(A, { ...deps(B), revert: async () => undefined }, G2);
    expect(useEditorStore.getState().groups.map((g) => g.tabIds)).toEqual([[A, C], [B]]);
    // 原有条目原样保留(含两个组里指向 A 的),发起组换到 B 新记一条
    expect(nav()).toEqual([...before, [G2, B]]);
  });

  it('图片 tab(按字节复制):指向原图片的条目不改', async () => {
    const P = '/work/q.png';
    const O = '/work/other.png';
    useEditorStore.setState({ tabs: [], activeTabId: null });
    useEditorStore.getState().openTab(createTab('/work/c.ts', 'c'));
    useEditorStore.getState().openTab(createTab(P, '1700000000000:1234:42'));
    await saveTabAs(P, deps(O));
    expect(navigationStack().entries.map((e) => e.path)).toEqual(['/work/c.ts', P, O]);
  });

  it('无标题文件:指向它的条目改指新路径,不多出一条', async () => {
    const U = 'untitled:Untitled-1';
    useEditorStore.setState({ tabs: [], activeTabId: null });
    useEditorStore.getState().openTab(createTab('/work/c.ts', 'c'));
    useEditorStore.getState().openTab({ ...createTab(U, ''), content: 'hello', dirty: true });
    expect(navigationStack().entries.map((e) => e.path)).toEqual(['/work/c.ts', U]);
    await saveTabAs(U, deps(B));
    expect(navigationStack().entries.map((e) => e.path)).toEqual(['/work/c.ts', B]);
  });
});

// 第 165 轮:图片 tab 的 content 是 stat 指纹(mtime:size:ino),此前另存为把它当文件内容写出,覆盖已有图片成 33 字节文本。
// VSCode saveMediaFileAs:按字节复制原文件(覆盖已确认的目标),目标即原文件不做;之后打开目标。
describe('图片 tab 另存为 = 按字节复制原文件', () => {
  const P = '/work/q.png';
  const O = '/work/other.png';
  const FP = '1700000000000:1234:42';
  beforeEach(() => {
    useEditorStore.setState({ tabs: [createTab(P, FP)], activeTabId: P });
  });

  it('另存到已有图片:复制原文件到目标(不写指纹文本),tab 换到目标并按目标读盘', async () => {
    const d = deps(O, undefined, async () => ({ ok: true, data: '1700000000001:1234:77' }));
    expect(await saveTabAs(P, d)).toEqual({ ok: true, data: O });
    expect(d.writeFile).not.toHaveBeenCalled();
    expect(d.copyFile).toHaveBeenCalledWith(P, O);
    expect(d.readFile).toHaveBeenCalledWith(O);
    expect(ids()).toEqual([O]);
    expect(get(O)).toMatchObject({ content: '1700000000001:1234:77', dirty: false });
    expect(get(O)?.contentKind).toBeUndefined();
  });

  it('选的是原路径 → 什么都不做', async () => {
    const d = deps(P);
    expect(await saveTabAs(P, d)).toEqual({ ok: true, data: P });
    expect(d.copyFile).not.toHaveBeenCalled();
    expect(d.writeFile).not.toHaveBeenCalled();
    expect(get(P)?.content).toBe(FP);
  });

  it('复制失败 → 原样返回,tab 不变', async () => {
    const d = deps(O);
    d.copyFile.mockResolvedValueOnce({ ok: false, code: 'FS_DENIED', message: 'x' });
    expect(await saveTabAs(P, d)).toMatchObject({ ok: false, code: 'FS_DENIED' });
    expect(ids()).toEqual([P]);
  });

  // 第 166 轮:此前目标 tab 被直接关掉,未保存的修改丢失、无提示。VSCode saveMediaFileAs 只按字节复制磁盘文件,目标的脏文本模型
  // 不被替换,图片编辑器换成目标编辑器(显示该模型);之后保存按「磁盘已变」确认。
  it('目标已在另一个 tab 打开且有未保存修改 → 复制到磁盘;目标 tab 的修改保留(仍脏),图片 tab 换成它(同位置、活动)', async () => {
    const D = '/work/d.txt';
    useEditorStore.setState({ tabs: [createTab(P, FP), tab(D, 'unsaved edit', 'disk')], activeTabId: P });
    const d = deps(D, undefined, async () => ({ ok: true, data: 'copied bytes' }));
    expect(await saveTabAs(P, d)).toEqual({ ok: true, data: D });
    expect(d.copyFile).toHaveBeenCalledWith(P, D);
    expect(ids()).toEqual([D]);
    expect(get(D)).toMatchObject({ content: 'unsaved edit', originalContent: 'disk', dirty: true });
    expect(get(D)?.contentKind).toBeUndefined();
    expect(useEditorStore.getState().activeTabId).toBe(D);
  });

  it('多编辑器组:图片 tab 所在组换成目标 tab(同位置),目标原在的组不变,目标的未保存修改保留', async () => {
    const D = '/work/d.txt';
    useEditorStore.setState({
      tabs: [createTab(P, FP), tab(D, 'unsaved edit', 'disk'), tab('/work/c.ts', 'c')],
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: [P, '/work/c.ts'], activeTabId: P },
        { id: 'editor:2', tabIds: ['/work/c.ts', D], activeTabId: '/work/c.ts' },
      ],
      activeGroupId: PRIMARY_EDITOR_GROUP_ID,
      activeTabId: P,
    });
    await saveTabAs(P, deps(D));
    const s = useEditorStore.getState();
    expect(s.groups.map((g) => g.tabIds)).toEqual([[D, '/work/c.ts'], ['/work/c.ts', D]]);
    expect(s.groups.map((g) => g.activeTabId)).toEqual([D, '/work/c.ts']);
    expect(get(D)).toMatchObject({ content: 'unsaved edit', dirty: true });
  });

  // 第 167 轮:此前保留目标 tab 时仍把目标在所有组的固定 / 「按源文本显示」/ 组内最近使用记录当作被顶掉的删掉。VSCode replaceEditors
  // 只替换源编辑器所在组,其它组里的目标编辑器不动。
  it('多编辑器组:目标 tab 在其它组的固定、按源文本显示、组内最近使用记录保留;图片 tab 的记录去掉', async () => {
    const D = '/work/d.svg';
    useEditorStore.setState({
      tabs: [createTab(P, FP), tab(D, '<svg>edit</svg>', '<svg/>'), tab('/work/c.ts', 'c')],
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: [P, '/work/c.ts'], activeTabId: P },
        { id: 'editor:2', tabIds: [D, '/work/c.ts'], activeTabId: '/work/c.ts' },
      ],
      activeGroupId: PRIMARY_EDITOR_GROUP_ID,
      activeTabId: P,
      stickyTabs: new Map([
        [PRIMARY_EDITOR_GROUP_ID, [P]],
        ['editor:2', [D]],
      ]),
      svgTextTabs: new Map([['editor:2', [D]]]),
      tabMru: new Map([
        [PRIMARY_EDITOR_GROUP_ID, [P, '/work/c.ts']],
        ['editor:2', ['/work/c.ts', D]],
      ]),
    });
    await saveTabAs(P, deps(D));
    const s = useEditorStore.getState();
    expect(s.groups.map((g) => g.tabIds)).toEqual([[D, '/work/c.ts'], [D, '/work/c.ts']]);
    expect(s.stickyTabs?.get('editor:2')).toEqual([D]);
    expect(s.stickyTabs?.get(PRIMARY_EDITOR_GROUP_ID) ?? []).not.toContain(P);
    expect(s.svgTextTabs?.get('editor:2')).toEqual([D]);
    expect(s.tabMru?.get('editor:2')).toEqual(['/work/c.ts', D]);
    expect(s.tabMru?.get(PRIMARY_EDITOR_GROUP_ID)).toEqual([D, '/work/c.ts']);
  });

  it('同一组:目标 tab 换到图片 tab 的位置,按源文本显示记录保留,组内最近使用取图片 tab 的位置;固定状态取图片 tab 位置的', async () => {
    const D = '/work/d.svg';
    useEditorStore.setState({
      tabs: [tab(D, '<svg>edit</svg>', '<svg/>'), createTab(P, FP)],
      activeTabId: P,
      stickyTabs: new Map([[PRIMARY_EDITOR_GROUP_ID, [D]]]),
      svgTextTabs: new Map([[PRIMARY_EDITOR_GROUP_ID, [D]]]),
      tabMru: new Map([[PRIMARY_EDITOR_GROUP_ID, [P, D]]]),
    });
    await saveTabAs(P, deps(D));
    const s = useEditorStore.getState();
    expect(ids()).toEqual([D]);
    // 第 168 轮:图片 tab 不固定 → 目标移到非固定位置即解除固定(VSCode moveEditor 移出固定区 sticky--)
    expect(s.stickyTabs?.get(PRIMARY_EDITOR_GROUP_ID) ?? []).toEqual([]);
    expect(s.svgTextTabs?.get(PRIMARY_EDITOR_GROUP_ID)).toEqual([D]);
    expect(s.tabMru?.get(PRIMARY_EDITOR_GROUP_ID)).toEqual([D]);
  });

  // 第 168 轮:此前只删图片 tab 的固定记录,目标留在原固定状态,固定区不再是 tab 列表的前缀(依赖方:重新打开已关闭、固定相关命令、
  // tab 栏)。VSCode replaceEditors 在图片编辑器的 index 打开替换者:继承该位置的固定状态(makeSticky = isSticky(index)),
  // 已打开的目标移出固定区即解除固定。
  describe('保留脏目标时图片 tab 所在组的固定区仍是前缀', () => {
    const S = '/work/s.ts';
    const D = '/work/d.txt';
    const run = async (tabIds: string[], sticky: string[]) => {
      const all: Record<string, EditorTab> = { [P]: createTab(P, FP), [S]: tab(S, 's'), [D]: tab(D, 'unsaved edit', 'disk') };
      useEditorStore.setState({
        tabs: tabIds.map((id) => all[id]!),
        activeTabId: P,
        stickyTabs: new Map([[PRIMARY_EDITOR_GROUP_ID, sticky]]),
      });
      await saveTabAs(P, deps(D));
      const s = useEditorStore.getState();
      const st = s.stickyTabs?.get(PRIMARY_EDITOR_GROUP_ID) ?? [];
      // 前缀不变式(EditorStickyTabs)
      expect(ids().slice(0, st.length)).toEqual(st);
      return st;
    };

    it('图片 tab 固定、目标不固定 → 目标继承图片 tab 的位置与固定', async () => {
      expect(await run([P, S, D], [P, S])).toEqual([D, S]);
      expect(ids()).toEqual([D, S]);
    });

    it('目标固定、图片 tab 不固定 → 目标换到非固定位置,解除固定', async () => {
      expect(await run([D, S, P], [D])).toEqual([]);
      expect(ids()).toEqual([S, D]);
    });

    it('两者都固定 → 目标在图片 tab 的位置仍固定', async () => {
      expect(await run([D, P, S], [D, P])).toEqual([D]);
      expect(ids()).toEqual([D, S]);
    });
  });

  it('另存为非位图扩展名:按文本读到 → 换成文本 tab;读不成(二进制)→ 仍是图片视图(内容类别标记为 image)', async () => {
    const T = '/work/q.txt';
    const d = deps(T, undefined, async () => ({ ok: false, code: 'FS_NOT_UTF8', message: 'bin' }));
    expect(await saveTabAs(P, d)).toEqual({ ok: true, data: T });
    expect(d.copyFile).toHaveBeenCalledWith(P, T);
    expect(get(T)).toMatchObject({ content: FP, contentKind: 'image' });
  });
});

describe('无标题文件的默认位置与建议名', () => {
  it('给定目录下按首行推断的名字;无目录 → 只给文件名(主进程放到主目录)', () => {
    expect(saveAsDefaultPath('untitled:Untitled-1', 'hello world\nsecond', '/work')).toBe('/work/hello world.txt');
    expect(saveAsDefaultPath('untitled:Untitled-1', 'hello', null)).toBe('hello.txt');
    expect(saveAsDefaultPath(A, 'whatever', '/work')).toBe(A);
  });

  it.each([
    ['  多个   空白  合并 ', '多个 空白 合并.txt'],
    ['a'.repeat(60), `${'a'.repeat(40)}.txt`],
    ['notes.md', 'notes.md'],
    ['a/b:c*?', 'abc.txt'],
    ['', 'Untitled-3.txt'],
    ['   \n第二行', 'Untitled-3.txt'],
    ['!!!', 'Untitled-3.txt'],
    ['‮evil', 'evil.txt'],
    ['Notes\rsecond line body', 'Notes.txt'],
    ['Notes\r\nsecond', 'Notes.txt'],
  ])('首行 %j → %j', (first, expected) => {
    expect(suggestedUntitledFileName('untitled:Untitled-3', first)).toBe(expected);
  });
});

// VSCode 另存为结果 replaceEditors(pinned: true):此前图片另存为覆盖本组的预览 tab 时,预览记录落到换过来的 tab 上,
// 下次单击别的文件它被原位替换掉(且不进最近关闭栈)
describe('另存为覆盖本组的预览 tab', () => {
  it('图片另存为到组里开着的预览 tab 的路径 → 结果是常驻 tab', async () => {
    const IMG = '/work/img.png';
    const PNG = '/work/b.png';
    useEditorStore.setState({ tabs: [], activeTabId: null, groups: [{ id: PRIMARY_EDITOR_GROUP_ID, tabIds: [], activeTabId: null }], previewTabs: new Map() });
    const st = useEditorStore.getState();
    st.openTab(createTab(IMG, ''));
    st.openTab(createTab(PNG, ''), { preview: true });
    expect(groupPreviewTabIdOf(useEditorStore.getState(), PRIMARY_EDITOR_GROUP_ID)).toBe(PNG);
    st.switchTab(IMG);
    st.retargetTab(IMG, PNG, { keepDirtyTarget: true });
    expect(ids()).toEqual([PNG]);
    expect(groupPreviewTabIdOf(useEditorStore.getState(), PRIMARY_EDITOR_GROUP_ID)).toBeUndefined();
  });

  it('只换发起组(原文件在别的组也开着):发起组里的预览 tab 另存为后结果常驻', () => {
    const G2 = 'g2';
    useEditorStore.setState({
      tabs: [createTab(A, 'a')],
      activeTabId: A,
      groups: [
        { id: PRIMARY_EDITOR_GROUP_ID, tabIds: [A], activeTabId: A },
        { id: G2, tabIds: [A], activeTabId: A },
      ],
      activeGroupId: PRIMARY_EDITOR_GROUP_ID,
      previewTabs: new Map([[PRIMARY_EDITOR_GROUP_ID, A]]),
    });
    useEditorStore.getState().retargetTab(A, B, { groupId: PRIMARY_EDITOR_GROUP_ID });
    expect(useEditorStore.getState().groups.find((g) => g.id === PRIMARY_EDITOR_GROUP_ID)?.tabIds).toEqual([B]);
    expect(groupPreviewTabIdOf(useEditorStore.getState(), PRIMARY_EDITOR_GROUP_ID)).toBeUndefined();
  });
});
