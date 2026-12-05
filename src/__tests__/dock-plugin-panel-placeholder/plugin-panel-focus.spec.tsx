// @vitest-environment jsdom
// BDD: dock-plugin-panel-placeholder —— 插件面板 / 占位的面板焦点根(见同目录 README「面板焦点」;keyboard-focus-parity 第 6 条)。
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DockviewReact, type DockviewApi } from 'dockview-react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { state, mgr } = vi.hoisted(() => {
  const state = { list: [] as unknown[], onEnable: (): void => {}, enableResult: null as Promise<void> | null };
  return {
    state,
    mgr: {
      listAll: () => state.list,
      enable: vi.fn(() => {
        state.onEnable();
        return state.enableResult ?? Promise.resolve();
      }),
    },
  };
});
vi.mock('../../plugins/PluginManager', async () => {
  const { asSubscribableManager } = await import('../plugins-tab-content/fake-user-plugin-manager');
  return { getUserPluginManager: () => asSubscribableManager(mgr), setUserPluginManager: vi.fn() };
});
vi.mock('@/lib/co-api', () => ({ coApi: {} }));
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
);

import { setLocale } from '@/i18n/translate';
import { createScopedApp } from '../../plugins/scoped-app';
import { createTestCoApp } from '../../plugins/test-utils';
import type { PanelSpec } from '../../plugins/registries/PanelRegistry';
import { createPanelComponents } from '../../shell/dock/panel-components';
import { focusPanelContent } from '../../shell/dock/panel-focus';
import { notifyUserPluginListChanged } from '../plugins-tab-content/fake-user-plugin-manager';

afterEach(cleanup);

const entry = (status: string) => ({ id: 'acme.p', manifest: { id: 'acme.p', name: 'Acme P', version: '1.0.0' }, status });

function setup(factory: PanelSpec['factory']) {
  setLocale('en');
  state.list = [entry('enabled')];
  notifyUserPluginListChanged();
  const app = createTestCoApp('1.0.0');
  const scoped = createScopedApp(app, 'acme.p', null, 'tok');
  const register = () => scoped.panels.register({ type: 'acme.p.view', title: 'P', factory });
  let reg = register();
  let api: DockviewApi | null = null;
  function Host(): React.ReactElement {
    const components = React.useMemo(() => createPanelComponents(app.panels, app.panels.getAll()), []);
    return (
      <div style={{ width: 400, height: 300 }}>
        <DockviewReact components={components} onReady={(e) => (api = e.api)} />
      </div>
    );
  }
  render(<Host />);
  act(() => {
    api!.addPanel({ id: 'p-1', component: 'acme.p.view', title: 'Acme Panel' });
  });
  const panel = () => api!.getPanel('p-1')!;
  const content = () => panel().view.content.element;
  return {
    panel,
    content,
    unregister: () => act(() => reg.dispose()),
    reregister: () => {
      reg = register();
    },
  };
}

function setList(list: unknown[]): void {
  act(() => {
    state.list = list;
    notifyUserPluginListChanged();
  });
}

describe('插件面板的面板焦点根(同内置面板 Output 根)', () => {
  it('面板内容没有可聚焦控件:focusPanelContent(F6 / 点 tab 共用)落到面板根,不返回 false(不跳过 dock)', () => {
    const { panel, content } = setup(() => <div>static text</div>);
    expect(focusPanelContent(panel().api)).toBe(true);
    const root = document.activeElement as HTMLElement;
    expect(content().contains(root)).toBe(true);
    expect(root.hasAttribute('data-panel-focus-root')).toBe(true);
    expect(root.tabIndex).toBe(-1);
    // 可访问名称 = 面板标题(tab 上显示的标题),随 setTitle 更新
    expect(screen.getByRole('region', { name: 'Acme Panel' })).toBe(root);
    act(() => panel().api.setTitle('Renamed'));
    expect(root.getAttribute('aria-label')).toBe('Renamed');
    // 焦点环与内置面板根一致(键盘聚焦才显示)
    expect(root.className).toContain('keyboard-focus:outline-focus-ring');
  });

  it('面板内容有控件:仍优先落到第一个控件', () => {
    const { panel } = setup(() => <button type="button">Do it</button>);
    expect(focusPanelContent(panel().api)).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Do it' }));
  });

  it('未加载占位(没有控件)同样落到面板根', () => {
    const { panel, content, unregister } = setup(() => <div>static text</div>);
    unregister();
    expect(screen.getByText(/^Plugin panel not loaded\./)).toBeTruthy();
    expect(focusPanelContent(panel().api)).toBe(true);
    expect(content().contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.hasAttribute('data-panel-focus-root')).toBe(true);
  });
});

