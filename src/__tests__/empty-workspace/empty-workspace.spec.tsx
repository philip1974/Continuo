// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, cleanup, waitFor, within } from '@testing-library/react';
import {
  _resetLmApiForTest,
  captureLmApi,
} from '../../lib/co-api';
import { EmptyWorkspace } from '../../panels/Explorer/EmptyWorkspace';
import { captureFocusReturn, focusReturnTarget } from '../../design/focus-return';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { notify } from '../../notifications/notify';
import { workspaceRootSelectionGuard } from '../../lib/workspace-root-guard';
import {
  __resetSelectDirectoryLockForTest,
  trySelectDirectoryLock,
} from '../../lib/select-directory-single-flight';

function installFs(
  selectDirectory: ReturnType<typeof vi.fn>,
  // a11y(A147):点 recent root 现先 listDir 校验 → 默认给 ok 桩,失败用例显式覆盖。
  listDir: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue({ ok: true, data: [] }),
): void {
  Object.defineProperty(window, 'api', {
    value: { fs: { selectDirectory, listDir } },
    writable: true,
    configurable: true,
  });
  captureLmApi();
}

beforeEach(() => {
  _resetLmApiForTest();
  __resetSelectDirectoryLockForTest(); // race(R106):模块级单飞闸门测试间复位
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});

afterEach(() => {
  delete (window as { api?: unknown }).api;
  cleanup();
  vi.restoreAllMocks();
});

