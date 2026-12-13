// @vitest-environment jsdom
// BDD:工作区会话写盘失败提示(限流,写成功后重置)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExplorerPersistApi } from '../../lib/persist/explorer-persist';

const h = vi.hoisted(() => ({ notifyError: vi.fn() }));
vi.mock('@/notifications/notify', () => ({ notify: { error: h.notifyError } }));

const MIN_INTERVAL_MS = 5000;

// 每个用例一套新模块(限流状态与持久化订阅都是模块级,不串到下一个用例)
async function freshModules() {
  vi.resetModules();
  const [editor, workspace, persist, notifier, i18n] = await Promise.all([
    import('../../stores/editor.store'),
    import('../../stores/workspace.store'),
    import('../../lib/persist/explorer-persist'),
    import('../../lib/persist/save-failure-notify'),
    import('../../i18n'),
  ]);
  i18n.setLocale('en');
  return { editor, workspace, persist, notifier };
}

beforeEach(() => {
  h.notifyError.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('会话写盘失败 → 用户可见提示', () => {
  type WriteResult = Awaited<ReturnType<ExplorerPersistApi['write']>>;
  const FAIL = { ok: false, code: 'EACCES', message: 'permission denied' } as WriteResult;
  const OK = { ok: true, data: undefined } as WriteResult;

  async function setup(write: ExplorerPersistApi['write']): Promise<() => Promise<void>> {
    const { editor, workspace, persist } = await freshModules();
    workspace.useWorkspaceStore.setState({ root: '/w' });
    await persist.initExplorerPersistence({ read: vi.fn(async () => ({ ok: true as const, data: null })), write });
    vi.useFakeTimers();
    let n = 0;
    return async () => {
      n += 1;
      editor.useEditorStore.getState().openTab(editor.createTab(`/w/f${n}.ts`, 'x'));
      await vi.advanceTimersByTimeAsync(1000); // 过防抖,写盘完成
    };
  }

  it('写盘 {ok:false} → notify.error「Failed to save workspace state」;5 秒内再失败不重复提示', async () => {
    const openAnother = await setup(vi.fn(async () => FAIL));
    await openAnother();
    expect(h.notifyError).toHaveBeenCalledTimes(1);
    expect(h.notifyError).toHaveBeenLastCalledWith('Failed to save workspace state');
    await openAnother();
    expect(h.notifyError).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(MIN_INTERVAL_MS);
    await openAnother();
    expect(h.notifyError).toHaveBeenCalledTimes(2);
  });

  it('写盘 reject → 同样提示', async () => {
    const openAnother = await setup(vi.fn(async () => Promise.reject(new Error('ipc gone'))));
    await openAnother();
    expect(h.notifyError).toHaveBeenCalledTimes(1);
  });

  it('写盘恢复成功后重置:之后再失败立即提示(不等 5 秒)', async () => {
    const write = vi.fn(async () => FAIL);
    const openAnother = await setup(write);
    await openAnother();
    expect(h.notifyError).toHaveBeenCalledTimes(1);
    write.mockImplementation(async () => OK);
    await openAnother();
    write.mockImplementation(async () => FAIL);
    await openAnother();
    expect(h.notifyError).toHaveBeenCalledTimes(2);
  });

  it('写盘成功 → 不提示', async () => {
    const openAnother = await setup(vi.fn(async () => OK));
    await openAnother();
    expect(h.notifyError).not.toHaveBeenCalled();
  });
});

describe('createSaveFailureNotifier(布局与会话共用)', () => {
  it('限流 5 秒、成功后重置', async () => {
    const { notifier } = await freshModules();
    expect(notifier.SAVE_FAILURE_NOTIFY_MIN_INTERVAL_MS).toBe(MIN_INTERVAL_MS);
    vi.useFakeTimers();
    const n = notifier.createSaveFailureNotifier('errors.dock.layout_save_failed');
    n.failed();
    n.failed();
    expect(h.notifyError).toHaveBeenCalledTimes(1);
    expect(h.notifyError).toHaveBeenLastCalledWith('Failed to save panel layout');
    n.succeeded();
    n.failed();
    expect(h.notifyError).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(MIN_INTERVAL_MS);
    n.failed();
    expect(h.notifyError).toHaveBeenCalledTimes(3);
  });
});
