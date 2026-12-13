// @vitest-environment jsdom
// a11y(A147):openRecentRootOrNotify —— 点最近目录前 listDir 校验,失效则 notify.error 不切 root。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const listDir = vi.fn();
vi.mock('@/lib/co-api', () => ({
  coApi: { fs: { listDir: (...a: unknown[]) => listDir(...a) } },
}));
const notifyError = vi.fn();
vi.mock('@/notifications/notify', () => ({
  notify: { error: (...a: unknown[]) => notifyError(...a) },
}));
vi.mock('@/lib/localize-error', () => ({
  localizeErrorByCode: (_code: string, msg: string) => msg,
}));

const focusOther = vi.fn(async (_p: string) => false);
vi.mock('@/lib/focus-workspace-window', () => ({
  focusWindowIfWorkspaceOpen: (p: string) => focusOther(p),
}));
const requestExplorer = vi.fn();
vi.mock('@/panels/Explorer/explorer-requests', () => ({
  requestExplorer: (...a: unknown[]) => requestExplorer(...a),
}));

import {
  handOffFocusAfterRootChange,
  openRecentRootInNewWindow,
  openRecentRootOrNotify,
} from '../../panels/Explorer/open-recent-root';
import { setLocale } from '../../i18n';
import { useWorkspaceStore } from '../../stores/workspace.store';

beforeEach(() => {
  listDir.mockReset();
  notifyError.mockReset();
  focusOther.mockReset();
  focusOther.mockResolvedValue(false);
  requestExplorer.mockReset();
  document.body.innerHTML = '';
});

