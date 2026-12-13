// @vitest-environment jsdom
// BDD:改名 / 移动顶掉目标上的 tab 后,按 tab id 记的每 tab 状态归移入者(规则 6);大小写不敏感的文件系统上
// 大小写不同的路径也算同一目标(规则 7)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createTab,
  editorGroupsOf,
  groupPreviewTabIdOf,
  groupStickyTabsOf,
  groupTabMruOf,
  groupTabsOf,
  unsavedTabsReplacedByMoves,
  useEditorStore,
  type EditorFocusOpts,
} from '../../stores/editor.store';
import { markdownScrollTopOf, saveMarkdownScrollTop } from '../../panels/Editor/editor-view-state-cache';

const A = '/w/src/a.ts';
const B = '/w/src/b.ts';
const C = '/w/src/c.ts';
const D = '/w/src/d.ts';
const UPPER_B = '/w/src/B.ts';

let originalPlatform: PropertyDescriptor | undefined;
function setPlatform(p: string): void {
  Object.defineProperty(window.navigator, 'platform', { value: p, configurable: true });
}

function reset(): void {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    tabMru: new Map(),
    stickyTabs: new Map(),
    svgTextTabs: new Map(),
    previewTabs: new Map(),
    viewRefs: new Map(),
  });
}

beforeEach(() => {
  originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
  setPlatform('MacIntel');
  reset();
});
afterEach(() => {
  if (originalPlatform) Object.defineProperty(window.navigator, 'platform', originalPlatform);
  else delete (window.navigator as { platform?: string }).platform;
});

const st = () => useEditorStore.getState();
const open = (path: string, opts?: EditorFocusOpts, content = path) => st().openTab(createTab(path, content), opts);
const ids = (groupId = 'editor') => groupTabsOf(st(), groupId).map((t) => t.id);

/** 规则 1:tab id 唯一、组内 id 唯一且都在 tabs 里、活动 tab 在组里。 */
function expectInvariant(): void {
  const s = st();
  const all = s.tabs.map((t) => t.id);
  expect(new Set(all).size, `tabs 有重复 id: ${all.join(', ')}`).toBe(all.length);
  for (const g of editorGroupsOf(s)) {
    expect(new Set(g.tabIds).size).toBe(g.tabIds.length);
    for (const id of g.tabIds) expect(all).toContain(id);
    if (g.activeTabId !== null) expect(g.tabIds).toContain(g.activeTabId);
  }
}

describe('规则 6:被顶掉的 tab 的每 tab 状态不转给移入者,移入者带着自己的', () => {
  it('审计:常驻的 a.ts 改名到已删除的预览 tab b.ts → 移入者仍常驻,之后预览打开别的文件不把它替换掉', () => {
    open(A); // 双击:常驻
    open(B, { preview: true }); // 单击:预览
    st().markPathsDeleted([B]); // 终端删除:tab 留着、干净
    st().renamePath(A, B);
    expectInvariant();
    expect(groupPreviewTabIdOf(st(), 'editor')).toBeUndefined();
    open(C, { preview: true });
    expect(ids()).toEqual([B, C]);
    expect(st().tabs.find((t) => t.id === B)!.content).toBe(A);
  });

  it('移入者原是预览 tab → 改名后在新 id 上仍是预览(VSCode handleMovedFile:pinned 取源编辑器的)', () => {
    open(B);
    st().markPathsDeleted([B]);
    open(A, { preview: true });
    st().renamePath(A, B);
    expectInvariant();
    expect(groupPreviewTabIdOf(st(), 'editor')).toBe(B);
  });

  it('组内最近使用顺序:移入者占自己的位置,被顶掉的 tab 的位置去掉', () => {
    open(A);
    open(D);
    open(B);
    st().markPathsDeleted([B]);
    open(C);
    expect(groupTabMruOf(st(), 'editor')).toEqual([C, B, D, A]);
    st().renamePath(A, B);
    expect(groupTabMruOf(st(), 'editor')).toEqual([C, D, B]);
  });

  it('视图状态:有移入者的组里被顶掉的 tab 的作废(移入者没有也不继承);没有移入者的组里保留', () => {
    open(B);
    expect(st().splitGroup('editor', 'editor:2', B)).toBe(true);
    open(A, { groupId: 'editor' });
    st().markPathsDeleted([B]);
    saveMarkdownScrollTop(B, 111, 'editor');
    saveMarkdownScrollTop(B, 222, 'editor:2');
    st().renamePath(A, B);
    expectInvariant();
    expect(markdownScrollTopOf(B, 'editor')).toBeUndefined();
    expect(markdownScrollTopOf(B, 'editor:2')).toBe(222);
  });

  it('没有移入者的组里,被顶掉的 tab 的固定状态保留(该组的编辑器没被替换)', () => {
    open(B);
    expect(st().splitGroup('editor', 'editor:2', B)).toBe(true);
    st().pinEditor(B, 'editor:2');
    st().pinEditor(B, 'editor');
    open(A, { groupId: 'editor' });
    st().markPathsDeleted([B]);
    st().renamePath(A, B);
    expectInvariant();
    expect(groupStickyTabsOf(st(), 'editor')).toEqual([]);
    expect(groupStickyTabsOf(st(), 'editor:2')).toEqual([B]);
  });
});

