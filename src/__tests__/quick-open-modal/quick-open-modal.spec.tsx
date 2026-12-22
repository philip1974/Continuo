// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PICKER_MATCH_CLASS_NAME, pickerRowClassName } from '../../plugins/picker/picker-row';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, cleanup, act, waitFor, screen } from '@testing-library/react';
import { setLocale, t } from '../../i18n';

vi.mock('../../plugins/quick-open/walk-files', () => ({
  walkWorkspaceFiles: vi.fn(),
}));

// 虚拟化(打磨 R25):jsdom 无布局 → 真 virtualizer 量到 0 高 → 渲染 0 行。
// mock 成"渲染全部 index",让既有断言(列表项渲染 / 键盘选择)继续有效;
// 生产用真 @tanstack/react-virtual 只渲染可视行。同 FolderTree 测试策略。
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 28,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, i) => ({
        index: i,
        start: i * 28,
        size: 28,
        key: i,
      })),
    scrollToIndex: vi.fn(),
  }),
}));

import {
  _resetLmApiForTest,
  captureLmApi,
} from '../../lib/co-api';
import {
  QuickOpenModal,
} from '../../plugins/quick-open/QuickOpenModal';
import {
  QUICK_OPEN_MAX_FILES,
  useQuickOpenStore,
  type QuickOpenFile,
} from '../../plugins/quick-open/store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useEditorStore } from '../../stores/editor.store';
import { walkWorkspaceFiles } from '../../plugins/quick-open/walk-files';

const walkMock = walkWorkspaceFiles as unknown as ReturnType<typeof vi.fn>;

/** 常驻结果计数区(读屏经它获知结果变化;空态提示只静态显示)。 */
const liveCount = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('.wm-modal-content [data-picker-visible-count]');

function file(name: string, relPath?: string): QuickOpenFile {
  const rp = relPath ?? name;
  return {
    name,
    relPath: rp,
    relPathLower: rp.toLowerCase(),
    absPath: `/proj/${rp}`,
  };
}

function installFs(over: Record<string, unknown> = {}): void {
  Object.defineProperty(window, 'api', {
    value: {
      fs: {
        listDir: vi.fn().mockResolvedValue({ ok: true, data: [] }),
        readFile: vi
          .fn()
          .mockResolvedValue({ ok: true, data: 'content' }),
        writeFile: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
        ...over,
      },
    },
    writable: true,
    configurable: true,
  });
  captureLmApi();
}

beforeEach(() => {
  _resetLmApiForTest();
  useQuickOpenStore.setState({
    isOpen: false,
    query: '',
    selectedIndex: 0,
    results: [],
    loading: false,
    scanFailed: false,
  });
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEditorStore.setState({ tabs: [], activeTabId: null });
  walkMock.mockReset();
});

afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
  vi.restoreAllMocks();
});

