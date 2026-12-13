// @vitest-environment jsdom
// BDD: workbench-editor-commands / 9 连按 ⌘W 每按一次关一个面板(见同目录 README)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { DockviewComponent, type DockviewApi, type IDockviewPanel } from 'dockview-react';
import { setDockApi } from '../../shell/dock/dock-api-ref';
import { trackGroupMru } from '../../shell/dock/group-mru';
import { wrapPanelClose, type PanelCloseGuard } from '../../shell/dock/wrap-panel-close';
import { useClosingStore } from '../../stores/closing.store';
import { EXIT_DURATION_MS } from '../../shell/motion/tokens';
import { closeActiveEditor } from '../../panels/Editor/editor-commands';
import { Modal } from '../../design/Modal';

const mocks = vi.hoisted(() => ({ closeWindow: vi.fn() }));
vi.mock('../../lib/co-api', () => ({ coApi: { window: { close: mocks.closeWindow } } }));

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const disposers: { dispose(): void }[] = [];

/** 4 个终端 t1..t4(依次加入,t4 活动;splitGroups → 各占一组,向右排开);每个面板挂同一关闭守卫。 */
function fourTerminals(guard?: PanelCloseGuard, splitGroups = false): { api: DockviewApi; panels: IDockviewPanel[] } {
  vi.stubGlobal('ResizeObserver', NoopResizeObserver);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const dock = new DockviewComponent(container, {
    createComponent: () => ({ element: document.createElement('div'), init: () => {} }),
  });
  const api = dock.api;
  setDockApi(api);
  disposers.push(trackGroupMru(api));
  const panels: IDockviewPanel[] = [];
  for (let i = 1; i <= 4; i += 1) {
    const panel = api.addPanel({
      id: `t${i}`,
      component: 'terminal',
      title: `zsh ${i}`,
      ...(splitGroups && i > 1 ? { position: { direction: 'right' as const } } : {}),
    });
    wrapPanelClose(panel, guard);
    panels.push(panel);
  }
  return { api, panels };
}

const ids = (api: DockviewApi) => api.panels.map((p) => p.id);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.closeWindow.mockResolvedValue({ ok: true, data: undefined });
});
afterEach(() => {
  cleanup();
  for (const d of disposers.splice(0)) d.dispose();
  setDockApi(null);
  useClosingStore.setState({ ids: new Set() });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('连按 ⌘W:每按一次关一个(VSCode 关闭即时生效,下一个立即成为活动编辑器)', () => {
  it('关闭动画期间再按 → 改关它关掉后会成为活动的面板;60ms 间隔 4 次关掉全部 4 个,不提前关窗口', () => {
    const { api } = fourTerminals();
    for (let i = 0; i < 4; i += 1) {
      act(() => closeActiveEditor());
      act(() => vi.advanceTimersByTime(60));
    }
    // 4 个都已进入关闭(动画中),顺序为 t4 → t3 → t2 → t1(组内最近使用的)
    expect([...useClosingStore.getState().ids]).toEqual(['t4', 't3', 't2', 't1']);
    act(() => vi.advanceTimersByTime(EXIT_DURATION_MS));
    expect(ids(api)).toEqual([]);
    expect(mocks.closeWindow).not.toHaveBeenCalled();
  });

  it('各占一组的终端:前一个关掉、组随之移除时不回落激活正在关闭的相邻组(激活会撤销它的关闭)→ 4 个全部关掉', () => {
    const { api } = fourTerminals(undefined, true);
    expect(api.groups).toHaveLength(4);
    for (let i = 0; i < 4; i += 1) {
      act(() => closeActiveEditor());
      act(() => vi.advanceTimersByTime(60));
    }
    act(() => vi.advanceTimersByTime(EXIT_DURATION_MS * 2));
    expect(ids(api)).toEqual([]);
  });

  it('全部都在关闭中时再按 → 不动(不提前关窗口)', () => {
    const { api } = fourTerminals();
    for (let i = 0; i < 5; i += 1) act(() => closeActiveEditor());
    expect(useClosingStore.getState().ids.size).toBe(4);
    expect(mocks.closeWindow).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(EXIT_DURATION_MS));
    expect(ids(api)).toEqual([]);
  });

  it('关闭守卫在等结果(问有无运行中的程序)时再按 → 等它放行后接着关下一个,不吞键', async () => {
    const pending: ((ok: boolean) => void)[] = [];
    const guard: PanelCloseGuard = () => new Promise<boolean>((resolve) => pending.push(resolve));
    const { api } = fourTerminals(guard);
    act(() => closeActiveEditor()); // t4 开始问
    act(() => closeActiveEditor()); // 等 t4
    expect(pending).toHaveLength(1);
    await act(async () => pending[0]!(true));
    // t4 放行进入关闭;第二次按键接着关 t3(t3 的守卫开始问)
    expect([...useClosingStore.getState().ids]).toEqual(['t4']);
    expect(pending).toHaveLength(2);
    await act(async () => pending[1]!(true));
    expect([...useClosingStore.getState().ids]).toEqual(['t4', 't3']);
    act(() => vi.advanceTimersByTime(EXIT_DURATION_MS));
    expect(ids(api)).toEqual(['t1', 't2']);
  });

  it('等待期间弹了确认框(运行中的程序)→ 这次按键并入那次确认:确认终止后不连环关掉下一个', async () => {
    let resolveGuard: ((ok: boolean) => void) | undefined;
    const guard: PanelCloseGuard = (panel) =>
      panel.id === 't4' ? new Promise<boolean>((resolve) => (resolveGuard = resolve)) : true;
    const { api } = fourTerminals(guard);
    act(() => closeActiveEditor());
    act(() => closeActiveEditor());
    // 确认框弹出(Modal 打开),用户选「终止」
    const dialog = render(
      <Modal visible>
        <button type="button">Terminate</button>
      </Modal>,
    );
    dialog.unmount();
    await act(async () => resolveGuard!(true));
    expect([...useClosingStore.getState().ids]).toEqual(['t4']);
    act(() => vi.advanceTimersByTime(EXIT_DURATION_MS));
    expect(ids(api)).toEqual(['t1', 't2', 't3']);
  });

  it('确认框里选「取消」→ 等待中的按键也作废,不关下一个', async () => {
    let resolveGuard: ((ok: boolean) => void) | undefined;
    const guard: PanelCloseGuard = (panel) =>
      panel.id === 't4' ? new Promise<boolean>((resolve) => (resolveGuard = resolve)) : true;
    const { api } = fourTerminals(guard);
    act(() => closeActiveEditor());
    act(() => closeActiveEditor());
    await act(async () => resolveGuard!(false));
    act(() => vi.advanceTimersByTime(EXIT_DURATION_MS));
    expect(ids(api)).toEqual(['t1', 't2', 't3', 't4']);
  });
});
