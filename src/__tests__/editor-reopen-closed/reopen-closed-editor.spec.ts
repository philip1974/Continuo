// @vitest-environment jsdom
// BDD:重新打开已关闭的编辑器(VSCode workbench.action.reopenClosedEditor,⇧⌘T)。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTab,
  editorGroupIdsOf,
  groupActiveTabIdOf,
  groupPreviewTabIdOf,
  groupStickyTabsOf,
  groupTabsOf,
  useEditorStore,
  type EditorTab,
} from '../../stores/editor.store';
import { reopenClosedEditor } from '../../panels/Editor/reopen-closed-editor';
import { activeClosedLast } from '../../panels/Editor/tab-batch-close';
import {
  clearRecentlyClosedEditors,
  RECENTLY_CLOSED_EDITORS_MAX,
  recentlyClosedEditorPaths,
} from '../../panels/Editor/recently-closed-editors';
import type { EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import {
  clearEditorViewStates,
  markdownScrollTopOf,
  persistedEditorViewStateOf,
  saveMarkdownScrollTop,
  seedPersistedEditorViewState,
} from '../../panels/Editor/editor-view-state-cache';
import { registerEditorFocus } from '../../panels/Editor/editor-focus-registry';
import { editorCommandSpecs, REOPEN_CLOSED_EDITOR_COMMAND } from '../../panels/Editor/editor-commands';
import {
  terminalYieldedCommandId,
  WORKBENCH_REOPEN_CLOSED_EDITOR_COMMAND,
} from '../../panels/Terminal/terminal-hotkeys';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const A = '/w/a.ts';
const B = '/w/b.ts';
const C = '/w/c.ts';
const M = '/w/m.md';

function reset(): void {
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
}

beforeEach(reset);

const st = () => useEditorStore.getState();
const open = (path: string, content = `disk ${path}`): void => st().openTab(createTab(path, content));
const ids = (groupId = 'editor'): string[] => groupTabsOf(st(), groupId).map((t) => t.id);

/** 磁盘:files 里的路径可读(内容 = `disk <path>`),其余 ENOENT。 */
function diskOf(files: readonly string[]): EditorFileDeps & { readFile: ReturnType<typeof vi.fn> } {
  const readFile = vi.fn(async (p: string) =>
    files.includes(p)
      ? { ok: true as const, data: `disk ${p}` }
      : { ok: false as const, code: 'FS_ENOENT', message: 'not found' },
  );
  return { readFile, fs: { readFile, writeFile: vi.fn() } } as never;
}

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
/** 让出到下一个微任务之后:此后的关闭不再与之前的同批。 */
const turn = (): Promise<void> => Promise.resolve();

describe('批量关闭一起重新打开(VSCode dce300ee2c:同一同步轮内关闭的同一批)', () => {
  it('关闭其他 → ⇧⌘T 一次按原位置全部重新打开,激活并聚焦最后关闭的那个', async () => {
    open(A);
    open(B);
    open(C);
    // 在 C 上「关闭其他」= 同一同步轮里逐个 closeTab
    for (const id of [A, B]) st().closeTab(id);
    expect(ids()).toEqual([C]);
    const focusA = vi.fn();
    const focusB = vi.fn();
    const offA = registerEditorFocus(A, focusA, 'editor');
    const offB = registerEditorFocus(B, focusB, 'editor');
    expect(await reopenClosedEditor(diskOf([A, B, C]))).toBe(true);
    expect(ids()).toEqual([A, B, C]);
    expect(st().activeTabId).toBe(B);
    expect(recentlyClosedEditorPaths()).toEqual([]);
    await nextFrame();
    await nextFrame();
    expect(focusB).toHaveBeenCalled();
    expect(focusA).not.toHaveBeenCalled();
    offA();
    offB();
  });

  it('批里有活动 tab(最后关,见 activeClosedLast)→ 仍按原位置插回,激活并聚焦原先活动的那个', async () => {
    for (const p of [A, B, C, M]) open(p);
    st().switchTab(B);
    // 在 A 上「关闭其他」,B 活动:先关 C、M,最后关 B
    const order = activeClosedLast([B, C, M], B);
    expect(order).toEqual([C, M, B]);
    for (const id of order) st().closeTab(id);
    expect(ids()).toEqual([A]);
    expect(await reopenClosedEditor(diskOf([A, B, C, M]))).toBe(true);
    expect(ids()).toEqual([A, B, C, M]);
    expect(st().activeTabId).toBe(B);
  });

  it('全部关闭 / 不相邻的位置 → 各回原位置', async () => {
    for (const p of [A, B, C, M]) open(p);
    for (const id of [B, M]) st().closeTab(id);
    expect(ids()).toEqual([A, C]);
    await reopenClosedEditor(diskOf([A, B, C, M]));
    expect(ids()).toEqual([A, B, C, M]);
    expect(st().activeTabId).toBe(M);
    for (const id of [A, B, C, M]) st().closeTab(id);
    expect(await reopenClosedEditor(diskOf([A, B, C, M]))).toBe(true);
    expect(ids()).toEqual([A, B, C, M]);
    expect(st().activeTabId).toBe(M);
  });

  it('不同同步轮的关闭各成一批:只重新打开最近的一批', async () => {
    open(A);
    open(B);
    open(C);
    st().closeTab(A);
    await turn();
    for (const id of [B, C]) st().closeTab(id);
    await reopenClosedEditor(diskOf([A, B, C]));
    expect(ids()).toEqual([B, C]);
    expect(recentlyClosedEditorPaths()).toEqual([A]);
  });

  it('批里打不开的(已删除)跳过,其余照常重新打开', async () => {
    open(A);
    open(B);
    open(C);
    for (const id of [A, B, C]) st().closeTab(id);
    expect(await reopenClosedEditor(diskOf([A, B]))).toBe(true);
    expect(ids()).toEqual([A, B]);
    expect(st().activeTabId).toBe(B);
    expect(recentlyClosedEditorPaths()).toEqual([]);
  });

  it('整批都打不开 → 重新打开上一批(整批;打不开的已出栈)', async () => {
    for (const p of [A, B, C, M]) open(p);
    for (const id of [A, B]) st().closeTab(id);
    await turn();
    for (const id of [C, M]) st().closeTab(id);
    expect(await reopenClosedEditor(diskOf([A, B]))).toBe(true);
    expect(ids()).toEqual([A, B]);
    expect(recentlyClosedEditorPaths()).toEqual([]);
  });
});

describe('改名 / 移动后的已关闭栈', () => {
  it('关闭后文件改名 / 所在目录移动 → 条目改写为新路径,⇧⌘T 打开新位置', async () => {
    open('/w/d/x.ts');
    open(A);
    st().closeTab('/w/d/x.ts');
    await turn();
    st().closeTab(A);
    st().renamePath(A, '/w/a2.ts');
    st().renamePath('/w/d', '/w/e');
    expect(recentlyClosedEditorPaths()).toEqual(['/w/e/x.ts', '/w/a2.ts']);
    const disk = diskOf(['/w/a2.ts', '/w/e/x.ts']);
    expect(await reopenClosedEditor(disk)).toBe(true);
    expect(ids()).toEqual(['/w/a2.ts']);
  });

  it('改写后与栈里已有路径重复 → 只留更近关闭的那条', () => {
    open(A);
    open(B);
    st().closeTab(A);
    st().closeTab(B);
    st().renamePath(A, B);
    expect(recentlyClosedEditorPaths()).toEqual([B]);
  });
});

describe('关闭后重新打开(单组)', () => {
  it('关闭中间的 tab → 重新打开回到原位置并激活,焦点进入它的编辑器', async () => {
    open(A);
    open(B);
    open(C);
    st().closeTab(B);
    expect(ids()).toEqual([A, C]);

    const focus = vi.fn();
    const unregister = registerEditorFocus(B, focus, 'editor');
    expect(await reopenClosedEditor(diskOf([A, B, C]))).toBe(true);
    expect(ids()).toEqual([A, B, C]);
    expect(st().activeTabId).toBe(B);
    await nextFrame();
    await nextFrame();
    expect(focus).toHaveBeenCalled();
    unregister();
  });

  it('分别关闭(不同同步轮)→ 按关闭的倒序逐个重新打开(栈)', async () => {
    open(A);
    open(B);
    open(C);
    for (const id of [A, B, C]) {
      st().closeTab(id);
      await turn();
    }
    expect(ids()).toEqual([]);
    const disk = diskOf([A, B, C]);
    await reopenClosedEditor(disk);
    expect(ids()).toEqual([C]);
    await reopenClosedEditor(disk);
    await reopenClosedEditor(disk);
    expect(ids()).toEqual([A, B, C]);
    expect(st().activeTabId).toBe(A);
  });

  it('读盘在途时切换了工作区 → 不在新工作区里建出旧根文件的标签(同 openFileByPath;边界审计第 117 轮)', async () => {
    const { useWorkspaceStore } = await import('../../stores/workspace.store');
    const before = useWorkspaceStore.getState().root;
    try {
      useWorkspaceStore.getState().setRoot('/w');
      open(A);
      st().closeTab(A);
      let release: () => void = () => {};
      const readFile = vi.fn(() => new Promise((resolve) => (release = () => resolve({ ok: true, data: 'disk' }))));
      const reopening = reopenClosedEditor({ readFile, fs: { readFile, writeFile: vi.fn() } } as never);
      await vi.waitFor(() => expect(readFile).toHaveBeenCalled());
      useWorkspaceStore.getState().setRoot('/other');
      release();
      await reopening;
      expect(ids()).toEqual([]);

      // 同批的余下条目(已出栈)不再读盘 / 打开;被挡下的不算「打不开」,不连锁重开上一批(新根内的 /w/sub/x.ts)
      useWorkspaceStore.getState().setRoot('/w');
      open('/w/sub/x.ts');
      st().closeTab('/w/sub/x.ts');
      await turn();
      open(A);
      open(B);
      st().closeTab(A);
      st().closeTab(B);
      const read2 = vi.fn((_p: string) => new Promise((resolve) => (release = () => resolve({ ok: true, data: 'disk' }))));
      const again = reopenClosedEditor({ readFile: read2, fs: { readFile: read2, writeFile: vi.fn() } } as never);
      await vi.waitFor(() => expect(read2).toHaveBeenCalled());
      useWorkspaceStore.getState().setRoot('/w/sub');
      release();
      expect(await again).toBe(false);
      expect(read2).toHaveBeenCalledTimes(1);
      expect(ids()).toEqual([]);

      // 切到父目录:同批条目都在新根内 → 照常全部重开(同 setRoot 只丢新根之外的)
      useWorkspaceStore.getState().setRoot('/w/sub');
      open('/w/sub/p.ts');
      open('/w/sub/q.ts');
      st().closeTab('/w/sub/p.ts');
      st().closeTab('/w/sub/q.ts');
      const read3 = vi.fn((_p: string) => new Promise((resolve) => (release = () => resolve({ ok: true, data: 'disk' }))));
      const third = reopenClosedEditor({ readFile: read3, fs: { readFile: read3, writeFile: vi.fn() } } as never);
      await vi.waitFor(() => expect(read3).toHaveBeenCalledTimes(1));
      useWorkspaceStore.getState().setRoot('/w');
      release();
      await vi.waitFor(() => expect(read3).toHaveBeenCalledTimes(2));
      release();
      expect(await third).toBe(true);
      expect(ids().sort()).toEqual(['/w/sub/p.ts', '/w/sub/q.ts']);
    } finally {
      useWorkspaceStore.getState().setRoot(before);
    }
  });

  it('栈空 → 什么都不做', async () => {
    const disk = diskOf([A]);
    expect(await reopenClosedEditor(disk)).toBe(false);
    expect(disk.readFile).not.toHaveBeenCalled();
    expect(st().tabs).toEqual([]);
  });

  it('最多记 20 条,超出丢最早的;同一路径再次关闭只留栈顶一条', () => {
    for (let i = 0; i < RECENTLY_CLOSED_EDITORS_MAX + 3; i++) {
      const p = `/w/f${i}.ts`;
      open(p);
      st().closeTab(p);
    }
    expect(RECENTLY_CLOSED_EDITORS_MAX).toBe(20);
    const paths = recentlyClosedEditorPaths();
    expect(paths).toHaveLength(20);
    expect(paths[0]).toBe('/w/f3.ts');
    open('/w/f5.ts');
    st().closeTab('/w/f5.ts');
    const again = recentlyClosedEditorPaths();
    expect(again).toHaveLength(20);
    expect(again.filter((p) => p === '/w/f5.ts')).toHaveLength(1);
    expect(again.at(-1)).toBe('/w/f5.ts');
  });

  it('文件已不存在 → 跳过这条,重新打开下一条', async () => {
    open(A);
    open(B);
    st().closeTab(A);
    st().closeTab(B);
    expect(await reopenClosedEditor(diskOf([A]))).toBe(true);
    expect(ids()).toEqual([A]);
    expect(recentlyClosedEditorPaths()).toEqual([]);
  });

  // 关闭后外部只改了大小写(mv a.ts A.ts;大小写不敏感的卷上旧拼写照样读得到,读盘结果带 pathOnDisk)
  it('关闭后外部只改了大小写 → 按磁盘上的拼写重开;磁盘拼写已打开 → 当作已打开(不开第二个 tab)', async () => {
    const UPPER = '/w/A.ts';
    const readFile = vi.fn(async () => ({ ok: true as const, data: 'disk', pathOnDisk: UPPER }));
    const deps = { readFile, fs: { readFile, writeFile: vi.fn() } } as never;
    open(A);
    st().closeTab(A);
    expect(await reopenClosedEditor(deps)).toBe(true);
    expect(ids()).toEqual([UPPER]);

    reset();
    open(A);
    st().closeTab(A);
    open(UPPER);
    await reopenClosedEditor(deps);
    expect(ids()).toEqual([UPPER]);
  });

  it('已经打开的 → 跳过这条,重新打开下一条', async () => {
    open(A);
    open(B);
    st().closeTab(A);
    st().closeTab(B);
    open(B); // 用户自己又打开了 B
    expect(await reopenClosedEditor(diskOf([A, B]))).toBe(true);
    expect(ids()).toEqual([A, B]);
    expect(st().activeTabId).toBe(A);
  });

  // 第 87 轮:mac 上 NFC / NFD 拼写是同一文件 —— 已开的 tab 只差规范化形式时同样算「已经打开」
  it('mac:已经打开的 tab 与这条只差 Unicode 规范化形式 → 同样跳过,重新打开下一条', async () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    try {
      const nfd = '/w/cafe\u0301.ts';
      const nfc = '/w/caf\u00e9.ts';
      open(A);
      open(nfd);
      st().closeTab(A);
      st().closeTab(nfd);
      open(nfc);
      open(B);
      expect(await reopenClosedEditor(diskOf([A, nfd, nfc]))).toBe(true);
      expect(ids()).toEqual([A, nfc, B]);
    } finally {
      platform.mockRestore();
    }
  });

  it('弃改关闭的脏文件按磁盘内容重开(不恢复未保存修改)', async () => {
    open(A);
    st().updateContent(A, 'unsaved edits');
    expect(st().tabs[0]!.dirty).toBe(true);
    st().closeTab(A); // 确认框选「不保存」后的关闭
    await reopenClosedEditor(diskOf([A]));
    const tab = st().tabs.find((t) => t.id === A)!;
    expect(tab.content).toBe(`disk ${A}`);
    expect(tab.dirty).toBe(false);
  });

  it('视图状态回到关闭前:CodeMirror 选区 / 顶部可见行、Markdown 滚动', async () => {
    open(A);
    open(M);
    seedPersistedEditorViewState(A, { selection: { anchor: 3, head: 5 }, topLine: 7 });
    saveMarkdownScrollTop(M, 120);
    st().closeTab(A);
    st().closeTab(M);
    // 关闭后视图状态缓存随 tab 丢弃
    expect(persistedEditorViewStateOf(A, undefined)).toBeUndefined();
    expect(markdownScrollTopOf(M)).toBeUndefined();

    const disk = diskOf([A, M]);
    await reopenClosedEditor(disk);
    await reopenClosedEditor(disk);
    expect(markdownScrollTopOf(M)).toBe(120);
    expect(persistedEditorViewStateOf(A, undefined)).toEqual({ selection: { anchor: 3, head: 5 }, topLine: 7 });
  });

  it('插件经 SDK 打开的 tab 关闭不记录', () => {
    const plugin: EditorTab = { ...createTab(A, 'x'), pluginOpenedPath: A };
    st().openTab(plugin);
    st().closeTab(A);
    expect(recentlyClosedEditorPaths()).toEqual([]);
  });

  it('读盘期间用户又切到别的文件 → 只在后台插回,不抢激活', async () => {
    open(A);
    open(B);
    st().closeTab(A);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const readFile = vi.fn(async (p: string) => {
      await gate;
      return { ok: true as const, data: `disk ${p}` };
    });
    const pending = reopenClosedEditor({ fs: { readFile, writeFile: vi.fn() } } as never);
    open(C); // 用户在读盘期间打开了 C
    st().switchTab(C);
    release();
    expect(await pending).toBe(true);
    expect(ids()).toEqual([A, B, C]);
    expect(st().activeTabId).toBe(C);
  });
});