describe('QuickOpenModal — 渲染态', () => {
  // 文件模式下 ⇧⌘P 是「选中上一项」(quick-navigate,不切到命令面板):占位文案同 VSCode,不提 ⇧⌘P(此前写着「⇧⌘P 切到命令面板」)
  it('placeholder 同 VSCode 文件搜索(提示 : 转到行、@ 转到符号),不提 ⇧⌘P 切到命令面板', () => {
    for (const locale of ['zh', 'en', 'ko'] as const) {
      setLocale(locale);
      const text = t('quick_open.placeholder');
      expect(text).toContain(':');
      expect(text).toContain('@');
      expect(text).not.toMatch(/⇧|Shift|shortcut|\{/);
    }
    setLocale('zh');
  });

  it('输入框 aria 与 placeholder label 在 body render 内复用', () => {
    const src = readFileSync(join(process.cwd(), 'src/plugins/quick-open/QuickOpenModal.tsx'), 'utf8');

    expect(src).toContain('const inputAriaLabel = t(');
    expect(src).toContain('const placeholderLabel = t(');
    expect(src).toContain('aria-label={inputAriaLabel}');
    expect(src).toContain('placeholder={placeholderLabel}');
    expect(
      src.match(/aria-label=\{t\('quick_open\.input_aria'\)\}/g)?.length ?? 0,
    ).toBe(1);
    expect(src).not.toContain("placeholder={t('quick_open.placeholder'");
  });

  it('行 className 不通过数组 join 重建', () => {
    const joinSpy = vi.spyOn(Array.prototype, 'join');

    try {
      expect(pickerRowClassName(true)).toContain('border-accent bg-accent/15 text-fg');
      expect(pickerRowClassName(false)).toContain(
        'border-transparent text-fg-muted hover:bg-accent/10',
      );
      expect(joinSpy).not.toHaveBeenCalled();
    } finally {
      joinSpy.mockRestore();
    }
  });

  it('isOpen=false → 不渲染 Modal', () => {
    installFs();
    render(<QuickOpenModal />);
    expect(document.querySelector('.wm-modal-content')).toBeNull();
  });

  it('isOpen=true + root=null(无最近文件夹)→ 「尚未打开文件夹。」', () => {
    installFs();
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    expect(document.querySelector('.wm-modal-content')!.textContent).toContain(
      '尚未打开文件夹。',
    );
  });

  // a11y:无 workspace 空态只静态显示;常驻结果计数区读同一句(不再有与内容同次出现的 role=status)。
  it('a11y · 无 workspace 空态经常驻结果计数区读出', () => {
    installFs();
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    expect(document.querySelector('.wm-modal-content [role=status]')).toBeNull();
    expect(liveCount()?.textContent).toBe('尚未打开文件夹。');
  });

  // VSCode quickInputController:visibleCount 常驻 aria-live=polite,结果变化时更新「{0} Results」。
  it('a11y · 常驻结果计数区在扫描结果到达前就在,结果到达 / 过滤后只改文字', async () => {
    installFs();
    let resolveWalk!: (v: unknown) => void;
    walkMock.mockReturnValue(new Promise((r) => (resolveWalk = r)));
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    const region = liveCount();
    expect(region).not.toBeNull();
    expect(region!.getAttribute('aria-live')).toBe('polite');
    expect(region!.getAttribute('aria-atomic')).toBe('true');
    expect(region!.textContent).toBe('扫描中…');
    await act(async () => resolveWalk({ ok: true, data: [file('a.ts'), file('b.ts'), file('ab.ts')] }));
    await waitFor(() => expect(region!.textContent).toBe('3 个结果'));
    const input = document.querySelector('.wm-modal-content input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'b' } });
    await waitFor(() => expect(region!.textContent).toBe('2 个结果'));
    fireEvent.change(input, { target: { value: 'zzz' } });
    await waitFor(() => expect(region!.textContent).toBe('无匹配文件'));
    expect(liveCount()).toBe(region);
  });

  // a11y(A2,A1 同族):搜索框须有稳定可访问名(aria-label),placeholder 含快捷键不适合,
  // 用专用简洁 aria-label。locale-无关:断言 aria-label 非空且 != placeholder(后者含快捷键)。
  it('a11y · 搜索 Input 有专用 aria-label(非含快捷键的 placeholder)', () => {
    installFs();
    walkMock.mockReturnValue(new Promise(() => {})); // Input 渲染不依赖 walk 完成
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement | null;
    expect(input).not.toBeNull();
    const ariaLabel = input!.getAttribute('aria-label') ?? '';
    expect(ariaLabel.length).toBeGreaterThan(0);
    expect(ariaLabel).not.toBe(input!.getAttribute('placeholder'));
  });

  it('walk 进行中 + results=[] → spinner「扫描中…」', () => {
    installFs();
    walkMock.mockReturnValue(new Promise(() => {})); // 永不 resolve
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    expect(document.querySelector('.wm-modal-content')!.textContent).toContain(
      '扫描中…',
    );
  });

  // a11y:扫描中提示只静态显示、计数区读「扫描中」;Spinner 对 AT 隐藏(抑制泛化 Loading 的 role=status)。
  it('a11y · 扫描中 → 计数区读「扫描中」,无 role=status,Spinner 对 AT 隐藏', () => {
    installFs();
    walkMock.mockReturnValue(new Promise(() => {}));
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    // 唯一的 role=status 是 Spinner 自带的,已 aria-hidden
    const statuses = [...document.querySelectorAll('.wm-modal-content [role=status]')];
    expect(statuses).toHaveLength(1);
    expect(statuses[0]!.getAttribute('aria-hidden')).toBe('true');
    expect(liveCount()?.textContent).toBe('扫描中…');
  });

  it('walk 完成 + results=[] → 「工作区无文件」', async () => {
    installFs();
    walkMock.mockResolvedValue({ ok: true, data: [] });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(
        document.querySelector('.wm-modal-content')!.textContent,
      ).toContain('工作区无文件');
    });
  });

  it('walk ok=false → setResults([]) + console.warn', async () => {
    installFs();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    walkMock.mockResolvedValue({
      ok: false,
      code: 'EACCES',
      message: 'denied',
    });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(useQuickOpenStore.getState().loading).toBe(false);
    });
    expect(warn).toHaveBeenCalled();
    expect(useQuickOpenStore.getState().results).toEqual([]);
  });

  // a11y(A45,A41 同族):扫描失败提示异步插入,须 role=alert(焦点在搜索框时也能播报)。
  // alert 只包失败文案,「重试」按钮在其外(按钮文字不读进警报,同 814c4bae 错误页)。
  it('a11y · 扫描失败 → 失败文案有 role=alert,重试按钮在 alert 外', async () => {
    installFs();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    walkMock.mockResolvedValue({ ok: false, code: 'EACCES', message: 'denied' });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    const { container } = render(<QuickOpenModal />);
    await waitFor(() => {
      expect(useQuickOpenStore.getState().scanFailed).toBe(true);
    });
    const alert = container.querySelector('[role=alert]');
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toBe(t('quick_open.scan_failed'));
    expect(alert!.querySelector('button')).toBeNull();
    const retry = screen.getByRole('button', { name: t('quick_open.retry') });
    expect(alert!.contains(retry)).toBe(false);
  });

  it('有结果 → ul + li 列出', async () => {
    installFs();
    walkMock.mockResolvedValue({
      ok: true,
      data: [file('a.ts', 'src/a.ts'), file('b.ts', 'src/b.ts')],
    });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(document.querySelectorAll('ul li').length).toBeGreaterThanOrEqual(
        2,
      );
    });
    expect(document.querySelector('.wm-modal-content')!.textContent).toContain(
      'a.ts',
    );
  });

  // 长文件名不被路径挤掉:文件名不收缩(上限 60%),右栏只放所在目录(VSCode Quick Open 同款,不重复文件名),
  // 占剩余宽度并从前截断(保留靠近文件的目录),完整相对路径在 title。
  it('结果行:文件名优先,右栏只显示目录并从前截断,title 为完整路径', async () => {
    installFs();
    walkMock.mockResolvedValue({
      ok: true,
      data: [file('a.ts', 'deep/level-one/level-two/a.ts')],
    });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    const row = await waitFor(() => {
      const li = document.querySelector<HTMLElement>('ul li');
      expect(li).not.toBeNull();
      return li!;
    });
    const name = Array.from(row.querySelectorAll('span')).find((el) => el.textContent === 'a.ts')!;
    expect(name.className).toMatch(/\bshrink-0\b/);
    expect(name.className).toMatch(/max-w-\[60%\]/);
    const path = row.querySelector<HTMLElement>('.wm-truncate-start')!;
    expect(path.textContent).toBe('deep/level-one/level-two');
    expect(path.className).toMatch(/\bflex-1\b/);
    expect(path.title).toBe('deep/level-one/level-two/a.ts');
  });

  // 根下文件没有目录部分:右栏不渲染(不重复文件名),完整路径仍可从行 title 获知。
  it('结果行:工作区根下的文件右栏不显示目录', async () => {
    installFs();
    walkMock.mockResolvedValue({ ok: true, data: [file('README.md', 'README.md')] });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    const row = await waitFor(() => {
      const li = document.querySelector<HTMLElement>('ul li');
      expect(li).not.toBeNull();
      return li!;
    });
    expect(row.querySelector('.wm-truncate-start')).toBeNull();
    expect(row.textContent).toBe('README.md');
    expect(row.title).toBe('README.md');
  });

  // 候选达上限截断的提示静态显示在列表下方(VSCode 无此提示;读屏经常驻计数获知结果数)。
  it('候选达上限截断时显示 limit_hint(不带 role=status),计数区读结果数', async () => {
    installFs();
    const many = Array.from({ length: QUICK_OPEN_MAX_FILES }, (_, i) =>
      file(`f${i}.ts`, `src/f${i}.ts`),
    );
    walkMock.mockResolvedValue({ ok: true, data: many });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    // 查询收窄到少量结果(jsdom 下虚拟列表 mock 成全量渲染)
    useQuickOpenStore.setState({ isOpen: true, query: 'f12345' });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(document.querySelectorAll('ul li').length).toBeGreaterThan(0);
    });
    expect(document.querySelector('.wm-modal-content [role=status]')).toBeNull();
    expect(document.querySelector('.wm-modal-content')!.textContent).toContain(`只搜索了前 ${QUICK_OPEN_MAX_FILES} 个文件`);
    expect(liveCount()?.textContent).toBe(`${document.querySelectorAll('ul li').length} 个结果`);
  });

  // 第二十四轮:截断导致的「无匹配」须同样提示截断,否则用户以为文件不存在。
  it('候选达上限截断且查询无匹配 → 「无匹配文件」与截断提示都显示', async () => {
    installFs();
    const many = Array.from({ length: QUICK_OPEN_MAX_FILES }, (_, i) =>
      file(`f${i}.ts`, `src/f${i}.ts`),
    );
    walkMock.mockResolvedValue({ ok: true, data: many });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true, query: 'zzz-nothing' });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(document.querySelector('.wm-modal-content')!.textContent).toContain('无匹配文件');
    });
    expect(document.querySelector('.wm-modal-content')!.textContent).toContain(`只搜索了前 ${QUICK_OPEN_MAX_FILES} 个文件`);
    expect(liveCount()?.textContent).toBe('无匹配文件');
  });

  it('未截断时无匹配 → 只显示「无匹配文件」,不显示截断提示', async () => {
    installFs();
    walkMock.mockResolvedValue({ ok: true, data: [file('a.ts')] });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true, query: 'zzz-nothing' });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(document.querySelector('.wm-modal-content')!.textContent).toContain('无匹配文件');
    });
    expect(document.querySelector('.wm-modal-content')!.textContent).not.toContain('只搜索了前');
    expect(liveCount()?.textContent).toBe('无匹配文件');
  });
});

