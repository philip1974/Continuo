// @vitest-environment jsdom
// BDD: editor-navigation-history —— 后退 / 前进:命令与键位、记录时机、执行、路径变更、工作区切换。见同目录 README。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { cursorSyntaxLeft, cursorSyntaxRight, defaultKeymap, selectSyntaxLeft, selectSyntaxRight } from '@codemirror/commands';

const mocks = vi.hoisted(() => ({ readFile: vi.fn() }));
vi.mock('../../panels/Editor/editor-file-deps', () => ({
  editorFileDeps: { fs: { readFile: mocks.readFile, writeFile: vi.fn() } },
}));

import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { coApp } from '@/plugins/co-app';
import { createTab, groupActiveTabIdOf, useEditorStore, withEncoding } from '@/stores/editor.store';
import { notify } from '@/notifications/notify';
import { useEncodingPickerStore } from '@/plugins/editor-encoding/store';
import { acceptEncodingPick } from '@/plugins/editor-encoding/encoding-actions';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { editorCommandSpecs } from '@/panels/Editor/editor-commands';
import {
  NAVIGATE_BACK_COMMAND_ID,
  NAVIGATE_FORWARD_COMMAND_ID,
  navigateBack,
  navigateForward,
  navigationStack,
  pruneDeletedNavigationEntries,
  resetNavigationHistory,
} from '@/panels/Editor/navigation-history';
import { navigationHistoryExtension } from '@/panels/Editor/codemirror-navigation-history';
import { navigationSelectionSource } from '@/panels/Editor/scrollToLine';
import { revealSymbol } from '@/panels/Editor/markdown-symbol-navigation';
import { endRecentEditorNavigation, openRecentlyUsedEditorInGroup } from '@/panels/Editor/editor-recent-cycle';
import { codeEditorBasicSetup, withoutAltArrowSyntaxKeys } from '@/panels/Editor/codemirror-basic-setup';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { coverEditorGroupWithDiffTab } from '../editor-recent-cycle/covered-editor-group-dock';
import { POPOUT_HOTKEY_COMMAND_IDS, winningCommandFor } from '@/plugins/command-palette/useCommandHotkeys';
import { isTerminalKeptHotkey, terminalYieldedCommandId } from '@/panels/Terminal/terminal-hotkeys';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const BACK = NAVIGATE_BACK_COMMAND_ID;
const FORWARD = NAVIGATE_FORWARD_COMMAND_ID;
const [A, B, C] = ['/w/a.ts', '/w/b.ts', '/w/c.ts'] as const;
const DOC = Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join('\n');
const st = () => useEditorStore.getState();
const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
const open = (p: string, groupId?: string) =>
  st().openTab(createTab(p, DOC), groupId === undefined ? undefined : { groupId });
/** 栈内容:`路径@行`(只记文件的不带行)。 */
const entries = (): string[] =>
  navigationStack().entries.map((e) => `${e.path}${e.selection ? `@${e.selection.line}` : ''}`);
const active = (): string | null => groupActiveTabIdOf(st(), st().activeGroupId);

const views: { tab: string; view: EditorView }[] = [];
/** 挂一个带导航记录扩展的视图(光标在第 line 行),登记进 store。 */
function mountView(tab: string, line = 1, groupId = 'editor'): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const state = EditorState.create({
    doc: DOC,
    selection: EditorSelection.cursor(EditorState.create({ doc: DOC }).doc.line(line).from),
    extensions: navigationHistoryExtension(tab, groupId),
  });
  const view = new EditorView({ state, parent });
  st().registerView(tab, view, groupId);
  views.push({ tab, view });
  return view;
}
const moveTo = (view: EditorView, line: number) =>
  view.dispatch({ selection: { anchor: view.state.doc.line(line).from }, userEvent: 'select' });
const cursorLine = (view: EditorView) => view.state.doc.lineAt(view.state.selection.main.head).number;

beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  mocks.readFile.mockReset();
  vi.restoreAllMocks();
  useEncodingPickerStore.getState().close();
  useWorkspaceStore.setState({ root: null });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
  resetNavigationHistory();
});