describe('固定的 tab(VSCode IRecentlyClosedEditor.sticky)', () => {
  const sticky = (): readonly string[] => groupStickyTabsOf(st(), 'editor');

  it('关闭固定区末尾的 tab → 重新打开回到原位置,仍固定、常驻', async () => {
    open(A);
    open(B);
    open(C);
    st().pinEditor(A, 'editor');
    st().pinEditor(B, 'editor');
    st().closeTab(B);
    expect(await reopenClosedEditor(diskOf([A, B, C]))).toBe(true);
    expect(ids()).toEqual([A, B, C]);
    expect(sticky()).toEqual([A, B]);
    expect(groupPreviewTabIdOf(st(), 'editor')).toBeUndefined();
  });

  it('关闭固定区中间的 tab → 按原位置插回固定区', async () => {
    open(A);
    open(B);
    open(C);
    st().pinEditor(A, 'editor');
    st().pinEditor(B, 'editor');
    st().closeTab(A);
    expect(await reopenClosedEditor(diskOf([A, B, C]))).toBe(true);
    expect(ids()).toEqual([A, B, C]);
    expect(sticky()).toEqual([A, B]);
  });

  it('原位置已不在固定区(其余已取消固定)→ 仍固定,落在固定区末尾(VSCode 去掉 index)', async () => {
    open(A);
    open(B);
    open(C);
    st().pinEditor(A, 'editor');
    st().pinEditor(B, 'editor');
    st().closeTab(B);
    st().unpinEditor(A, 'editor');
    expect(await reopenClosedEditor(diskOf([A, B, C]))).toBe(true);
    expect(ids()).toEqual([B, A, C]);
    expect(sticky()).toEqual([B]);
  });

  it('未固定的 tab 重新打开不固定(原位置落在固定区内 → 排在固定区之后)', async () => {
    open(A);
    open(B);
    open(C);
    st().closeTab(A);
    st().pinEditor(B, 'editor');
    st().pinEditor(C, 'editor');
    expect(await reopenClosedEditor(diskOf([A, B, C]))).toBe(true);
    expect(ids()).toEqual([B, C, A]);
    expect(sticky()).toEqual([B, C]);
  });
});

