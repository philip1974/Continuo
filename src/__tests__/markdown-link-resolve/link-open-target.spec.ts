// @vitest-environment jsdom
// 点 Markdown 文件链接后打开哪个目标(VSCode vscode-markdown-languageservice #resolveInternalLinkTarget + openDocumentLink):
// 存在的文件照常打开;文件夹 → 在资源管理器中显示(侧栏隐藏时先显示);不存在 → 试补 `.md`;都没有 → 按原路径报打开失败。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ notifyError: vi.fn() }));
vi.mock('@/notifications/notify', async (orig) => ({
  ...(await orig<object>()),
  notify: { error: h.notifyError, warn: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

import { followMarkdownFileLink, openLinkedPath } from '@/panels/Editor/markdown-link-follow';
import { onExplorerRequest, type ExplorerRequest } from '@/panels/Explorer/explorer-requests';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useLayoutUiStore } from '@/stores/layout-ui.store';
import type { FileOpResult } from '@/panels/Editor/editor-file-actions';

const OK: FileOpResult = { ok: true, data: undefined };
const NOT_FOUND: FileOpResult = { ok: false, code: 'FS_NOT_FOUND', message: 'nope' };
const NOT_FILE: FileOpResult = { ok: false, code: 'FS_NOT_FILE', message: 'dir' };

/** 磁盘替身:files 里的是文件,dirs 里的是文件夹,其余不存在。 */
function disk(files: readonly string[], dirs: readonly string[] = []) {
  return vi.fn(async (p: string): Promise<FileOpResult> => {
    if (files.includes(p)) return OK;
    if (dirs.includes(p)) return NOT_FILE;
    return NOT_FOUND;
  });
}

describe('openLinkedPath', () => {
  it('存在的文件 → 直接打开,不试 .md', async () => {
    const open = disk(['/v/notes/a.md']);
    expect(await openLinkedPath('/v/notes/a.md', open)).toEqual({ kind: 'file', path: '/v/notes/a.md', result: OK });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('省略扩展名且不存在 → 补 .md 打开', async () => {
    const open = disk(['/v/notes/note-001.md']);
    expect(await openLinkedPath('/v/notes/note-001', open)).toEqual({
      kind: 'file',
      path: '/v/notes/note-001.md',
      result: OK,
    });
    expect(open.mock.calls.map(([p]) => p)).toEqual(['/v/notes/note-001', '/v/notes/note-001.md']);
  });

  it('无扩展名的同名文件存在 → 打开它本身(先试原路径)', async () => {
    const open = disk(['/v/LICENSE', '/v/LICENSE.md']);
    expect(await openLinkedPath('/v/LICENSE', open)).toMatchObject({ kind: 'file', path: '/v/LICENSE' });
  });

  it('补 .md 后也不存在 → 报原路径的失败', async () => {
    const open = disk([]);
    expect(await openLinkedPath('/v/notes/missing', open)).toEqual({ kind: 'file', path: '/v/notes/missing', result: NOT_FOUND });
  });

  it('已是 .md / 图片且不存在 → 不补', async () => {
    for (const p of ['/v/a.md', '/v/pic.png']) {
      const open = disk([`${p}.md`]);
      expect(await openLinkedPath(p, open)).toEqual({ kind: 'file', path: p, result: NOT_FOUND });
      expect(open).toHaveBeenCalledTimes(1);
    }
  });

  it('目标是文件夹 → folder(同名 .md 也在时仍是文件夹,VSCode 先 stat 原路径)', async () => {
    const open = disk(['/v/notes.md'], ['/v/notes']);
    expect(await openLinkedPath('/v/notes', open)).toEqual({ kind: 'folder', path: '/v/notes' });
    expect(open).toHaveBeenCalledTimes(1);
  });

  // VSCode 只在 stat 为 Directory 时 reveal:此前「不是文件」一律当文件夹,点链接到命名管道只在资源管理器里选中它、没有提示
  it('「不是文件」但不是目录(FIFO / socket / 设备)→ 照常按打开失败提示,不在资源管理器中显示', async () => {
    const notFile: FileOpResult = { ok: false, code: 'FS_NOT_FILE', message: 'not a file' };
    const open = vi.fn(async () => notFile);
    expect(await openLinkedPath('/v/pipe', open, async () => false)).toEqual({ kind: 'file', path: '/v/pipe', result: notFile });
    expect(await openLinkedPath('/v/dir', open, async () => true)).toEqual({ kind: 'folder', path: '/v/dir' });
  });

  it('其它失败(如无权限)→ 原样返回,不试 .md', async () => {
    const denied: FileOpResult = { ok: false, code: 'FS_DENIED', message: 'no' };
    const open = vi.fn(async () => denied);
    expect(await openLinkedPath('/v/x', open)).toEqual({ kind: 'file', path: '/v/x', result: denied });
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('followMarkdownFileLink', () => {
  let requests: ExplorerRequest[] = [];
  let stop: () => void = () => {};
  beforeEach(() => {
    h.notifyError.mockReset();
    requests = [];
    stop = onExplorerRequest((r) => {
      requests.push(r);
      return true;
    });
    useWorkspaceStore.setState({ root: '/v' });
    useLayoutUiStore.getState().setSidebarOpen(false);
  });
  afterEach(() => stop());

  it('文件夹链接 → 显示侧栏并在资源管理器里显示该文件夹,不报「不是文件」', async () => {
    await followMarkdownFileLink({ absPath: '/v/notes' }, '/v/index.md', disk([], ['/v/notes']));
    expect(useLayoutUiStore.getState().sidebarOpen).toBe(true);
    expect(requests).toEqual([{ kind: 'reveal', path: '/v/notes' }]);
    expect(h.notifyError).not.toHaveBeenCalled();
  });

  it('省略扩展名 → 打开补 .md 的文件,不报错', async () => {
    const open = disk(['/v/notes/note-001.md']);
    await followMarkdownFileLink({ absPath: '/v/notes/note-001' }, '/v/index.md', open);
    expect(open).toHaveBeenLastCalledWith('/v/notes/note-001.md', { onSuperseded: expect.any(Function) });
    expect(h.notifyError).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });

  it('都不存在 → 「打开失败 <原文件名>」', async () => {
    await followMarkdownFileLink({ absPath: '/v/notes/missing' }, '/v/index.md', disk([]));
    expect(h.notifyError).toHaveBeenCalledTimes(1);
    expect(String(h.notifyError.mock.calls[0]?.[0])).toContain('missing');
    expect(String(h.notifyError.mock.calls[0]?.[0])).not.toContain('missing.md');
  });
});
