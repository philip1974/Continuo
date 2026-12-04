// BDD:资源管理器的文件拖到编辑器组 —— 接收判定、落点 → 拆分方向、放下后在该组常驻打开。见同目录 README「行为 2」。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Position } from 'dockview-react';
import { EXPLORER_DRAG_MIME } from '@/lib/explorer-drag';
import { useEditorStore, groupPreviewTabIdOf, groupStickyTabsOf, createTab, type EditorTab } from '@/stores/editor.store';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(async (p: string) =>
    p.includes('missing') ? { ok: false as const, code: 'ENOENT', message: 'nope' } : { ok: true as const, data: `// ${p}` },
  ),
  splitEditor: vi.fn(),
  requestEditorFocus: vi.fn(),
  notifyError: vi.fn(),
}));

vi.mock('@/panels/Editor/editor-file-deps', () => ({
  editorFileDeps: { fs: { readFile: mocks.readFile, writeFile: vi.fn() } },
}));
vi.mock('@/panels/Editor/editor-groups-actions', () => ({ splitEditor: mocks.splitEditor }));
// 打开开始时记下的焦点意图:其 focus(tabId, groupId) 即「请求聚焦编辑器」(意图捕获时机见 open-focus-intent.spec)
vi.mock('@/panels/Editor/editor-focus-registry', () => ({
  captureEditorFocusIntent: () => ({ focus: mocks.requestEditorFocus, shouldFocus: () => true, activateWindow: () => {} }),
}));
vi.mock('@/notifications/notify', () => ({ notify: { error: mocks.notifyError, warn: vi.fn(), info: vi.fn() } }));

import {
  dockTakesContentDrop,
  editorDropTargetOfDockGroup,
  editorGroupIdOfDockGroup,
  isExplorerShiftDropInGroup,
  openDroppedFiles,
  openExplorerShiftDrop,
  splitDirectionOfDrop,
  trackExplorerEditorDrop,
} from '@/shell/dock/explorer-editor-drop';

type Listener<E> = (e: E) => void;
function emitter<E>() {
  const ls = new Set<Listener<E>>();
  return {
    event: (l: Listener<E>) => {
      ls.add(l);
      return { dispose: () => ls.delete(l) };
    },
    fire: (e: E) => ls.forEach((l) => l(e)),
    size: () => ls.size,
  };
}

const editorGroup = (id = 'editor') => ({ activePanel: { id, view: { contentComponent: 'editor' } } });
const terminalGroup = { activePanel: { id: 'terminal-1', view: { contentComponent: 'terminal' } } };

function dataTransfer(entries: unknown, extraTypes: string[] = []): DataTransfer {
  const data = new Map<string, string>([[EXPLORER_DRAG_MIME, JSON.stringify(entries)]]);
  return { types: [EXPLORER_DRAG_MIME, ...extraTypes], getData: (f: string) => data.get(f) ?? '' } as unknown as DataTransfer;
}
const osFiles = { types: ['Files'], getData: () => '' } as unknown as DataTransfer;

function setup(withOs = false) {
  const over = emitter<unknown>();
  const drop = emitter<unknown>();
  const open = vi.fn();
  const openOs = vi.fn();
  const api = { onUnhandledDragOverEvent: over.event, onDidDrop: drop.event } as never;
  const tracked = trackExplorerEditorDrop(api, open, withOs ? openOs : undefined);
  const dragOver = (opts: { dt: DataTransfer; group?: unknown; target?: string; panelData?: unknown; nativeTarget?: unknown }) => {
    let accepted = false;
    over.fire({
      nativeEvent: { dataTransfer: opts.dt, target: opts.nativeTarget },
      target: opts.target ?? 'content',
      position: 'center',
      group: opts.group,
      getData: () => opts.panelData,
      accept: () => (accepted = true),
    });
    return accepted;
  };
  const dropOn = (opts: { dt: DataTransfer; group?: unknown; position?: Position; panelData?: unknown }) =>
    drop.fire({
      nativeEvent: { dataTransfer: opts.dt },
      position: opts.position ?? 'center',
      group: opts.group,
      getData: () => opts.panelData,
    });
  return { open, openOs, dragOver, dropOn, tracked, over, drop };
}