describe('openRecentRootOrNotify (A147)', () => {
  it('listDir ok → setRoot(path),不 notify', async () => {
    listDir.mockResolvedValue({ ok: true, data: [] });
    const setRoot = vi.fn();
    await openRecentRootOrNotify('/proj', setRoot);
    expect(setRoot).toHaveBeenCalledWith('/proj');
    expect(notifyError).not.toHaveBeenCalled();
  });

  it('perf · 可访问性探测只看 ok,传 withStats:false(main 免逐项 lstat)', async () => {
    listDir.mockResolvedValue({ ok: true, data: [] });
    await openRecentRootOrNotify('/proj', vi.fn());
    expect(listDir).toHaveBeenCalledWith('/proj', { withStats: false });
  });

  it('listDir {ok:false} → notify.error 不 setRoot', async () => {
    listDir.mockResolvedValue({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' });
    const setRoot = vi.fn();
    await openRecentRootOrNotify('/stale', setRoot);
    expect(setRoot).not.toHaveBeenCalled();
    expect(notifyError).toHaveBeenCalledTimes(1);
    expect(String(notifyError.mock.calls[0]![0])).toContain('gone');
  });

  it('目录已不存在(FS_NOT_FOUND / WORKSPACE_NOT_FOUND)且传了 onMissing → 交给 onMissing(询问是否从列表移除),不弹 toast', async () => {
    const setRoot = vi.fn();
    const onMissing = vi.fn();
    listDir.mockResolvedValue({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' });
    await openRecentRootOrNotify('/stale', setRoot, onMissing);
    listDir.mockResolvedValue({ ok: false, code: 'WORKSPACE_NOT_FOUND', message: 'gone' });
    await openRecentRootOrNotify('/stale2', setRoot, onMissing);
    expect(onMissing.mock.calls.map((c) => c[0])).toEqual(['/stale', '/stale2']);
    expect(notifyError).not.toHaveBeenCalled();
    expect(setRoot).not.toHaveBeenCalled();
  });

  it('其它失败(如 FS_DENIED)即使传了 onMissing 仍 toast', async () => {
    const onMissing = vi.fn();
    listDir.mockResolvedValue({ ok: false, code: 'FS_DENIED', message: 'denied' });
    await openRecentRootOrNotify('/locked', vi.fn(), onMissing);
    expect(onMissing).not.toHaveBeenCalled();
    expect(notifyError).toHaveBeenCalledTimes(1);
  });

  // 第 226 轮:失败提示此前只有原因(「denied」),看不出是哪个文件夹;同资源管理器读目录失败的句式带上文件夹名。
  it.each([
    ['本窗口打开', (p: string) => openRecentRootOrNotify(p, vi.fn())],
    ['在新窗口打开', (p: string) => openRecentRootInNewWindow(p)],
  ] as const)('%s:探测失败(FS_DENIED)→ 提示带文件夹名与原因,错误码随附', async (_name, open) => {
    setLocale('zh');
    try {
      listDir.mockResolvedValue({ ok: false, code: 'FS_DENIED', message: '拒绝访问' });
      await open('/work/locked');
      expect(notifyError).toHaveBeenCalledTimes(1);
      expect(notifyError).toHaveBeenCalledWith('无法读取「locked」：拒绝访问', { code: 'FS_DENIED' });
    } finally {
      setLocale('en');
    }
  });

  it('listDir reject → notify.error 不 setRoot(不抛)', async () => {
    listDir.mockRejectedValue(Object.assign(new Error('ipc down'), { code: 'EIO' }));
    const setRoot = vi.fn();
    await expect(openRecentRootOrNotify('/x', setRoot)).resolves.toBeUndefined();
    expect(setRoot).not.toHaveBeenCalled();
    expect(notifyError).toHaveBeenCalledTimes(1);
    expect(String(notifyError.mock.calls[0]![0])).toContain('ipc down');
  });

  // race(R19,R18 同族):连点最近目录 A→B,A 的 listDir 迟到成功不得乱序覆盖后选的 B(latest 守卫)。
  it('R19 连点 A→B,A 探测迟到 resolve → 只 setRoot(B)', async () => {
    let resolveA!: (v: unknown) => void;
    let resolveB!: (v: unknown) => void;
    listDir.mockImplementation((p: string) =>
      p === '/A'
        ? new Promise((res) => {
            resolveA = res;
          })
        : new Promise((res) => {
            resolveB = res;
          }),
    );
    const setRoot = vi.fn();

    const pA = openRecentRootOrNotify('/A', setRoot); // 先发起
    const pB = openRecentRootOrNotify('/B', setRoot); // 后发起 = 最新

    resolveB({ ok: true, data: [] }); // B 先 resolve → setRoot(B)
    await pB;
    resolveA({ ok: true, data: [] }); // A 后 resolve(过期)→ 不 setRoot
    await pA;

    expect(setRoot).toHaveBeenCalledTimes(1);
    expect(setRoot).toHaveBeenCalledWith('/B');
  });
});

// VSCode:从「最近打开」切换文件夹后焦点在资源管理器。触发按钮(标题栏「更多操作」/ 空态的最近项)随 root 变化卸载,
// 此前焦点落到 body 并一直停在那里。切换后把焦点交给新 root 的文件树(同「打开文件夹」的 focusTree 请求),但只在焦点
// 仍在侧栏里或已丢失时(focusWithinOrLost:等待探测期间用户把焦点移到编辑器等别处 → 不抢)。判断在下一帧(React 提交、
// 入口卸载、弹窗焦点还原之后)做。
describe('切换后焦点交给新 root 的文件树', () => {
  let frames: FrameRequestCallback[] = [];
  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const flushFrames = (): void => frames.splice(0).forEach((cb) => cb(0));
  const openAndFlush = async (...args: Parameters<typeof openRecentRootOrNotify>): Promise<void> => {
    await openRecentRootOrNotify(...args);
    flushFrames();
  };
  function mount(): { sidebarButton: HTMLButtonElement; editor: HTMLTextAreaElement } {
    document.body.innerHTML =
      '<div data-workbench-part="sidebar"><button>more</button></div><div data-workbench-part="dock"><textarea></textarea></div>';
    return {
      sidebarButton: document.querySelector('button')!,
      editor: document.querySelector('textarea')!,
    };
  }
  const setRootInStore = (p: string) => useWorkspaceStore.getState().setRoot(p);

  it('焦点在侧栏里(触发按钮)→ setRoot 后请求 focusTree(新 root)', async () => {
    mount().sidebarButton.focus();
    listDir.mockResolvedValue({ ok: true, data: [] });
    await openRecentRootOrNotify('/proj-a', setRootInStore);
    expect(requestExplorer).not.toHaveBeenCalled(); // 等到下一帧
    flushFrames();
    expect(requestExplorer).toHaveBeenCalledWith({ kind: 'focusTree', root: '/proj-a' });
  });

  it('焦点已丢失(body)→ 同样请求 focusTree', async () => {
    mount();
    (document.activeElement as HTMLElement | null)?.blur();
    listDir.mockResolvedValue({ ok: true, data: [] });
    await openAndFlush('/proj-b', setRootInStore);
    expect(requestExplorer).toHaveBeenCalledWith({ kind: 'focusTree', root: '/proj-b' });
  });

  // 「打开最近」弹窗 / Quick Open 的最近文件夹(不传 focusOrigin):弹窗关闭时焦点还给了欢迎页的同一项(还挂着),setRoot 后
  // 它被滤出列表卸载 → 下一帧焦点已丢失 → 交给新文件树(此前同步判断时焦点在侧栏外,不交,随后掉到 body)
  it('切换时焦点在侧栏外、随后所在入口卸载(焦点丢失)→ 下一帧请求 focusTree', async () => {
    document.body.innerHTML =
      '<div data-workbench-part="sidebar"></div><div data-welcome-page><button data-recent>ws2</button></div>';
    const item = document.querySelector<HTMLElement>('[data-recent]')!;
    item.focus();
    listDir.mockResolvedValue({ ok: true, data: [] });
    await openRecentRootOrNotify('/proj-ws2', setRootInStore);
    item.remove(); // React 提交:当前文件夹被滤出列表
    flushFrames();
    expect(requestExplorer).toHaveBeenCalledWith({ kind: 'focusTree', root: '/proj-ws2' });
  });

  // 欢迎页在 popout 子窗:焦点不跨窗(文件树在主窗,不请求 focusTree),子窗焦点丢失时落到欢迎页根(tabIndex=-1),不留在 body
  it('入口在 popout 子窗:不请求 focusTree,子窗焦点落到 focusOrigin(欢迎页根),不落 body', async () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const popoutWin = frame.contentWindow!;
    const popoutFrames: FrameRequestCallback[] = [];
    Object.defineProperty(popoutWin, 'requestAnimationFrame', {
      configurable: true,
      value: (cb: FrameRequestCallback) => popoutFrames.push(cb),
    });
    const doc = frame.contentDocument!;
    doc.body.innerHTML = '<div data-welcome-page tabindex="-1"><button data-recent>ws2</button></div>';
    const welcome = doc.querySelector<HTMLElement>('[data-welcome-page]')!;
    const item = doc.querySelector<HTMLElement>('[data-recent]')!;
    item.focus();
    listDir.mockResolvedValue({ ok: true, data: [] });
    await openRecentRootOrNotify('/proj-pop', setRootInStore, undefined, welcome);
    item.remove();
    flushFrames();
    popoutFrames.splice(0).forEach((cb) => cb(0));
    expect(doc.activeElement).toBe(welcome);
    expect(requestExplorer).not.toHaveBeenCalled();
  });

  it('等待探测期间焦点被移到编辑器 → 不抢焦点', async () => {
    const { editor } = mount();
    listDir.mockImplementation(async () => {
      editor.focus();
      return { ok: true, data: [] };
    });
    await openAndFlush('/proj-c', setRootInStore);
    expect(useWorkspaceStore.getState().root).toBe('/proj-c');
    expect(requestExplorer).not.toHaveBeenCalled();
  });

  it('该文件夹已在别的窗口打开(聚焦那个窗口)/ 探测失败 → 不动本窗口焦点', async () => {
    mount().sidebarButton.focus();
    listDir.mockResolvedValue({ ok: true, data: [] });
    focusOther.mockResolvedValue(true);
    await openAndFlush('/elsewhere', setRootInStore);
    listDir.mockResolvedValue({ ok: false, code: 'FS_DENIED', message: 'denied' });
    await openAndFlush('/locked', setRootInStore);
    expect(requestExplorer).not.toHaveBeenCalled();
  });

  // 欢迎页「最近」(在编辑区,不在侧栏):焦点仍在触发入口所在的欢迎页里 → 同样交给新文件树(入口随后被滤掉卸载,
  // 不交焦点会掉到 body);焦点被移到欢迎页之外 → 不抢。
  it('焦点仍在 focusOrigin(欢迎页)里 → 请求 focusTree;已移到别处 → 不请求', async () => {
    document.body.innerHTML =
      '<div data-workbench-part="sidebar"></div><div data-welcome-page><button>recent</button></div><textarea></textarea>';
    const welcome = document.querySelector<HTMLElement>('[data-welcome-page]')!;
    document.querySelector('button')!.focus();
    listDir.mockResolvedValue({ ok: true, data: [] });
    await openAndFlush('/proj-w', setRootInStore, undefined, welcome);
    expect(requestExplorer).toHaveBeenCalledWith({ kind: 'focusTree', root: '/proj-w' });

    requestExplorer.mockReset();
    document.querySelector('textarea')!.focus();
    await openAndFlush('/proj-w2', setRootInStore, undefined, welcome);
    expect(requestExplorer).not.toHaveBeenCalled();
  });

  it('handOffFocusAfterRootChange:没有 root(关闭文件夹)→ 不请求 focusTree,焦点交给侧栏(空态)', () => {
    const { sidebarButton } = mount();
    useWorkspaceStore.getState().setRoot(null);
    handOffFocusAfterRootChange();
    flushFrames();
    expect(requestExplorer).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(sidebarButton);
  });
});