describe('插件热重载(注销 → 重新注册新 spec)时焦点留在面板里', () => {
  it('焦点在面板内的按钮:占位期间落到面板根,新内容挂上后交给面板内容,不掉到 body', () => {
    const { content, unregister, reregister } = setup(() => <button type="button">hot btn</button>);
    act(() => screen.getByRole('button', { name: 'hot btn' }).focus());
    unregister();
    expect(content().contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.hasAttribute('data-panel-focus-root')).toBe(true);
    act(() => reregister());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'hot btn' }));
  });

  it('同一次提交里注销 + 重新注册:焦点交给新内容', () => {
    const { unregister, reregister } = setup(() => <button type="button">hot btn</button>);
    act(() => screen.getByRole('button', { name: 'hot btn' }).focus());
    act(() => {
      unregister();
      reregister();
    });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'hot btn' }));
  });

  it('焦点不在面板里 → 不抢', () => {
    const { content, unregister, reregister } = setup(() => <button type="button">hot btn</button>);
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    try {
      act(() => screen.getByRole('button', { name: 'hot btn' }).focus());
      act(() => outside.focus());
      unregister();
      act(() => reregister());
      expect(document.activeElement).toBe(outside);
      expect(content().contains(document.activeElement)).toBe(false);
    } finally {
      outside.remove();
    }
  });
});

describe('「已禁用」占位按「启用」', () => {
  it('启用完成、内容替换出来后焦点交给面板内容,不掉到 body', async () => {
    const { content, unregister, reregister } = setup(() => <div>static text</div>);
    setList([entry('disabled')]);
    unregister();
    const enable = screen.getByRole('button', { name: 'Enable' });
    enable.focus();
    state.onEnable = () =>
      act(() => {
        reregister();
        state.list = [entry('enabled')];
        notifyUserPluginListChanged();
      });
    fireEvent.click(enable);
    expect(mgr.enable).toHaveBeenCalledWith('acme.p');
    expect(screen.getByText('static text')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(content().contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.hasAttribute('data-panel-focus-root')).toBe(true);
  });

  it('启用进行中用户把焦点移到面板外:启用完成后不抢回焦点', async () => {
    const { content, unregister, reregister } = setup(() => <div>static text</div>);
    setList([entry('disabled')]);
    unregister();
    const enable = screen.getByRole('button', { name: 'Enable' });
    enable.focus();
    let finishEnable!: () => void;
    state.enableResult = new Promise<void>((resolve) => (finishEnable = resolve));
    state.onEnable = () => {};
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    try {
      fireEvent.click(enable);
      expect(mgr.enable).toHaveBeenCalledWith('acme.p');
      // enable() 尚未 resolve:用户把焦点移到面板外
      outside.focus();
      expect(document.activeElement).toBe(outside);
      await act(async () => {
        reregister();
        state.list = [entry('enabled')];
        notifyUserPluginListChanged();
        finishEnable();
        await state.enableResult;
      });
      expect(screen.getByText('static text')).toBeTruthy();
      // 先等一个宏任务让 enable 的 catch / finally 微任务链跑完(组件在 finally 里登记下一帧回调),再等两帧
      await act(() => new Promise<void>((r) => setTimeout(r, 0)));
      for (let i = 0; i < 2; i++) await act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
      expect(document.activeElement).toBe(outside);
      expect(content().contains(document.activeElement)).toBe(false);
    } finally {
      state.enableResult = null;
      outside.remove();
    }
  });
});
