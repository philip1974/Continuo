// @vitest-environment jsdom
// 点 Markdown 文件链接(编辑 / 预览 / 源码三种模式共用 followMarkdownFileLink)打开成功后焦点进新编辑器
//(VSCode openDocumentLink 打开链接目标不保留原焦点);不带 `#片段` 的链接同样如此。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  intentFocus: vi.fn(),
  captureEditorFocusIntent: vi.fn(),
  notifyError: vi.fn(),
  promptOpenWithEncoding: vi.fn<(name: string, open: (encoding: 'gbk') => Promise<boolean>) => void>(),
}));
// 焦点意图在点链接那一刻记(captureEditorFocusIntent),打开成功后 intent.focus()
vi.mock('@/panels/Editor/editor-focus-registry', () => ({ captureEditorFocusIntent: h.captureEditorFocusIntent }));
vi.mock('@/plugins/editor-encoding/store', async (orig) => ({
  ...(await orig<object>()),
  promptOpenWithEncoding: h.promptOpenWithEncoding,
}));
vi.mock('@/notifications/notify', async (orig) => ({
  ...(await orig<object>()),
  notify: { error: h.notifyError, warn: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

import { followMarkdownFileLink } from '@/panels/Editor/markdown-link-follow';
import type { FileOpResult } from '@/panels/Editor/editor-file-actions';

const OK: FileOpResult = { ok: true, data: undefined };
const NOT_FOUND: FileOpResult = { ok: false, code: 'FS_NOT_FOUND', message: 'nope' };
const NOT_FILE: FileOpResult = { ok: false, code: 'FS_NOT_FILE', message: 'dir' };
const UNKNOWN_ENCODING: FileOpResult = { ok: false, code: 'FS_UNKNOWN_ENCODING', message: 'not utf-8' };

beforeEach(() => {
  h.intentFocus.mockReset();
  h.captureEditorFocusIntent.mockReset().mockImplementation(() => ({ focus: h.intentFocus, shouldFocus: () => true, activateWindow: vi.fn(), cancel: vi.fn() }));
  h.notifyError.mockReset();
  h.promptOpenWithEncoding.mockReset();
});

describe('点 Markdown 文件链接打开后焦点进编辑器', () => {
  it('不带片段的链接打开成功 → 请求聚焦活动编辑器', async () => {
    const open = vi.fn(async () => OK);
    await followMarkdownFileLink({ absPath: '/w/other.md' }, '/w/doc.md', open);
    expect(open).toHaveBeenCalledWith('/w/other.md', { onSuperseded: expect.any(Function) });
    expect(h.intentFocus).toHaveBeenCalled();
  });

  it('焦点意图在点链接那一刻(读盘之前)记下:读盘期间焦点被用户移走则打开后不抢回(见 editor-focus-registry)', async () => {
    const capturedBeforeOpen: boolean[] = [];
    const open = vi.fn(async () => {
      capturedBeforeOpen.push(h.captureEditorFocusIntent.mock.calls.length === 1);
      return OK;
    });
    await followMarkdownFileLink({ absPath: '/w/other.md' }, '/w/doc.md', open);
    expect(capturedBeforeOpen).toEqual([true]);
    expect(h.intentFocus).toHaveBeenCalled();
  });

  it('带片段但目标里没有该标题 → 照常打开,焦点同样进编辑器', async () => {
    const open = vi.fn(async () => OK);
    await followMarkdownFileLink({ absPath: '/w/other.md', fragment: 'nope' }, '/w/doc.md', open);
    expect(h.intentFocus).toHaveBeenCalled();
  });

  it('目标不是 UTF-8 → 弹编码选择(此时不聚焦);选定编码后打开成功 → 焦点进新编辑器', async () => {
    const open = vi.fn(async (_path: string, opts?: { readonly encoding?: string }) => (opts?.encoding ? OK : UNKNOWN_ENCODING));
    await followMarkdownFileLink({ absPath: '/w/gbk.md' }, '/w/doc.md', open);
    expect(h.promptOpenWithEncoding).toHaveBeenCalledTimes(1);
    expect(h.intentFocus).not.toHaveBeenCalled();
    const choose = h.promptOpenWithEncoding.mock.calls[0]![1];
    await expect(choose('gbk')).resolves.toBe(true);
    expect(open).toHaveBeenLastCalledWith('/w/gbk.md', { encoding: 'gbk', onSuperseded: expect.any(Function) });
    expect(h.intentFocus).toHaveBeenCalledTimes(1);
  });

  it('选定编码后仍打开失败 → 照常提示,不聚焦', async () => {
    const open = vi.fn(async (_path: string, opts?: { readonly encoding?: string }) => (opts?.encoding ? NOT_FOUND : UNKNOWN_ENCODING));
    await followMarkdownFileLink({ absPath: '/w/gbk.md' }, '/w/doc.md', open);
    await expect(h.promptOpenWithEncoding.mock.calls[0]![1]('gbk')).resolves.toBe(false);
    expect(h.notifyError).toHaveBeenCalled();
    expect(h.intentFocus).not.toHaveBeenCalled();
  });

  it('打开失败(弹提示)/ 目标是文件夹(资源管理器中显示)→ 不请求聚焦编辑器', async () => {
    await followMarkdownFileLink({ absPath: '/w/missing.md' }, '/w/doc.md', vi.fn(async () => NOT_FOUND));
    expect(h.notifyError).toHaveBeenCalled();
    await followMarkdownFileLink({ absPath: '/w/dir' }, '/w/doc.md', vi.fn(async () => NOT_FILE));
    expect(h.intentFocus).not.toHaveBeenCalled();
  });

  it('指向当前文档本身且不带片段 → 不重新打开,也不动焦点', async () => {
    const open = vi.fn(async () => OK);
    await followMarkdownFileLink({ absPath: '/w/doc.md' }, '/w/doc.md', open);
    expect(open).not.toHaveBeenCalled();
    expect(h.intentFocus).not.toHaveBeenCalled();
  });
});
