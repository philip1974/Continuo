// @vitest-environment jsdom
// BDD: search-editor / 6 视图:去抖 / Enter / 选项立即搜索、上下文行开关与行数、非法正则、完成才写入结果(未保存的不脏,
// 文件型变脏)、迟到结果丢弃、双击 / ⌘ 单击转到位置(按设置)、F4 选中命中并播报、Esc 回查询框、「运行搜索」、读屏名称
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { SearchEvent, SearchQuery } from '../../../electron/shared/workspace-search';

const h = vi.hoisted(() => ({
  start: vi.fn(async (_id: string, _q: unknown, _root?: string, _slot?: string): Promise<{ ok: true; data?: unknown }> => ({ ok: true })),
  cancel: vi.fn(async (_id: string) => ({ ok: true })),
  listeners: new Set<(e: unknown) => void>(),
  openFile: vi.fn(async (_p: string, _o?: unknown, _oo?: unknown, _r?: unknown) => ({ ok: true, lineApplied: true })),
  openUntitled: vi.fn(async (_p: string, _o?: unknown, _oo?: unknown, _r?: unknown) => ({ ok: true, lineApplied: true })),
  side: vi.fn(() => 'side-group'),
  announce: vi.fn(),
}));
vi.mock('@/lib/announce', () => ({ announce: h.announce }));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: h.start,
      cancel: h.cancel,
      onEvent: (cb: (e: unknown) => void) => {
        h.listeners.add(cb);
        return () => h.listeners.delete(cb);
      },
    },
  },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { settingItems: new Map() }, openFileInEditor: h.openFile, openUntitledInEditor: h.openUntitled }));
vi.mock('@/shell/dock/explorer-editor-drop', () => ({ takeSideEditorGroup: h.side }));

import { EditorView } from 'codemirror';
import { runScopeHandlers } from '@codemirror/view';
import { notifyLocaleChange, setLocale, t } from '@/i18n';
import { rebindEditorRoots } from '@/panels/Editor/editor-root-registry';
import { makeChildDocument } from '../_helpers/child-document';
import { isMacRuntime } from '@/lib/path-cross';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';
import {
  EDITOR_CURSOR_BLINKING,
  EDITOR_CURSOR_STYLE,
  EDITOR_CURSOR_WIDTH,
  EDITOR_FONT_SIZE,
  EDITOR_GUIDES_INDENTATION,
  EDITOR_OCCURRENCES_HIGHLIGHT,
  EDITOR_SCROLL_BEYOND_LAST_LINE,
  EDITOR_TAB_SIZE,
  EDITOR_WORD_WRAP,
  SEARCH_EDITOR_DOUBLE_CLICK,
} from '@/plugins/settings/core-setting-specs';
import { SearchEditor, SEARCH_EDITOR_DEBOUNCE_MS } from '@/panels/SearchEditor/SearchEditor';
import { activeSearchEditorHandle } from '@/panels/SearchEditor/search-editor-open';
import { parseSerializedSearchEditor, serializeSearchEditor } from '@/panels/SearchEditor/search-editor-serialization';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import { notify } from '@/notifications/notify';
import { useEncodingPickerStore } from '@/plugins/editor-encoding/store';
import { acceptEncodingPick } from '@/plugins/editor-encoding/encoding-actions';
import { commandTextTarget, runTextCommand } from '@/panels/Editor/editor-text-commands';
import { revertFile, type EditorFileDeps } from '@/panels/Editor/editor-file-actions';
import { isEditorTextElement } from '@/lib/editor-text-focus';
import { useEditorSelectionStatus } from '@/panels/Editor/editor-selection-status';

const UNTITLED = 'untitled:Search-1';
const st = () => useEditorStore.getState();
const tabOf = (id: string) => st().tabs.find((t) => t.id === id)!;

function mount(id: string, content: string) {
  useEditorStore.setState({
    tabs: [createTab(id, content)],
    activeTabId: id,
    groups: [{ id: PRIMARY_EDITOR_GROUP_ID, tabIds: [id], activeTabId: id }],
    activeGroupId: PRIMARY_EDITOR_GROUP_ID,
  });
  const Live = () => {
    const tab = useEditorStore((s) => s.tabs.find((t) => t.id === id))!;
    return <SearchEditor tabId={id} filePath={id} content={tab.content} />;
  };
  return render(<Live />);
}

const queryBox = () => screen.getByRole('textbox', { name: 'Search' });
const lastStart = () => {
  const call = h.start.mock.calls.at(-1)!;
  return { id: call[0], query: call[1] as SearchQuery, root: call[2], slot: call[3] };
};
const emit = (e: SearchEvent) =>
  act(async () => {
    for (const l of [...h.listeners]) l(e);
    await Promise.resolve();
  });
