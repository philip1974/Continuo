// @vitest-environment jsdom
// BDD: 22-pane-zoom-toggle / SharedTab maximize indicator icon
//
// iTerm2 风:tab title 旁加 "exit zoom" 图标,仅在该 tab 所属 group 处于 maximized
// 状态时显示。点击 → containerApi.exitMaximizedGroup()。
//
// 验证:
//   - 初始 group.api.isMaximized()=false → 不渲染图标
//   - onDidMaximizedGroupChange 把 evt.group === api.group + isMaximized=true 推过来 → 渲染图标
//   - 其它 group 的 maximize 事件 → 本 tab 不渲染
//   - 面板挪到别的组(弹出到子窗 / 拖到别组,tab 组件复用不重挂载)→ 按当前所在组重新求值
//   - 点击图标 → containerApi.exitMaximizedGroup() 被调
//   - aria-label 走 i18n catalog (shell.tab.exit_zoom)

/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { SharedTab } from '@/shell/motion/SharedTab';
import { en } from '../../../electron/shared/i18n-locales/en';

type SharedTabProps = Parameters<typeof SharedTab>[0];

// Minimal fake disposable
const makeDisposable = () => ({ dispose: vi.fn() });

// Minimal fake event emitter for onDid* callbacks
function makeEmitter<T>() {
  const listeners: Array<(e: T) => void> = [];
  return {
    on: (cb: (e: T) => void) => {
      listeners.push(cb);
      return makeDisposable();
    },
    fire: (e: T) => listeners.forEach((l) => l(e)),
  };
}

interface FakeGroup {
  id: string;
  api: { isMaximized: () => boolean };
}

interface TestEnv {
  panelApi: SharedTabProps['api'];
  containerApi: SharedTabProps['containerApi'];
  /** 模拟 dockview:先改最大化状态,再对该组派发 onDidMaximizedGroupChange。 */
  setMaximized: (group: FakeGroup, isMaximized: boolean) => void;
  /** 模拟 dockview 把面板挪到别的组(复用 tab 组件、不重挂载,只派发 onDidGroupChange)。 */
  moveToGroup: (group: FakeGroup) => void;
  makeGroup: (id: string) => FakeGroup;
  exitMaxSpy: ReturnType<typeof vi.fn>;
}

function buildEnv(initialMaxed = false): TestEnv {
  // 与 dockview 一致:同一时刻最多一个最大化组;group.api.isMaximized() 读的是实时状态。
  let maximizedGroup: FakeGroup | null = null;
  const makeGroup = (id: string): FakeGroup => {
    const g: FakeGroup = { id, api: { isMaximized: () => maximizedGroup === g } };
    return g;
  };
  let group = makeGroup('g1');
  if (initialMaxed) maximizedGroup = group;
  const activeEmitter = makeEmitter<{ isActive: boolean }>();
  const titleEmitter = makeEmitter<{ title: string | undefined }>();
  const groupChangeEmitter = makeEmitter<void>();
  const maxChangeEmitter = makeEmitter<{ group: FakeGroup; isMaximized: boolean }>();
  const exitMaxSpy = vi.fn();
  const panelApi = {
    id: 'panel-1',
    isActive: true,
    isVisible: true,
    title: 'Terminal 1',
    get group() {
      return group;
    },
    onDidActiveChange: (cb: (e: { isActive: boolean }) => void) =>
      activeEmitter.on(cb),
    onDidTitleChange: (cb: (e: { title: string | undefined }) => void) =>
      titleEmitter.on(cb),
    onDidVisibilityChange: () => ({ dispose: () => {} }),
    onDidGroupChange: (cb: () => void) => groupChangeEmitter.on(cb),
    close: vi.fn(),
  } as unknown as SharedTabProps['api'];
  const containerApi = {
    onDidMaximizedGroupChange: (cb: (e: { group: FakeGroup; isMaximized: boolean }) => void) =>
      maxChangeEmitter.on(cb),
    exitMaximizedGroup: exitMaxSpy,
  } as unknown as SharedTabProps['containerApi'];
  return {
    panelApi,
    containerApi,
    exitMaxSpy,
    makeGroup,
    setMaximized: (g, isMaximized) => {
      maximizedGroup = isMaximized ? g : maximizedGroup === g ? null : maximizedGroup;
      maxChangeEmitter.fire({ group: g, isMaximized });
    },
    moveToGroup: (g) => {
      group = g;
      groupChangeEmitter.fire(undefined);
    },
  };
}

function renderTab(env: TestEnv) {
  return render(
    <SharedTab
      api={env.panelApi}
      containerApi={env.containerApi}
      tabLocation="header"
      params={{}}
    />,
  );
}