describe('QuickOpenModal — 搜索过滤', () => {
  it('query 输入 → fuzzyFilter 缩小列表', async () => {
    installFs();
    walkMock.mockResolvedValue({
      ok: true,
      data: [file('alpha.ts'), file('beta.ts'), file('gamma.ts')],
    });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(document.querySelectorAll('ul li').length).toBeGreaterThan(0);
    });

    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'alpha' } });
    await waitFor(() => {
      expect(
        document.querySelector('.wm-modal-content')!.textContent,
      ).toContain('alpha.ts');
      expect(
        document.querySelector('.wm-modal-content')!.textContent,
      ).not.toContain('beta.ts');
    });
  });

  // VSCode Quick Open:文件名与路径分别高亮命中字符。查询能在文件名里命中 → 只高亮文件名;否则按相对路径命中,
  // 目录部分与文件名部分各自高亮。<mark> 只换样式,行文本连贯(读屏名称不变)。
  async function rowFor(query: string, f: QuickOpenFile): Promise<HTMLElement> {
    installFs();
    walkMock.mockResolvedValue({ ok: true, data: [f] });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => expect(document.querySelectorAll('ul li').length).toBe(1));
    const input = document.querySelector('.wm-modal-content input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: query } });
    return document.querySelector<HTMLElement>('ul li')!;
  }
  const marksIn = (el: Element | null) => Array.from(el?.querySelectorAll('mark') ?? []).map((m) => m.textContent);

  it('高亮:查询在文件名里命中 → 只高亮文件名的命中字符(匹配色 + 加粗)', async () => {
    const row = await rowFor('ats', file('a.ts', 'src/a.ts'));
    const name = Array.from(row.querySelectorAll('span')).find((el) => el.textContent === 'a.ts')!;
    expect(marksIn(name)).toEqual(['a', 'ts']);
    for (const m of name.querySelectorAll('mark')) expect(m.className).toBe(PICKER_MATCH_CLASS_NAME);
    expect(marksIn(row.querySelector('.wm-truncate-start'))).toEqual([]);
    expect(row.textContent).toBe('a.tssrc');
  });

  it('高亮:带目录的查询 → 目录与文件名分别高亮;目录 title 仍是完整路径', async () => {
    const row = await rowFor('src/a', file('a.ts', 'src/a.ts'));
    const path = row.querySelector<HTMLElement>('.wm-truncate-start')!;
    expect(marksIn(path)).toEqual(['src']);
    expect(path.textContent).toBe('src');
    expect(path.title).toBe('src/a.ts');
    const name = Array.from(row.querySelectorAll('span')).find((el) => el.textContent === 'a.ts')!;
    expect(marksIn(name)).toEqual(['a']);
  });

  // VSCode fuzzyScorer(BDD: src/__tests__/quick-open-fuzzy-score/):文件名优先打分、查询按空格拆段
  it('输入完整文件名 → 该文件在第一行;多个词(空格)按段匹配', async () => {
    installFs();
    walkMock.mockResolvedValue({
      ok: true,
      data: [
        file('editor-tab-git.spec.tsx', 'src/__tests__/editor-tab-git/editor-tab-git.spec.tsx'),
        file('CodeEditor.tsx', 'src/panels/Editor/CodeEditor.tsx'),
        file('QuickOpenModal.tsx', 'src/plugins/quick-open/QuickOpenModal.tsx'),
      ],
    });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => expect(document.querySelectorAll('ul li').length).toBe(3));
    const input = document.querySelector('.wm-modal-content input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'CodeEditor.tsx' } });
    await waitFor(() => expect(document.querySelector('ul li')!.getAttribute('title')).toBe('src/panels/Editor/CodeEditor.tsx'));
    fireEvent.change(input, { target: { value: 'quick open' } });
    await waitFor(() => {
      const rows = document.querySelectorAll('ul li');
      expect(rows.length).toBe(1);
      expect(rows[0]!.getAttribute('title')).toBe('src/plugins/quick-open/QuickOpenModal.tsx');
    });
  });

  it('全过滤掉 → 「无匹配文件」', async () => {
    installFs();
    walkMock.mockResolvedValue({
      ok: true,
      data: [file('alpha.ts')],
    });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(document.querySelectorAll('ul li').length).toBeGreaterThan(0);
    });
    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'zzz_no_match' } });
    await waitFor(() => {
      expect(
        document.querySelector('.wm-modal-content')!.textContent,
      ).toContain('无匹配文件');
    });
    // a11y:无匹配经常驻结果计数区播报(空态行不带 role=status)。
    expect(document.querySelector('.wm-modal-content [role=status]')).toBeNull();
    expect(liveCount()?.textContent).toBe('无匹配文件');
    // a11y(A100,CommandPalette 同模式):无结果时 combobox aria-expanded 仍 true(弹层可见),
    // aria-activedescendant 移除。
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    // a11y(A101):无结果 listbox 不渲染 → aria-controls 移除,避免悬空。
    expect(input.getAttribute('aria-controls')).toBeNull();
  });
});

