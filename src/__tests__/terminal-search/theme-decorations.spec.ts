// @vitest-environment jsdom
// S13 搜索装饰色取自主题 token(light / dark 各有值),主题切换后下一次搜索按新主题取色。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, act } from '@testing-library/react';
import { createElement } from 'react';

const hoisted = vi.hoisted(() => ({
  resultsHandler: undefined as
    | ((e: { resultIndex: number; resultCount: number }) => void)
    | undefined,
  addon: undefined as
    | {
        findNext: ReturnType<typeof vi.fn>;
        findPrevious: ReturnType<typeof vi.fn>;
        clearDecorations: ReturnType<typeof vi.fn>;
        clearActiveDecoration: ReturnType<typeof vi.fn>;
      }
    | undefined,
  clearSelection: vi.fn(),
  resolved: 'dark' as 'dark' | 'light',
}));

vi.mock('@continuo-terminal/react-terminal', async (importActual) => {
  const actual = await importActual<typeof import('@continuo-terminal/react-terminal')>();
  return { ...actual, registerOsc7Cwd: vi.fn(() => ({ dispose: vi.fn() })) };
});

vi.mock('@xterm/xterm', () => ({
  Terminal: vi.fn().mockImplementation(function TerminalMock(
    this: Record<string, unknown>,
    options: Record<string, unknown>,
  ) {
    Object.assign(this, {
      cols: 80,
      rows: 24,
      options,
      loadAddon: vi.fn(),
      open: vi.fn(),
      attachCustomKeyEventHandler: vi.fn(),
      onData: vi.fn(() => ({ dispose: vi.fn() })),
      onTitleChange: vi.fn(() => ({ dispose: vi.fn() })),
      registerLinkProvider: vi.fn(() => ({ dispose: vi.fn() })),
      parser: { registerOscHandler: vi.fn(() => ({ dispose: vi.fn() })) },
      clearSelection: hoisted.clearSelection,
      focus: vi.fn(),
      dispose: vi.fn(),
    });
  }),
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: vi.fn(function () { return { fit: vi.fn() }; }) }));
// 搜索 addon 桩:模拟真实 SearchEngine —— regex 模式直接 RegExp(term)(非法即抛 SyntaxError),
// 合法时同步 fire onDidChangeResults。
vi.mock('@xterm/addon-search', () => ({
  SearchAddon: vi.fn(function () {
    // findNext / findPrevious 各自独立计数(输入搜索词走 findPrevious 增量,见 S2c)。
    const find = (term: string, opts?: { regex?: boolean }) => {
      if (opts?.regex) RegExp(term, 'g');
      hoisted.resultsHandler?.({ resultIndex: 0, resultCount: 3 });
      return true;
    };
    const addon = {
      findNext: vi.fn(find),
      findPrevious: vi.fn(find),
      clearDecorations: vi.fn(),
      clearActiveDecoration: vi.fn(),
      onDidChangeResults: vi.fn((h: (e: { resultIndex: number; resultCount: number }) => void) => {
        hoisted.resultsHandler = h;
        return { dispose: vi.fn() };
      }),
      dispose: vi.fn(),
    };
    hoisted.addon = addon;
    return addon;
  }),
}));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: vi.fn(function () { return { dispose: vi.fn() }; }) }));
vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: vi.fn(function () { return { onContextLoss: vi.fn(), dispose: vi.fn() }; }),
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    terminal: {
      resize: vi.fn().mockResolvedValue({ ok: true }),
      updateCwd: vi.fn().mockResolvedValue({ ok: true }),
      onData: vi.fn(() => vi.fn()),
      readHistory: vi.fn().mockResolvedValue({ ok: true, data: { data: '' } }),
      write: vi.fn().mockResolvedValue({ ok: true }),
    },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_k: string, fb: T) => fb,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: hoisted.resolved }) }));

import { useTerminal } from '../../panels/Terminal/useTerminal';
import {
  FALLBACK_TERMINAL_SEARCH_DECORATIONS,
  getTerminalSearchDecorations,
  invalidateTerminalSearchDecorations,
} from '../../panels/Terminal/terminal-search-state';
import { readThemeTokens } from '../../theme/read-theme-tokens';

