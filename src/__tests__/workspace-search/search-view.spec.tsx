// @vitest-environment jsdom
// BDD: workspace-search / 5 视图:去抖搜索、取消旧查询、分组结果树、计数文案三语、非法正则提示、包含 / 排除、键盘导航与打开、F4
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { SearchEvent, SearchFileResult, SearchQuery } from '../../../electron/shared/workspace-search';

const h = vi.hoisted(() => ({
  start: vi.fn(async (_id: string, _q: unknown, _root?: string): Promise<{ ok: true; data?: unknown }> => ({ ok: true })),
  cancel: vi.fn(async (_id: string) => ({ ok: true })),
  listener: null as ((e: unknown) => void) | null,
  openFile: vi.fn(async (_p: string, _o?: unknown) => ({ ok: true, lineApplied: true })),
  takeSide: vi.fn((_focus?: boolean): string | undefined => 'side-group'),
  restoreGroup: vi.fn((_groupId: string) => {}),
}));
vi.mock('@/shell/dock/explorer-editor-drop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shell/dock/explorer-editor-drop')>()),
  takeSideEditorGroup: h.takeSide,
  restoreActiveEditorGroup: h.restoreGroup,
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: h.start,
      cancel: h.cancel,
      onEvent: (cb: (e: unknown) => void) => {
        h.listener = cb;
        return () => {
          h.listener = null;
        };
      },
    },
  },
}));
// settingItems:SearchPanel 读 search.decorations.* 设置(spec 未注册 → 用默认值)
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: h.openFile }, settingItems: new Map() }, openFileInEditor: h.openFile }));
// jsdom 无布局:虚拟列表全量渲染
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 22,
    getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 22, size: 22 })),
    scrollToIndex: () => {},
    measureElement: () => {},
  }),
}));

import { setLocale } from '@/i18n';
import { announcedTexts, resetAnnouncer } from '../_helpers/announced';
import { notifyLocaleChange } from '@/i18n/react';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { SearchPanel } from '@/panels/Search/SearchPanel';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';
import {
  __resetSearchForTest,
  dismissSearchResult,
  focusNextSearchResult,
  SEARCH_DEBOUNCE_MS,
  SEARCH_STALE_RETRY_MAX,
  SEARCH_STALE_RETRY_MS,
  useSearchStore,
} from '@/panels/Search/search-store';

/** 打开结果时行列越界夹到文档范围(结果过时;第 278 轮 B2),单击 / Space 另带 preserveFocus。 */
const CLAMP = { clampToDocument: true };
const CLAMP_KEEP_FOCUS = { clampToDocument: true, preserveFocus: true };

beforeEach(() => {
  vi.useFakeTimers();
  resetAnnouncer();
  setLocale('zh');
  useWorkspaceStore.setState({ root: '/w' });
});
afterEach(() => {
  cleanup();
  __resetSearchForTest();
  vi.clearAllMocks();
  vi.useRealTimers();
  setLocale('en');
  useWorkspaceStore.setState({ root: null });
});

const queryBox = () => screen.getByRole('textbox', { name: '搜索' });
/** 状态行(静态文本,不是 live region)。 */
const statusLine = () => document.querySelector<HTMLElement>('[data-search-status]')!;
/** ⌘ / Ctrl(VSCode focusNextInputBox 的 CtrlCmd)。 */
const MOD = detectPlatform() === 'mac' ? { metaKey: true } : { ctrlKey: true };
function type(value: string) {
  fireEvent.change(queryBox(), { target: { value } });
}
const flush = () => act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS));
const lastStart = () => {
  const call = h.start.mock.calls.at(-1)!;
  return { id: call[0], query: call[1] as SearchQuery, root: call[2] };
};
const emit = (e: SearchEvent) => act(() => h.listener!(e));
const match = (line: number, column: number, preview: string, start: number, length: number) => ({
  line,
  column,
  length,
  preview,
  previewStart: start,
  previewLength: length,
});
const files: SearchFileResult[] = [
  { path: '/w/src/a.ts', relPath: 'src/a.ts', matches: [match(1, 7, 'const foo = 1', 6, 3), match(4, 1, 'foo()', 0, 3)] },
  // 同一目录、已按结果次序(compareSearchPaths)排列
  { path: '/w/src/b.md', relPath: 'src/b.md', matches: [match(2, 3, '# foo', 2, 3)] },
];