describe('规则 7:大小写不敏感的文件系统上,大小写不同的路径是同一目标', () => {
  function upperSetup(): void {
    open(UPPER_B, undefined, 'B');
    st().updateContent(UPPER_B, 'B-EDIT');
    st().markPathsDeleted([UPPER_B]);
    open(A, undefined, 'A');
  }

  it('macOS:已删除未保存的 B.ts,把 a.ts 改名为 b.ts → 需确认;确认后只剩一个 b.ts tab(内容是 a 的)', () => {
    upperSetup();
    expect(unsavedTabsReplacedByMoves(st().tabs, [{ from: A, to: B }]).map((t) => t.id)).toEqual([UPPER_B]);
    st().renamePath(A, B);
    expectInvariant();
    expect(st().tabs.map((t) => [t.id, t.content])).toEqual([[B, 'A']]);
    expect(st().activeTabId).toBe(B);
  });

  it('被顶掉的是活动 tab → 活动 tab 换成移入者', () => {
    upperSetup();
    st().switchTab(UPPER_B);
    expect(st().activeTabId).toBe(UPPER_B);
    st().renamePath(A, B);
    expectInvariant();
    expect(st().activeTabId).toBe(B);
  });

  it('文件夹改名:新文件夹下大小写不同的旧 tab 被顶掉', () => {
    open('/w/Lib/x.ts', undefined, 'old');
    st().updateContent('/w/Lib/x.ts', 'old-EDIT');
    st().markPathsDeleted(['/w/Lib']);
    open('/w/src/x.ts', undefined, 'new');
    expect(unsavedTabsReplacedByMoves(st().tabs, [{ from: '/w/src', to: '/w/lib' }]).map((t) => t.id)).toEqual(['/w/Lib/x.ts']);
    st().renamePath('/w/src', '/w/lib');
    expectInvariant();
    expect(st().tabs.map((t) => t.id)).toEqual(['/w/lib/x.ts']);
  });

  it('多组:只有被顶掉的 B.ts 的组里换成 b.ts(固定状态保留),各组无重复、无悬空 id', () => {
    open(UPPER_B, undefined, 'B');
    expect(st().splitGroup('editor', 'editor:2', UPPER_B)).toBe(true);
    st().pinEditor(UPPER_B, 'editor:2');
    open(A, { groupId: 'editor' }, 'A');
    st().markPathsDeleted([UPPER_B]);
    st().renamePath(A, B);
    expectInvariant();
    expect(st().tabs.map((t) => t.id)).toEqual([B]);
    expect(ids('editor')).toEqual([B]);
    expect(ids('editor:2')).toEqual([B]);
    expect(groupStickyTabsOf(st(), 'editor:2')).toEqual([B]);
  });

  it('Windows 同样不计大小写;Linux 大小写敏感:B.ts 与 b.ts 是两个文件,不顶掉', () => {
    setPlatform('Win32');
    upperSetup();
    expect(unsavedTabsReplacedByMoves(st().tabs, [{ from: A, to: B }])).toHaveLength(1);
    reset();
    setPlatform('Linux x86_64');
    upperSetup();
    expect(unsavedTabsReplacedByMoves(st().tabs, [{ from: A, to: B }])).toEqual([]);
    st().renamePath(A, B);
    expectInvariant();
    expect(st().tabs.map((t) => t.id).sort()).toEqual([UPPER_B, B].sort());
  });

  describe('同一文件以不同大小写开着两个 tab,一起被移到同一个新路径(Windows 上改名的路径匹配不计大小写)', () => {
    const LOWER = '/w/d/b.ts';
    const UPPER_DIR = '/w/D/b.ts';
    const MOVED = '/w/e/b.ts';

    it('文件夹改名 → 只剩一个 tab;有未保存修改的那个接替,不需确认', () => {
      setPlatform('Win32');
      open(LOWER, undefined, 'lower');
      open(UPPER_DIR, undefined, 'upper');
      st().updateContent(UPPER_DIR, 'upper-EDIT');
      st().switchTab(LOWER);
      expect(unsavedTabsReplacedByMoves(st().tabs, [{ from: '/w/d', to: '/w/e' }])).toEqual([]);
      st().renamePath('/w/d', '/w/e');
      expectInvariant();
      expect(st().tabs.map((t) => [t.id, t.content])).toEqual([[MOVED, 'upper-EDIT']]);
      expect(st().activeTabId).toBe(MOVED);
    });

    it('两个都有未保存修改 → 被顶掉的那个先确认;确认后只剩一个', () => {
      setPlatform('Win32');
      open(LOWER, undefined, 'lower');
      st().updateContent(LOWER, 'lower-EDIT');
      open(UPPER_DIR, undefined, 'upper');
      st().updateContent(UPPER_DIR, 'upper-EDIT');
      expect(unsavedTabsReplacedByMoves(st().tabs, [{ from: '/w/d', to: '/w/e' }]).map((t) => t.id)).toEqual([UPPER_DIR]);
      st().renamePath('/w/d', '/w/e');
      expectInvariant();
      expect(st().tabs.map((t) => [t.id, t.content])).toEqual([[MOVED, 'lower-EDIT']]);
    });

    it('多组:各在一组 → 两组都留着这个文件(同一个 tab),无重复、无悬空 id', () => {
      setPlatform('Win32');
      open(LOWER);
      expect(st().splitGroup('editor', 'editor:2')).toBe(true);
      open(UPPER_DIR, { groupId: 'editor:2' });
      st().closeTab(LOWER, 'editor:2');
      expect(ids('editor')).toEqual([LOWER]);
      expect(ids('editor:2')).toEqual([UPPER_DIR]);
      st().renamePath('/w/d', '/w/e');
      expectInvariant();
      expect(st().tabs.map((t) => t.id)).toEqual([MOVED]);
      expect(ids('editor')).toEqual([MOVED]);
      expect(ids('editor:2')).toEqual([MOVED]);
    });
  });
});