afterEach(() => {
  for (const { tab, view } of views.splice(0)) {
    st().unregisterView(tab, view);
    view.dom.remove();
    view.destroy();
  }
});

describe('命令与键位', () => {
  it('id 同 VSCode;mac ⌃- / ⌃⇧-,Windows / Linux Alt+← / Alt+→', () => {
    const mac = editorCommandSpecs('mac');
    expect(mac.find((s) => s.id === BACK)?.hotkey).toBe('ctrl+-');
    expect(mac.find((s) => s.id === FORWARD)?.hotkey).toBe('ctrl+shift+-');
    const other = editorCommandSpecs('other');
    expect(other.find((s) => s.id === BACK)?.hotkey).toBe('alt+left');
    expect(other.find((s) => s.id === FORWARD)?.hotkey).toBe('alt+right');
  });

  it('经命令注册表注册,三语标题', () => {
    for (const [id, title] of [
      [BACK, ['Go Back', '返回']],
      [FORWARD, ['Go Forward', '前进']],
    ] as const) {
      const spec = coApp.commands.get(id);
      expect(spec).toBeDefined();
      const k = spec!.titleKey as keyof typeof en;
      expect(en[k]).toBe(title[0]);
      expect(zh[k]).toBe(title[1]);
      expect(ko[k]).toBeTruthy();
    }
  });

  // 注册表按运行平台注册键位:按平台取 spec 做分发判定
  it('分发:mac ⌃- / ⌃⇧-(⇧ 时 e.key 为 _ 也认);⌘- 不是', () => {
    const all = editorCommandSpecs('mac');
    expect(winningCommandFor(key({ key: '-', code: 'Minus', ctrlKey: true }), all, 'mac', {})?.id).toBe(BACK);
    expect(winningCommandFor(key({ key: '_', code: 'Minus', ctrlKey: true, shiftKey: true }), all, 'mac', {})?.id).toBe(
      FORWARD,
    );
    expect(winningCommandFor(key({ key: '-', code: 'Minus', metaKey: true }), all, 'mac', {})?.id).not.toBe(BACK);
  });

  it('分发:Windows / Linux Alt+← / Alt+→', () => {
    const all = editorCommandSpecs('other');
    expect(winningCommandFor(key({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true }), all, 'other', {})?.id).toBe(BACK);
    expect(winningCommandFor(key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true }), all, 'other', {})?.id).toBe(
      FORWARD,
    );
  });

  it('终端里不让出(照常进 shell,VSCode commandsToSkipShell 不含),也不冒泡到全局分发(焦点留在终端)', () => {
    const registry = (platform: 'mac' | 'other') => ({ getAll: () => editorCommandSpecs(platform) });
    const macBack = key({ key: '-', code: 'Minus', ctrlKey: true });
    const otherBack = key({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
    expect(terminalYieldedCommandId(macBack, 'mac', {}, registry('mac'))).toBeNull();
    expect(terminalYieldedCommandId(otherBack, 'other', {}, registry('other'))).toBeNull();
    // 第四十轮审计:xterm 对 ⌃- 什么都不发,事件冒泡到全局执行了后退 → 终端截住冒泡
    expect(isTerminalKeptHotkey(macBack, 'mac', {}, registry('mac'))).toBe(true);
    expect(isTerminalKeptHotkey(otherBack, 'other', {}, registry('other'))).toBe(true);
    expect(isTerminalKeptHotkey(key({ key: '_', code: 'Minus', ctrlKey: true, shiftKey: true }), 'mac', {}, registry('mac'))).toBe(
      true,
    );
    // 用户改绑到带 ⌘ 的键 → 照常交给工作台(VSCode:Meta 键跳过 shell)
    expect(isTerminalKeptHotkey(key({ key: '[', code: 'BracketLeft', metaKey: true }), 'mac', { [BACK]: 'mod+[' }, registry('mac'))).toBe(
      false,
    );
  });

  it('popout 子窗里也分发', () => {
    expect(POPOUT_HOTKEY_COMMAND_IDS.has(BACK)).toBe(true);
    expect(POPOUT_HOTKEY_COMMAND_IDS.has(FORWARD)).toBe(true);
  });

  it('CodeMirror:Windows / Linux 去掉 Alt+← / Alt+→ 按语法跳,mac 的 ⌃← / ⌃→ 保留;按语法选择(⇧)让给扩展 / 收缩选区', () => {
    const out = withoutAltArrowSyntaxKeys(defaultKeymap);
    const syntax = out.filter((b) => b.run === cursorSyntaxLeft || b.run === cursorSyntaxRight);
    expect(syntax.every((b) => b.key === undefined)).toBe(true);
    expect(syntax.map((b) => b.mac)).toEqual(['Ctrl-ArrowLeft', 'Ctrl-ArrowRight']);
    // ⇧Alt+← / ⇧Alt+→(mac ⌃⇧← / ⌃⇧→)是 VSCode 的收缩 / 扩展选区(见 src/__tests__/editor-language-commands/)
    expect(syntax.some((b) => b.shift !== undefined)).toBe(false);
    expect(out.some((b) => b.run === selectSyntaxLeft || b.run === selectSyntaxRight)).toBe(false);
  });

  it('CodeMirror 编辑区里按 Alt+← / Alt+→ / ⇧Alt+← 不被 CodeMirror 吞掉(jsdom 非 mac;⇧Alt+← 经注册表分发为收缩选区)', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new EditorView({
      state: EditorState.create({ doc: 'foo(bar)\n', selection: EditorSelection.cursor(8), extensions: codeEditorBasicSetup }),
      parent,
    });
    const press = (init: KeyboardEventInit): boolean => {
      const e = key(init);
      view.contentDOM.dispatchEvent(e);
      return e.defaultPrevented;
    };
    try {
      expect(press({ key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37, altKey: true })).toBe(false);
      expect(press({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, altKey: true })).toBe(false);
      expect(press({ key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37, altKey: true, shiftKey: true })).toBe(false);
    } finally {
      view.destroy();
      parent.remove();
    }
  });
});