describe('QuickOpenModal — a11y(A111)/race(R48)越界 selectedIndex 钳回有效项', () => {
  it('遗留越界 selectedIndex → R48 钳回有效项,aria-activedescendant 指向有效 option(不悬空)', async () => {
    installFs();
    walkMock.mockResolvedValue({ ok: true, data: [file('a.ts', 'src/a.ts')] });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    // 只有 1 个结果但 selectedIndex=5(模拟结果异步变短后遗留旧下标)
    useQuickOpenStore.setState({ isOpen: true, selectedIndex: 5 });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(document.querySelectorAll('ul li').length).toBe(1);
    });
    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement;
    // race(R48):filtered.length 变化触发 clampSelection → selectedIndex 钳到 0(唯一有效项),
    // aria-activedescendant 指向**存在的** option-0(A111 意图「不指向不存在 option」仍满足,
    // 且 Enter 现在能打开有效项,而非越界静默无操作)。
    await waitFor(() => {
      expect(useQuickOpenStore.getState().selectedIndex).toBe(0);
      expect(input.getAttribute('aria-activedescendant')).toBe(
        'quick-open-option-0',
      );
    });
  });
});

describe('QuickOpenModal — 键盘 + 点击', () => {
  it('Enter → openFileByPath + close', async () => {
    const readFile = vi
      .fn()
      .mockResolvedValue({ ok: true, data: 'hello' });
    installFs({ readFile });
    walkMock.mockResolvedValue({
      ok: true,
      data: [file('a.ts', 'src/a.ts')],
    });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true, selectedIndex: 0 });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(document.querySelectorAll('ul li').length).toBeGreaterThan(0);
    });

    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(useQuickOpenStore.getState().isOpen).toBe(false);
      expect(readFile).toHaveBeenCalledWith('/proj/src/a.ts');
    });
  });

  it('ArrowDown / ArrowUp → 移动 selectedIndex', async () => {
    installFs();
    walkMock.mockResolvedValue({
      ok: true,
      data: [file('a.ts'), file('b.ts'), file('c.ts')],
    });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true, selectedIndex: 0 });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(document.querySelectorAll('ul li').length).toBeGreaterThan(0);
    });
    const input = document.querySelector(
      '.wm-modal-content input',
    ) as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(useQuickOpenStore.getState().selectedIndex).toBe(1);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(useQuickOpenStore.getState().selectedIndex).toBe(0);
  });

  it('点 li → openFile + close', async () => {
    const readFile = vi
      .fn()
      .mockResolvedValue({ ok: true, data: 'x' });
    installFs({ readFile });
    walkMock.mockResolvedValue({
      ok: true,
      data: [file('a.ts'), file('b.ts')],
    });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    useQuickOpenStore.setState({ isOpen: true });
    render(<QuickOpenModal />);
    await waitFor(() => {
      expect(document.querySelectorAll('ul li').length).toBeGreaterThan(0);
    });
    const items = document.querySelectorAll('ul li');
    fireEvent.click(items[1]!);
    await waitFor(() => {
      expect(useQuickOpenStore.getState().isOpen).toBe(false);
    });
  });
});

