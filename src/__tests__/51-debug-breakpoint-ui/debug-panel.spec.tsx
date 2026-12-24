// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const clipboard = vi.hoisted(() => ({ writeText: (async () => undefined) as (text: string) => Promise<void> }));
vi.mock('../../plugins/sandbox-sweep', () => ({
  getCachedFetch: () => globalThis.fetch,
  getCachedClipboard: () => ({
    readText: () => Promise.resolve(''),
    writeText: (text: string) => clipboard.writeText(text),
  }),
  sandboxSweep: () => {},
}));

vi.mock('../../lib/co-api', () => ({
  coApi: {
    debug: {
      onEvent: vi.fn(() => () => undefined),
      subscribe: vi.fn(async () => ({ ok: true, data: { sessions: [] } })),
      getStack: vi.fn(),
      getVariables: vi.fn(async () => ({
        ok: true,
        data: {
          variables: [{ name: 'sum', value: '21', variables_reference: 0 }],
          truncated: false,
        },
      })),
    },
  },
}));

import { DebugPanel, resetDebugPanelViewForTest } from '../../panels/Debug/DebugPanel';
import {
  resetDebugStoreForTest,
  useDebugStore,
} from '../../stores/debug.store';
import { setLocale, t } from '../../i18n';
import { coApi } from '../../lib/co-api';
import { focusPanelContent } from '../../shell/dock/panel-focus';

beforeEach(() => {
  setLocale('en');
});

afterEach(() => {
  cleanup();
  resetDebugStoreForTest();
  resetDebugPanelViewForTest();
  setLocale('en');
});