describe('换编辑器时记录', () => {
  it('打开 / 切换文件各记一条', () => {
    open(A);
    open(B);
    st().switchTab(A);
    expect(entries()).toEqual([A, B, A]);
  });

  it('⌃Tab 按住修饰键连按:途经的编辑器不各记一条,只记最后落到的', () => {
    open(A);
    open(B);
    open(C);
    expect(entries()).toEqual([A, B, C]);
    openRecentlyUsedEditorInGroup(1); // → B
    openRecentlyUsedEditorInGroup(1); // → A
    endRecentEditorNavigation();
    expect(active()).toBe(A);
    expect(entries()).toEqual([A, B, C, A]);
    openRecentlyUsedEditorInGroup(1); // 新一次导航 → C
    openRecentlyUsedEditorInGroup(1); // → B
    openRecentlyUsedEditorInGroup(1); // → A(与前一条同一位置 → 合并)
    endRecentEditorNavigation();
    expect(entries()).toEqual([A, B, C, A]);
  });

  it('换过来时视图尚未挂载(只记了文件)、没动光标就离开 / 关掉 → 这条补上离开时的光标(VSCode 换编辑器即记下其选区)', () => {
    open(A);
    open(B);
    st().switchTab(A); // ⌘P 切回后台 tab:活动 tab 先变,视图随后才挂载(按缓存恢复光标,不产生选区变化)
    mountView(A, 120);
    expect(entries()).toEqual([A, B, A]);
    st().switchTab(B);
    expect(entries()).toEqual([A, B, `${A}@120`, B]);

    open(C);
    mountView(C, 30);
    st().closeTab(C); // 关掉当前 tab:视图此刻仍登记着 → 先补上光标,再记接替的编辑器
    expect(entries().slice(0, 5)).toEqual([A, B, `${A}@120`, B, `${C}@30`]);
    expect(entries()).toHaveLength(6);
  });

  it('会话恢复(requestFocus:false 的程序化打开)不记', () => {
    st().openTab(createTab(A, DOC), { requestFocus: false });
    st().openTab(createTab(B, DOC), { requestFocus: false });
    expect(entries()).toEqual([]);
  });

  it('关掉当前 tab、相邻 tab 接替 → 记(VSCode 同)', () => {
    open(A);
    open(B);
    st().closeTab(B);
    expect(entries()).toEqual([A, B, A]);
  });

  it('切到另一个编辑器组 → 记(组 + 文件是一条)', () => {
    useEditorStore.setState({
      tabs: [createTab(A, DOC), createTab(B, DOC)],
      groups: [
        { id: 'editor', tabIds: [A], activeTabId: A },
        { id: 'editor:2', tabIds: [B], activeTabId: B },
      ],
      activeGroupId: 'editor',
      activeTabId: A,
    });
    st().setActiveGroup('editor:2');
    st().setActiveGroup('editor');
    expect(navigationStack().entries.map((e) => `${e.groupId}:${e.path}`)).toEqual(['editor:2:/w/b.ts', 'editor:/w/a.ts']);
  });
});