describe('接收判定与落点', () => {
  it('拖动经过:树拖出 + 组里显示编辑器组 → 接受(放置高亮);终端组 / 无组 / dock 外缘 / OS 文件 / dockview 自己的拖动 → 不接受', () => {
    const { dragOver } = setup();
    const dt = dataTransfer([{ path: '/w/a.ts', isDirectory: false }]);
    expect(dragOver({ dt, group: editorGroup() })).toBe(true);
    expect(dragOver({ dt, group: editorGroup('editor:2'), target: 'tab' })).toBe(true);
    expect(dragOver({ dt, group: editorGroup(), target: 'header_space' })).toBe(true);
    expect(dragOver({ dt, group: terminalGroup })).toBe(false);
    expect(dragOver({ dt, group: undefined })).toBe(false);
    expect(dragOver({ dt, group: editorGroup(), target: 'edge' })).toBe(false);
    expect(dragOver({ dt: osFiles, group: editorGroup() })).toBe(false);
    expect(dragOver({ dt, group: editorGroup(), panelData: { panelId: 'x' } })).toBe(false);
  });

  it('经过编辑器组自己的 tab 栏(内容区顶部)→ 不接受 dockview 高亮(tab 栏自己接收,不当顶部边缘拆分)', () => {
    const { over } = setup();
    let accepted = false;
    const inTabBar = { closest: (sel: string) => (sel === '[data-editor-tab-bar]' ? {} : null) };
    over.fire({
      nativeEvent: { dataTransfer: dataTransfer([{ path: '/w/a.ts', isDirectory: false }]), target: inTabBar },
      target: 'content',
      position: 'top',
      group: editorGroup(),
      getData: () => undefined,
      accept: () => (accepted = true),
    });
    expect(accepted).toBe(false);
  });

  it('放下:只把文件(不含文件夹)交给打开,带落点对应的拆分方向;只有文件夹 / 非编辑器组 / dockview 拖动 → 不打开', () => {
    const { open, dropOn } = setup();
    const dt = dataTransfer([
      { path: '/w/a.ts', isDirectory: false },
      { path: '/w/src', isDirectory: true },
      { path: '/w/b.ts', isDirectory: false },
    ]);
    dropOn({ dt, group: editorGroup('editor:2') });
    expect(open).toHaveBeenLastCalledWith(['/w/a.ts', '/w/b.ts'], 'editor:2', undefined);
    dropOn({ dt, group: editorGroup(), position: 'right' });
    expect(open).toHaveBeenLastCalledWith(['/w/a.ts', '/w/b.ts'], 'editor', 'right');
    open.mockClear();
    dropOn({ dt: dataTransfer([{ path: '/w/src', isDirectory: true }]), group: editorGroup() });
    dropOn({ dt, group: terminalGroup });
    dropOn({ dt, group: editorGroup(), panelData: { panelId: 'x' } });
    dropOn({ dt: osFiles, group: editorGroup() });
    expect(open).not.toHaveBeenCalled();
  });

  it('Finder 拖来的文件(VSCode editorDropTarget 同样按落点拆分):经过编辑器组 → 接受;放下 → 交给 openOs 带组与拆分方向', () => {
    const { dragOver, dropOn, open, openOs } = setup(true);
    expect(dragOver({ dt: osFiles, group: editorGroup() })).toBe(true);
    expect(dragOver({ dt: osFiles, group: editorGroup(), target: 'header_space' })).toBe(true);
    expect(dragOver({ dt: osFiles, group: terminalGroup })).toBe(false);
    expect(dragOver({ dt: osFiles, group: editorGroup(), target: 'edge' })).toBe(false);
    // 组内 tab 栏自己接收(按落点插入)
    const inTabBar = { closest: (sel: string) => (sel === '[data-editor-tab-bar]' ? {} : null) };
    expect(dragOver({ dt: osFiles, group: editorGroup(), nativeTarget: inTabBar })).toBe(false);
    dropOn({ dt: osFiles, group: editorGroup('editor:2'), position: 'left' });
    expect(openOs).toHaveBeenLastCalledWith(expect.objectContaining({ dataTransfer: osFiles }), { groupId: 'editor:2', direction: 'left' });
    dropOn({ dt: osFiles, group: editorGroup() });
    expect(openOs).toHaveBeenLastCalledWith(expect.anything(), { groupId: 'editor', direction: undefined });
    dropOn({ dt: osFiles, group: terminalGroup });
    expect(openOs).toHaveBeenCalledTimes(2);
    expect(open).not.toHaveBeenCalled();
  });

  it('Finder 拖来的图片经过 Markdown 文本(放下 = 存图插入)→ 不接受;非图片 / 不是 Markdown / 不在文本上 → 接受', () => {
    const { dragOver } = setup(true);
    const files = (type: string) =>
      ({ types: ['Files'], items: [{ kind: 'file', type }], getData: () => '' }) as unknown as DataTransfer;
    const at = (markdown: boolean, editable = true) => ({
      closest: (sel: string) =>
        sel === '[contenteditable="true"]' ? (editable ? {} : null) : sel === '[data-editor-markdown]' ? (markdown ? {} : null) : null,
    });
    expect(dragOver({ dt: files('image/png'), group: editorGroup(), nativeTarget: at(true) })).toBe(false);
    expect(dragOver({ dt: files('text/plain'), group: editorGroup(), nativeTarget: at(true) })).toBe(true);
    expect(dragOver({ dt: files('image/png'), group: editorGroup(), nativeTarget: at(false) })).toBe(true);
    expect(dragOver({ dt: files('image/png'), group: editorGroup(), nativeTarget: at(true, false) })).toBe(true);
  });

  it('内容区落点由 dockview 接收的判定(编辑器面板据此把 Finder 文件留给 dockview):tab 栏 / ⇧ 到文本 / 图片到 Markdown 文本除外', () => {
    const el = (sels: string[]) => ({ closest: (sel: string) => (sels.includes(sel) ? {} : null) });
    const png = { types: ['Files'], items: [{ kind: 'file', type: 'image/png' }], getData: () => '' } as unknown as DataTransfer;
    const editable = ['[contenteditable="true"]', '[data-editor-markdown]'];
    const ev = (target: unknown, dataTransfer: DataTransfer, shiftKey = false) => ({ target, dataTransfer, shiftKey }) as never;
    expect(dockTakesContentDrop(ev(el([]), osFiles))).toBe(true);
    expect(dockTakesContentDrop(ev(el(['[data-editor-tab-bar]']), osFiles))).toBe(false);
    expect(dockTakesContentDrop(ev(el(['[contenteditable="true"]']), osFiles, true))).toBe(false);
    expect(dockTakesContentDrop(ev(el(editable), png))).toBe(false);
    expect(dockTakesContentDrop(ev(el(editable), osFiles))).toBe(true);
    // ⇧ 放到非文本区(图片预览 / 只读 / 预览 / 行号栏):dockview 遇 ⇧ 一律不接收(content.js canDisplayOverlay),
    // 交给编辑器面板在该组打开 —— 不能留给 dockview(否则冒泡到窗口级,开到活动组)
    expect(dockTakesContentDrop(ev(el([]), osFiles, true))).toBe(false);
    expect(dockTakesContentDrop(ev(el([]), dataTransfer([{ path: '/w/a.ts', isDirectory: false }]), true))).toBe(false);
  });

  it('⇧ 把资源管理器的文件放到非文本区 → 编辑器面板在该组打开(文件夹不打开);文本上 / tab 栏 / 不按 ⇧ → 不处理', () => {
    // 选择器列表(`a, b`)命中其中一项即算
    const el = (sels: string[]) => ({ closest: (sel: string) => (sel.split(', ').some((s) => sels.includes(s)) ? {} : null) });
    const dt = dataTransfer([
      { path: '/w/a.ts', isDirectory: false },
      { path: '/w/dir', isDirectory: true },
      { path: '/w/b.png', isDirectory: false },
    ]);
    const open = vi.fn();
    const ev = (sels: string[], shiftKey: boolean, d: DataTransfer = dt) => ({
      target: el(sels) as unknown as EventTarget,
      dataTransfer: d,
      shiftKey,
      preventDefault: vi.fn(),
    });
    expect(isExplorerShiftDropInGroup(ev([], true))).toBe(true);
    const e = ev([], true);
    expect(openExplorerShiftDrop(e, 'editor:2', open)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(['/w/a.ts', '/w/b.png'], 'editor:2');
    open.mockClear();
    expect(openExplorerShiftDrop(ev(['[contenteditable="true"]'], true), 'editor:2', open)).toBe(false);
    expect(openExplorerShiftDrop(ev(['[data-editor-tab-bar]'], true), 'editor:2', open)).toBe(false);
    expect(openExplorerShiftDrop(ev([], false), 'editor:2', open)).toBe(false);
    expect(openExplorerShiftDrop(ev([], true, osFiles), 'editor:2', open)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('落点 → 拆分方向:左 / 右 / 上 / 下边缘拆分,中央不拆分;dispose 后不再监听', () => {
    expect((['left', 'right', 'top', 'bottom', 'center'] as Position[]).map(splitDirectionOfDrop)).toEqual([
      'left',
      'right',
      'up',
      'down',
      undefined,
    ]);
    const { tracked, over, drop } = setup();
    tracked.dispose();
    expect(over.size() + drop.size()).toBe(0);
  });

  it('编辑器组面板的判定:id 形态 + 组件类型', () => {
    expect(editorGroupIdOfDockGroup(editorGroup('editor:3') as never)).toBe('editor:3');
    expect(editorGroupIdOfDockGroup({ activePanel: { id: 'editor', view: { contentComponent: 'settings' } } } as never)).toBeUndefined();
    expect(editorGroupIdOfDockGroup({ activePanel: undefined } as never)).toBeUndefined();
    expect(editorGroupIdOfDockGroup(undefined)).toBeUndefined();
  });

  // 第 266 轮 B 组 3:冲突比较 tab 盖在编辑器组上 → 放进同一 dock 组里的编辑器组(VSCode 拖进差异编辑器 = 在其所在组打开)
  it('活动面板是冲突比较 tab:取同一 dock 组里的编辑器组;组里没有编辑器组 → undefined', () => {
    const editorPanel = { id: 'editor:2', view: { contentComponent: 'editor' } };
    const diff = { id: 'conflict-diff:t', view: { contentComponent: 'conflict-diff' }, params: { tabId: 't', groupId: 'editor:2' } };
    expect(editorGroupIdOfDockGroup({ activePanel: diff, panels: [editorPanel, diff] } as never)).toBe('editor:2');
    expect(editorGroupIdOfDockGroup({ activePanel: diff, panels: [diff] } as never)).toBeUndefined();
  });

  // 第 267 轮 A1:差异 tab 被拖出来单独成一个 dock 组(组里没有编辑器组)→ 修前不接收,拖进去没有任何反应。VSCode 差异编辑器总在
  // 某个编辑器组里,拖进去 = 在该组新增 tab:在差异 tab 处新建编辑器组打开(中央 = 同一 dock 组,边缘 = 那一侧),以来源组为源组
  describe('单独成组的冲突比较 tab', () => {
    const diff = (groupId = 'editor:2') => ({
      id: 'conflict-diff:t',
      view: { contentComponent: 'conflict-diff' },
      params: { tabId: 't', groupId },
    });
    const lone = (groupId?: string) => ({ activePanel: diff(groupId), panels: [diff(groupId)] });
    beforeEach(() =>
      useEditorStore.setState({
        groups: [
          { id: 'editor', tabIds: [], activeTabId: null },
          { id: 'editor:2', tabIds: [], activeTabId: null },
        ],
        activeGroupId: 'editor',
      }),
    );

    it('落点:来源组 + 在差异 tab 处新建;来源组已不在 → 活动编辑器组;同组有编辑器组 → 照旧放进它', () => {
      expect(editorDropTargetOfDockGroup(lone() as never)).toEqual({ groupId: 'editor:2', besidePanelId: 'conflict-diff:t' });
      expect(editorDropTargetOfDockGroup(lone('editor:9') as never)).toEqual({ groupId: 'editor', besidePanelId: 'conflict-diff:t' });
      const editorPanel = { id: 'editor:2', view: { contentComponent: 'editor' } };
      expect(editorDropTargetOfDockGroup({ activePanel: diff(), panels: [editorPanel, diff()] } as never)).toEqual({ groupId: 'editor:2' });
      expect(editorDropTargetOfDockGroup(terminalGroup as never)).toBeUndefined();
      expect(editorDropTargetOfDockGroup(undefined)).toBeUndefined();
    });

    it('资源管理器 / Finder 拖来:接受;放下 → 带 besidePanelId 交给打开(中央不拆分,边缘带方向)', () => {
      const { dragOver, dropOn, open, openOs } = setup(true);
      const dt = dataTransfer([{ path: '/w/b.ts', isDirectory: false }]);
      expect(dragOver({ dt, group: lone() })).toBe(true);
      expect(dragOver({ dt: osFiles, group: lone() })).toBe(true);
      dropOn({ dt, group: lone() });
      expect(open).toHaveBeenLastCalledWith(['/w/b.ts'], 'editor:2', undefined, { besidePanelId: 'conflict-diff:t' });
      dropOn({ dt, group: lone(), position: 'right' });
      expect(open).toHaveBeenLastCalledWith(['/w/b.ts'], 'editor:2', 'right', { besidePanelId: 'conflict-diff:t' });
      dropOn({ dt: osFiles, group: lone() });
      expect(openOs).toHaveBeenLastCalledWith(expect.anything(), {
        groupId: 'editor:2',
        besidePanelId: 'conflict-diff:t',
        direction: undefined,
      });
    });
  });
});

describe('放下后的打开', () => {
  const A = '/w/a.ts';
  const B = '/w/b.ts';
  const C = '/w/c.ts';

  beforeEach(() => {
    mocks.readFile.mockClear();
    mocks.splitEditor.mockReset();
    mocks.requestEditorFocus.mockReset();
    mocks.notifyError.mockReset();
    useEditorStore.setState({
      tabs: [],
      activeTabId: null,
      groups: [
        { id: 'editor', tabIds: [], activeTabId: null },
        { id: 'editor:2', tabIds: [], activeTabId: null },
      ],
      activeGroupId: 'editor',
      tabMru: new Map(),
      previewTabs: new Map(),
      stickyTabs: new Map(),
      mode: 'source',
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const group = (id: string) => useEditorStore.getState().groups.find((g) => g.id === id)!;
  const tabIdOf = (path: string) => useEditorStore.getState().tabs.find((t: EditorTab) => t.filePath === path)!.id;

  it('在放下的组按顺序常驻打开,第一个成为活动编辑器,该组成为活动组并请求聚焦', async () => {
    await openDroppedFiles([A, B], 'editor:2');
    const g = group('editor:2');
    expect(g.tabIds.map((id) => useEditorStore.getState().tabs.find((t) => t.id === id)!.filePath)).toEqual([A, B]);
    expect(g.activeTabId).toBe(tabIdOf(A));
    expect(useEditorStore.getState().activeGroupId).toBe('editor:2');
    expect(group('editor').tabIds).toEqual([]);
    expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor:2')).toBeUndefined();
    expect(mocks.requestEditorFocus).toHaveBeenCalledWith(tabIdOf(A), 'editor:2');
  });

  it('文件已是该组的预览 tab → 转常驻;已在别的组打开 → 也在目标组打开', async () => {
    const st = useEditorStore.getState();
    st.openTab(createTab(A, ''), { groupId: 'editor:2', preview: true });
    st.openTab(createTab(B, ''), { groupId: 'editor' });
    expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor:2')).toBe(tabIdOf(A));
    await openDroppedFiles([A, B], 'editor:2');
    expect(groupPreviewTabIdOf(useEditorStore.getState(), 'editor:2')).toBeUndefined();
    expect(group('editor:2').tabIds).toEqual([tabIdOf(A), tabIdOf(B)]);
    expect(group('editor').tabIds).toEqual([tabIdOf(B)]);
    expect(group('editor:2').activeTabId).toBe(tabIdOf(A));
  });

  it('打不开的文件照常提示,其余照开;都打不开 → 不切换不聚焦', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await openDroppedFiles(['/w/missing.ts', C], 'editor');
    expect(mocks.notifyError).toHaveBeenCalledTimes(1);
    expect(String(mocks.notifyError.mock.calls[0]![0])).toContain('missing.ts');
    expect(group('editor').activeTabId).toBe(tabIdOf(C));
    mocks.requestEditorFocus.mockReset();
    await openDroppedFiles(['/w/missing2.ts'], 'editor');
    expect(mocks.requestEditorFocus).not.toHaveBeenCalled();
  });

  it('落在边缘 → 先在那一侧拆出新组,再在新组里打开', async () => {
    mocks.splitEditor.mockImplementation((_dir: string, opts: { groupId: string; tabId: null }) =>
      useEditorStore.getState().splitGroup(opts.groupId, 'editor:3', opts.tabId),
    );
    await openDroppedFiles([A], 'editor', 'left');
    expect(mocks.splitEditor).toHaveBeenCalledWith('left', { groupId: 'editor', tabId: null });
    expect(group('editor:3').tabIds).toEqual([tabIdOf(A)]);
    expect(group('editor').tabIds).toEqual([]);
    expect(useEditorStore.getState().activeGroupId).toBe('editor:3');
  });

  it('besidePanelId(单独成组的冲突比较 tab):中央 → 在它所在 dock 组新建编辑器组(within)打开;边缘 → 在它那一侧新建', async () => {
    mocks.splitEditor.mockImplementation((_dir: string, opts: { groupId: string; tabId: null }) =>
      useEditorStore.getState().splitGroup(opts.groupId, 'editor:3', opts.tabId),
    );
    await openDroppedFiles([A], 'editor:2', undefined, { besidePanelId: 'conflict-diff:t' });
    expect(mocks.splitEditor).toHaveBeenLastCalledWith('within', { groupId: 'editor:2', tabId: null, besidePanelId: 'conflict-diff:t' });
    expect(group('editor:3').tabIds).toEqual([tabIdOf(A)]);
    expect(group('editor:2').tabIds).toEqual([]);
    expect(useEditorStore.getState().activeGroupId).toBe('editor:3');
    mocks.splitEditor.mockReturnValue(false);
    await openDroppedFiles([B], 'editor:2', 'down', { besidePanelId: 'conflict-diff:t' });
    expect(mocks.splitEditor).toHaveBeenLastCalledWith('down', { groupId: 'editor:2', tabId: null, besidePanelId: 'conflict-diff:t' });
    expect(group('editor:2').tabIds).toEqual([tabIdOf(B)]); // 建不了组 → 放进来源组
  });

  describe('放到 tab 栏的落点(VSCode multiEditorTabsControl onDrop → openEditors index)', () => {
    const R = '/w/README.md';
    const names = (gid = 'editor:2') =>
      group(gid).tabIds.map((id) => useEditorStore.getState().tabs.find((t) => t.id === id)!.filePath.split('/').pop());
    beforeEach(async () => {
      await openDroppedFiles([R], 'editor:2');
      await openDroppedFiles([A], 'editor:2');
      await openDroppedFiles([B], 'editor:2');
      expect(names()).toEqual(['README.md', 'a.ts', 'b.ts']);
    });

    it('新文件插入落点;已在组里的移到落点(原在落点前 → 落点左移一位);末尾落点 = 追加', async () => {
      await openDroppedFiles([C], 'editor:2', undefined, { index: 0 });
      expect(names()).toEqual(['c.ts', 'README.md', 'a.ts', 'b.ts']);
      expect(group('editor:2').activeTabId).toBe(tabIdOf(C));
      await openDroppedFiles([B], 'editor:2', undefined, { index: 0 });
      expect(names()).toEqual(['b.ts', 'c.ts', 'README.md', 'a.ts']);
      expect(group('editor:2').activeTabId).toBe(tabIdOf(B));
      // b 在落点 3(README 与 a 之间)前 → 移到 a 前面
      await openDroppedFiles([B], 'editor:2', undefined, { index: 3 });
      expect(names()).toEqual(['c.ts', 'README.md', 'b.ts', 'a.ts']);
      await openDroppedFiles([C], 'editor:2', undefined, { index: 4 });
      expect(names()).toEqual(['README.md', 'b.ts', 'a.ts', 'c.ts']);
    });

    it('多个文件按顺序排在落点,第一个激活;其中已打开的也移过去', async () => {
      await openDroppedFiles([C, A], 'editor:2', undefined, { index: 1 });
      expect(names()).toEqual(['README.md', 'c.ts', 'a.ts', 'b.ts']);
      expect(group('editor:2').activeTabId).toBe(tabIdOf(C));
      await openDroppedFiles([B, R], 'editor:2', undefined, { index: 0 });
      expect(names()).toEqual(['b.ts', 'README.md', 'c.ts', 'a.ts']);
    });

    it('固定区:落在固定区内 → 随之固定(VSCode index 在固定区内即固定);落在固定区边界之后 → 不固定', async () => {
      useEditorStore.getState().pinEditor(tabIdOf(R), 'editor:2');
      await openDroppedFiles([C], 'editor:2', undefined, { index: 0 });
      expect(names()).toEqual(['c.ts', 'README.md', 'a.ts', 'b.ts']);
      expect(groupStickyTabsOf(useEditorStore.getState(), 'editor:2')).toEqual([tabIdOf(C), tabIdOf(R)]);
      await openDroppedFiles([B], 'editor:2', undefined, { index: 2 });
      expect(names()).toEqual(['c.ts', 'README.md', 'b.ts', 'a.ts']);
      expect(groupStickyTabsOf(useEditorStore.getState(), 'editor:2')).toEqual([tabIdOf(C), tabIdOf(R)]);
    });

    it('拆分出新组时不用落点', async () => {
      mocks.splitEditor.mockImplementation((_dir: string, opts: { groupId: string; tabId: null }) =>
        useEditorStore.getState().splitGroup(opts.groupId, 'editor:3', opts.tabId),
      );
      await openDroppedFiles([C], 'editor:2', 'right', { index: 0 });
      expect(names('editor:3')).toEqual(['c.ts']);
      expect(names()).toEqual(['README.md', 'a.ts', 'b.ts']);
    });
  });

  it('拆分不了(组数已达上限等)→ 放进原组', async () => {
    mocks.splitEditor.mockReturnValue(false);
    await openDroppedFiles([A], 'editor:2', 'down');
    expect(group('editor:2').tabIds).toEqual([tabIdOf(A)]);
  });
});