describe('SharedTab maximize indicator', () => {
  beforeEach(() => {
    cleanup();
  });

  it('group.isMaximized()=false → indicator not rendered', () => {
    const env = buildEnv(false);
    renderTab(env);
    expect(screen.queryByTestId('tab-maximize-indicator')).toBeNull();
  });

  it('group.isMaximized()=true initial → indicator rendered with aria-label (i18n)', async () => {
    const env = buildEnv(true);
    renderTab(env);
    const btn = screen.getByTestId('tab-maximize-indicator');
    expect(btn).toBeTruthy();
    // aria-label 应非空,且匹配 en/zh/ko 三套之一 (运行时 locale 决定)
    const { zh } = await import('../../../electron/shared/i18n-locales/zh');
    const { ko } = await import('../../../electron/shared/i18n-locales/ko');
    const label = btn.getAttribute('aria-label');
    expect(label).toBeTruthy();
    expect([en['shell.tab.exit_zoom'], zh['shell.tab.exit_zoom'], ko['shell.tab.exit_zoom']]).toContain(label);
  });

  it('onDidMaximizedGroupChange same group isMaximized=true → indicator appears', () => {
    const env = buildEnv(false);
    renderTab(env);
    expect(screen.queryByTestId('tab-maximize-indicator')).toBeNull();
    act(() => {
      env.setMaximized(env.panelApi.group as unknown as FakeGroup, true);
    });
    expect(screen.getByTestId('tab-maximize-indicator')).toBeTruthy();
  });

  it('onDidMaximizedGroupChange OTHER group → 本 tab indicator 不出现', () => {
    const env = buildEnv(false);
    renderTab(env);
    act(() => {
      env.setMaximized(env.makeGroup('other-group'), true);
    });
    expect(screen.queryByTestId('tab-maximize-indicator')).toBeNull();
  });

  // 第 126 轮:从最大化的组把面板弹出到子窗(或拖到别的组)时,dockview 复用本 tab 组件(不重挂载),面板先挪到新组,
  // 再对旧组派发「退出最大化」。此前只比对 evt.group === api.group(此时已是新组)→ 事件被丢弃,子窗 tab 一直显示
  // 退出缩放按钮、Esc 还会去退主窗的最大化。最大化状态只属于实际最大化的组(VSCode 同)。
  it('面板挪出最大化的组(弹出 / 拖到别组)→ 旧组随后退出最大化 → 指示消失', () => {
    const env = buildEnv(true);
    const oldGroup = env.panelApi.group as unknown as FakeGroup;
    renderTab(env);
    expect(screen.getByTestId('tab-maximize-indicator')).toBeTruthy();
    act(() => {
      env.moveToGroup(env.makeGroup('popout-group'));
      env.setMaximized(oldGroup, false);
    });
    expect(screen.queryByTestId('tab-maximize-indicator')).toBeNull();
  });

  it('面板挪到别的组时按新组重新求值(旧组仍最大化也不显示;挪进最大化的组则显示)', () => {
    const env = buildEnv(true);
    const oldGroup = env.panelApi.group as unknown as FakeGroup;
    renderTab(env);
    act(() => env.moveToGroup(env.makeGroup('g2')));
    expect(screen.queryByTestId('tab-maximize-indicator')).toBeNull();
    act(() => env.moveToGroup(oldGroup));
    expect(screen.getByTestId('tab-maximize-indicator')).toBeTruthy();
  });

  it('挪出最大化的组后 Escape 不再去退别的组的最大化', () => {
    const env = buildEnv(true);
    const { container } = renderTab(env);
    act(() => env.moveToGroup(env.makeGroup('popout-group')));
    fireEvent.keyDown(container.querySelector('[role=tab]') as HTMLElement, { key: 'Escape' });
    expect(env.exitMaxSpy).not.toHaveBeenCalled();
  });

  it('点击 indicator → containerApi.exitMaximizedGroup() 被调', () => {
    const env = buildEnv(true);
    renderTab(env);
    const btn = screen.getByTestId('tab-maximize-indicator');
    fireEvent.click(btn);
    expect(env.exitMaxSpy).toHaveBeenCalledTimes(1);
  });

  it('i18n catalog en/zh/ko 三套 shell.tab.exit_zoom 都有非空值', async () => {
    const { zh } = await import('../../../electron/shared/i18n-locales/zh');
    const { ko } = await import('../../../electron/shared/i18n-locales/ko');
    expect(en['shell.tab.exit_zoom']).toBe('Exit zoom');
    expect(zh['shell.tab.exit_zoom']).toBe('退出缩放');
    expect(ko['shell.tab.exit_zoom']).toBe('확대 종료');
  });
});