// 终端底色(--md-surface)、其它匹配(--md-warning)、当前匹配(--md-primary)。装饰色 = token 按编辑器查找的透明度
// (find-match-colors:其它匹配底 30% / 描边 60%,当前匹配底 28% / 描边不透明)混合到终端底色后的 #rrggbb。
// DARK:底 #000000、警告 #c8c8c8(200)→ 底 60 = #3c3c3c、描边 120 = #787878;主色 #640000 → 底 28 = #1c0000。
const DARK = {
  '--md-surface': '#000000',
  '--md-warning': '#c8c8c8',
  '--md-primary': '#640000',
};
// LIGHT 用生产构建会压出的 3 位 hex 与 rgb() 空格语法:底 #ccc(204)、警告 #000 → 底 204 × 0.7 = 143 = #8f8f8f、
// 描边 204 × 0.4 = 82 = #525252;主色 rgb(0 0 255) → 底 (147, 147, 218) = #9393da。
const LIGHT = {
  '--md-surface': '#ccc',
  '--md-warning': '#000',
  '--md-primary': 'rgb(0 0 255)',
};

function setTokens(tokens: Record<string, string>): void {
  for (const [name, value] of Object.entries(tokens)) {
    document.documentElement.style.setProperty(name, value);
  }
}

function clearTokens(): void {
  document.documentElement.removeAttribute('style');
}

let api: ReturnType<typeof useTerminal>['searchApi'] | undefined;

function Host({ termId }: { termId: string }) {
  const { containerRef, searchApi } = useTerminal(termId);
  api = searchApi;
  return createElement('div', { ref: containerRef });
}

beforeEach(() => {
  hoisted.resultsHandler = undefined;
  hoisted.addon = undefined;
  hoisted.resolved = 'dark';
  clearTokens();
  invalidateTerminalSearchDecorations();
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: () => 1,
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    value: () => {},
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 360 });
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe() {}
      disconnect() {}
    },
  });
});
afterEach(() => {
  cleanup();
  clearTokens();
  vi.clearAllMocks();
});

describe('readThemeTokens', () => {
  it('按 {键: CSS 变量} 读 <html> 上的计算值(去首尾空白)', () => {
    setTokens({ '--md-primary': ' #b4c5ff ', '--md-primary-container': '#2563eb' });
    expect(
      readThemeTokens({ accent: '--md-primary', fill: '--md-primary-container' }),
    ).toEqual({ accent: '#b4c5ff', fill: '#2563eb' });
  });

  it('任一 token 读不到 → null(调用方整体走兜底,不拼残缺配色)', () => {
    setTokens({ '--md-primary': '#b4c5ff' });
    expect(
      readThemeTokens({ accent: '--md-primary', fill: '--md-primary-container' }),
    ).toBeNull();
  });
});

describe('S13 终端搜索装饰色取自主题 token', () => {
  it('token 就绪 → 与编辑器查找同色(同 token、同透明度)混合到终端底色,规范化为 #rrggbb(接受 3 位 hex / rgb())', () => {
    setTokens(LIGHT);
    expect(getTerminalSearchDecorations()).toEqual({
      matchBackground: '#8f8f8f',
      matchBorder: '#525252',
      matchOverviewRuler: '#000000',
      activeMatchBackground: '#9393da',
      activeMatchBorder: '#0000ff',
      activeMatchColorOverviewRuler: '#0000ff',
    });
    invalidateTerminalSearchDecorations();
    setTokens(DARK);
    expect(getTerminalSearchDecorations()).toEqual({
      matchBackground: '#3c3c3c',
      matchBorder: '#787878',
      matchOverviewRuler: '#c8c8c8',
      activeMatchBackground: '#1c0000',
      activeMatchBorder: '#640000',
      activeMatchColorOverviewRuler: '#640000',
    });
  });

  it('兜底色 = 暗色色板按同一规则算出的值(终端底 / 警告 / 主色取 design-tokens.css .dark)', () => {
    setTokens({ '--md-surface': '#11131b', '--md-warning': '#efc15e', '--md-primary': '#b4c5ff' });
    expect(getTerminalSearchDecorations()).toEqual(FALLBACK_TERMINAL_SEARCH_DECORATIONS);
  });

  it('token 读不到或解析不出颜色 → 兜底色,且不缓存兜底', () => {
    expect(getTerminalSearchDecorations()).toBe(FALLBACK_TERMINAL_SEARCH_DECORATIONS);
    setTokens({ ...DARK, '--md-primary': 'not-a-color' });
    expect(getTerminalSearchDecorations()).toBe(FALLBACK_TERMINAL_SEARCH_DECORATIONS);
    setTokens(DARK);
    expect(getTerminalSearchDecorations().matchBackground).toBe('#3c3c3c');
  });

  it('取色结果缓存,作废后重新读 token', () => {
    setTokens(DARK);
    expect(getTerminalSearchDecorations().matchBackground).toBe('#3c3c3c');
    setTokens(LIGHT);
    expect(getTerminalSearchDecorations().matchBackground).toBe('#3c3c3c');
    invalidateTerminalSearchDecorations();
    expect(getTerminalSearchDecorations().matchBackground).toBe('#8f8f8f');
  });

  it('主题切换 → 清掉旧高亮,下一次搜索按新主题 token 取色;首次挂载不清', () => {
    setTokens(DARK);
    const { rerender } = render(createElement(Host, { termId: 'term-a' }));
    act(() => api!.open());
    const addon = hoisted.addon!;
    act(() => api!.setOptions({ regex: false, caseSensitive: false, wholeWord: false }));
    act(() => api!.setTerm('x'));
    act(() => api!.next());
    expect(addon.findNext).toHaveBeenLastCalledWith(
      'x',
      expect.objectContaining({
        decorations: expect.objectContaining({ matchBackground: '#3c3c3c' }),
      }),
    );
    expect(addon.clearDecorations).not.toHaveBeenCalled();

    // ThemeProvider 切 <html class> / token 与 resolved 变化同一轮生效
    setTokens(LIGHT);
    hoisted.resolved = 'light';
    rerender(createElement(Host, { termId: 'term-a' }));
    expect(addon.clearDecorations).toHaveBeenCalledTimes(1);

    act(() => api!.next());
    expect(addon.findNext).toHaveBeenLastCalledWith(
      'x',
      expect.objectContaining({
        decorations: expect.objectContaining({
          matchBackground: '#8f8f8f',
          activeMatchBorder: '#0000ff',
        }),
      }),
    );
  });
});

