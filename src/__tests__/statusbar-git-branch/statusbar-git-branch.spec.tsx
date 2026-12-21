// @vitest-environment jsdom
// BDD: statusbar-git-branch / 状态栏左侧只读分支项:分支名 / detached 短 SHA / 非仓库不显示 / 刷新后更新 / 三语 aria-label / roving 可达
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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

  // git 接受含 RLO 的分支名:此前原样显示,「(Rebasing)」后缀被一起反转
  it('分支名含双向 / 控制字符 → 以 \uFFFD 示出', async () => {
    h.status.mockResolvedValue(snap('/w', { name: 'fix\u202Etset', detached: false, rebasing: true }));
    const { container } = render(<StatusBar />);
    await flush();
    expect(item(container)!.textContent).toBe('fix\uFFFDtset (Rebasing)');
    expect(item(container)!.getAttribute('aria-label')).toBe('Git branch: fix\uFFFDtset (Rebasing)');
  });

  it('分支名里的 ZWJ / ZWNJ(组合 emoji、波斯文)原样显示', async () => {
    h.status.mockResolvedValue(snap('/w', { name: 'feat/\u0645\u06CC\u200C\u062E', detached: false, rebasing: false }));
    const { container } = render(<StatusBar />);
    await flush();
    expect(item(container)!.textContent).toBe('feat/\u0645\u06CC\u200C\u062E');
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

describe('无动作:不给可点击反馈(VSCode statusbarpart.css:无命令项 a.disabled → cursor: default,悬停底色 / HC 虚线仅 :not(.disabled))', () => {
  const styles = (rel: string) => readFileSync(resolve(__dirname, '../../styles', rel), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
  /** 顶层逗号分割(括号内的逗号不算)。 */
  const split = (list: string): string[] => {
    const out: string[] = [];
    let depth = 0;
    let cur = '';
    for (const ch of list) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        out.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const rules = (css: string) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }));
  /** theme.css 基础层给手形光标的选择器。 */
  const pointerSelectors = () => rules(styles('theme.css')).filter((r) => /cursor:\s*pointer/.test(r.body)).flatMap((r) => split(r.sel));
  /** high-contrast.css 悬停虚线框规则里的元素选择器(去掉 HC 根前缀与 :hover,jsdom 不模拟悬停)。 */
  const hcHoverSelectors = () =>
    rules(styles('high-contrast.css'))
      .filter((r) => r.sel.includes(':hover') && /outline:\s*1px dashed/.test(r.body))
      .map((r) => r.sel.replace(/^:root:is\(\.hc-black, \.hc-light\)\s*/, '').replace(':hover', '').replace(/\s+/g, ' '));
  const matchesAny = (el: Element, sels: string[]) => sels.some((s) => el.matches(s));

  it('分支项标记 data-disabled:不命中手形光标与 HC 悬停虚线框;仍是 role=button、仍在 roving 里', async () => {
    h.status.mockResolvedValue(snap('/w', { name: 'main', detached: false }));
    const { container } = render(<StatusBar />);
    await flush();
    const el = item(container)!;
    expect(el.hasAttribute('data-disabled')).toBe(true);
    expect(el.getAttribute('role')).toBe('button');
    expect(el.hasAttribute('tabindex')).toBe(true);
    expect(pointerSelectors().length).toBeGreaterThan(0);
    expect(hcHoverSelectors().length).toBeGreaterThan(0);
    expect(matchesAny(el, pointerSelectors())).toBe(false);
    expect(matchesAny(el, hcHoverSelectors())).toBe(false);
    // 有动作的状态栏按钮照常命中(对照)
    const button = container.querySelector('footer button')!;
    expect(matchesAny(button, pointerSelectors())).toBe(true);
    expect(matchesAny(button, hcHoverSelectors())).toBe(true);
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
    // 初始停靠点是挂载时的第一项 = 工作区名(分支项随查询结果稍后出现,紧随其后);从它往右即到分支项
    const stop = footer.querySelector<HTMLElement>('[tabindex="0"]')!;
    expect(stop).not.toBe(item(container));
    stop.focus();
    fireEvent.keyDown(stop, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(item(container));
    expect(item(container)!.getAttribute('tabindex')).toBe('0');
  });
});