describe('QuickOpenModal — open/close 副作用', () => {
  it('打开时 setLoading(true) + walk → setResults', async () => {
    installFs();
    walkMock.mockResolvedValue({
      ok: true,
      data: [file('x.ts')],
    });
    useWorkspaceStore.setState({ root: '/proj', recentRoots: [] });
    render(<QuickOpenModal />);

    act(() => {
      useQuickOpenStore.getState().open();
    });
    await waitFor(() => {
      expect(useQuickOpenStore.getState().loading).toBe(false);
      expect(useQuickOpenStore.getState().results.length).toBe(1);
    });
  });
});

// race(R2):切 workspace 后旧 root 的 results 仍在 store(复用优化),不得在新 root 扫描期间
// 展示/允许打开 → 跨 root 泄漏。
describe('QuickOpenModal — R2 跨 root 旧结果不泄漏', () => {
  it('旧 root 结果 + 切到新 root 打开 → 不展示旧结果(展示扫描中),新扫描只落新 root', async () => {
    installFs();
    // 旧 root 的结果已在 store(上次在 /old 打开扫描所得)。
    useQuickOpenStore.setState({
      isOpen: false,
      results: [file('old-file.ts', 'old-file.ts')],
      resultsRoot: '/old',
      loading: false,
      scanFailed: false,
    });
    // 当前已切到新 workspace /new;新 root 扫描挂起(不 resolve)→ 模拟慢扫描窗口。
    useWorkspaceStore.setState({ root: '/new', recentRoots: [] });
    let resolveWalk!: (v: unknown) => void;
    walkMock.mockReturnValue(
      new Promise((res) => {
        resolveWalk = res;
      }),
    );
    render(<QuickOpenModal />);
    act(() => {
      useQuickOpenStore.getState().open();
    });

    // 扫描挂起期间:绝不展示旧 root 的 old-file.ts,而是「正在扫描」。
    await waitFor(() => {
      const txt = document.querySelector('.wm-modal-content')!.textContent ?? '';
      expect(txt).not.toContain('old-file.ts');
    });
    expect(document.querySelectorAll('[role=option]').length).toBe(0);

    // 新扫描完成 → 只落新 root 结果。
    await act(async () => {
      resolveWalk({ ok: true, data: [file('new-file.ts', 'new-file.ts')] });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(useQuickOpenStore.getState().resultsRoot).toBe('/new');
      const txt = document.querySelector('.wm-modal-content')!.textContent ?? '';
      expect(txt).toContain('new-file.ts');
      expect(txt).not.toContain('old-file.ts');
    });
  });
});