const resultsText = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!.state.doc.toString();
const resultsView = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;

/** 一个命中文件(带结果行)+ done。 */
async function answer(lines: [number, string][], matchLines: [number, number, number][]) {
  const { id } = lastStart();
  await emit({
    searchId: id,
    kind: 'files',
    files: [
      {
        path: '/w/a.txt',
        relPath: 'a.txt',
        matches: matchLines.map(([line, column, length]) => ({ line, column, length, preview: '', previewStart: 0, previewLength: 0 })),
        lines,
      },
    ],
  });
  await emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
}

beforeEach(() => {
  // jsdom 无布局:CodeMirror 测量 / 滚到可见用到的 Range 矩形
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  setLocale('en');
  useWorkspaceStore.setState({ root: '/w' });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  h.listeners.clear();
  useEncodingPickerStore.getState().close();
  useSettingsValuesStore.setState({ values: {} } as never);
  useWorkspaceStore.setState({ root: null });
});

describe('搜索', () => {
  it('输入去抖 300ms 后搜索:与搜索视图同一后端,带上下文行数与本编辑器的槽位', () => {
    mount(UNTITLED, serializeSearchEditor({ contextLines: 1 }, ''));
    fireEvent.change(queryBox(), { target: { value: 'foo' } });
    act(() => vi.advanceTimersByTime(SEARCH_EDITOR_DEBOUNCE_MS - 1));
    expect(h.start).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    const s = lastStart();
    expect(s.query).toMatchObject({ pattern: 'foo', isRegex: false, matchCase: false, wholeWord: false, contextLines: 1 });
    expect(s.root).toBe('/w');
    expect(s.slot).toMatch(/^search-editor-view-\d+$/);
  });

  it('完成后写入 VSCode 格式的结果;未保存的搜索编辑器保持不脏;标题随查询', async () => {
    mount(UNTITLED, serializeSearchEditor({ contextLines: 1 }, ''));
    fireEvent.change(queryBox(), { target: { value: 'foo' } });
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    await answer(
      [
        [1, 'one'],
        [2, 'two foo'],
        [3, 'three'],
      ],
      [[2, 5, 3]],
    );
    const tab = tabOf(UNTITLED);
    expect(parseSerializedSearchEditor(tab.content).config).toMatchObject({ query: 'foo', contextLines: 1 });
    expect(resultsText()).toBe(['1 result - 1 file', '', 'a.txt:', '  1  one', '  2: two foo', '  3  three', ''].join('\n'));
    expect(tab.dirty).toBe(false);
    // 命中高亮
    expect(document.querySelector('.cm-searchMatch')?.textContent).toBe('foo');
  });

  // 第 348 轮 A1:搜索视图已搜无标题 / 根外的已打开编辑器,搜索编辑器(含「在编辑器中打开」)只搜工作区下,条目比视图少。VSCode
  // 搜索编辑器同走 getLocalResults,序列化遍历 folderMatches()(「其他文件」在后),标签 getUriLabel(relative) —— 根外为绝对路径、
  // 无标题为 `/Untitled-N`(search-result 扩展 relativePathToUri 认回 untitled 资源)
  const withOpenEditors = () =>
    useEditorStore.setState((s) => ({ tabs: [...s.tabs, createTab('untitled:Untitled-1', 'u foo'), createTab('/o/o.txt', 'o foo')] }));

  it('已打开的无标题与工作区根外文件同样参与:排在工作区结果之后,根外写绝对路径、无标题写 /Untitled-N;⌘ 单击 / 双击跳到对应 tab / 文件', async () => {
    mount(UNTITLED, serializeSearchEditor({}, ''));
    withOpenEditors();
    fireEvent.change(queryBox(), { target: { value: 'foo' } });
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    await answer([[2, 'two foo']], [[2, 5, 3]]);
    const text = resultsText();
    expect(text).toBe(
      ['3 results - 3 files', '', 'a.txt:', '  2: two foo', '', '/Untitled-1:', '  1: u foo', '', '/o/o.txt:', '  1: o foo', ''].join('\n'),
    );
    const at = vi.spyOn(EditorView.prototype, 'posAtCoords');
    const mac = isMacRuntime();
    at.mockReturnValue(text.indexOf('/Untitled-1:') + 1);
    fireEvent.mouseDown(document.querySelector('.cm-content')!, { button: 0, metaKey: mac, ctrlKey: !mac });
    expect(h.openUntitled).toHaveBeenCalledWith('untitled:Untitled-1', undefined, { preview: false, groupId: PRIMARY_EDITOR_GROUP_ID }, { clampToDocument: true });
    at.mockReturnValue(text.indexOf('u foo') + 2);
    fireEvent.dblClick(document.querySelector('.cm-content')!);
    expect(h.openUntitled).toHaveBeenLastCalledWith(
      'untitled:Untitled-1',
      { line: 1, column: 3 },
      { preview: false, groupId: PRIMARY_EDITOR_GROUP_ID },
      { clampToDocument: true },
    );
    at.mockReturnValue(text.indexOf('  1: o foo') + 5 + 2);
    fireEvent.dblClick(document.querySelector('.cm-content')!);
    expect(h.openFile).toHaveBeenCalledWith('/o/o.txt', { line: 1, column: 3 }, { preview: false, groupId: PRIMARY_EDITOR_GROUP_ID }, { clampToDocument: true });
  });

  // 第 349 轮 A1a:手写 `/Untitled-0` 等(VSCode relativePathToUri `\d*` 同认作无标题)此前不认作无标题而按路径打开,
  // 弹「路径无效」并露出内部标识 `untitled:Untitled-0`
  it('编号不合法的无标题(/Untitled-0、/Untitled-01、/Untitled-)跳转 → 「未找到」提示(同已关闭的无标题),不露内部标识、不按路径打开', async () => {
    const error = vi.spyOn(notify, 'error');
    const results = ['3 results - 3 files', '', '/Untitled-0:', '  1: a', '', '/Untitled-01:', '  1: a', '', '/Untitled-:', '  1: a', ''].join('\n');
    mount(UNTITLED, serializeSearchEditor({}, results));
    const text = resultsText();
    const at = vi.spyOn(EditorView.prototype, 'posAtCoords');
    const mac = isMacRuntime();
    for (const name of ['Untitled-0', 'Untitled-01', 'Untitled-']) {
      error.mockClear();
      at.mockReturnValue(text.indexOf(`/${name}:`) + 1);
      fireEvent.mouseDown(document.querySelector('.cm-content')!, { button: 0, metaKey: mac, ctrlKey: !mac });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(error).toHaveBeenCalledTimes(1);
      const [message, opts] = error.mock.calls[0]!;
      expect(opts).toMatchObject({ code: ERROR_CODES.FS_NOT_FOUND });
      expect(String(message)).toContain(name);
      expect(String(message)).not.toContain('untitled:');
    }
    expect(h.openFile).not.toHaveBeenCalled();
    expect(h.openUntitled).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('根外 / 无标题的包含 / 排除同搜索视图(compileOutsideRootFilter):包含框只有搜索路径 → 不搜;排除 glob 匹配 → 不搜', async () => {
    const run = async (config: Parameters<typeof serializeSearchEditor>[0]) => {
      cleanup();
      mount(UNTITLED, serializeSearchEditor(config, ''));
      withOpenEditors();
      fireEvent.keyDown(queryBox(), { key: 'Enter' });
      await emit({ searchId: lastStart().id, kind: 'done', limitHit: false, filesLimitHit: false });
      return resultsText().split('\n').filter((l) => l.endsWith(':'));
    };
    expect(await run({ query: 'foo', filesToInclude: './sub' })).toEqual([]);
    expect(await run({ query: 'foo', filesToExclude: 'Untitled-*' })).toEqual(['/o/o.txt:']);
    expect(await run({ query: 'foo', filesToInclude: '**/o.txt' })).toEqual(['/o/o.txt:']);
  });

  // 第 328 轮 A1:还原按 tab 内容里上次搜完的头部写回,表单随之被重置成旧查询,挂起的去抖再按旧查询把结果填回。VSCode
  // SearchEditorInput.revert(无 backingUri)只 resultsModel.setValue(''),配置不动;runSearchDelayer 不取消(按当前输入搜)
  it('未保存的搜索编辑器还原 → 结果清空,查询框保持当前输入(清空的仍为空;改了未搜的不变回旧查询,去抖按当前输入搜)', async () => {
    mount(UNTITLED, serializeSearchEditor({}, ''));
    fireEvent.change(queryBox(), { target: { value: 'foo' } });
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    await answer([[2, 'two foo']], [[2, 5, 3]]);
    expect(resultsText()).toContain('a.txt:');
    // P3:清空查询框后还原
    fireEvent.change(queryBox(), { target: { value: '' } });
    await act(async () => {
      await revertFile(UNTITLED, {} as EditorFileDeps);
    });
    expect(resultsText()).toBe('');
    expect((queryBox() as HTMLInputElement).value).toBe('');
    act(() => vi.advanceTimersByTime(SEARCH_EDITOR_DEBOUNCE_MS));
    expect(resultsText()).toBe('');
    // P4:改了查询、去抖未到就还原
    fireEvent.change(queryBox(), { target: { value: 'food' } });
    h.start.mockClear();
    await act(async () => {
      await revertFile(UNTITLED, {} as EditorFileDeps);
    });
    expect((queryBox() as HTMLInputElement).value).toBe('food');
    act(() => vi.advanceTimersByTime(SEARCH_EDITOR_DEBOUNCE_MS));
    expect(h.start).toHaveBeenCalledTimes(1);
    expect(lastStart().query).toMatchObject({ pattern: 'food' });
  });

  // 超长查询在存储值上截断(同搜索视图):校验与实际搜索看同一个值。此前只在发起搜索时截,合法正则截成非法后同步抛错,一直「搜索中」
  it('超长正则查询截到上限:截断后非法 → 不搜、查询框标红;截断后合法 → 按截断值搜', () => {
    mount(UNTITLED, serializeSearchEditor({ query: 'x', isRegexp: true }, ''));
    h.start.mockClear();
    fireEvent.change(queryBox(), { target: { value: 'a'.repeat(1023) + '\\d' } });
    act(() => vi.advanceTimersByTime(SEARCH_EDITOR_DEBOUNCE_MS));
    expect((queryBox() as HTMLInputElement).value).toHaveLength(1024);
    expect(h.start).not.toHaveBeenCalled();
    fireEvent.change(queryBox(), { target: { value: 'b'.repeat(1030) } });
    act(() => vi.advanceTimersByTime(SEARCH_EDITOR_DEBOUNCE_MS));
    expect(lastStart().query.pattern).toBe('b'.repeat(1024));
  });

  it('查询框限长同搜索视图:满额后浏览器拒绝多打(不在中间插字时吞掉末尾字符)', () => {
    mount(UNTITLED, serializeSearchEditor({ query: 'x' }, ''));
    expect((queryBox() as HTMLInputElement).maxLength).toBe(1024);
  });

  it('.code-search 文件:结果变了即为已修改', async () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, 'No Results\n'));
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    await answer([[2, 'two foo']], [[2, 5, 3]]);
    expect(tabOf('/w/s.code-search').dirty).toBe(true);
  });

  it('搜索期间又改了输入 → 旧结果丢弃,等新的搜索', async () => {
    mount(UNTITLED, serializeSearchEditor({}, ''));
    fireEvent.change(queryBox(), { target: { value: 'foo' } });
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    const first = lastStart().id;
    fireEvent.change(queryBox(), { target: { value: 'food' } });
    await emit({ searchId: first, kind: 'done', limitHit: false, filesLimitHit: false });
    expect(parseSerializedSearchEditor(tabOf(UNTITLED).content).config.query).toBe('');
  });

  it('搜索期间换了文件夹 → 旧根的结果丢弃(边界审计第 123 轮)', async () => {
    mount(UNTITLED, serializeSearchEditor({}, ''));
    fireEvent.change(queryBox(), { target: { value: 'foo' } });
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    const first = lastStart().id;
    act(() => useWorkspaceStore.setState({ root: '/other' }));
    await emit({ searchId: first, kind: 'done', limitHit: false, filesLimitHit: false });
    expect(parseSerializedSearchEditor(tabOf(UNTITLED).content).config.query).toBe('');
  });

  it('搜索进行中清空查询 / 改成非法正则 / 展开详细信息 → 在途搜索取消或丢弃,进度条与 aria-busy 消失', async () => {
    // VSCode doRunSearch 先 cancelSearch 再判断空查询;进度在 finally 停止(配置变了丢弃结果也停)
    const busy = () => document.querySelector('[aria-busy="true"]') !== null;
    const progress = () => screen.queryByRole('progressbar') !== null;
    const start = () => {
      fireEvent.keyDown(queryBox(), { key: 'Enter' });
      act(() => vi.advanceTimersByTime(300));
      expect(busy()).toBe(true);
      expect(progress()).toBe(true);
      return lastStart().id;
    };
    mount(UNTITLED, serializeSearchEditor({ query: '(a+)+b', isRegexp: true }, ''));
    // 清空查询
    let id = start();
    fireEvent.change(queryBox(), { target: { value: '' } });
    act(() => vi.advanceTimersByTime(SEARCH_EDITOR_DEBOUNCE_MS));
    expect(h.cancel).toHaveBeenCalledWith(id);
    expect(busy()).toBe(false);
    expect(progress()).toBe(false);
    // 改成非法正则
    fireEvent.change(queryBox(), { target: { value: '(a+)+b' } });
    id = start();
    fireEvent.change(queryBox(), { target: { value: '(a+)+b(' } });
    act(() => vi.advanceTimersByTime(SEARCH_EDITOR_DEBOUNCE_MS));
    expect(h.cancel).toHaveBeenCalledWith(id);
    expect(busy()).toBe(false);
    expect(progress()).toBe(false);
    // 展开详细信息(配置变了:结果丢弃,不再搜)
    fireEvent.change(queryBox(), { target: { value: '(a+)+b' } });
    id = start();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Search Details' }));
    await emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
    expect(busy()).toBe(false);
    expect(progress()).toBe(false);
    expect(resultsText()).toBe('');
  });

  it('旧搜索迟到的完成不清掉新搜索的忙碌状态', async () => {
    mount(UNTITLED, serializeSearchEditor({ query: 'foo' }, ''));
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    const first = lastStart().id;
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    await emit({ searchId: first, kind: 'done', limitHit: false, filesLimitHit: false });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('选项开关立即搜索;非法正则不搜并标红', () => {
    mount(UNTITLED, serializeSearchEditor({ query: 'foo' }, ''));
    fireEvent.click(screen.getByRole('button', { name: 'Match Case' }));
    expect(lastStart().query.matchCase).toBe(true);
    h.start.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Use Regular Expression' }));
    fireEvent.change(queryBox(), { target: { value: '(' } });
    act(() => vi.advanceTimersByTime(SEARCH_EDITOR_DEBOUNCE_MS));
    expect(h.start.mock.calls.map((c) => (c[1] as SearchQuery).pattern)).toEqual(['foo']);
    expect(queryBox().getAttribute('aria-invalid')).toBe('true');
    // 错误行只静态显示(外层条件渲染,与内容同次出现的 live region 多数读屏不播),经常驻播报区 assertive 播一次
    //(VSCode InputBox 校验消息 → aria.alert);继续输入仍非法、消息不变不重播
    const message = document.querySelector('[data-search-editor-message]')!;
    expect(message.textContent).toBe('Invalid regular expression');
    expect(message.closest('[role], [aria-live]')).toBeNull();
    expect(h.announce.mock.calls).toEqual([['Invalid regular expression', { politeness: 'assertive', doc: document }]]);
    fireEvent.change(queryBox(), { target: { value: '((' } });
    expect(h.announce).toHaveBeenCalledTimes(1);
  });

  it('搜索失败 → 错误行显示原因并经常驻播报区 assertive 播报;再次失败(同一原因)再播', async () => {
    mount(UNTITLED, serializeSearchEditor({ query: 'foo' }, ''));
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    await emit({ searchId: lastStart().id, kind: 'error', code: 'EXCEPTION', message: 'boom' });
    const text = document.querySelector('[data-search-editor-message]')!.textContent!;
    expect(text).toContain('boom');
    expect(h.announce.mock.calls).toEqual([[text, { politeness: 'assertive', doc: document }]]);
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    await emit({ searchId: lastStart().id, kind: 'error', code: 'EXCEPTION', message: 'boom' });
    expect(h.announce.mock.calls).toEqual([
      [text, { politeness: 'assertive', doc: document }],
      [text, { politeness: 'assertive', doc: document }],
    ]);
  });

  it('上下文行:开关 aria-pressed、行数改为非 0 即打开;⌥= / ⌥- 增减;都立即重搜', () => {
    mount(UNTITLED, serializeSearchEditor({ query: 'foo', contextLines: 2 }, ''));
    const toggle = screen.getByRole('button', { name: 'Toggle Context Lines' });
    const count = screen.getByRole('spinbutton', { name: 'Context lines' }) as HTMLInputElement;
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(count.value).toBe('2');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(lastStart().query.contextLines).toBe(0);
    fireEvent.change(count, { target: { value: '4' } });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(lastStart().query.contextLines).toBe(4);
    fireEvent.keyDown(queryBox(), { code: 'Equal', key: '=', altKey: true });
    expect(lastStart().query.contextLines).toBe(5);
    fireEvent.keyDown(queryBox(), { code: 'Minus', key: '-', altKey: true });
    expect(lastStart().query.contextLines).toBe(4);
    const mac = isMacRuntime();
    fireEvent.keyDown(queryBox(), { code: 'KeyL', key: 'l', altKey: true, metaKey: mac });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  });

  it('有查询而结果为空 →「Run Search」,点它搜索', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, ''));
    fireEvent.click(screen.getByRole('button', { name: 'Run Search' }));
    expect(lastStart().query.pattern).toBe('foo');
  });
});