describe('openTab 的 index 选项(单元)', () => {
  it('新加入时插到 index(越界收进范围);已在组里的不移动', () => {
    open(A);
    open(B);
    st().openTab(createTab(C, 'c'), { index: 1 });
    expect(ids()).toEqual([A, C, B]);
    st().openTab(createTab('/w/z.ts', 'z'), { index: 99 });
    expect(ids()).toEqual([A, C, B, '/w/z.ts']);
    st().openTab(createTab('/w/y.ts', 'y'), { index: -5 });
    expect(ids()[0]).toBe('/w/y.ts');
    st().openTab(st().tabs.find((t) => t.id === B)!, { index: 0 });
    expect(ids()).toEqual(['/w/y.ts', A, C, B, '/w/z.ts']);
    expect(st().activeTabId).toBe(B);
    // 多组
    expect(st().splitGroup('editor', 'editor:2', A)).toBe(true);
    st().openTab(st().tabs.find((t) => t.id === C)!, { groupId: 'editor:2', index: 0 });
    expect(ids('editor:2')).toEqual([C, A]);
  });
});

describe('失效', () => {
  it('删除文件 / 目录 → 其下的条目移除', () => {
    open('/w/d/x.ts');
    open(A);
    st().closeTab('/w/d/x.ts');
    st().closeTab(A);
    st().removePaths(['/w/d']);
    expect(recentlyClosedEditorPaths()).toEqual([A]);
  });

  it('切换工作区根 → 不在新根下的条目移除;删除 / 切根关闭的 tab 不入栈', () => {
    open('/other/o.ts');
    open(A);
    st().closeTab('/other/o.ts');
    open(B);
    st().closeTabsOutsideRoot('/w2');
    expect(recentlyClosedEditorPaths()).toEqual([]);
    open('/w2/k.ts');
    st().removePaths(['/w2/k.ts']);
    expect(recentlyClosedEditorPaths()).toEqual([]);
  });
});