describe('去抖与取消', () => {
  it('输入后 300ms 才搜索;连续输入只搜最后一次;查询带三个开关与包含 / 排除', () => {
    render(<SearchPanel />);
    type('f');
    type('fo');
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1));
    expect(h.start).not.toHaveBeenCalled();
    type('foo');
    flush();
    expect(h.start).toHaveBeenCalledTimes(1);
    expect(lastStart().query).toEqual({ pattern: 'foo', isRegex: false, matchCase: false, wholeWord: false, include: '', exclude: '' });
  });

  it('Enter 立即搜索;新查询先取消在途查询;迟到的旧事件丢弃', () => {
    render(<SearchPanel />);
    type('foo');
    fireEvent.keyDown(queryBox(), { key: 'Enter' });
    const first = lastStart().id;
    type('bar');
    flush();
    expect(h.cancel).toHaveBeenCalledWith(first);
    emit({ searchId: first, kind: 'files', files });
    expect(screen.queryByRole('treeitem')).toBeNull();
  });

  it('清空查询 → 取消并清空结果', () => {
    render(<SearchPanel />);
    type('foo');
    flush();
    const { id } = lastStart();
    emit({ searchId: id, kind: 'files', files });
    type('');
    flush();
    expect(h.cancel).toHaveBeenCalledWith(id);
    expect(screen.queryByRole('treeitem')).toBeNull();
    expect(h.start).toHaveBeenCalledTimes(1);
  });

  it('未打开工作区 → 提示先打开文件夹,不发起搜索', () => {
    useWorkspaceStore.setState({ root: null });
    render(<SearchPanel />);
    type('foo');
    flush();
    expect(h.start).not.toHaveBeenCalled();
    expect(statusLine().textContent).toBe('尚未打开文件夹。');
  });
});

describe('换工作区(VSCode SearchView.onDidChangeFolderLocation:按新位置重搜)', () => {
  const STALE = { ok: true as const, data: { stale: true } };
  const settle = () => act(async () => {});
  const setRoot = (root: string | null) => act(() => useWorkspaceStore.setState({ root }));

  it('已有结果时换根:旧结果立即清空,按当前查询对新根重搜(请求带新根)', () => {
    render(<SearchPanel />);
    type('foo');
    flush();
    expect(lastStart().root).toBe('/w');
    emit({ searchId: lastStart().id, kind: 'files', files });
    expect(screen.getAllByRole('treeitem').length).toBeGreaterThan(0);
    const first = lastStart().id;
    setRoot('/w2');
    expect(screen.queryByRole('treeitem')).toBeNull();
    expect(h.cancel).toHaveBeenCalledWith(first);
    expect(h.start).toHaveBeenCalledTimes(2);
    expect(lastStart()).toMatchObject({ root: '/w2', query: { pattern: 'foo' } });
    expect(useSearchStore.getState().status).toBe('searching');
  });

  it('面板没打开时换根同样作废旧结果并重搜', () => {
    render(<SearchPanel />);
    type('foo');
    flush();
    emit({ searchId: lastStart().id, kind: 'files', files });
    cleanup();
    setRoot('/w2');
    expect(useSearchStore.getState().files).toEqual([]);
    expect(lastStart().root).toBe('/w2');
  });

  it('main 回 STALE(根登记还没跟上):同一 searchId 稍后重发,期间保持「搜索中」、不报错', async () => {
    render(<SearchPanel />);
    type('foo');
    flush();
    h.start.mockResolvedValueOnce(STALE).mockResolvedValueOnce(STALE);
    setRoot('/w2');
    const { id } = lastStart();
    await settle();
    expect(h.start).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTime(SEARCH_STALE_RETRY_MS));
    await act(async () => vi.advanceTimersByTime(SEARCH_STALE_RETRY_MS));
    expect(h.start).toHaveBeenCalledTimes(4);
    expect(h.start.mock.calls.slice(1).map((c) => [c[0], c[2]])).toEqual([[id, '/w2'], [id, '/w2'], [id, '/w2']]);
    expect(useSearchStore.getState()).toMatchObject({ status: 'searching', error: null });
    emit({ searchId: id, kind: 'files', files: [{ ...files[1]!, path: '/w2/b.md' }] });
    emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
    expect(statusLine().textContent).toContain('1 个文件中有 1 个结果');
  });

  it('「请先打开工作区」后打开文件夹 → 按新根搜索;新查询 / 再次换根后旧的重发作废', async () => {
    useWorkspaceStore.setState({ root: null });
    render(<SearchPanel />);
    type('foo');
    flush();
    expect(h.start).not.toHaveBeenCalled();
    h.start.mockResolvedValueOnce(STALE);
    setRoot('/w');
    expect(lastStart().root).toBe('/w');
    await settle();
    setRoot('/w2');
    await act(async () => vi.advanceTimersByTime(SEARCH_STALE_RETRY_MS * 3));
    expect(h.start.mock.calls.map((c) => c[2])).toEqual(['/w', '/w2']);
    setRoot(null);
    expect(statusLine().textContent).toBe('尚未打开文件夹。');
  });

  it('根始终登记不上(重试用尽)→ 工作区根目录错误', async () => {
    render(<SearchPanel />);
    type('foo');
    flush();
    h.start.mockResolvedValue(STALE);
    setRoot('/w2');
    for (let i = 0; i <= SEARCH_STALE_RETRY_MAX; i += 1) await act(async () => vi.advanceTimersByTime(SEARCH_STALE_RETRY_MS));
    expect(h.start).toHaveBeenCalledTimes(SEARCH_STALE_RETRY_MAX + 2);
    expect(useSearchStore.getState()).toMatchObject({ status: 'error', error: { code: 'BAD_ROOT' } });
    expect(statusLine().textContent).toContain('工作区根目录');
  });
});