// 结果是代码编辑器(VSCode SearchEditor 继承 AbstractTextCodeEditor):跟随 editor.wordWrap / editor.lineHeight / 字号与缩放;
// 行号按 search-result 语言默认 `editor.lineNumbers: off` 不显示(结果行自带行号前缀)。
describe('结果区跟随编辑器设置', () => {
  const RESULTS = ['1 result - 1 file', '', 'a.txt:', '  1  one', '  2: two foo', ''].join('\n');
  const wraps = () => resultsView().contentDOM.classList.contains('cm-lineWrapping');

  it('不显示行号;editor.wordWrap 运行时变化即时换行 / 取消(不重建视图)', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    const view = resultsView();
    expect(view.dom.classList.contains('cm-no-gutters')).toBe(true);
    expect(wraps()).toBe(false);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_WORD_WRAP.id, true));
    expect(resultsView()).toBe(view);
    expect(wraps()).toBe(true);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_WORD_WRAP.id, false));
    expect(wraps()).toBe(false);
  });

  it('打开时已开 editor.wordWrap → 换行;行高取 --wm-editor-line-height;字号与缩放写在结果容器上', () => {
    useSettingsValuesStore.getState().setValue(EDITOR_WORD_WRAP.id, true);
    useSettingsValuesStore.getState().setValue(EDITOR_FONT_SIZE.id, 20);
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    expect(wraps()).toBe(true);
    const el = resultsView().dom;
    const css = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n').replace(/\s+/g, ' ');
    const scrollerLineHeight = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g)).some(
      (m) =>
        /line-height: var\(--wm-editor-line-height/.test(m[2]!) &&
        m[1]!.split(',').some((sel) => {
          const [cls, sub] = sel.trim().split(/\s+/);
          return sub === '.cm-scroller' && cls!.startsWith('.') && el.classList.contains(cls!.slice(1));
        }),
    );
    expect(scrollerLineHeight).toBe(true);
    expect((el.parentElement as HTMLElement).style.fontSize).toBe('20px');
  });

  it('editor.scrollBeyondLastLine:默认结果区底部留白(可滚过最后一行);运行时关掉即时去掉、再开恢复(不重建视图)', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    const view = resultsView();
    expect(view.contentDOM.style.paddingBottom).not.toBe('');
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_SCROLL_BEYOND_LAST_LINE.id, false));
    expect(resultsView()).toBe(view);
    expect(view.contentDOM.style.paddingBottom).toBe('');
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_SCROLL_BEYOND_LAST_LINE.id, true));
    expect(view.contentDOM.style.paddingBottom).not.toBe('');
  });

  /** 作用于结果视图的 CSS 规则(EditorView.theme 的作用域类在 view.dom 上)。 */
  const resultsCss = (): string => {
    const el = resultsView().dom;
    const css = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n').replace(/\s+/g, ' ');
    return Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
      .filter((m) => m[1]!.split(',').some((sel) => {
        const cls = sel.trim().split(/\s+/)[0]!.split(/[.:>]/).filter(Boolean)[0];
        return cls !== undefined && el.classList.contains(cls);
      }))
      .map((m) => `${m[1]!.trim()} { ${m[2]!.trim()} }`)
      .join('\n');
  };
  const cursorLayer = () => resultsView().dom.querySelector<HTMLElement>('.cm-cursorLayer')!;

  it('光标跟随 editor.cursorStyle / cursorWidth / cursorBlinking(同代码编辑器):默认 2px 竖线;运行时改宽度 / 块状 / 不闪烁即时生效(不重建视图)', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    const view = resultsView();
    expect(resultsCss()).toMatch(/\.cm-cursor[^{]*\{[^}]*border-left-width: min\(2px, 1ch\)/);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_CURSOR_WIDTH.id, 5));
    expect(resultsView()).toBe(view);
    expect(resultsCss()).toMatch(/\.cm-cursor[^{]*\{[^}]*border-left-width: min\(5px, 1ch\)/);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_CURSOR_STYLE.id, 'block'));
    expect(resultsCss()).toMatch(/\.cm-blockCursor[^{]*\{[^}]*background-color: var\(--md-on-surface\)/);
    expect(cursorLayer().style.animationDuration).toBe('1000ms');
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_CURSOR_BLINKING.id, 'solid'));
    expect(cursorLayer().style.animationDuration).toBe('0ms');
  });

  it('制表符宽度跟随 editor.tabSize(默认 4);运行时改即时生效(不重建视图),小数截断', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    const view = resultsView();
    expect(view.state.tabSize).toBe(4);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_TAB_SIZE.id, 2));
    expect(resultsView()).toBe(view);
    expect(view.state.tabSize).toBe(2);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_TAB_SIZE.id, 8.7));
    expect(view.state.tabSize).toBe(8);
  });

  // 第二百六十六轮 A1:结果区无光标处单词高亮(VSCode SearchEditor 结果编辑器带 WordHighlighterContribution)
  it('光标在词上 → 高亮该词的出现处,editor.occurrencesHighlight=off 即时去掉;缩进参考线随 editor.guides.indentation(不重建视图)', () => {
    const text = ['1 result - 1 file', '', 'a.txt:', '  1: qzxj foo qzxj', ''].join('\n');
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, text));
    const view = resultsView();
    // 光标处单词高亮只在拥有焦点的编辑器里显示(焦点重算等焦点落定后派发)
    act(() => view.focus());
    act(() => vi.advanceTimersByTime(30));
    const marks = () => view.contentDOM.querySelectorAll('.cm-selectionMatch').length;
    act(() => view.dispatch({ selection: { anchor: text.indexOf('qzxj') + 1 } }));
    expect(marks()).toBe(2);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_OCCURRENCES_HIGHLIGHT.id, 'off'));
    expect(resultsView()).toBe(view);
    expect(marks()).toBe(0);
    const guided = () => view.contentDOM.querySelectorAll('.cm-indent-markers').length > 0;
    expect(guided()).toBe(true);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_GUIDES_INDENTATION.id, false));
    expect(guided()).toBe(false);
  });
});