describe('编辑器组', () => {
  function twoGroups(): void {
    open(A);
    open(B);
    expect(st().splitGroup('editor', 'editor:2', B)).toBe(true);
    st().openTab(createTab(C, 'disk c'), { groupId: 'editor:2' });
    // editor = [A, B],editor:2 = [B, C],活动组 editor:2
  }

  it('原组还在 → 回原组原位置;活动组随之切到原组', async () => {
    twoGroups();
    st().closeTab(A, 'editor');
    st().setActiveGroup('editor:2');
    await reopenClosedEditor(diskOf([A, B, C]));
    expect(ids('editor')).toEqual([A, B]);
    expect(st().activeGroupId).toBe('editor');
    expect(groupActiveTabIdOf(st(), 'editor')).toBe(A);
  });

  it('文件仍在别的组打开 → 在原组再打开它(同一文档,不重新读盘)', async () => {
    twoGroups();
    st().closeTab(B, 'editor:2');
    expect(ids('editor:2')).toEqual([C]);
    const disk = diskOf([A, B, C]);
    await reopenClosedEditor(disk);
    expect(ids('editor:2')).toEqual([B, C]);
    expect(groupActiveTabIdOf(st(), 'editor:2')).toBe(B);
    expect(disk.readFile).not.toHaveBeenCalled();
    expect(st().tabs.filter((t) => t.id === B)).toHaveLength(1);
  });

  it('关闭编辑器组 → 组里关掉的 tab 入栈(移走的脏 tab 不记);组已不在 → 落到当前活动组', async () => {
    twoGroups();
    st().updateContent(C, 'dirty');
    st().removeGroup('editor:2', 'dirty'); // dock 面板 ×:干净的关闭、脏的移到相邻组
    expect(editorGroupIdsOf(st())).toEqual(['editor']);
    expect(ids('editor')).toEqual([A, B, C]);
    expect(recentlyClosedEditorPaths()).toEqual([B]);
    st().closeTab(A);
    st().closeTab(B);
    await reopenClosedEditor(diskOf([A, B, C]));
    await reopenClosedEditor(diskOf([A, B, C]));
    // 再关 B:来自已关闭的 editor:2 的旧条目被取代(同一路径只留栈顶一条)。栈顶 B(位置 0)→ A(位置 0)
    expect(ids('editor')).toEqual([A, B, C]);
    expect(await reopenClosedEditor(diskOf([A, B, C]))).toBe(false);
  });

  // 组 id 按最小空号复用:此前条目仍记着关掉的组 id,重新拆出的同 id 组被当成原组,编辑器打开到这个无关的组里
  it('关掉的组的 id 被新拆出的组复用 → 仍落到当前活动组', async () => {
    open(A);
    expect(st().splitGroup('editor', 'editor:2', A)).toBe(true);
    st().openTab(createTab(C, 'disk c'), { groupId: 'editor:2' });
    st().removeGroup('editor:2', 'none');
    await turn();
    expect(st().splitGroup('editor', 'editor:2', A)).toBe(true);
    st().setActiveGroup('editor');
    await reopenClosedEditor(diskOf([A, C]));
    expect(ids('editor:2')).toEqual([A]);
    expect(ids('editor')).toContain(C);
    expect(st().activeGroupId).toBe('editor');
  });
});

