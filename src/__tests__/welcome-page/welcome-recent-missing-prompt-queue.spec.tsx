// @vitest-environment jsdom
// BDD: welcome-page / 欢迎页「最近」:两个最近文件夹的可访问性探测都在途(⌘ 单击在新窗口打开 A、再 ⌘ 单击 B,如网络盘卡住),都返回「已不存在」。
// 先到的 A 弹出「路径 A 不存在,要从最近打开列表中删除吗?」;用户作答前 B 的结果到达,不得把正在询问的 A 换成 B
//(换掉后:按下「删除」删的是用户没在看的那项,A 的询问丢失)。VSCode dialogMainService 按窗口排队逐个询问(边界审计第 227 轮)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { notifyLocaleChange, setLocale } from '@/i18n';
import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { WelcomePage } from '../../panels/Welcome/WelcomePage';

type ListDirResult = { ok: true; data: [] } | { ok: false; code: string; message: string };

beforeEach(() => {
  act(() => {
    setLocale('en');
    notifyLocaleChange();
  });
  useWorkspaceStore.setState({ root: null, recentRoots: ['/x/alpha', '/x/beta', '/x/gamma'] });
});

afterEach(() => {
  cleanup();
  _resetLmApiForTest();
  delete (window as { api?: unknown }).api;
  vi.restoreAllMocks();
});

describe('欢迎页 · 最近:已不存在询问框', () => {
  it('询问 A 期间另一项 B 的「已不存在」结果到达 → 仍询问 A;删除的是 A;之后再询问 B', async () => {
    const resolvers = new Map<string, (r: ListDirResult) => void>();
    const listDir = vi.fn(
      (p: string) =>
        new Promise<ListDirResult>((resolve) => {
          resolvers.set(p, resolve);
        }),
    );
    const create = vi.fn().mockResolvedValue({ ok: true, data: 2 });
    Object.defineProperty(window, 'api', { value: { fs: { listDir }, window: { create } }, writable: true, configurable: true });
    captureLmApi();
    const { container } = render(<WelcomePage />);
    const item = (path: string): HTMLElement =>
      [...container.querySelectorAll<HTMLElement>('[data-welcome-recent]')].find((b) => b.title === path)!;

    fireEvent.click(item('/x/alpha'), { metaKey: true });
    fireEvent.click(item('/x/beta'), { metaKey: true });
    await waitFor(() => expect(resolvers.size).toBe(2));

    await act(async () => resolvers.get('/x/alpha')!({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('/x/alpha');

    await act(async () => resolvers.get('/x/beta')!({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' }));
    expect(screen.getByRole('dialog').textContent).toContain('/x/alpha');
    expect(screen.getByRole('dialog').textContent).not.toContain('/x/beta');

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(useWorkspaceStore.getState().recentRoots).toEqual(['/x/beta', '/x/gamma']));
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain('/x/beta'));
    expect(create).not.toHaveBeenCalled();
  });
});