describe('同一文件内的光标', () => {
  it('跳 ≥ 10 行新记一条;小幅移动与打字只更新当前这条', () => {
    open(A);
    const view = mountView(A, 1);
    moveTo(view, 5);
    expect(entries()).toEqual([`${A}@5`]);
    moveTo(view, 300);
    expect(entries()).toEqual([`${A}@5`, `${A}@300`]);
    view.dispatch(view.state.replaceSelection('typed'));
    moveTo(view, 303);
    expect(entries()).toEqual([`${A}@5`, `${A}@303`]);
  });

  it('当前这条还没有光标(刚换过来)→ 先按移动前的光标补上,再记跳转目标', () => {
    open(A);
    const view = mountView(A, 20);
    moveTo(view, 300);
    expect(entries()).toEqual([`${A}@20`, `${A}@300`]);
  });

  it('来源是跳转 / 导航的选区变化(事务带 navigationSelectionSource)相距 < 10 行也新记;后退回到原行', async () => {
    open(A);
    const view = mountView(A, 1);
    moveTo(view, 2);
    view.dispatch({ selection: { anchor: view.state.doc.line(6).from }, annotations: navigationSelectionSource.of('jump') });
    expect(entries()).toEqual([`${A}@2`, `${A}@6`]);
    await navigateBack();
    expect(cursorLine(view)).toBe(2);
  });

  it('`@` 符号跳转(Markdown 源码模式)到相距 < 10 行的标题:新记一条(VSCode JUMP)', async () => {
    const md = '/w/n.md';
    open(md);
    const view = mountView(md, 1);
    moveTo(view, 2);
    const target = { kind: 'codemirror' as const, view, groupId: 'editor', tabId: md, filePath: md, content: DOC };
    const symbol = { name: 'x', text: 'x', level: 1, line: 7, endLine: 9, ordinal: 0 };
    await revealSymbol(target, symbol as never, {
      focus: false,
      record: true,
      select: 'start',
      reveal: 'center',
      outline: { roots: [symbol as never], flat: [symbol as never] },
    });
    expect(entries()).toEqual([`${md}@2`, `${md}@7`]);
  });

  it('不是活动编辑器的视图(另一组 / 后台)的选区变化不记', () => {
    open(A);
    open(B);
    const view = mountView(A, 1);
    moveTo(view, 300);
    expect(entries()).toEqual([A, B]);
  });
});

