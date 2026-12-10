// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TerminalSearchBar } from '@/panels/Terminal/TerminalSearchBar';
import type { SearchApi } from '@/panels/Terminal/useTerminal';
import { MAX_SEARCH_QUERY_LEN } from '@/lib/search-query';
import { FindHistory } from '@/panels/Editor/find-widget-model';
import { hotkeyText } from '@/lib/hotkey-label';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';
import { announcedTexts, resetAnnouncer } from '../_helpers/announced';

vi.mock('@/panels/Terminal/useTerminal', async () => {
  const actual =
    await vi.importActual<typeof import('@/panels/Terminal/useTerminal')>(
      '@/panels/Terminal/useTerminal',
    );
  return {
    ...actual,
    useTerminal: vi.fn(),
  };
});

vi.mock('@/i18n', () => ({
  useT: () => (key: string, params?: Record<string, unknown>) => {
    if (key === 'panels.terminal.search.match_count') {
      return `${params?.['n']} / ${params?.['total']}`;
    }
    if (key === 'panels.terminal.search.match_total_other') {
      return `total ${params?.['count']}`;
    }
    return key;
  },
  translateCount: (key: string, count: number) =>
    key === 'panels.terminal.search.match_total' ? `total ${count}` : key,
  t: (key: string) => key,
}));

// 预建播报区:翻历史会播报,未预建时首条进 100ms 等待队列,后续用例的播报也排在队列里
beforeEach(() => resetAnnouncer());
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makeApi(overrides: Partial<SearchApi> = {}): SearchApi {
  return {
    isOpen: true,
    term: '',
    options: { regex: false, caseSensitive: false, wholeWord: false },
    result: { index: -1, count: 0 },
    focusRequest: 1,
    open: vi.fn(),
    close: vi.fn(),
    next: vi.fn(),
    prev: vi.fn(),
    setTerm: vi.fn(),
    setOptions: vi.fn(),
    clearActiveDecoration: vi.fn(),
    ...overrides,
  };
}