describe('选项与非法正则', () => {
  it('三个开关 aria-pressed 成组,切换后重新搜索', () => {
    render(<SearchPanel />);
    type('foo');
    flush();
    const group = screen.getByRole('group', { name: '搜索选项' });
    const regex = within(group).getByRole('button', { name: '使用正则表达式' });
    expect(regex.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(regex);
    fireEvent.click(within(group).getByRole('button', { name: '区分大小写' }));
    fireEvent.click(within(group).getByRole('button', { name: '全字匹配' }));
    flush();
    expect(regex.getAttribute('aria-pressed')).toBe('true');
    expect(lastStart().query).toMatchObject({ isRegex: true, matchCase: true, wholeWord: true });
  });

  it('正则模式下非法正则:不搜索,输入框 aria-invalid,提示「正则表达式无效」', () => {
    render(<SearchPanel />);
    fireEvent.click(screen.getByRole('button', { name: '使用正则表达式' }));
    type('a(');
    flush();
    expect(h.start).not.toHaveBeenCalled();
    expect(queryBox().getAttribute('aria-invalid')).toBe('true');
    expect(statusLine().textContent).toBe('正则表达式无效');
  });

  // 与发起搜索同一校验(含 u flag,VSCode createRegExp unicode):`\p{…}` 合法照常搜;u 下非法的写法(孤立的 `{`)标红、不搜
  it('正则校验带 u:`\\p{Script=Han}+` 合法照常搜,`a{` 非法(查询框与状态行一致)', () => {
    render(<SearchPanel />);
    fireEvent.click(screen.getByRole('button', { name: '使用正则表达式' }));
    type('\\p{Script=Han}+');
    flush();
    expect(queryBox().getAttribute('aria-invalid')).toBeNull();
    expect(lastStart().query).toMatchObject({ pattern: '\\p{Script=Han}+', isRegex: true });
    h.start.mockClear();
    type('a{');
    flush();
    expect(h.start).not.toHaveBeenCalled();
    expect(queryBox().getAttribute('aria-invalid')).toBe('true');
    expect(statusLine().textContent).toBe('正则表达式无效');
  });

  it('「切换搜索详细信息」展开包含 / 排除输入,输入后带入查询', () => {
    render(<SearchPanel />);
    const toggle = screen.getByRole('button', { name: '切换搜索详细信息' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('textbox', { name: '包含的文件' })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    type('foo');
    fireEvent.change(screen.getByRole('textbox', { name: '包含的文件' }), { target: { value: 'src' } });
    fireEvent.change(screen.getByRole('textbox', { name: '排除的文件' }), { target: { value: '*.md' } });
    flush();
    expect(lastStart().query).toMatchObject({ include: 'src', exclude: '*.md' });
  });
});

describe('预览的空白与 Tab', () => {
  // rtl 截断的前文里 Tab 是段分隔符(双向算法 L1),两侧文字会对调:`foo\tbar needle` 显示成 `bar  fooneedle` → Tab 展开成空格
  it('前文的 Tab 按 8 列展开成空格(文本顺序不变),命中 / 后文原样', () => {
    render(<SearchPanel />);
    type('needle');
    flush();
    const { id } = lastStart();
    emit({
      searchId: id,
      kind: 'files',
      files: [{ path: '/w/a.ts', relPath: 'a.ts', matches: [match(1, 9, 'foo\tbar needle\tz', 8, 6)] }],
    });
    const before = document.querySelector<HTMLElement>('[data-preview-before]')!;
    expect(before.textContent).toBe('foo     bar ');
    expect(before.title).toBe('foo\tbar needle\tz');
    const mark = before.nextElementSibling!;
    expect(mark.textContent).toBe('needle');
    expect(mark.nextElementSibling!.textContent).toBe('\tz');
  });
});

describe('结果树与计数', () => {
  function withResults(done: Partial<Extract<SearchEvent, { kind: 'done' }>> = {}) {
    render(<SearchPanel />);
    type('foo');
    flush();
    const { id } = lastStart();
    expect(statusLine().textContent).toBe('正在搜索…');
    emit({ searchId: id, kind: 'files', files });
    emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false, ...done });
    return id;
  }

  // 第 100 轮:右键「移除」有键盘入口(VSCode search.action.remove:Delete,mac ⌘⌫)
  it('结果树里 Delete(mac ⌘⌫)移除活动行;不带 ⌘ 的 ⌫ / 带修饰键的 Delete 不动', () => {
    withResults();
    const tree = screen.getByRole('tree', { name: '搜索结果' });
    const mac = detectPlatform() === 'mac';
    const removeKey = mac ? { key: 'Backspace', metaKey: true } : { key: 'Delete' };
    const otherKey = mac ? { key: 'Backspace' } : { key: 'Delete', ctrlKey: true };
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    const before = useSearchStore.getState().files.length;
    const active = useSearchStore.getState().activeKey;
    expect(active).not.toBeNull();
    fireEvent.keyDown(tree, otherKey);
    expect(useSearchStore.getState().files).toHaveLength(before);
    fireEvent.keyDown(tree, removeKey);
    // 活动行是第一个文件行 → 整个文件移除,活动行换到下一个文件
    expect(useSearchStore.getState().files).toHaveLength(before - 1);
    expect(useSearchStore.getState().activeKey).not.toBe(active);
  });

  it('按文件分组:文件行(文件名 + 相对目录 + 匹配数)与匹配行(命中 <mark> 高亮);计数三语', () => {
    withResults();
    const tree = screen.getByRole('tree', { name: '搜索结果' });
    const items = within(tree).getAllByRole('treeitem');
    expect(items.map((i) => i.getAttribute('aria-level'))).toEqual(['1', '2', '2', '1', '2']);
    expect(items[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(items[0]!.textContent).toContain('a.ts');
    expect(items[0]!.textContent).toContain('src');
    expect(items[0]!.textContent).toContain('2');
    const mark = items[1]!.querySelector('mark')!;
    expect(mark.textContent).toBe('foo');
    // 匹配行读屏名称含行预览、列与命中文本(VSCode searchResultAria)
    expect(items[1]!.getAttribute('aria-label')).toBe('7 列的 const foo = 1 找到了 foo');
    expect(items[4]!.getAttribute('aria-label')).toBe('3 列的 # foo 找到了 foo');
    expect(mark.className).toContain('text-list-highlight');
    // 预览用 UI 比例字体(VSCode .linematch 不设等宽);放不下时先截后文(收缩权重大)、再从左截前文,命中不收缩
    const preview = items[1]!.querySelector<HTMLElement>('[data-search-preview]')!;
    expect(preview.className).not.toContain('font-mono');
    expect(items[1]!.querySelector('.font-mono')).toBeNull();
    expect(preview.querySelector('[data-preview-before]')!.className).toContain('wm-truncate-start');
    expect(mark.className).toContain('shrink-0');
    expect(mark.nextElementSibling!.className).toContain('shrink-[1000]');
    // 三段都保留空白(第五十三轮:后文 / 命中用 truncate 的 nowrap 合并了空格):`x = foo + y` 不显示成 `x =foo+ y`
    for (const el of [mark, mark.nextElementSibling!]) {
      expect(el.className).toContain('whitespace-pre');
      expect(el.className).not.toMatch(/\btruncate\b/);
    }
    expect(statusLine().textContent).toBe('2 个文件中有 3 个结果');
    act(() => {
      setLocale('en');
      notifyLocaleChange();
    });
    expect(statusLine().textContent).toBe('3 results in 2 files');
    act(() => {
      setLocale('ko');
      notifyLocaleChange();
    });
    expect(statusLine().textContent).toBe('파일 2개에서 결과 3개');
    expect(within(tree).getAllByRole('treeitem')[1]!.getAttribute('aria-label')).toBe("열 7의 'const foo = 1'이(가) foo을(를) 찾음");
    act(() => {
      setLocale('en');
      notifyLocaleChange();
    });
    expect(within(tree).getAllByRole('treeitem')[1]!.getAttribute('aria-label')).toBe('“const foo = 1” at column 7 found foo');
  });

  it('状态行不是 live region:流式期间的中间计数不播,结束时经常驻播报区播一次最终文案(VSCode onSearchComplete aria.status)', () => {
    render(<SearchPanel />);
    expect(statusLine().closest('[role="status"], [aria-live]')).toBeNull();
    type('foo');
    flush();
    let { id } = lastStart();
    emit({ searchId: id, kind: 'files', files: [files[0]!] });
    emit({ searchId: id, kind: 'files', files: [files[1]!] });
    expect(statusLine().textContent).toBe('2 个文件中有 3 个结果');
    expect(announcedTexts('polite')).toEqual([]);
    emit({ searchId: id, kind: 'done', limitHit: true, filesLimitHit: false });
    const final = statusLine().textContent!;
    expect(final).toContain('结果过多');
    expect(announcedTexts('polite')).toEqual([final]);
    // 之后结果被移除:计数变化不再播
    act(() => dismissSearchResult('/w/src/b.md'));
    expect(statusLine().textContent).toContain('2 个结果');
    expect(announcedTexts('polite')).toEqual([final]);
    // 无结果 / 取消同样只在结束时播一次
    type('zzz');
    flush();
    ({ id } = lastStart());
    emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
    expect(announcedTexts('polite').at(-1)).toBe('未找到结果。查看设置中配置的排除项并检查 gitignore 文件');
    type('bar');
    flush();
    act(() => useSearchStore.getState().cancelSearch());
    expect(announcedTexts('polite').at(-1)).toBe('搜索在找到任何结果前已取消');
    // 失败 / 非法正则:assertive
    type('baz');
    flush();
    emit({ searchId: lastStart().id, kind: 'error', code: 'FS_DIR_TOO_LARGE', message: 'x' });
    expect(announcedTexts('assertive')).toEqual(['搜索失败：目录条目过多']);
    act(() => useSearchStore.getState().toggleOption('isRegex'));
    type('(');
    flush();
    expect(announcedTexts('assertive')).toEqual(['搜索失败：目录条目过多', '正则表达式无效']);
    expect(announcedTexts('polite')).toHaveLength(3);
  });

  it('文件行超长文件名:文件名与目录都可收缩截断(目录先收缩),匹配数徽标不收缩、始终可见', () => {
    withResults();
    const row = within(screen.getByRole('tree')).getAllByRole('treeitem')[0]!;
    const [, name, dir, badge] = Array.from(row.children) as HTMLElement[];
    expect(name!.textContent).toBe('a.ts');
    expect(name!.className).toMatch(/\bmin-w-0\b/);
    // 截断用 overflow-hidden + text-ellipsis + whitespace-pre(文件名空格照原样显示)
    expect(name!.className).toMatch(/\btext-ellipsis\b.*\bwhitespace-pre\b/);
    expect(name!.className).not.toMatch(/\bshrink-0\b/);
    expect(dir!.textContent).toBe('src');
    expect(dir!.className).toMatch(/\bmin-w-0\b/);
    expect(dir!.className).toMatch(/\btext-ellipsis\b.*\bwhitespace-pre\b/);
    // 目录的收缩权重远大于文件名:空间不够时目录先缩到 0,文件名再截断
    expect(dir!.className).toMatch(/\bshrink-\[\d{3,}\]/);
    expect(badge!.className).toMatch(/\bshrink-0\b/);
  });

  it('无结果 / 截断 / 文件数上限 / 失败提示', () => {
    render(<SearchPanel />);
    type('zzz');
    flush();
    let { id } = lastStart();
    emit({ searchId: id, kind: 'done', limitHit: false, filesLimitHit: false });
    expect(statusLine().textContent).toBe('未找到结果。查看设置中配置的排除项并检查 gitignore 文件');
    type('foo');
    flush();
    ({ id } = lastStart());
    emit({ searchId: id, kind: 'files', files });
    emit({ searchId: id, kind: 'done', limitHit: true, filesLimitHit: true });
    expect(statusLine().textContent).toContain('2 个文件中有 3 个结果');
    expect(statusLine().textContent).toContain('结果过多');
    expect(statusLine().textContent).toContain('文件过多');
    type('err');
    flush();
    ({ id } = lastStart());
    emit({ searchId: id, kind: 'error', code: 'FS_DIR_TOO_LARGE', message: 'x' });
    expect(statusLine().textContent).toBe('搜索失败：目录条目过多');
  });

  it('键盘:⌘↓ 从查询框进入结果树(VSCode focusNextInputBox);↑↓ 移动;← 折叠 / → 展开;Enter 打开并定位行列、选中匹配(length)', async () => {
    withResults();
    const tree = screen.getByRole('tree');
    fireEvent.keyDown(queryBox(), { key: 'ArrowDown', ...MOD });
    expect(document.activeElement).toBe(tree);
    const active = () => document.getElementById(tree.getAttribute('aria-activedescendant')!)!;
    expect(active().getAttribute('aria-level')).toBe('1');
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    expect(active().getAttribute('aria-selected')).toBe('true');
    await act(async () => {
      fireEvent.keyDown(tree, { key: 'Enter' });
    });
    // Enter 常驻打开(单击才是预览;BDD: src/__tests__/editor-preview-tab/)
    expect(h.openFile).toHaveBeenCalledWith('/w/src/a.ts', { line: 1, column: 7, length: 3 }, { preview: false }, CLAMP);
    fireEvent.keyDown(tree, { key: 'ArrowLeft' }); // 匹配行 ← 回到文件行
    expect(active().getAttribute('aria-level')).toBe('1');
    fireEvent.keyDown(tree, { key: 'ArrowLeft' }); // 文件行 ← 折叠
    expect(within(tree).getAllByRole('treeitem')).toHaveLength(3);
    expect(active().getAttribute('aria-expanded')).toBe('false');
    fireEvent.keyDown(tree, { key: 'ArrowRight' });
    expect(within(tree).getAllByRole('treeitem')).toHaveLength(5);
    fireEvent.keyDown(tree, { key: 'End' });
    expect(active().textContent).toContain('# foo');
  });

  // 第 233 轮 B 组:带 ⌘ / Ctrl / Alt 的方向 / 首末 / 翻页键不归结果树 —— 不移动、不折叠、不 preventDefault(交给全局绑定)
  it('键盘:⌥⌘← / ⌥⌘→ / Ctrl+↓ / ⌥End / ⌥PageDown 不处理、不 preventDefault', () => {
    withResults();
    const tree = screen.getByRole('tree');
    fireEvent.keyDown(queryBox(), { key: 'ArrowDown', ...MOD });
    const active = () => tree.getAttribute('aria-activedescendant');
    const before = active();
    const count = within(tree).getAllByRole('treeitem').length;
    for (const init of [
      { key: 'ArrowLeft', metaKey: true, altKey: true },
      { key: 'ArrowRight', metaKey: true, altKey: true },
      { key: 'ArrowDown', ctrlKey: true },
      { key: 'End', altKey: true },
      { key: 'PageDown', altKey: true },
    ]) {
      expect(fireEvent.keyDown(tree, init)).toBe(true);
    }
    expect(active()).toBe(before);
    expect(within(tree).getAllByRole('treeitem')).toHaveLength(count);
  });

  it('PageDown / PageUp:先到可视区末 / 首行,再按可视行数翻页,不循环(VSCode list.focusPageDown / Up)', () => {
    withResults();
    const tree = screen.getByRole('tree');
    // 可视 3 行(3 × 22px);5 行:文件 a、匹配×2、文件 b、匹配
    Object.defineProperty(tree, 'clientHeight', { configurable: true, value: 66 });
    fireEvent.keyDown(queryBox(), { key: 'ArrowDown', ...MOD });
    const activeIndex = () => Number(document.getElementById(tree.getAttribute('aria-activedescendant')!)!.dataset['rowIndex']);
    expect(activeIndex()).toBe(0);
    expect(fireEvent.keyDown(tree, { key: 'PageDown' })).toBe(false); // preventDefault,不只原生滚动
    expect(activeIndex()).toBe(2); // 可视区末行
    fireEvent.keyDown(tree, { key: 'PageDown' });
    expect(activeIndex()).toBe(4); // 翻页(夹到最后一行)
    fireEvent.keyDown(tree, { key: 'PageDown' });
    expect(activeIndex()).toBe(4);
    Object.defineProperty(tree, 'scrollTop', { configurable: true, value: 44 });
    // 行容器随滚动上移(jsdom 无布局,手动给出)
    (tree.firstElementChild as HTMLElement).getBoundingClientRect = () => new DOMRect(0, -44, 100, 110); // 已滚到底:可视 2..4
    fireEvent.keyDown(tree, { key: 'PageUp' });
    expect(activeIndex()).toBe(2); // 可视区首行
    fireEvent.keyDown(tree, { key: 'PageUp' });
    expect(activeIndex()).toBe(0);
  });

  it('单击匹配行打开;单击文件行切换折叠', async () => {
    withResults();
    const items = screen.getAllByRole('treeitem');
    await act(async () => {
      fireEvent.click(items[4]!);
    });
    // 单击以预览方式打开、焦点留在结果树(VSCode ResourceNavigator.onPointer preserveFocus;BDD: src/__tests__/editor-preview-tab/)
    expect(h.openFile).toHaveBeenCalledWith('/w/src/b.md', { line: 2, column: 3, length: 3 }, { preview: true }, CLAMP_KEEP_FOCUS);
    fireEvent.click(items[0]!);
    expect(screen.getAllByRole('treeitem')).toHaveLength(3);
  });

  it('打开方式同 VSCode:单击 / Space 预览且焦点留在结果树,双击 / Enter 常驻并聚焦编辑器;⌘ / ⌃ / ⌥ 单击打开到侧边', async () => {
    withResults();
    const tree = screen.getByRole('tree');
    const items = () => screen.getAllByRole('treeitem');
    const at = { line: 1, column: 7, length: 3 };
    // 双击:第一下预览(保留焦点),第二下(detail 2)常驻并聚焦
    await act(async () => {
      fireEvent.click(items()[1]!, { detail: 1 });
      fireEvent.click(items()[1]!, { detail: 2 });
    });
    expect(h.openFile).toHaveBeenLastCalledWith('/w/src/a.ts', at, { preview: false }, CLAMP);
    // Space(VSCode list.toggleExpand → selectElement(retainCurrentFocus)):预览、焦点留在结果树
    fireEvent.keyDown(queryBox(), { key: 'ArrowDown', ...MOD }); // 活动行仍是刚点的匹配行
    await act(async () => {
      fireEvent.keyDown(tree, { key: ' ' });
    });
    expect(h.openFile).toHaveBeenLastCalledWith('/w/src/a.ts', at, { preview: true }, CLAMP_KEEP_FOCUS);
    // 文件行上 Space 仍是切换折叠
    fireEvent.keyDown(tree, { key: 'ArrowUp' });
    fireEvent.keyDown(tree, { key: ' ' });
    expect(items()).toHaveLength(3);
    fireEvent.keyDown(tree, { key: ' ' });
    // ⌘ / ⌃ / ⌥ 单击(VSCode sideBySide):侧边组、预览、不夺焦点,活动编辑器组还原
    for (const mod of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
      h.takeSide.mockClear();
      h.restoreGroup.mockClear();
      await act(async () => {
        fireEvent.click(items()[1]!, { detail: 1, ...mod });
      });
      expect(h.takeSide).toHaveBeenCalledWith(false);
      expect(h.openFile).toHaveBeenLastCalledWith('/w/src/a.ts', at, { preview: true, groupId: 'side-group', onSuperseded: expect.any(Function) }, CLAMP_KEEP_FOCUS);
      expect(h.restoreGroup).toHaveBeenCalledTimes(1);
    }
    // ⌘ 双击:侧边常驻并聚焦(活动组跟随到侧边组)
    h.restoreGroup.mockClear();
    await act(async () => {
      fireEvent.click(items()[1]!, { detail: 2, metaKey: true });
    });
    expect(h.takeSide).toHaveBeenLastCalledWith(true);
    expect(h.openFile).toHaveBeenLastCalledWith('/w/src/a.ts', at, { preview: false, groupId: 'side-group' }, CLAMP);
    expect(h.restoreGroup).not.toHaveBeenCalled();
  });

  it('F4(下一个结果):依次以预览方式打开各匹配(VSCode pinned=false),到末尾回到第一个', async () => {
    withResults();
    for (const expected of [
      ['/w/src/a.ts', { line: 1, column: 7, length: 3 }, { preview: true }, CLAMP],
      ['/w/src/a.ts', { line: 4, column: 1, length: 3 }, { preview: true }, CLAMP],
      ['/w/src/b.md', { line: 2, column: 3, length: 3 }, { preview: true }, CLAMP],
      ['/w/src/a.ts', { line: 1, column: 7, length: 3 }, { preview: true }, CLAMP],
    ]) {
      await act(async () => focusNextSearchResult(1));
      expect(h.openFile).toHaveBeenLastCalledWith(...expected);
    }
    await act(async () => focusNextSearchResult(-1));
    expect(h.openFile).toHaveBeenLastCalledWith('/w/src/b.md', { line: 2, column: 3, length: 3 }, { preview: true }, CLAMP);
  });

  it('F4 / ⇧F4 播报选中匹配的读屏名称(与结果树匹配行同名,VSCode selectNextMatch aria.status)', async () => {
    withResults();
    const before = announcedTexts('polite').length;
    await act(async () => focusNextSearchResult(1));
    await act(async () => focusNextSearchResult(-1));
    await act(async () => focusNextSearchResult(-1));
    expect(announcedTexts('polite').slice(before)).toEqual([
      '7 列的 const foo = 1 找到了 foo',
      '3 列的 # foo 找到了 foo',
      '1 列的 foo() 找到了 foo',
    ]);
    const activeId = screen.getByRole('tree').getAttribute('aria-activedescendant')!;
    expect(document.getElementById(activeId)!.getAttribute('aria-label')).toBe('1 列的 foo() 找到了 foo');
  });

  it('请求聚焦(⇧⌘F):焦点进查询框并全选;带入的选区文本替换查询', () => {
    render(<SearchPanel />);
    type('old');
    act(() => useSearchStore.getState().requestFocus('picked'));
    expect(document.activeElement).toBe(queryBox());
    expect((queryBox() as HTMLInputElement).value).toBe('picked');
    flush();
    expect(lastStart().query.pattern).toBe('picked');
  });

  // VSCode InputBox 的 value setter 值相同不触发 onDidChange:带入的查询 / 选项都没变 → 不重搜,结果树的折叠 / 移除 / 活动行保留
  it('请求聚焦带入与当前相同的查询(选区或查找框查询):不重搜', () => {
    render(<SearchPanel />);
    type('foo');
    flush();
    const calls = h.start.mock.calls.length;
    act(() => useSearchStore.getState().requestFocus('foo'));
    flush();
    const { matchCase, wholeWord, isRegex } = useSearchStore.getState();
    act(() => useSearchStore.getState().requestFocus({ search: 'foo', matchCase, wholeWord, isRegex }));
    flush();
    expect(h.start.mock.calls.length).toBe(calls);
    expect(document.activeElement).toBe(queryBox());
    // 选项变了照常重搜
    act(() => useSearchStore.getState().requestFocus({ search: 'foo', matchCase: !matchCase, wholeWord, isRegex }));
    flush();
    expect(h.start.mock.calls.length).toBe(calls + 1);
  });

  // VSCode SearchView.updateTextFromSelection:正则模式下 escapeRegExpCharacters,带入的选区仍按字面匹配
  it('正则模式下带入的选区按字面转义(字面模式原样)', () => {
    render(<SearchPanel />);
    act(() => useSearchStore.getState().requestFocus('a.b(c)*[d]{e}|^$\\+?-/'));
    expect((queryBox() as HTMLInputElement).value).toBe('a.b(c)*[d]{e}|^$\\+?-/');
    act(() => useSearchStore.getState().toggleOption('isRegex'));
    act(() => useSearchStore.getState().requestFocus('a.b(c)*[d]{e}|^$\\+?-/'));
    expect((queryBox() as HTMLInputElement).value).toBe('a\\.b\\(c\\)\\*\\[d\\]\\{e\\}\\|\\^\\$\\\\\\+\\?-/');
    flush();
    expect(new RegExp(lastStart().query.pattern, 'u').test('xa.b(c)*[d]{e}|^$\\+?-/y')).toBe(true);
  });

  // VSCode:无结果提示只在搜索完成时给出(onSearchComplete);结果之后被全部移除只更新计数(updateSearchResultCount)
  it('结果被全部移除后显示 0 计数,不误报「未找到结果」及其入口', () => {
    withResults();
    for (const f of useSearchStore.getState().files) act(() => dismissSearchResult(f.path));
    expect(screen.queryAllByRole('treeitem')).toHaveLength(0);
    expect(statusLine().textContent).toBe('0 个文件中有 0 个结果');
    expect(screen.queryByRole('button', { name: '打开设置' })).toBeNull();
    // 取消时已有结果、之后全部移除:同样只是计数 + 已取消
    type('bar');
    flush();
    const { id } = lastStart();
    emit({ searchId: id, kind: 'files', files });
    act(() => useSearchStore.getState().cancelSearch());
    for (const f of useSearchStore.getState().files) act(() => dismissSearchResult(f.path));
    expect(statusLine().textContent).toContain('0 个文件中有 0 个结果');
    expect(screen.queryByRole('button', { name: '重新搜索' })).toBeNull();
  });

  // VSCode 结果树按 comparePaths 排序:后到的批次、内存结果都落在各自位置,不按到达先后堆在末尾
  it('结果按相对路径排序:后到的批次插入到正确位置', () => {
    render(<SearchPanel />);
    type('foo');
    flush();
    const { id } = lastStart();
    const one = (rel: string): SearchFileResult => ({ path: `/w/${rel}`, relPath: rel, matches: [match(1, 1, 'foo', 0, 3)] });
    emit({ searchId: id, kind: 'files', files: [one('b/x.ts'), one('z.ts')] });
    emit({ searchId: id, kind: 'files', files: [one('a/x.ts'), one('b/a.ts'), one('A.ts')] });
    expect(useSearchStore.getState().files.map((f) => f.relPath)).toEqual(['A.ts', 'z.ts', 'a/x.ts', 'b/a.ts', 'b/x.ts']);
  });
});