describe('执行后退 / 前进', () => {
  it('回到原文件的原光标(居中),再前进;执行本身不记录', async () => {
    open(A);
    const a = mountView(A, 1);
    moveTo(a, 200);
    open(B);
    moveTo(a, 1); // 后台视图被别处移动(不是活动编辑器,不记)
    expect(entries()).toEqual([`${A}@1`, `${A}@200`, B]);
    await navigateBack();
    expect(active()).toBe(A);
    expect(cursorLine(a)).toBe(200);
    expect(entries()).toEqual([`${A}@1`, `${A}@200`, B]);
    expect(navigationStack().index).toBe(1);
    await navigateForward();
    expect(active()).toBe(B);
    expect(navigationStack().index).toBe(2);
  });

  it('同一文件内跳远后后退 → 回到原行', async () => {
    open(A);
    const a = mountView(A, 40);
    moveTo(a, 41);
    moveTo(a, 350);
    await navigateBack();
    expect(cursorLine(a)).toBe(41);
    await navigateForward();
    expect(cursorLine(a)).toBe(350);
  });

  it('后退后产生新导航 → 前进部分清掉;栈到头 no-op', async () => {
    open(A);
    open(B);
    await navigateBack();
    expect(active()).toBe(A);
    open(C);
    expect(entries()).toEqual([A, C]);
    await navigateForward();
    expect(active()).toBe(C);
    await navigateBack();
    await navigateBack();
    expect(active()).toBe(A);
  });

  it('文件没开着 → 读盘打开;读不到 → 提示,不切换', async () => {
    open(A);
    open(B);
    st().closeTab(A);
    mocks.readFile.mockResolvedValueOnce({ ok: true, data: DOC });
    await navigateBack();
    expect(mocks.readFile).toHaveBeenCalledWith(A);
    expect(active()).toBe(A);

    open(C);
    st().closeTab(A);
    // 栈:A, B, A, C;此刻活动 C。后退到 A(已关、读不到)→ 「打开失败 a.ts：<原因>」(提示带文件名)
    const err = vi.spyOn(notify, 'error').mockImplementation(() => {});
    mocks.readFile.mockResolvedValueOnce({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' });
    await navigateBack();
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0]![0])).toContain('a.ts');
    expect(active()).toBe(C);
  });

  it('已关闭的文件关闭前选定过编码(Latin-1 等)→ 按该编码重新读(VSCode 导航记录带 preferredEncoding)', async () => {
    st().openTab(withEncoding(createTab(A, DOC), 'windows1252', true));
    open(B);
    st().closeTab(A);
    mocks.readFile.mockResolvedValueOnce({ ok: true, data: DOC, encoding: 'windows1252' });
    await navigateBack();
    expect(mocks.readFile).toHaveBeenCalledWith(A, { encoding: 'windows1252' });
    expect(active()).toBe(A);
    expect(st().tabs.find((t) => t.id === A)).toMatchObject({ encoding: 'windows1252', encodingPinned: true });
    expect(useEncodingPickerStore.getState().isOpen).toBe(false);
  });

  it('已关闭的文件无编码记录且不是 UTF-8 → 编码选择器(不只提示);选定后按该编码打开,仍算执行中(不新记、不截前进部分)', async () => {
    const err = vi.spyOn(notify, 'error').mockImplementation(() => {});
    open(A);
    navigationStack().notify({ groupId: 'editor', path: A, selection: { line: 30, column: 1, startLine: 30 } });
    open(B);
    st().closeTab(A);
    expect(entries()).toEqual([`${A}@30`, B]);
    mocks.readFile.mockResolvedValueOnce({ ok: false, code: 'FS_UNKNOWN_ENCODING', message: 'not utf-8' });
    await navigateBack();
    expect(err).not.toHaveBeenCalled();
    const req = useEncodingPickerStore.getState().request;
    expect(req).toMatchObject({ kind: 'open', name: 'a.ts' });
    mocks.readFile.mockResolvedValueOnce({ ok: true, data: DOC, encoding: 'gbk' });
    acceptEncodingPick(req!, 'gbk');
    await vi.waitFor(() => expect(active()).toBe(A));
    expect(mocks.readFile).toHaveBeenLastCalledWith(A, { encoding: 'gbk' });
    await new Promise((r) => setTimeout(r, 0));
    expect(entries()).toEqual([`${A}@30`, B]);
    expect(navigationStack().index).toBe(0);
    await navigateForward();
    expect(active()).toBe(B);
  });

  it('原编辑器组已不在 → 在触发窗口的编辑器组打开', async () => {
    useEditorStore.setState({
      tabs: [createTab(A, DOC), createTab(B, DOC), createTab(C, DOC)],
      groups: [
        { id: 'editor', tabIds: [B], activeTabId: B },
        { id: 'editor:2', tabIds: [C], activeTabId: C },
        { id: 'editor:3', tabIds: [A], activeTabId: A },
      ],
      activeGroupId: 'editor:3',
      activeTabId: A,
    });
    st().setActiveGroup('editor');
    expect(navigationStack().entries.map((e) => `${e.groupId}:${e.path}`)).toEqual([`editor:3:${A}`, `editor:${B}`]);
    st().removeGroup('editor:3', 'all'); // A 移到相邻的 editor:2
    await navigateBack();
    expect(st().activeGroupId).toBe('editor');
    expect(active()).toBe(A);
  });
});