describe('TerminalSearchBar UI', () => {
  it('复用输入与按钮 label 翻译结果,title/aria-label 不重复查 catalog', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/panels/Terminal/TerminalSearchBar.tsx'),
      'utf8',
    );

    expect(src).toContain('const placeholderLabel = label ?? t(');
    expect(src).toContain('const closeLabel = t(');
    expect(src).toContain('placeholder={placeholderLabel}');
    expect(src).toContain('aria-label={placeholderLabel}');
    expect(src).toContain('aria-label={closeLabel}');
    expect(src).toContain("title={withHotkey(closeLabel, hotkeyText('escape'))}");
    // 选项 toggle 名称 / tooltip 在共用组件 FindOptionToggles(行为见 find-options-parity)
    expect(src).toContain('<FindOptionToggles');
  });

  it('S1 renders focused search input with no-match state', () => {
    const api = makeApi();
    const { getByPlaceholderText, getByText } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} />,
    );

    const input = getByPlaceholderText(
      'panels.terminal.search.placeholder',
    ) as HTMLInputElement;
    expect(input).toBe(document.activeElement);
    expect(getByText('panels.terminal.search.no_match')).toBeTruthy();
  });

  it('S2 typing a query calls setTerm and match count reflects props', () => {
    const api = makeApi({ result: { index: 1, count: 4 }, term: 'error' });
    const { getByPlaceholderText, getByText } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} />,
    );

    fireEvent.change(getByPlaceholderText('panels.terminal.search.placeholder'), {
      target: { value: 'warn' },
    });

    expect(api.setTerm).toHaveBeenCalledWith('warn');
    expect(getByText('2 / 4')).toBeTruthy();
    // a11y(A53):匹配计数须在 live region(role=status)播报,焦点在搜索框时也能听到。
    const count = getByText('2 / 4');
    expect(count.closest('[role=status]')).not.toBeNull();
  });

  it('S3 empty query is forwarded to the state machine', () => {
    const api = makeApi({ term: 'abc' });
    const { getByPlaceholderText } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} />,
    );

    fireEvent.change(getByPlaceholderText('panels.terminal.search.placeholder'), {
      target: { value: '' },
    });

    expect(api.setTerm).toHaveBeenCalledWith('');
  });

  it('S4 Enter navigates next and Shift+Enter navigates previous', () => {
    const api = makeApi();
    const { getByPlaceholderText } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} />,
    );
    const input = getByPlaceholderText('panels.terminal.search.placeholder');

    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });

    expect(api.next).toHaveBeenCalledTimes(1);
    expect(api.prev).toHaveBeenCalledTimes(1);
  });

  it('S4a 只认无修饰 Enter / ⇧Enter:⌘ / ⌃ / ⌥ 回车(含 ⇧⌘)不跳转、不记历史(VSCode SimpleFindWidget)', () => {
    const api = makeApi();
    const { getByPlaceholderText } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} />,
    );
    const input = getByPlaceholderText('panels.terminal.search.placeholder');

    for (const mods of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { shiftKey: true, metaKey: true }]) {
      expect(fireEvent.keyDown(input, { key: 'Enter', ...mods })).toBe(true);
    }
    expect(api.next).not.toHaveBeenCalled();
    expect(api.prev).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(api.next).toHaveBeenCalledTimes(1);
    expect(api.prev).toHaveBeenCalledTimes(1);
  });

  it('S4b IME 组合中的 Enter / Escape 不跳转也不关闭;普通 Enter 照常', () => {
    const api = makeApi();
    const onClose = vi.fn();
    const { getByPlaceholderText } = render(
      <TerminalSearchBar searchApi={api} onClose={onClose} />,
    );
    const input = getByPlaceholderText('panels.terminal.search.placeholder');

    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(api.next).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(api.next).toHaveBeenCalledTimes(1);
  });

  it('S4d checkImeCompletionState(终端):组字中只更新输入框不查找,compositionend 用最终值查一次', () => {
    const api = makeApi();
    const { getByPlaceholderText } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} checkImeCompletionState />,
    );
    const input = getByPlaceholderText('panels.terminal.search.placeholder') as HTMLInputElement;

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'zq' } });
    fireEvent.change(input, { target: { value: 'zqkx' } });
    expect(api.setTerm).not.toHaveBeenCalled();
    expect(input.value).toBe('zqkx');

    fireEvent.compositionEnd(input);
    expect(api.setTerm).toHaveBeenCalledTimes(1);
    expect(api.setTerm).toHaveBeenLastCalledWith('zqkx');

    // 组字结束后普通键入照常即时更新
    fireEvent.change(input, { target: { value: 'zqkxa' } });
    expect(api.setTerm).toHaveBeenLastCalledWith('zqkxa');
  });

  it('S4d 不传 checkImeCompletionState(Markdown 查找):组字中照常更新查找词(VSCode 编辑器查找同)', () => {
    const api = makeApi();
    const { getByPlaceholderText } = render(<TerminalSearchBar searchApi={api} onClose={vi.fn()} />);
    const input = getByPlaceholderText('panels.terminal.search.placeholder');

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'zq' } });
    expect(api.setTerm).toHaveBeenLastCalledWith('zq');
  });

  it('S4d 终端面板的查找条开启 checkImeCompletionState', () => {
    const src = readFileSync(join(process.cwd(), 'src/panels/Terminal/TerminalPanelView.tsx'), 'utf8');
    expect(src).toMatch(/<TerminalSearchBar[^>]*\bcheckImeCompletionState\b/);
  });

  it('S5 option toggles request updated options', () => {
    const api = makeApi();
    const { getByLabelText } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} />,
    );

    fireEvent.click(getByLabelText('find.option.regex'));
    fireEvent.click(getByLabelText('find.option.match_case'));
    fireEvent.click(getByLabelText('find.option.whole_word'));

    expect(api.setOptions).toHaveBeenNthCalledWith(1, {
      regex: true,
      caseSensitive: false,
      wholeWord: false,
    });
    expect(api.setOptions).toHaveBeenNthCalledWith(2, {
      regex: false,
      caseSensitive: true,
      wholeWord: false,
    });
    expect(api.setOptions).toHaveBeenNthCalledWith(3, {
      regex: false,
      caseSensitive: false,
      wholeWord: true,
    });
  });

  // a11y(A99,A97 同族):regex/case/whole-word 三 toggle 成组,须 role=group + 组名(aria-label)。
  it('S8 a11y · 搜索选项三 toggle 在 role=group 内且组有可访问名', () => {
    const api = makeApi();
    const { container, getByLabelText } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} />,
    );
    const group = container.querySelector('[role=group][aria-label]');
    expect(group).not.toBeNull();
    expect((group!.getAttribute('aria-label') ?? '').length).toBeGreaterThan(0);
    // 三个选项 toggle 都在该组内
    expect(group!.contains(getByLabelText('find.option.regex'))).toBe(true);
    expect(
      group!.contains(getByLabelText('find.option.match_case')),
    ).toBe(true);
    expect(group!.contains(getByLabelText('find.option.whole_word'))).toBe(
      true,
    );
    expect(group!.querySelectorAll('button[aria-pressed]').length).toBe(3);
  });

  it('S6 Escape and close button call onClose', () => {
    const onClose = vi.fn();
    const { getByLabelText, getByPlaceholderText } = render(
      <TerminalSearchBar searchApi={makeApi()} onClose={onClose} />,
    );

    fireEvent.keyDown(getByPlaceholderText('panels.terminal.search.placeholder'), {
      key: 'Escape',
    });
    fireEvent.click(getByLabelText('panels.terminal.search.close'));

    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('S7 input blur clears only the active decoration', () => {
    const api = makeApi();
    const { getByPlaceholderText } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} />,
    );

    fireEvent.blur(getByPlaceholderText('panels.terminal.search.placeholder'));

    expect(api.clearActiveDecoration).toHaveBeenCalledTimes(1);
  });

  // 边界(E280,E279 同族):超长 query 截断到 MAX_SEARCH_QUERY_LEN 再进 setTerm → xterm SearchAddon
  // (防超长 pattern × scrollback 同步放大;regex 模式更甚)。
  it('E280 超长 query 截断后才进 setTerm', () => {
    const api = makeApi();
    const { getByPlaceholderText } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} />,
    );
    fireEvent.change(getByPlaceholderText('panels.terminal.search.placeholder'), {
      target: { value: 'x'.repeat(MAX_SEARCH_QUERY_LEN + 5000) },
    });
    const passed = (api.setTerm as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as string;
    expect(passed.length).toBe(MAX_SEARCH_QUERY_LEN);
  });

  // 真实鼠标点关闭:mousedown 默认动作把焦点移到按钮 → 输入框 blur(clearActiveDecoration 会 flush 挂起的
  // 防抖搜索,同步扫整段 scrollback)→ 之后才 click 关闭。关闭按钮须在 mousedown 阻止焦点转移,让关闭路径
  // 直接取消挂起搜索,而不是先被 blur 白跑一次。
  it('鼠标点关闭按钮不经输入框 blur(不 flush 挂起搜索),直接关闭', () => {
    const api = makeApi({ term: 'err' });
    const onClose = vi.fn();
    const { getByPlaceholderText, getByLabelText } = render(
      <TerminalSearchBar searchApi={api} onClose={onClose} />,
    );
    const input = getByPlaceholderText('panels.terminal.search.placeholder');
    expect(document.activeElement).toBe(input);
    const closeBtn = getByLabelText('panels.terminal.search.close');

    // 按浏览器默认动作模拟:mousedown 未被 preventDefault → 焦点移到按钮(input blur)
    const notPrevented = fireEvent.mouseDown(closeBtn);
    if (notPrevented) closeBtn.focus();
    fireEvent.mouseUp(closeBtn);
    fireEvent.click(closeBtn);

    expect(api.clearActiveDecoration).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // 缺陷 A:搜索条已开时再按 ⌘F(焦点已离开输入框)—— 搜索条不重挂,须按 focusRequest 变化重新聚焦并全选,
  // 否则用户以为在搜索框里输入,字符与回车却进了 shell。
  it('S1b 已打开时再次 open(focusRequest 递增)→ 输入框重新获得焦点且全选已有搜索词', () => {
    const api = makeApi({ term: 'foo', focusRequest: 1 });
    const { getByPlaceholderText, rerender } = render(
      <TerminalSearchBar searchApi={api} onClose={vi.fn()} />,
    );
    const input = getByPlaceholderText(
      'panels.terminal.search.placeholder',
    ) as HTMLInputElement;
    input.blur();
    expect(document.activeElement).not.toBe(input);

    rerender(
      <TerminalSearchBar searchApi={{ ...api, focusRequest: 2 }} onClose={vi.fn()} />,
    );

    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(3);
  });

  // 缺陷 B:SearchAddon 只收集前 TERMINAL_SEARCH_HIGHLIGHT_LIMIT 个结果;当前匹配不在其中时 resultIndex=-1,
  // 不能显示成「0 / 1000」。达上限时总数显示「1000+」,序号未知时只显示总数。
  it('S2b 达上限显示「1000+」;resultIndex=-1 时不显示序号', () => {
    const { getByRole, rerender } = render(
      <TerminalSearchBar
        searchApi={makeApi({ result: { index: -1, count: 1000 } })}
        onClose={vi.fn()}
      />,
    );
    expect(getByRole('status').textContent).toBe('total 1000+');

    rerender(
      <TerminalSearchBar
        searchApi={makeApi({ result: { index: 4, count: 1000 } })}
        onClose={vi.fn()}
      />,
    );
    expect(getByRole('status').textContent).toBe('5 / 1000+');

    rerender(
      <TerminalSearchBar
        searchApi={makeApi({ result: { index: -1, count: 20 } })}
        onClose={vi.fn()}
      />,
    );
    expect(getByRole('status').textContent).toBe('total 20');

    rerender(
      <TerminalSearchBar
        searchApi={makeApi({ result: { index: 2, count: 20 } })}
        onClose={vi.fn()}
      />,
    );
    expect(getByRole('status').textContent).toBe('3 / 20');
  });

  // 缺陷 C:点击选项 / 上下按钮后焦点落在按钮上,Esc 也须关闭搜索条(处理挂在搜索条根节点)。
  it('S6b 焦点在选项 / 跳转按钮上时 Escape 也关闭', () => {
    const onClose = vi.fn();
    const { getByLabelText } = render(
      <TerminalSearchBar searchApi={makeApi()} onClose={onClose} />,
    );
    for (const label of [
      'find.option.regex',
      'panels.terminal.search.next',
    ]) {
      const btn = getByLabelText(label);
      btn.focus();
      fireEvent.keyDown(btn, { key: 'Escape' });
    }
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('S6c Escape 只关闭一次(输入框内 Esc 冒泡到根节点不重复关闭)', () => {
    const onClose = vi.fn();
    const { getByPlaceholderText } = render(
      <TerminalSearchBar searchApi={makeApi()} onClose={onClose} />,
    );
    fireEvent.keyDown(getByPlaceholderText('panels.terminal.search.placeholder'), {
      key: 'Escape',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// VSCode SimpleFindWidget:上一个 / 下一个 / 关闭按钮提示 =「名称 (键位)」。查找条内只有 Enter / ⇧Enter / Esc 起作用,
// 显示这三个键(同代码编辑器查找面板 codemirror-find BUTTON_TITLES);终端 Enter = 上一个(enterFindsPrevious,VSCode 同)。
describe('TerminalSearchBar 上一个 / 下一个 / 关闭提示带查找条内按键', () => {
  it.each([
    [false, 'shift+enter', 'enter'],
    [true, 'enter', 'shift+enter'],
  ])('enterFindsPrevious=%s:上一个 (%s)、下一个 (%s)、关闭 (Esc);可访问名不变', (enterFindsPrevious, prev, next) => {
    const { getByLabelText } = render(
      <TerminalSearchBar searchApi={makeApi()} onClose={vi.fn()} enterFindsPrevious={enterFindsPrevious} />,
    );
    expect(getByLabelText('panels.terminal.search.previous').getAttribute('title')).toBe(
      `panels.terminal.search.previous (${hotkeyText(prev)})`,
    );
    expect(getByLabelText('panels.terminal.search.next').getAttribute('title')).toBe(
      `panels.terminal.search.next (${hotkeyText(next)})`,
    );
    expect(getByLabelText('panels.terminal.search.close').getAttribute('title')).toBe(
      `panels.terminal.search.close (${hotkeyText('escape')})`,
    );
  });

  it('关闭按钮名称三语为「关闭」(VSCode NLS_CLOSE_BTN_LABEL「Close」),与 tab 关闭按钮提示同词', () => {
    for (const catalog of [en, zh, ko]) {
      expect(catalog['panels.terminal.search.close']).toBe(catalog['shell.tab.close_tooltip']);
    }
  });
});

describe('TerminalSearchBar 导航 / 关闭按钮图标', () => {
  // 上一个 / 下一个 / 关闭此前是 ASCII「^ v x」:字形大小与基线和 .* / Aa / W 不齐。改为 SVG 图标(aria-hidden),
  // 按钮可访问名仍由 aria-label 提供。
  it.each([
    ['panels.terminal.search.previous', 'M4 10l4-4 4 4'],
    ['panels.terminal.search.next', 'M4 6l4 4 4-4'],
    ['panels.terminal.search.close', 'M4.5 4.5l7 7M11.5 4.5l-7 7'],
  ])('%s 按钮渲染 SVG 图标,无 ASCII 字符', (label, d) => {
    const { getByLabelText } = render(
      <TerminalSearchBar searchApi={makeApi()} onClose={vi.fn()} />,
    );
    const btn = getByLabelText(label);
    expect(btn.classList.contains('wm-icon-button')).toBe(true);
    expect(btn.textContent).toBe('');
    const svg = btn.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.querySelector('path')?.getAttribute('d')).toBe(d);
  });
});

// S15 窄分栏(对齐 VSCode 查找框 reduced / collapsed):搜索条宽度不超出终端面板(右对齐留 0.5rem 边距),输入框随之
// 收窄(保底宽度)始终可见;面板窄于 24rem 时计数只留给读屏(sr-only,live region 仍播报),窄于 20rem 时选项与上 / 下一个
// 隐藏,只剩输入框 + 关闭。容器查询按终端面板宽度(TerminalPanelView 根节点 @container/terminal)。真机见 e2e。
describe('S15 窄终端面板:搜索条自身收窄,输入框始终可见', () => {
  it('根节点宽度封顶在面板内;输入框可收窄但有保底宽度', () => {
    const { getByLabelText } = render(<TerminalSearchBar searchApi={makeApi()} onClose={vi.fn()} />);
    const input = getByLabelText('panels.terminal.search.placeholder');
    const root = input.parentElement!;
    expect(root.className).toContain('max-w-[calc(100%-1rem)]');
    expect(input.className).toMatch(/\bmin-w-16\b/);
  });

  it('窄时:计数转 sr-only(仍是 live region),选项组与上 / 下一个隐藏,关闭按钮保留', () => {
    const { getByRole, getByLabelText } = render(
      <TerminalSearchBar searchApi={makeApi()} onClose={vi.fn()} />,
    );
    expect(getByRole('status').className).toContain('@max-sm/terminal:sr-only');
    expect(getByRole('group').className).toContain('@max-xs/terminal:hidden');
    expect(getByLabelText('panels.terminal.search.previous').className).toContain('@max-xs/terminal:hidden');
    expect(getByLabelText('panels.terminal.search.next').className).toContain('@max-xs/terminal:hidden');
    expect(getByLabelText('panels.terminal.search.close').className).not.toContain('hidden');
  });

  it('容器查询以终端面板宽度为准:TerminalPanelView 根节点是 @container/terminal', () => {
    const src = readFileSync(join(process.cwd(), 'src/panels/Terminal/TerminalPanelView.tsx'), 'utf8');
    expect(src).toContain('className="@container/terminal relative h-full w-full bg-canvas"');
  });
});

// 与编辑器查找对齐(Markdown 编辑 / 预览复用本查找条;对齐 VSCode findWidget):非法正则提示、可选标签文案与查找历史、
// 恢复显示时不抢焦点。终端不传 label / history 时行为不变。
describe('S16 非法正则 / 标签 / 历史 / 恢复显示', () => {
  it('正则模式下查找词不是合法正则:计数区显示「正则表达式无效」,输入框 aria-invalid,title 带 RegExp 错误信息', () => {
    const { getByRole, getByLabelText, rerender } = render(
      <TerminalSearchBar
        searchApi={makeApi({ term: 'foo(', options: { regex: true, caseSensitive: false, wholeWord: false } })}
        onClose={vi.fn()}
      />,
    );
    const input = getByLabelText('panels.terminal.search.placeholder');
    expect(getByRole('status').textContent).toBe('editor.find.invalid_regex');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.title).toMatch(/Invalid regular expression.*foo\(/);
    expect(getByRole('status').title).toBe(input.title);
    // 非正则模式下同一字面量合法
    rerender(<TerminalSearchBar searchApi={makeApi({ term: 'foo(' })} onClose={vi.fn()} />);
    expect(getByRole('status').textContent).toBe('panels.terminal.search.no_match');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.hasAttribute('title')).toBe(false);
  });

  it('label:替换输入框的可访问名与占位文案(编辑器场景传「查找」)', () => {
    const { getByLabelText } = render(<TerminalSearchBar searchApi={makeApi()} onClose={vi.fn()} label="Find X" />);
    expect(getByLabelText('Find X').getAttribute('placeholder')).toBe('Find X');
  });

  it('history:回车记入;↑ 翻到更早、↓ 回到更新(VSCode 查找框历史);不传 history 时方向键不改词', () => {
    const history = new FindHistory();
    history.add('alpha');
    const api = makeApi({ term: 'beta' });
    const { getByLabelText, unmount } = render(<TerminalSearchBar searchApi={api} onClose={vi.fn()} history={history} />);
    const input = getByLabelText('panels.terminal.search.placeholder');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(history.entries()).toEqual(['alpha', 'beta']);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(api.setTerm).toHaveBeenLastCalledWith('alpha');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(api.setTerm).toHaveBeenLastCalledWith('beta');
    unmount();

    const plain = makeApi({ term: 'x' });
    const { getByLabelText: get2 } = render(<TerminalSearchBar searchApi={plain} onClose={vi.fn()} />);
    fireEvent.keyDown(get2('panels.terminal.search.placeholder'), { key: 'ArrowUp' });
    expect(plain.setTerm).not.toHaveBeenCalled();
  });

  // VSCode HistoryInputBox.showPreviousValue / showNextValue:aria.status(取出的值),越过最新清空 → aria.status('Cleared Input')
  it('history:翻历史时读屏 polite 播报取出的词,越过最新清空时播报「已清除输入」;没取到(已在最旧)不播', () => {
    const history = new FindHistory();
    history.add('alpha');
    const api = makeApi({ term: '' });
    const { getByLabelText } = render(<TerminalSearchBar searchApi={api} onClose={vi.fn()} history={history} />);
    const input = getByLabelText('panels.terminal.search.placeholder');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(announcedTexts('polite')).toEqual(['alpha']);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(announcedTexts('polite')).toEqual(['alpha']);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(announcedTexts('polite')).toEqual(['alpha', 'find.history_cleared_input']);
  });

  // VSCode 每个 HistoryInputBox 自己的 HistoryNavigator:条目共享,翻历史位置按查找条独立
  it('history:两个查找条共享条目、导航位置独立 —— A 条翻到旧词时 B 条回车记入同一个词照常挪到最新', () => {
    const history = new FindHistory();
    for (const w of ['a1', 'b1', 'c1']) history.add(w);
    const apiA = makeApi({ term: '' });
    const apiB = makeApi({ term: 'b1' });
    const a = render(<TerminalSearchBar searchApi={apiA} onClose={vi.fn()} history={history} label="A" />);
    const b = render(<TerminalSearchBar searchApi={apiB} onClose={vi.fn()} history={history} label="B" />);
    fireEvent.keyDown(a.getByLabelText('A'), { key: 'ArrowUp' });
    fireEvent.keyDown(a.getByLabelText('A'), { key: 'ArrowUp' });
    expect(apiA.setTerm).toHaveBeenLastCalledWith('b1'); // A 停在 b1
    fireEvent.keyDown(b.getByLabelText('B'), { key: 'Enter' });
    expect(history.entries()).toEqual(['a1', 'c1', 'b1']);
  });

  it('history:查找条卸载(关闭)时当前词也记入', () => {
    const history = new FindHistory();
    const { unmount } = render(<TerminalSearchBar searchApi={makeApi({ term: 'gamma' })} onClose={vi.fn()} history={history} />);
    unmount();
    expect(history.entries()).toEqual(['gamma']);
  });

  it('focusRequest=0(恢复显示,非用户打开):挂载时不抢焦点', () => {
    const { getByLabelText } = render(<TerminalSearchBar searchApi={makeApi({ focusRequest: 0 })} onClose={vi.fn()} />);
    expect(document.activeElement).not.toBe(getByLabelText('panels.terminal.search.placeholder'));
  });
});
