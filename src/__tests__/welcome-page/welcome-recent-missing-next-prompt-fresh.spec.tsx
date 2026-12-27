// @vitest-environment jsdom
// BDD: welcome-page / 欢迎页「最近」:两个最近文件夹都探测到「已不存在」,排队逐个询问。答完 A(键盘移到「取消」作答)后轮到 B:
// B 的询问是一个新的对话框 —— 焦点回到默认按钮(同首次弹出),读屏随焦点进入新对话框读出 B 的标题。
// 不得沿用 A 的对话框节点只换标题(焦点停在上次的「取消」上,读屏什么都不读,用户以为「取消」没生效)。
// VSCode dialogMainService 排队的每个询问都是新弹出的对话框(焦点落在默认按钮)(边界审计第 228 轮)。
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { notifyLocaleChange, setLocale } from '@/i18n';
import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { WelcomePage } from '../../panels/Welcome/WelcomePage';

type ListDirResult = { ok: true; data: [] } | { ok: false; code: string; message: string };

afterEach(() => {
  cleanup();
  _resetLmApiForTest();
  delete (window as { api?: unknown }).api;
  vi.restoreAllMocks();
});

describe('欢迎页 · 最近:已不存在询问框排队', () => {
  it('答完 A 轮到 B → B 是新弹出的询问框:焦点在默认按钮「Remove」', async () => {
    act(() => {
      setLocale('en');
      notifyLocaleChange();
    });
    useWorkspaceStore.setState({ root: null, recentRoots: ['/x/alpha', '/x/beta', '/x/gamma'] });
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

    item('/x/alpha').focus();
    fireEvent.click(item('/x/alpha'), { metaKey: true });
    item('/x/beta').focus();
    fireEvent.click(item('/x/beta'), { metaKey: true });
    await waitFor(() => expect(resolvers.size).toBe(2));
    await act(async () => resolvers.get('/x/alpha')!({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' }));
    await act(async () => resolvers.get('/x/beta')!({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' }));

    expect(screen.getByRole('dialog').textContent).toContain('/x/alpha');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove' }));

    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.click(cancel);

    await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain('/x/beta'));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove' }));
    expect(useWorkspaceStore.getState().recentRoots).toEqual(['/x/alpha', '/x/beta', '/x/gamma']);
  });
});