// 第 267 轮:VSCode 差异编辑器作为活动编辑器进导航栈,后退回到冲突文件;此前跳过它落到更早的文件,只有一个文件时无反应
describe('冲突比较差异 tab 挡在编辑器组前面时后退', () => {
  afterEach(() => setDockApi(null));

  it('第一步回到被挡住组的活动 tab(冲突文件,露出它),再后退回到更早的文件', async () => {
    open(B);
    open(A);
    const dock = coverEditorGroupWithDiffTab(A);
    await navigateBack();
    expect(active()).toBe(A);
    expect(dock.editorShown()).toBe(true);
    expect(entries()).toEqual([B, A]);
    await navigateBack();
    expect(active()).toBe(B);
  });

  it('只开着冲突文件 → 后退露出它', async () => {
    open(A);
    const dock = coverEditorGroupWithDiffTab(A);
    await navigateBack();
    expect(active()).toBe(A);
    expect(dock.editorShown()).toBe(true);
  });

  // 第 268 轮:焦点在同组终端里(终端挡在差异 tab 前)同样算挡住;此前后退回到 b
  it('焦点在同组终端里(终端挡在差异 tab 前)→ 后退同样先露出冲突文件', async () => {
    open(B);
    open(A);
    const dock = coverEditorGroupWithDiffTab(A, { terminalInFront: true });
    await navigateBack();
    expect(active()).toBe(A);
    expect(dock.editorShown()).toBe(true);
  });

  // 第 269 轮:重启恢复后面板 MRU 只有窗口活动面板(另一组);被挡住按 dock 组正显示的面板判,此前后退回到 b
  it('重启恢复(活动面板在另一 dock 组)→ 后退同样先露出冲突文件', async () => {
    open(B);
    open(A);
    const dock = coverEditorGroupWithDiffTab(A, { restored: true });
    await navigateBack();
    expect(active()).toBe(A);
    expect(dock.editorShown()).toBe(true);
  });
});