describe('命令与快捷键', () => {
  it('workbench.action.reopenClosedEditor:默认 mod+shift+t(两平台),View 分类,三语标题', () => {
    expect(REOPEN_CLOSED_EDITOR_COMMAND).toEqual({ id: 'workbench.action.reopenClosedEditor', hotkey: 'mod+shift+t' });
    for (const platform of ['mac', 'other'] as const) {
      const spec = editorCommandSpecs(platform).find((s) => s.id === REOPEN_CLOSED_EDITOR_COMMAND.id);
      expect(spec?.hotkey).toBe('mod+shift+t');
      expect(spec?.categoryKey).toBe('commands.view.category');
      const k = spec!.titleKey as keyof typeof en;
      expect(en[k]).toBe('Reopen Closed Editor');
      expect(zh[k]).toBe('重新打开已关闭的编辑器');
      expect(ko[k]).toBeTruthy();
    }
  });

  it('默认键不与其它命令冲突', () => {
    for (const platform of ['mac', 'other'] as const) {
      const same = editorCommandSpecs(platform).filter((s) => s.hotkey === 'mod+shift+t');
      expect(same.map((s) => s.id)).toEqual([REOPEN_CLOSED_EDITOR_COMMAND.id]);
    }
  });

  it('终端里:mac ⇧⌘T 让出给命令;Windows / Linux Ctrl+Shift+T 照常进 shell', () => {
    expect(WORKBENCH_REOPEN_CLOSED_EDITOR_COMMAND).toEqual(REOPEN_CLOSED_EDITOR_COMMAND);
    const none = { getAll: () => [] };
    const key = (init: KeyboardEventInit) =>
      new KeyboardEvent('keydown', { key: 'T', code: 'KeyT', shiftKey: true, ...init });
    expect(terminalYieldedCommandId(key({ metaKey: true }), 'mac', {}, none)).toBe(REOPEN_CLOSED_EDITOR_COMMAND.id);
    expect(terminalYieldedCommandId(key({ ctrlKey: true }), 'other', {}, none)).toBeNull();
  });
});
