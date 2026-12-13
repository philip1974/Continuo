// @vitest-environment jsdom
// BDD: dock-panel-error-boundary —— 内置面板 chunk 加载失败 / 渲染抛错只影响该面板,可就地重试(见同目录 README)。
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DockviewReact, type DockviewApi } from 'dockview-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
import { lazyPanel, preloadableLazy } from '@/lib/lazy-panel';
import { createPanelComponents } from '@/shell/dock/panel-components';
import { createTestCoApp } from '@/plugins/test-utils';
import { createScopedApp, isThirdPartyContribution } from '@/plugins/scoped-app';

let load: () => Promise<{ default: () => React.ReactElement }>;
let loads = 0;

beforeEach(() => {
  setLocale('en');
  loads = 0;
  // React 对被边界接住的错误仍打 console.error;测试输出保持干净。
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mountDock(): void {
  const app = createTestCoApp('1.0.0');
  const Lazy = preloadableLazy(() => {
    loads += 1;
    return load();
  });
  // 内置面板经 core 插件的 scoped app(无 token → `core:` 所有者)注册,同 bootCorePlugins。
  const core = createScopedApp(app, 'core.test', null);
  core.panels.register({ type: 'core-ok', title: 'Ok', factory: () => <div>ok content</div> });
  core.panels.register({ type: 'core-lazy', title: 'Lazy', factory: lazyPanel(Lazy.Component) });
  expect(app.panels.getAll().some((s) => isThirdPartyContribution(s))).toBe(false);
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
    api!.addPanel({ id: 'ok-1', component: 'core-ok', title: 'Ok' });
    api!.addPanel({ id: 'lazy-1', component: 'core-lazy', title: 'Lazy', position: { direction: 'right' } });
  });
}

describe('内置面板加载失败', () => {
  it('chunk 加载失败:只有该面板显示错误 +「重试」,其它面板照常', async () => {
    load = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));
    mountDock();
    const alert = await screen.findByRole('alert');
    // 警报只播失败原因;「重试」按钮在 alert 区外,其文字不读进警报(同市场索引失败块)。
    expect(alert.textContent).toBe('This panel failed to load.');
    expect(screen.getByRole('button', { name: 'Retry' }).closest('[role=alert]')).toBeNull();
    expect(screen.getByText('ok content')).toBeTruthy();
  });

  it('点「重试」:重新加载 chunk,成功后错误被面板内容替换,焦点进面板内容', async () => {
    load = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));
    mountDock();
    await screen.findByRole('alert');
    expect(loads).toBe(1);
    load = async () => ({ default: () => <button type="button">lazy content</button> });
    const retry = screen.getByRole('button', { name: 'Retry' });
    retry.focus();
    await act(async () => {
      fireEvent.click(retry);
    });
    expect(await screen.findByRole('button', { name: 'lazy content' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(loads).toBe(2);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'lazy content' })));
  });

  it('文案随语言(三语)', async () => {
    setLocale('zh');
    load = () => Promise.reject(new Error('x'));
    mountDock();
    expect((await screen.findByRole('alert')).textContent).toContain('此面板加载失败。');
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
  });
});