describe('文件删除 / 移动、工作区切换', () => {
  it('删除:剔除其下条目;移动 / 改名:路径改写', () => {
    open(A);
    open('/w/d/x.ts');
    open(B);
    st().removePaths(['/w/d']);
    expect(entries()).toEqual([A, B]);
    st().renamePath(B, '/w/b2.ts');
    expect(entries()).toEqual([A, '/w/b2.ts']);
  });

  it('关掉的无标题文件(释放)→ 剔除其条目,相邻重复合并;后退直接回到更早的文件(VSCode 编辑器释放时 remove)', async () => {
    const untitled = 'untitled:Untitled-1';
    open(A);
    open(untitled);
    open(B);
    st().closeTab(untitled);
    expect(entries()).toEqual([A, B]);
    await navigateBack();
    expect(active()).toBe(A);
  });

  it('关掉的无标题文件夹在两条相同位置之间 → 合并成一条', () => {
    const untitled = 'untitled:Untitled-1';
    open(A);
    open(untitled);
    st().switchTab(A);
    open(B);
    st().closeTab(untitled);
    expect(entries()).toEqual([A, B]);
  });

  it('已关闭的文件被外部删除(工作区文件监听)→ 确认不存在后剔除;仍存在 / 只改内容 → 不动', async () => {
    vi.useFakeTimers();
    try {
      const gone = new Set<string>();
      const statNotFound = vi.fn(async (p: string) => gone.has(p));
      const emit = (dir: string, files?: readonly string[], changeOnly = false) =>
        pruneDeletedNavigationEntries(dir, files, changeOnly, statNotFound);
      open(A);
      open(B);
      open(C);
      st().closeTab(B);
      emit('/w', ['b.ts'], true); // 只改内容(changeOnly)→ 不查
      expect(statNotFound).not.toHaveBeenCalled();
      emit('/w', ['b.ts']); // 仍存在
      await vi.advanceTimersByTimeAsync(1000);
      expect(entries()).toEqual([A, B, C]);
      gone.add(B);
      emit('/w', ['b.ts']);
      await vi.advanceTimersByTimeAsync(1000);
      expect(entries()).toEqual([A, C]);
      await navigateBack();
      expect(active()).toBe(A);
    } finally {
      vi.useRealTimers();
    }
  });

  it('监听上报的文件名与条目只差大小写 / Unicode 组合形式 → 同样确认并剔除(同外部同步的文件名折叠)', async () => {
    vi.useFakeTimers();
    try {
      const statNotFound = vi.fn(async () => true);
      const nfd = '/w/café.ts';
      open(A);
      open('/w/Foo.ts');
      open(nfd);
      open(C);
      st().closeTab('/w/Foo.ts');
      st().closeTab(nfd);
      pruneDeletedNavigationEntries('/w', ['foo.ts', 'café.ts'], false, statNotFound);
      await vi.advanceTimersByTimeAsync(1000);
      expect(statNotFound).toHaveBeenCalledWith('/w/Foo.ts');
      expect(statNotFound).toHaveBeenCalledWith(nfd);
      expect(entries()).toEqual([A, C]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('macOS / Linux:外部删掉名字含 `\\` 的目录(`x\\y`)→ 其内条目同样确认并剔除', async () => {
    vi.useFakeTimers();
    try {
      const inside = '/w/x\\y/a.ts';
      const statNotFound = vi.fn(async (p: string) => p === inside);
      open(A);
      open(inside);
      open(C);
      st().closeTab(inside);
      pruneDeletedNavigationEntries('/w', ['x\\y'], false, statNotFound);
      await vi.advanceTimersByTimeAsync(1000);
      expect(statNotFound).toHaveBeenCalledWith(inside);
      expect(entries()).toEqual([A, C]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('切换工作区根:不在新根下的条目剔除', () => {
    open('/x/c.ts');
    open(A);
    useWorkspaceStore.setState({ root: '/w' });
    expect(entries()).toEqual([A]);
  });
});

// 记下的位置之后超出文档(外部改短 / git checkout):此前 scrollToLine 越界原地不动,后退看起来没反应;VSCode 由模型校正到末行
describe('后退 / 前进到超出文档的位置', () => {
  it("行超出 → 文档末尾", async () => {
    open(A);
    const v = mountView(A, 1);
    moveTo(v, 300);
    moveTo(v, 10);
    expect(entries()).toEqual([`${A}@1`, `${A}@300`, `${A}@10`]);
    v.dispatch({ changes: { from: v.state.doc.line(50).to, to: v.state.doc.length } });
    await navigateBack();
    expect(cursorLine(v)).toBe(50);
    // 落在文档末尾(VSCode _validatePosition),不是末行的原列
    expect(v.state.selection.main.head).toBe(v.state.doc.length);
  });
});

// 关掉的组的条目与相邻的同一位置(不论组)合并:此前留着,后退落到原组同一位置,白按两次才动(VSCode onDidRemoveGroup 同样不留这一步)
describe('关掉编辑器组', () => {
  it('该组的条目与相邻的同一位置合并:拆分后关掉新组,后退一次就回到上一个位置', async () => {
    open(B);
    mountView(B, 1, 'editor');
    open(A);
    const v1 = mountView(A, 1, 'editor');
    moveTo(v1, 100);
    st().splitGroup('editor', 'editor:2', A);
    const v2 = mountView(A, 100, 'editor:2');
    st().removeGroup('editor:2', 'none');
    const i = views.findIndex((x) => x.view === v2);
    st().unregisterView(A, v2);
    v2.destroy();
    views.splice(i, 1);
    expect(entries()).toEqual([`${B}@1`, `${A}@1`, `${A}@100`]);
    await navigateBack();
    expect(active()).toBe(A);
    expect(cursorLine(v1)).toBe(1);
  });
});