describe('结果交互', () => {
  const RESULTS = ['1 result - 1 file', '', 'a.txt:', '  1  one', '  2: two foo', ''].join('\n');
  const at = (pos: number) => vi.spyOn(EditorView.prototype, 'posAtCoords').mockReturnValue(pos);

  it('双击结果行(默认 goToLocation)→ 在本组常驻打开并定位到对应行列', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    const pos = RESULTS.indexOf('foo');
    at(pos);
    fireEvent.dblClick(document.querySelector('.cm-content')!);
    expect(h.openFile).toHaveBeenCalledWith(
      '/w/a.txt',
      { line: 2, column: 5 },
      { preview: false, groupId: PRIMARY_EDITOR_GROUP_ID },
      { clampToDocument: true },
    );
  });

  it('目标不是 UTF-8 → 编码选择器;选定后按该编码重开:同一行列、同一组、行列夹取与焦点意图不变(BDD: editor-text-encoding)', async () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    at(RESULTS.indexOf('foo'));
    h.openFile.mockResolvedValueOnce({ ok: false, code: 'FS_UNKNOWN_ENCODING', message: 'x' } as never);
    fireEvent.dblClick(document.querySelector('.cm-content')!);
    await vi.waitFor(() => expect(useEncodingPickerStore.getState().request).toMatchObject({ kind: 'open', name: 'a.txt' }));
    acceptEncodingPick(useEncodingPickerStore.getState().request!, 'gbk');
    await vi.waitFor(() => expect(h.openFile).toHaveBeenCalledTimes(2));
    expect(h.openFile.mock.calls[1]).toEqual([
      '/w/a.txt',
      { line: 2, column: 5 },
      { preview: false, groupId: PRIMARY_EDITOR_GROUP_ID, encoding: 'gbk' },
      { clampToDocument: true, focusIntent: expect.objectContaining({ focus: expect.any(Function) }) },
    ]);
  });

  it('设置 openLocationToSide → 侧边组;selectWord → 不跳转', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    at(RESULTS.indexOf('foo'));
    useSettingsValuesStore.setState({ values: { [SEARCH_EDITOR_DOUBLE_CLICK.id]: 'openLocationToSide' } } as never);
    fireEvent.dblClick(document.querySelector('.cm-content')!);
    expect(h.openFile.mock.calls[0]![2]).toEqual({ preview: false, groupId: 'side-group' });
    useSettingsValuesStore.setState({ values: { [SEARCH_EDITOR_DOUBLE_CLICK.id]: 'selectWord' } } as never);
    fireEvent.dblClick(document.querySelector('.cm-content')!);
    expect(h.openFile).toHaveBeenCalledTimes(1);
  });

  it('⌘ / Ctrl 单击文件行 → 打开该文件', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    at(RESULTS.indexOf('a.txt:') + 1);
    const mac = isMacRuntime();
    fireEvent.mouseDown(document.querySelector('.cm-content')!, { button: 0, metaKey: mac, ctrlKey: !mac });
    expect(h.openFile).toHaveBeenCalledWith('/w/a.txt', undefined, { preview: false, groupId: PRIMARY_EDITOR_GROUP_ID }, { clampToDocument: true });
  });

  it('F4:选中下一个命中、聚焦结果并播报;Esc 回到查询框', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    act(() => activeSearchEditorHandle()!.focusNextResult(false));
    const sel = resultsView().state.selection.main;
    expect(resultsText().slice(sel.from, sel.to)).toBe('foo');
    expect(h.announce).toHaveBeenCalledWith('Matched foo at   2: two foo in file a.txt');
    act(() => {
      runScopeHandlers(resultsView(), new KeyboardEvent('keydown', { key: 'Escape' }), 'editor');
    });
    expect(document.activeElement).toBe(queryBox());
  });

  // VSCode 搜索编辑器是完整编辑器:⌘D / ⌘F / ⌘G / ⌘L 等在结果里可用。这些键已从 CodeMirror 键表去掉、经命令注册表分发
  //(editorTextFocus / editorFocus),结果区须是文本编辑器;只读 → 编辑类命令不执行。
  it('结果区是文本编辑器:⌘D 选词、⌘F 打开查找可用;⌘/ 不改结果(只读)', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    const view = resultsView();
    expect(isEditorTextElement(view.contentDOM)).toBe(true);
    const at = resultsText().indexOf('foo');
    act(() => {
      view.focus();
      view.dispatch({ selection: { anchor: at + 1 } });
    });
    act(() => runTextCommand('editor.action.addSelectionToNextFindMatch'));
    const sel = view.state.selection.main;
    expect(resultsText().slice(sel.from, sel.to)).toBe('foo');
    const before = resultsText();
    act(() => runTextCommand('editor.action.commentLine'));
    expect(resultsText()).toBe(before);
    act(() => runTextCommand('actions.find'));
    expect(view.dom.querySelector('.cm-search')).not.toBeNull();
  });

  // 第二百六十一轮 B 组:点进结果区状态栏无「行 X，列 Y」(只有代码编辑器登记)。VSCode 状态栏取搜索编辑器的结果代码编辑器
  it('状态栏光标位置按结果区登记(行列随选区变化),卸载后移除', () => {
    const { unmount } = mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    const status = renderHook(() => useEditorSelectionStatus('/w/s.code-search', PRIMARY_EDITOR_GROUP_ID));
    expect(status.result.current).toMatchObject({ line: 1, col: 1, selections: 1, chars: 0 });
    const view = resultsView();
    const line = view.state.doc.line(3);
    act(() => view.dispatch({ selection: { anchor: line.from + 2, head: line.from + 5 } }));
    expect(status.result.current).toMatchObject({ line: 3, col: 6, selections: 1, chars: 3 });
    unmount();
    expect(status.result.current).toBeUndefined();
  });

  // 第二百六十二轮 A1:焦点不在结果区(查询框 / 点状态栏位置项)时转到行等命令找不到目标(只认代码编辑器)。VSCode 状态栏位置项与
  // ⌃G 作用于活动编辑器 getControl() —— 搜索编辑器为结果代码编辑器
  it('焦点不在结果区:命令目标(转到行 / 文本命令)取活动搜索编辑器的结果区;卸载后没有', () => {
    const { unmount } = mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    act(() => queryBox().focus());
    const target = commandTextTarget();
    expect(target?.view).toBe(resultsView());
    expect(target?.tab).toBeUndefined();
    unmount();
    expect(commandTextTarget()).toBeUndefined();
  });

  it('读屏:结果区名「Search editor results」,外部改了内容(重读 / 另一组)→ 查询框跟随', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    expect(document.querySelector('.cm-content')!.getAttribute('aria-label')).toBe('Search editor results');
    act(() => st().reloadFromDisk('/w/s.code-search', serializeSearchEditor({ query: 'bar' }, '')));
    expect((queryBox() as HTMLInputElement).value).toBe('bar');
  });

  // 第二百六十六轮 B 组 4b:结果区内建文案 / 名称创建时定死,切界面语言不变(代码编辑器、冲突比较都随语言重配)
  it('界面语言切换 → 结果区名称与 ⌘F 查找面板文案即时换成新语言(不重建视图)', () => {
    mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
    const view = resultsView();
    act(() => {
      setLocale('ko');
      notifyLocaleChange();
    });
    expect(resultsView()).toBe(view);
    expect(view.contentDOM.getAttribute('aria-label')).toBe(t('search_editor.results_label'));
    expect(view.contentDOM.getAttribute('aria-label')).toBe('검색 편집기 결과');
    act(() => {
      view.focus();
      runTextCommand('actions.find');
    });
    expect(view.dom.querySelector('.cm-search [name=search]')!.getAttribute('placeholder')).toBe('찾기');
  });
});

// 第二百六十六轮 B 组 4:tab 移到新窗口(dockview popout 只移 DOM、不重挂)后结果区仍按主窗文档取选区 →
// 子窗点击落错行、无获焦态。与代码编辑器同一重绑登记(BDD: src/__tests__/editor-popout-root/)
describe('结果区随面板移窗重绑所在文档', () => {
  const RESULTS = ['1 result - 1 file', '', 'a.txt:', '  1  one', '  2: two foo', ''].join('\n');

  it('面板 DOM 移进子窗文档后重绑 → 结果视图 root = 子窗文档;移回同理', () => {
    const child = makeChildDocument();
    try {
      const { container } = mount('/w/s.code-search', serializeSearchEditor({ query: 'foo' }, RESULTS));
      const view = resultsView();
      expect(view.root).toBe(document);
      child.host.appendChild(container);
      rebindEditorRoots();
      expect(view.root).toBe(child.doc);
      document.body.appendChild(container);
      rebindEditorRoots();
      expect(view.root).toBe(document);
    } finally {
      child.dispose();
    }
  });
});