describe('topic51 Op5 · DebugPanel', () => {
  it('renders an empty state through design surfaces', () => {
    const { container } = render(<DebugPanel />);

    expect(screen.getByText('No debug session')).toBeTruthy();
    // 与 Output 等面板同一空态(design EmptyState):居中、无边框卡片。
    expect(container.querySelector('.wm-empty-state')?.textContent).toContain('No debug session');
    expect(container.querySelector('.wm-card')).toBeNull();
  });

  // 打开 / 显示面板、F6 回到 dock 的落点(focusPanelContent):空态容器(VSCode ViewWelcomeController.focus 聚焦欢迎区容器),
  // 不落「复制 MCP 配置」按钮(再按 Enter 会覆盖剪贴板);容器只经脚本聚焦,Tab 再进按钮。
  it('empty state: focusPanelContent lands on the named empty-state container, not on Copy MCP config', () => {
    const { container } = render(<DebugPanel />);
    const panel = { id: 'debug-1', view: { content: { element: container } } };
    expect(focusPanelContent({ id: 'debug-1', group: { panels: [panel] } } as never)).toBe(true);
    const focused = document.activeElement as HTMLElement;
    expect(focused.tagName).not.toBe('BUTTON');
    expect(focused.getAttribute('tabindex')).toBe('-1');
    expect(focused.getAttribute('role')).toBe('region');
    expect(screen.getByRole('region', { name: 'No debug session' })).toBe(focused);
  });

  // 空态给出下一步:调试会话由 Agent 经 MCP 调试工具启动(Continuo 没有自己的启动配置)→ 说明 + 「复制 MCP 配置」
  //(与状态栏同一动作与成功 / 失败反馈)。
  it('empty state explains that agents start sessions via MCP and offers Copy MCP config', async () => {
    const getStdioConfig = vi.fn(async () => ({ ok: true, data: { claudeAddCommand: 'claude mcp add continuo' } }));
    const writeText = vi.fn(async () => undefined);
    (coApi as unknown as { mcp: unknown }).mcp = { getStdioConfig };
    clipboard.writeText = writeText;
    render(<DebugPanel />);

    expect(screen.getByText(t('panels.debug.empty_hint'))).toBeTruthy();
    const btn = screen.getByRole('button', { name: t('statusbar.mcp.copy') });
    fireEvent.click(btn);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('claude mcp add continuo'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(t('statusbar.mcp.copied')));
    expect(btn.textContent).toBe(t('statusbar.mcp.copied'));
  });

  it('Copy MCP config failure reports the same failure text as the status bar', async () => {
    (coApi as unknown as { mcp: unknown }).mcp = { getStdioConfig: vi.fn(async () => ({ ok: false, code: 'X' })) };
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('button', { name: t('statusbar.mcp.copy') }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(t('statusbar.mcp.copy_failed')));
  });

  it.each(['zh', 'ko'] as const)('empty state hint is localized (%s)', (locale) => {
    setLocale(locale);
    render(<DebugPanel />);
    expect(screen.getByText(t('panels.debug.empty_hint'))).toBeTruthy();
    expect(t('panels.debug.empty_hint')).not.toMatch(/Debug sessions are started/);
  });

  it('renders stack, variables, and breakpoint sections with design components', async () => {
    useDebugStore.setState({
      activeSessionId: 's1',
      sessions: new Map([
        [
          's1',
          {
            id: 's1',
            label: 'prog.js',
            breakpoints: [{ file: '/repo/a.ts', line: 14, verified: true }],
            frames: [
              {
                id: 7,
                name: 'main',
                source_path: '/repo/a.ts',
                line: 14,
                column: 1,
              },
            ],
            scopes: [{ name: 'Local', variables_reference: 44, expensive: false }],
            variableRefs: new Map(),
            stopped: {
              reason: 'breakpoint',
              stopSeq: 1,
              file: '/repo/a.ts',
              line: 14,
            },
            lastStoppedOrder: 1,
          },
        ],
      ]),
    });

    const { container } = render(<DebugPanel />);

    expect(screen.getByText('Call Stack')).toBeTruthy();
    expect(screen.getByText('Variables')).toBeTruthy();
    expect(screen.getByText('Breakpoints')).toBeTruthy();
    expect(screen.getByText('main')).toBeTruthy();
    // 会话标题用会话名(程序名),不显示内部 id。
    expect(screen.getByText('prog.js')).toBeTruthy();
    expect(screen.queryByText('s1')).toBeNull();
    // 位置(停点行与栈帧)以「文件名:行号」为主,父目录弱化并从前截断(完整路径在 title)。
    expect(screen.getAllByText('a.ts:14')).toHaveLength(2);
    const parents = Array.from(container.querySelectorAll<HTMLElement>('.wm-truncate-start'));
    expect(parents.map((el) => el.textContent)).toEqual(['/repo', '/repo']);
    expect(parents.every((el) => el.title === '/repo/a.ts:14')).toBe(true);
    expect(container.querySelector('.wm-tabs')).toBeTruthy();
    expect(container.querySelector('.wm-card')).toBeTruthy();
    expect(container.querySelector('.wm-badge')).toBeTruthy();
    expect(container.querySelector('.wm-scroll-area')).toBeTruthy();

    // 第一个作用域进入变量页即自动加载(不必点「Load Local」),加载后按钮收起。
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await waitFor(() => expect(screen.getByText('sum')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Load Local' })).toBeNull();
    expect(screen.getByText('21')).toBeTruthy();
    // 不满页(无 next_start)→ 不显示「加载更多」。
    expect(screen.queryByRole('treeitem', { name: 'Load more' })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Breakpoints' }));
    expect(screen.getByText('verified')).toBeTruthy();
  });

  // VSCode 调用栈给打不开的帧(无源码 / 内部伪路径)加 .disabled 弱化;这里改非交互元素 + 斜体 + 弱化文字色,不叠透明度
  //(禁用按钮 opacity 0.5 把路径压到 2.34:1)。
  it('打不开的帧不是按钮:非交互元素、斜体、名称 fg-muted、不带 opacity;可打开的帧仍是按钮', () => {
    useDebugStore.setState({
      activeSessionId: 's1',
      sessions: new Map([
        [
          's1',
          {
            id: 's1',
            label: 'prog.js',
            breakpoints: [],
            frames: [
              { id: 1, name: 'main', source_path: '/repo/a.ts', line: 3, column: 1 },
              { id: 2, name: 'Module._compile', source_path: 'node:internal/modules/cjs/loader', line: 1872, column: 1 },
            ],
            scopes: [],
            variableRefs: new Map(),
            stopped: { reason: 'breakpoint', stopSeq: 1, file: '/repo/a.ts', line: 3 },
            lastStoppedOrder: 1,
          },
        ],
      ]),
    });
    render(<DebugPanel />);
    const openable = screen.getByText('main').closest('button');
    expect(openable).not.toBeNull();
    expect(openable!.disabled).toBe(false);
    const name = screen.getByText('Module._compile');
    expect(name.closest('button')).toBeNull();
    const row = name.closest<HTMLElement>('[data-deemphasized]');
    expect(row).not.toBeNull();
    expect(row!.className.split(/\s+/)).toContain('italic');
    expect(row!.className).not.toMatch(/opacity/);
    expect(name.className.split(/\s+/)).toContain('text-fg-muted');
    expect(row!.title).toBe('node:internal/modules/cjs/loader:1872');
  });

  // 第 349 轮 B 组:js-debug 异步分隔帧(presentationHint 'label',无源码、行 0)此前显示成标题「await」+「未知:0」+ #id 徽章的
  // 普通帧卡片。VSCode callStackView `.stack-frame.label`:居中斜体,隐藏文件名与行号,不打开源码。
  it('标签帧(presentation_hint label)画成不可聚焦的分隔行:无位置、无 #id 徽章、不是按钮;subtle / normal 帧照常', () => {
    useDebugStore.setState({
      activeSessionId: 's1',
      sessions: new Map([
        [
          's1',
          {
            id: 's1',
            label: 'prog.js',
            breakpoints: [],
            frames: [
              { id: 1, name: 'inner', source_path: '/repo/app.js', line: 4, presentation_hint: 'normal' },
              { id: 2, name: 'await', line: 0, presentation_hint: 'label' },
              { id: 3, name: 'outer', source_path: '/repo/app.js', line: 8, presentation_hint: 'subtle' },
              { id: 4, name: 'Timeout', line: 0, presentation_hint: 'label' },
            ],
            scopes: [],
            variableRefs: new Map(),
            stopped: { reason: 'breakpoint', stopSeq: 1, file: '/repo/app.js', line: 4 },
            lastStoppedOrder: 1,
          },
        ],
      ]),
    });
    const { container } = render(<DebugPanel />);
    const separators = screen.getAllByRole('separator');
    expect(separators.map((el) => el.getAttribute('aria-label'))).toEqual(['await', 'Timeout']);
    for (const el of separators) {
      expect(el.textContent).toBe(el.getAttribute('aria-label'));
      expect(el.closest('button')).toBeNull();
      expect(el.querySelector('button, [tabindex]')).toBeNull();
      expect(el.hasAttribute('tabindex')).toBe(false);
      expect(el.closest('.wm-card')).toBeNull();
      expect(el.className.split(/\s+/)).toEqual(expect.arrayContaining(['italic', 'text-center', 'text-fg-muted']));
    }
    // 不再出现「未知:0」与标签帧的 #id 徽章;普通 / subtle 帧仍是可打开的按钮并带徽章。
    expect(screen.queryByText(`${t('panels.debug.unknown')}:0`)).toBeNull();
    const badges = Array.from(container.querySelectorAll('.wm-badge')).map((el) => el.textContent);
    expect(badges).not.toContain('#2');
    expect(badges).not.toContain('#4');
    expect(badges).toEqual(expect.arrayContaining(['#1', '#3']));
    expect(screen.getByText('inner').closest('button')).not.toBeNull();
    expect(screen.getByText('outer').closest('button')).not.toBeNull();
  });

  // 边界审计第 102 轮:标签帧的 id 可能相同(缺 id 的帧 main 回落为 0)→ 此前 React 报重复 key
  it('两个 id 相同的标签帧:都画出来,不报重复 key', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      useDebugStore.setState({
        activeSessionId: 's1',
        sessions: new Map([
          [
            's1',
            {
              id: 's1',
              label: 'prog.js',
              breakpoints: [],
              frames: [
                { id: 1, name: 'inner', source_path: '/repo/app.js', line: 4, presentation_hint: 'normal' },
                { id: 0, name: 'await', line: 0, presentation_hint: 'label' },
                { id: 3, name: 'outer', source_path: '/repo/app.js', line: 8, presentation_hint: 'normal' },
                { id: 0, name: 'await', line: 0, presentation_hint: 'label' },
              ],
              scopes: [],
              variableRefs: new Map(),
              stopped: { reason: 'breakpoint', stopSeq: 1, file: '/repo/app.js', line: 4 },
              lastStoppedOrder: 1,
            },
          ],
        ]),
      });
      render(<DebugPanel />);
      expect(screen.getAllByRole('separator')).toHaveLength(2);
      expect(error.mock.calls.filter((c) => String(c[0]).includes('same key'))).toEqual([]);
    } finally {
      error.mockRestore();
    }
  });

  // activeSessionId 只指向已停下的会话;会话 continue 后面板仍显示该(运行中)会话与其断点,而非「无调试会话」。
  it('会话运行中(未停)→ 显示该会话、徽章「running」、断点页可进,不显示「No debug session」', () => {
    useDebugStore.setState({
      activeSessionId: null,
      sessions: new Map([
        [
          's2',
          {
            id: 's2',
            breakpoints: [{ file: '/repo/b.ts', line: 3, verified: true }],
            frames: [],
            scopes: [],
            variableRefs: new Map(),
            lastStoppedOrder: 0,
          },
        ],
      ]),
    });
    render(<DebugPanel />);
    expect(screen.queryByText('No debug session')).toBeNull();
    expect(screen.getByText('s2')).toBeTruthy();
    expect(screen.getByText('running')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Breakpoints' }));
    expect(screen.getByText('verified')).toBeTruthy();
  });

  // VSCode getBreakpointMessageAndIcon:未验证 → adapter 的提示,没有则「Unverified Breakpoint」(本地化)。
  // js-debug 父连接回的是未本地化的键 `breakpoint.provisionalBreakpoint`:不原样显示。
  it('未验证断点:显示 adapter 的提示;提示是消息键或没有提示 → 显示本地化的「未验证的断点」', () => {
    useDebugStore.setState({
      sessions: new Map([
        [
          's3',
          {
            id: 's3',
            breakpoints: [
              { file: '/repo/b.ts', line: 3, verified: false, message: 'breakpoint.provisionalBreakpoint' },
              { file: '/repo/b.ts', line: 5, verified: false },
              { file: '/repo/b.ts', line: 7, verified: false, message: 'Unbound breakpoint' },
              { file: '/repo/b.ts', line: 9, verified: true },
            ],
            frames: [],
            scopes: [],
            variableRefs: new Map(),
            lastStoppedOrder: 0,
          },
        ],
      ]),
    });
    setLocale('zh');
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: t('panels.debug.tab.breakpoints') }));
    expect(screen.queryByText('breakpoint.provisionalBreakpoint')).toBeNull();
    expect(screen.getAllByText('未验证的断点')).toHaveLength(2);
    expect(screen.getByText('Unbound breakpoint')).toBeTruthy();
  });

  // 第 180 轮 B 组:VSCode debugModel sortAndDeDup —— 断点列表按文件名、行、列排序(此前按 main 推送 / 设置的先后)。
  it('断点页按文件名、行排序(同名文件再按完整路径,同一文件的断点连在一起)', () => {
    useDebugStore.setState({
      sessions: new Map([
        [
          's4',
          {
            id: 's4',
            breakpoints: [
              { file: '/repo/z/b.ts', line: 9, verified: true },
              { file: '/repo/a.ts', line: 12, verified: true },
              { file: '/repo/y/b.ts', line: 1, verified: true },
              { file: '/repo/z/b.ts', line: 2, verified: true },
              { file: '/repo/a.ts', line: 3, verified: true },
            ],
            frames: [],
            scopes: [],
            variableRefs: new Map(),
            lastStoppedOrder: 0,
          },
        ],
      ]),
    });
    const { container } = render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: t('panels.debug.tab.breakpoints') }));
    const rows = [...container.querySelectorAll('button[title]')].map((el) => el.getAttribute('title'));
    expect(rows.filter((title) => title?.startsWith('/repo/'))).toEqual([
      '/repo/a.ts:3',
      '/repo/a.ts:12',
      '/repo/y/b.ts:1',
      '/repo/z/b.ts:2',
      '/repo/z/b.ts:9',
    ]);
  });

  // 满页(next_start)→ 显示「加载更多」,点击把下一页追加到同一作用域下;末页后按钮消失。
  it('变量满页 → 显示 Load more,点击追加第二页', async () => {
    const getVariables = vi.mocked(coApi.debug.getVariables);
    getVariables
      .mockResolvedValueOnce({
        ok: true,
        data: { variables: [{ name: 'first', value: '1', variables_reference: 0 }], truncated: true, next_start: 1 },
      })
      .mockResolvedValueOnce({
        ok: true,
        data: { variables: [{ name: 'second', value: '2', variables_reference: 0 }], truncated: false },
      });
    useDebugStore.setState({
      activeSessionId: 's1',
      sessions: new Map([
        [
          's1',
          {
            id: 's1',
            breakpoints: [],
            frames: [],
            scopes: [{ name: 'Local', variables_reference: 44, expensive: false }],
            variableRefs: new Map(),
            stopped: { reason: 'breakpoint', stopSeq: 1 },
            lastStoppedOrder: 1,
          },
        ],
      ]),
    });
    render(<DebugPanel />);
    fireEvent.click(screen.getByRole('tab', { name: 'Variables' }));
    await waitFor(() => expect(screen.getByText('first')).toBeTruthy());

    fireEvent.click(screen.getByRole('treeitem', { name: 'Load more' }));
    await waitFor(() => expect(screen.getByText('second')).toBeTruthy());
    expect(screen.getByText('first')).toBeTruthy();
    expect(getVariables).toHaveBeenLastCalledWith({ sessionId: 's1', variablesReference: 44, start: 1 });
    expect(screen.queryByRole('treeitem', { name: 'Load more' })).toBeNull();
  });
});
