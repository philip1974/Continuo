// @vitest-environment jsdom
// BDD: statusbar-git-branch / 状态栏左侧只读分支项:分支名 / detached 短 SHA / 非仓库不显示 / 刷新后更新 / 三语 aria-label / roving 可达
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { StatusBar } from '../../shell/StatusBar';
import { useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { setLocale } from '../../i18n';
import { GIT_REFRESH_DEBOUNCE_MS } from '../../panels/Explorer/hooks/useGitStatus';
import type { GitHead } from '../../../electron/shared/git-status';

const h = vi.hoisted(() => ({
  status: vi.fn(),
  dirListeners: new Set<(path: string) => void>(),
}));

const snap = (root: string, head: GitHead | null) => ({ ok: true as const, data: { root, entries: [], head } });
const item = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-statusbar-git-branch]');
const flush = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });

beforeEach(() => {
  _resetLmApiForTest();
  h.status.mockReset();
  Object.defineProperty(window, 'api', {
    value: {
      git: { status: h.status },
      fs: {
        onDirChanged: (cb: (path: string) => void) => {
          h.dirListeners.add(cb);
          return () => h.dirListeners.delete(cb);
        },
      },
    },
    writable: true,
    configurable: true,
  });
  captureLmApi();
  useWorkspaceStore.setState({ root: '/w', recentRoots: [] });
  useSettingsValuesStore.setState({ values: {} });
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
  setLocale('en');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  h.dirListeners.clear();
  delete (window as { api?: unknown }).api;
});

describe('显示', () => {
  it('在分支上:图标 + 分支名;aria-label「Git branch: main」(三语)', async () => {
    h.status.mockResolvedValue(snap('/w', { name: 'main', detached: false }));
    const { container } = render(<StatusBar />);
    await flush();
    const el = item(container)!;
    expect(el.textContent).toBe('main');
    expect(el.getAttribute('aria-label')).toBe('Git branch: main');
    expect(el.getAttribute('role')).toBe('button');
    expect(el.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it.each([
    ['zh', 'Git 分支：main'],
    ['ko', 'Git 분기: main'],
  ] as const)('aria-label 三语:%s', async (locale, label) => {
    setLocale(locale);
    h.status.mockResolvedValue(snap('/w', { name: 'main', detached: false }));
    const { container } = render(<StatusBar />);
    await flush();
    expect(item(container)!.getAttribute('aria-label')).toBe(label);
  });

  it('detached HEAD:显示短 SHA,文案说明是提交', async () => {
    h.status.mockResolvedValue(snap('/w', { name: '0123abcd', detached: true }));
    const { container } = render(<StatusBar />);
    await flush();
    expect(item(container)!.textContent).toBe('0123abcd');
    expect(item(container)!.getAttribute('aria-label')).toBe('Git commit (detached HEAD): 0123abcd');
  });

  it.each([
    ['en', 'feature/x (Rebasing)', 'Git branch: feature/x (Rebasing)'],
    ['zh', 'feature/x（变基中）', 'Git 分支：feature/x（变基中）'],
    ['ko', 'feature/x (리베이스 중)', 'Git 분기: feature/x (리베이스 중)'],
  ] as const)('变基中:分支名后追加「(Rebasing)」(VSCode CheckoutStatusBar)—— %s', async (locale, text, label) => {
    setLocale(locale);
    h.status.mockResolvedValue(snap('/w', { name: 'feature/x', detached: false, rebasing: true }));
    const { container } = render(<StatusBar />);
    await flush();
    expect(item(container)!.textContent).toBe(text);
    expect(item(container)!.getAttribute('aria-label')).toBe(label);
  });

  it('变基中且取不到原分支(从 detached HEAD 开始的变基):短 SHA + (Rebasing)', async () => {
    h.status.mockResolvedValue(snap('/w', { name: '0123abcd', detached: true, rebasing: true }));
    const { container } = render(<StatusBar />);
    await flush();
    expect(item(container)!.textContent).toBe('0123abcd (Rebasing)');
    expect(item(container)!.getAttribute('aria-label')).toBe('Git commit (detached HEAD): 0123abcd (Rebasing)');
  });

  it('非仓库 / 受限模式(data=null)→ 不显示;未打开文件夹 → 不查询', async () => {
    h.status.mockResolvedValue({ ok: true, data: null });
    const { container, unmount } = render(<StatusBar />);
    await flush();
    expect(item(container)).toBeNull();
    unmount();
    h.status.mockClear();
    useWorkspaceStore.setState({ root: null });
    const r2 = render(<StatusBar />);
    await flush();
    expect(item(r2.container)).toBeNull();
    expect(h.status).not.toHaveBeenCalled();
  });
});

describe('刷新', () => {
  it('切分支(根内 .git 变化广播)→ 防抖后分支名更新', async () => {
    vi.useFakeTimers();
    h.status.mockResolvedValue(snap('/w', { name: 'main', detached: false }));
    const { container } = render(<StatusBar />);
    await flush();
    expect(item(container)!.textContent).toBe('main');
    h.status.mockResolvedValue(snap('/w', { name: 'dev', detached: false }));
    act(() => {
      for (const cb of h.dirListeners) cb('/w/.git');
    });
    await act(async () => {
      vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS);
    });
    await flush();
    expect(item(container)!.textContent).toBe('dev');
  });

  it('同一分支进入 / 结束变基 → 标注随之出现 / 消失', async () => {
    vi.useFakeTimers();
    h.status.mockResolvedValue(snap('/w', { name: 'dev', detached: false }));
    const { container } = render(<StatusBar />);
    await flush();
    const refresh = async (head: GitHead) => {
      h.status.mockResolvedValue(snap('/w', head));
      act(() => {
        for (const cb of h.dirListeners) cb('/w/.git');
      });
      await act(async () => {
        vi.advanceTimersByTime(GIT_REFRESH_DEBOUNCE_MS);
      });
      await flush();
    };
    await refresh({ name: 'dev', detached: false, rebasing: true });
    expect(item(container)!.textContent).toBe('dev (Rebasing)');
    await refresh({ name: 'dev', detached: false });
    expect(item(container)!.textContent).toBe('dev');
  });
});

describe('键盘', () => {
  it('接入状态栏 roving 工具栏:方向键可移到分支项', async () => {
    h.status.mockResolvedValue(snap('/w', { name: 'main', detached: false }));
    useWorkspaceStore.setState({ root: '/w' });
    const { container } = render(<StatusBar />);
    await flush();
    const footer = container.querySelector('footer')!;
    const items = [...footer.querySelectorAll<HTMLElement>('[tabindex]')];
    expect(items).toContain(item(container));
    // 初始停靠点是挂载时的第一项(分支项随查询结果稍后出现);从它往左即到分支项
    const stop = footer.querySelector<HTMLElement>('[tabindex="0"]')!;
    expect(stop).not.toBe(item(container));
    stop.focus();
    fireEvent.keyDown(stop, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(item(container));
    expect(item(container)!.getAttribute('tabindex')).toBe('0');
  });
});
