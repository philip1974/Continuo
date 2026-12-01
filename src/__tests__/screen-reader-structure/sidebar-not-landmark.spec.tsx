// @vitest-environment jsdom
// BDD: screen-reader-structure 第 6 条(侧栏)—— 资源管理器侧栏不作 complementary 地标(role=none,VSCode 侧栏 part 同),
// 不嵌套在 main 里,也不额外多出一个地标让读屏啰嗦;侧栏内容(文件树 / 空态)照常可达。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { ExplorerSidebar } from '../../shell/ExplorerSidebar';
import { useLayoutUiStore } from '../../stores/layout-ui.store';
import { useWorkspaceStore } from '../../stores/workspace.store';

beforeEach(() => {
  _resetLmApiForTest();
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useLayoutUiStore.setState({ sidebarOpen: true, sidebarWidth: 280 });
  Object.defineProperty(window, 'api', { value: { fs: { selectDirectory: vi.fn() } }, writable: true, configurable: true });
  captureLmApi();
});
afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
});

describe('资源管理器侧栏不是地标', () => {
  it('无 complementary 地标;侧栏区域(F6 区域)仍在', () => {
    const { container } = render(<ExplorerSidebar />);
    expect(screen.queryAllByRole('complementary')).toHaveLength(0);
    const part = container.querySelector('[data-workbench-part="sidebar"]');
    expect(part).not.toBeNull();
    expect(part!.getAttribute('role')).toBe('none');
  });
});
