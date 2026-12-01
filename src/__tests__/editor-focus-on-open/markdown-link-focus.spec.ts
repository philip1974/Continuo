// @vitest-environment jsdom
// 点 Markdown 文件链接(编辑 / 预览 / 源码三种模式共用 followMarkdownFileLink)打开成功后焦点进新编辑器
//(VSCode openDocumentLink 打开链接目标不保留原焦点);不带 `#片段` 的链接同样如此。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ focusActiveEditor: vi.fn(), notifyError: vi.fn() }));
vi.mock('@/panels/Editor/editor-focus-registry', () => ({ focusActiveEditor: h.focusActiveEditor }));
vi.mock('@/notifications/notify', async (orig) => ({
  ...(await orig<object>()),
  notify: { error: h.notifyError, warn: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

import { followMarkdownFileLink } from '@/panels/Editor/markdown-link-follow';
import type { FileOpResult } from '@/panels/Editor/editor-file-actions';

const OK: FileOpResult = { ok: true, data: undefined };
const NOT_FOUND: FileOpResult = { ok: false, code: 'FS_NOT_FOUND', message: 'nope' };
const NOT_FILE: FileOpResult = { ok: false, code: 'FS_NOT_FILE', message: 'dir' };

beforeEach(() => {
  h.focusActiveEditor.mockReset();
  h.notifyError.mockReset();
});

describe('点 Markdown 文件链接打开后焦点进编辑器', () => {
  it('不带片段的链接打开成功 → 请求聚焦活动编辑器', async () => {
    const open = vi.fn(async () => OK);
    await followMarkdownFileLink({ absPath: '/w/other.md' }, '/w/doc.md', open);
    expect(open).toHaveBeenCalledWith('/w/other.md');
    expect(h.focusActiveEditor).toHaveBeenCalled();
  });

  it('带片段但目标里没有该标题 → 照常打开,焦点同样进编辑器', async () => {
    const open = vi.fn(async () => OK);
    await followMarkdownFileLink({ absPath: '/w/other.md', fragment: 'nope' }, '/w/doc.md', open);
    expect(h.focusActiveEditor).toHaveBeenCalled();
  });

  it('打开失败(弹提示)/ 目标是文件夹(资源管理器中显示)→ 不请求聚焦编辑器', async () => {
    await followMarkdownFileLink({ absPath: '/w/missing.md' }, '/w/doc.md', vi.fn(async () => NOT_FOUND));
    expect(h.notifyError).toHaveBeenCalled();
    await followMarkdownFileLink({ absPath: '/w/dir' }, '/w/doc.md', vi.fn(async () => NOT_FILE));
    expect(h.focusActiveEditor).not.toHaveBeenCalled();
  });

  it('指向当前文档本身且不带片段 → 不重新打开,也不动焦点', async () => {
    const open = vi.fn(async () => OK);
    await followMarkdownFileLink({ absPath: '/w/doc.md' }, '/w/doc.md', open);
    expect(open).not.toHaveBeenCalled();
    expect(h.focusActiveEditor).not.toHaveBeenCalled();
  });
});