describe('EmptyWorkspace', () => {
  it('recentRoots 空 → 不渲染最近列表', () => {
    installFs(vi.fn());
    const { container } = render(<EmptyWorkspace />);
    expect(container.querySelector('ul')).toBeNull();
  });

  // a11y(A19):最近目录是常驻列表,非弹出菜单 → 用 ul/li + 普通 button(role=button),
  // 不暴露 role=menu/menuitem(否则 AT 误读成应用菜单 + menuitem 脱离 menu 父级非法)。
  it('recentRoots 非空 → ul 列表(非 menu)列出,点击 setRoot', async () => {
    installFs(vi.fn());
    useWorkspaceStore.setState({
      root: null,
      recentRoots: ['/Users/foo/projects/myapp'],
    });
    const { container } = render(<EmptyWorkspace />);
    // 正确语义:list,不是 menu
    expect(container.querySelector('[role=menu]')).toBeNull();
    expect(container.querySelector('[role=menuitem]')).toBeNull();
    const list = container.querySelector('ul');
    expect(list).not.toBeNull();
    expect(list!.getAttribute('aria-label')).toBeTruthy();
    expect(list!.textContent).toContain('myapp');

    // 行项是普通 button,点击 → listDir 校验通过后 setRoot(A147:现为 async)
    const item = list!.querySelector('li button') as HTMLButtonElement;
    expect(item).not.toBeNull();
    fireEvent.click(item);
    await waitFor(() =>
      expect(useWorkspaceStore.getState().root).toBe('/Users/foo/projects/myapp'),
    );
  });

  // 存储多留一项(WORKSPACE_RECENT_LIMIT = 6,供欢迎页滤掉当前文件夹后仍列 5 个);未打开文件夹时侧栏空态与欢迎页同列 5 个
  it('最近列表最多列 5 个(与欢迎页一致)', () => {
    installFs(vi.fn());
    useWorkspaceStore.setState({ root: null, recentRoots: ['/r/1', '/r/2', '/r/3', '/r/4', '/r/5', '/r/6'] });
    const { container } = render(<EmptyWorkspace />);
    expect([...container.querySelectorAll('[data-recent-open]')].map((b) => b.getAttribute('title'))).toEqual([
      '/r/1', '/r/2', '/r/3', '/r/4', '/r/5',
    ]);
  });

  // a11y(A147):点已失效的 recent root(listDir !ok)→ notify.error 且不切 root。
  it('点 recent root 但 listDir {ok:false}(如无权限)→ notify.error 不切 root', async () => {
    const errSpy = vi.spyOn(notify, 'error').mockImplementation(() => {});
    installFs(
      vi.fn(),
      vi.fn().mockResolvedValue({ ok: false, code: 'FS_DENIED', message: 'denied' }),
    );
    useWorkspaceStore.setState({ root: null, recentRoots: ['/stale/dir'] });
    const { container } = render(<EmptyWorkspace />);
    const item = container.querySelector('li button') as HTMLButtonElement;
    fireEvent.click(item);
    await waitFor(() => expect(errSpy).toHaveBeenCalledTimes(1));
    expect(useWorkspaceStore.getState().root).toBeNull();
  });

  // VSCode:「最近打开」项可从列表删除 —— 悬停 / 聚焦时出现 ×;焦点在条目上按 Delete 同效。删除后焦点留在列表
  //(下一项,没有则上一项,列表空则「打开文件夹」)。
  it('点条目右侧 × → 从最近列表删除,不打开;焦点移到下一项', async () => {
    const listDir = vi.fn().mockResolvedValue({ ok: true, data: [] });
    installFs(vi.fn(), listDir);
    useWorkspaceStore.setState({ root: null, recentRoots: ['/a/one', '/b/two', '/c/three'] });
    const r = render(<EmptyWorkspace />);
    const removeBtns = r
      .getAllByRole('button')
      .filter((b) => /\/b\/two/.test(b.getAttribute('aria-label') ?? '') && /删除|Remove|제거/.test(b.getAttribute('aria-label') ?? ''));
    expect(removeBtns).toHaveLength(1);
    fireEvent.click(removeBtns[0]!);
    expect(useWorkspaceStore.getState().recentRoots).toEqual(['/a/one', '/c/three']);
    expect(listDir).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('aria-label') ?? '').toBe('three，/c'),
    );
  });

  it('焦点在条目上按 Delete → 删除该项;删到列表为空 → 焦点回到「打开文件夹」', async () => {
    installFs(vi.fn());
    useWorkspaceStore.setState({ root: null, recentRoots: ['/a/one'] });
    const { container } = render(<EmptyWorkspace />);
    const item = container.querySelector('li button') as HTMLButtonElement;
    item.focus();
    fireEvent.keyDown(item, { key: 'Delete', code: 'Delete' });
    expect(useWorkspaceStore.getState().recentRoots).toEqual([]);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('打开文件夹'));
  });

  it('点已不存在的最近目录(FS_NOT_FOUND)→ 询问是否从列表删除(不弹 toast);确认 → 删除', async () => {
    const errSpy = vi.spyOn(notify, 'error').mockImplementation(() => {});
    installFs(
      vi.fn(),
      vi.fn().mockResolvedValue({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' }),
    );
    useWorkspaceStore.setState({ root: null, recentRoots: ['/stale/dir', '/ok/dir'] });
    const r = render(<EmptyWorkspace />);
    fireEvent.click(r.container.querySelector('li button') as HTMLButtonElement);
    const dialog = await r.findByRole('dialog');
    expect(dialog.textContent).toContain('/stale/dir');
    expect(errSpy).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: /^(删除|Remove)$/ }));
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    expect(useWorkspaceStore.getState().recentRoots).toEqual(['/ok/dir']);
    expect(useWorkspaceStore.getState().root).toBeNull();
  });

  it('询问框点取消 → 保留该项', async () => {
    installFs(
      vi.fn(),
      vi.fn().mockResolvedValue({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' }),
    );
    useWorkspaceStore.setState({ root: null, recentRoots: ['/stale/dir'] });
    const r = render(<EmptyWorkspace />);
    fireEvent.click(r.container.querySelector('li button') as HTMLButtonElement);
    const dialog = await r.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^(取消|Cancel)$/ }));
    await waitFor(() => expect(r.queryByRole('dialog')).toBeNull());
    expect(useWorkspaceStore.getState().recentRoots).toEqual(['/stale/dir']);
  });

  // 窄侧栏下名称不被长父路径挤成「w…」:名称不收缩(上限 60%),父路径占剩余宽度并从前截断(保留末尾目录),完整路径 title。
  it('名称优先:名称不收缩(max 60%),父路径从前截断且 title 为完整路径', () => {
    installFs(vi.fn());
    useWorkspaceStore.setState({
      root: null,
      recentRoots: ['/private/tmp/very/long/parent/path/workspace'],
    });
    const { container } = render(<EmptyWorkspace />);
    const item = container.querySelector<HTMLButtonElement>('li button')!;
    const name = Array.from(item.querySelectorAll('span')).find((el) => el.textContent === 'workspace')!;
    expect(name.className).toMatch(/\bshrink-0\b/);
    expect(name.className).toMatch(/max-w-\[60%\]/);
    expect(name.className).toMatch(/\btext-ellipsis\b.*\bwhitespace-pre\b/);
    const parent = item.querySelector<HTMLElement>('.wm-truncate-start')!;
    expect(parent.textContent).toBe('/private/tmp/very/long/parent/path');
    expect(parent.className).toMatch(/\bflex-1\b/);
    expect(parent.className).toMatch(/\bmin-w-0\b/);
    expect(parent.title).toBe('/private/tmp/very/long/parent/path/workspace');
  });

  // a11y(A80,A78 同族):空 workspace 最近目录按钮可见 basename 可截断/同名 → aria-label 含完整路径。
  it('a11y · 同 basename 的 recent 按钮 aria-label 含完整路径可区分', () => {
    installFs(vi.fn());
    useWorkspaceStore.setState({
      root: null,
      recentRoots: ['/a/work', '/b/work'],
    });
    const { container } = render(<EmptyWorkspace />);
    const labels = Array.from(
      container.querySelectorAll<HTMLButtonElement>('li button'),
    )
      .map((b) => b.getAttribute('aria-label') ?? '')
      .filter(Boolean);
    expect(labels.some((l) => l.includes('/a/work'))).toBe(true);
    expect(labels.some((l) => l.includes('/b/work'))).toBe(true);
  });

  // WCAG 2.5.3(Label in Name):可见文字「名称 父路径」须按序出现在名称开头(对齐 VSCode 最近列表「名称, 路径」);
  // 修复前名称是「打开最近:/a/b/work」,不以可见文字开头,语音控制按可见名称点不到。
  it('a11y · recent 按钮名称以可见文字开头:「名称，父路径」', () => {
    installFs(vi.fn());
    useWorkspaceStore.setState({ root: null, recentRoots: ['/a/b/work', '/solo'] });
    const { container } = render(<EmptyWorkspace />);
    const [first, second] = Array.from(container.querySelectorAll<HTMLButtonElement>('li button[data-recent-open]'));
    expect(first!.getAttribute('aria-label')).toBe('work，/a/b');
    // 无父路径(根下目录)→ 名称就是可见名称
    expect(second!.getAttribute('aria-label')).toBe('solo');
  });

  // a11y(A96,A93 同族):打开目录选择器 loading 须 aria-busy + 视觉隐藏 role=status 播报「打开中」。
  it('a11y · 打开文件夹 loading → 按钮 aria-busy + role=status 播报打开中', async () => {
    const selectDirectory = vi.fn().mockReturnValue(new Promise(() => {})); // 永不 resolve
    installFs(selectDirectory);
    const { container } = render(<EmptyWorkspace />);
    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '打开文件夹')!;
    fireEvent.click(btn);
    await waitFor(() => {
      const busy = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.getAttribute('aria-busy') === 'true');
      expect(busy).toBeDefined();
    });
    const statuses = Array.from(container.querySelectorAll('[role=status]'));
    expect(statuses.some((s) => (s.textContent ?? '').includes('打开中'))).toBe(true);
  });

  it('点「打开文件夹」+ ok+data → setRoot(data)', async () => {
    const selectDirectory = vi.fn().mockResolvedValue({
      ok: true,
      data: '/Users/foo/picked',
    });
    installFs(selectDirectory);
    const { container } = render(<EmptyWorkspace />);

    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '打开文件夹')!;
    fireEvent.click(btn);
    await waitFor(() => {
      expect(useWorkspaceStore.getState().root).toBe('/Users/foo/picked');
    });
  });

  // race(R106,R8 同族):另一入口(ExplorerHeader 切换 / WindowPlugin 新窗口打开)正持有目录选择器
  // 单飞锁时,点本组件「打开文件夹」不得再发起 selectDirectory —— 全 app 同时只一个原生对话框。
  // (busy 是异步 state,无法挡同 tick / 跨入口并发;同步闸门才能挡 → 此测试验证 open() 接入闸门。)
  it('单飞锁被他处持有 → 点打开文件夹不发起 selectDirectory', () => {
    const selectDirectory = vi.fn().mockResolvedValue({ ok: true, data: '/x' });
    installFs(selectDirectory);
    expect(trySelectDirectoryLock()).toBe(true); // 模拟另一入口先持锁
    const { container } = render(<EmptyWorkspace />);
    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '打开文件夹')!;
    fireEvent.click(btn);
    expect(selectDirectory).not.toHaveBeenCalled(); // 闸门挡下,不弹第二个对话框
  });

  // VSCode defaultFolderPath:工作区根的上级目录 → 最近活动文件所在目录 → 主目录(null,main 取主目录)
  it('对话框默认位置:无工作区时 = 最近活动文件所在目录', async () => {
    const selectDirectory = vi.fn().mockResolvedValue({ ok: true, data: null });
    installFs(selectDirectory);
    useEditorStore.setState({ tabs: [createTab('/Users/me/notes/a.md', '')], activeTabId: '/Users/me/notes/a.md' });
    const { container } = render(<EmptyWorkspace />);
    const btn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === '打开文件夹',
    )!;
    fireEvent.click(btn);
    await waitFor(() => expect(selectDirectory).toHaveBeenCalledWith('/Users/me/notes'));
  });

  it('ok=false → 不 setRoot', async () => {
    const selectDirectory = vi.fn().mockResolvedValue({
      ok: false,
      code: 'CANCELLED',
      message: 'user cancelled',
    });
    installFs(selectDirectory);
    const { container } = render(<EmptyWorkspace />);

    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '打开文件夹')!;
    fireEvent.click(btn);
    await waitFor(() => expect(selectDirectory).toHaveBeenCalled());
    expect(useWorkspaceStore.getState().root).toBeNull();
  });

  // a11y(A146,A141 同族):打开文件夹 !r.ok / reject 须 notify.error;取消(ok+null)不报。
  it('打开文件夹 {ok:false} → notify.error', async () => {
    const errSpy = vi.spyOn(notify, 'error').mockImplementation(() => {});
    installFs(vi.fn().mockResolvedValue({ ok: false, code: 'EACCES', message: 'no perm' }));
    const { container } = render(<EmptyWorkspace />);
    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '打开文件夹')!;
    fireEvent.click(btn);
    await waitFor(() => expect(errSpy).toHaveBeenCalledTimes(1));
  });

  it('打开文件夹 reject → notify.error(不抛)', async () => {
    const errSpy = vi.spyOn(notify, 'error').mockImplementation(() => {});
    installFs(vi.fn().mockRejectedValue(new Error('ipc down')));
    const { container } = render(<EmptyWorkspace />);
    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '打开文件夹')!;
    fireEvent.click(btn);
    await waitFor(() => expect(errSpy).toHaveBeenCalledTimes(1));
  });

  it('打开文件夹 取消(ok + null)→ 不 notify', async () => {
    const errSpy = vi.spyOn(notify, 'error').mockImplementation(() => {});
    installFs(vi.fn().mockResolvedValue({ ok: true, data: null }));
    const { container } = render(<EmptyWorkspace />);
    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '打开文件夹')!;
    fireEvent.click(btn);
    await new Promise((r) => setTimeout(r, 0));
    expect(errSpy).not.toHaveBeenCalled();
    expect(useWorkspaceStore.getState().root).toBeNull();
  });

  // race(R27):打开文件夹的对话框结果落地前,别的 root 选择入口(drop / 打开最近 / 切换)发起
  // 新选择 → 本次过期,不得 setRoot(共享守卫)。否则迟到的对话框结果会覆盖更新的选择。
  it('R27 打开文件夹结果落地前另一入口接管 → 不 setRoot(共享守卫作废过期结果)', async () => {
    let release: (v: unknown) => void = () => {};
    const selectDirectory = vi.fn(
      () => new Promise((resolve) => {
        release = resolve;
      }),
    );
    installFs(selectDirectory);
    const { container } = render(<EmptyWorkspace />);
    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '打开文件夹')!;
    fireEvent.click(btn);
    await waitFor(() => expect(selectDirectory).toHaveBeenCalled());
    // 模拟另一个 root 选择入口接管(drop / 打开最近)→ 共享守卫 begin()。
    workspaceRootSelectionGuard.begin();
    release({ ok: true, data: '/late/picked' });
    await new Promise((r) => setTimeout(r, 0));
    expect(useWorkspaceStore.getState().root).toBeNull(); // 过期结果未落地
  });

  it('busy 期间按钮 disabled + 文案「打开中…」', async () => {
    let release: (v: unknown) => void = () => {};
    const selectDirectory = vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    installFs(selectDirectory);
    const { container } = render(<EmptyWorkspace />);
    const btn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === '打开文件夹')!;
    fireEvent.click(btn);
    await waitFor(() => {
      const updated = Array.from(
        container.querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => b.textContent === '打开中…');
      expect(updated).toBeDefined();
      expect(updated!.disabled).toBe(true);
    });
    release({ ok: false });
  });

  // 很矮的窗口(400×270):内容高于可用高度时不能居中溢出到上方(标题栏)/ 下方(大纲)之外 —— 自身可纵向滚动,
  // 居中用 safe 对齐(放不下时退回顶端对齐)。jsdom 无布局,真实尺寸见 e2e empty-workspace-short-window.spec.ts。
  it('空态根可纵向滚动,居中为 safe 对齐(放不下时从顶端开始)', () => {
    installFs(vi.fn());
    useWorkspaceStore.setState({ root: null, recentRoots: ['/a/x', '/b/y'] });
    const { container } = render(<EmptyWorkspace />);
    const cls = (container.firstElementChild as HTMLElement).className.split(/\s+/);
    expect(cls).toContain('overflow-y-auto');
    expect(cls).toContain('justify-center-safe');
    expect(cls).not.toContain('justify-center');
  });

  // 弹窗关闭时打开前的焦点元素已卸载(如无工作区、焦点在大纲上用命令面板关掉编辑器,大纲树卸载)→ Modal 沿祖先链取侧栏里第一个
  // [tabindex="0"] 作还原落点:须是空态「打开文件夹」,不越过空态落到其后的侧栏调宽拖拽条(←/→ 会改侧栏宽度)
  it('弹窗焦点还原的祖先回退落在「打开文件夹」,不落到侧栏调宽拖拽条', () => {
    installFs(vi.fn());
    const { container } = render(
      <aside>
        <div>
          <EmptyWorkspace />
        </div>
        <div data-outline>
          <div role="tree" tabIndex={0} />
        </div>
        <div role="separator" tabIndex={0} />
      </aside>,
    );
    const outline = container.querySelector<HTMLElement>('[role="tree"]')!;
    const ret = captureFocusReturn(outline)!;
    outline.remove();
    expect(focusReturnTarget(ret)).toBe(container.querySelector('[data-open-folder]'));
  });
});