describe('S13 主题切换时无终端挂载 / 搜索条开着', () => {
  afterEach(() => document.documentElement.classList.remove('dark'));

  it('缓存按 <html>.dark 做键:未调 invalidate、主题已切 → 下一次取色按新主题', () => {
    document.documentElement.classList.add('dark');
    setTokens(DARK);
    expect(getTerminalSearchDecorations().matchBackground).toBe('#3c3c3c');
    // 关掉所有终端后切主题:无人调 invalidateTerminalSearchDecorations
    document.documentElement.classList.remove('dark');
    setTokens(LIGHT);
    expect(getTerminalSearchDecorations().matchBackground).toBe('#8f8f8f');
  });

  it('搜索条开着且有词 → 主题切换后下一帧按当前词重搜(新色重画,计数同步)', async () => {
    let rafCb: (() => void) | null = null;
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      value: (cb: () => void) => {
        rafCb = cb;
        return 1;
      },
    });
    vi.useFakeTimers();
    setTokens(DARK);
    const { rerender } = render(createElement(Host, { termId: 'term-b' }));
    act(() => api!.open());
    const addon = hoisted.addon!;
    act(() => api!.setTerm('x'));
    act(() => vi.runOnlyPendingTimers());
    const before = addon.findPrevious.mock.calls.length;

    setTokens(LIGHT);
    hoisted.resolved = 'light';
    rerender(createElement(Host, { termId: 'term-b' }));
    expect(addon.clearDecorations).toHaveBeenCalled();
    act(() => rafCb?.());
    act(() => vi.runOnlyPendingTimers());
    vi.useRealTimers();
    expect(addon.findPrevious.mock.calls.length).toBeGreaterThan(before);
    expect(addon.findPrevious).toHaveBeenLastCalledWith(
      'x',
      expect.objectContaining({
        decorations: expect.objectContaining({ matchBackground: '#8f8f8f' }),
      }),
    );
  });
});

describe('S13 高对比度:照 VSCode 不铺底,边框 = contrastActiveBorder', () => {
  afterEach(() => document.documentElement.classList.remove('dark', 'hc-black', 'hc-light'));

  // VSCode terminal.findMatchBackground / findMatchHighlightBackground hcDark = null,findMatchBorder / findMatchHighlightBorder
  // = #f38518(contrastActiveBorder)。生产构建把 HC 底色 #000000 / #ffffff 压成 3 位,解析须照常成功(此前整组退回暗色兜底)。
  it.each([
    ['hc-black', ['dark', 'hc-black'], '#000', '#f38518'],
    ['hc-light', ['hc-light'], '#fff', '#006bbd'],
  ])('%s:无匹配底色,当前 / 其它匹配边框与概览标尺都是 contrastActiveBorder', (_name, classes, surface, border) => {
    document.documentElement.classList.add(...classes);
    setTokens({ ...DARK, '--md-surface': surface, '--md-contrast-active-border': border });
    const deco = getTerminalSearchDecorations();
    expect(deco).not.toBe(FALLBACK_TERMINAL_SEARCH_DECORATIONS);
    expect(deco).not.toHaveProperty('matchBackground');
    expect(deco).not.toHaveProperty('activeMatchBackground');
    expect(deco).toEqual({
      matchBorder: border,
      matchOverviewRuler: border,
      activeMatchBorder: border,
      activeMatchColorOverviewRuler: border,
    });
  });
});
