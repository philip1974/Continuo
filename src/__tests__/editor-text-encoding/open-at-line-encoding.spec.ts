// @vitest-environment jsdom
// BDD: editor-text-encoding「打开并定位」—— ⌘P `文件:行`、搜索结果、搜索编辑器、终端链接、调试栈帧 / 断点、转到定义打开非 UTF-8 /
// 二进制 / 过大文件,与资源管理器 / ⌘P 普通打开同一套处理(未知编码弹编码选择器、选定后按该编码打开并定位;二进制 / 过大按界面语言
// 提示原因)。此前 openFileInEditor 把这三个码都收窄成 EXCEPTION:不弹选择器,toast 露主进程英文原文。插件 API 契约不变。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { coApp, openFileInEditor } from '@/plugins/co-app';
import { openFileInEditorOrNotify } from '@/plugins/open-file-in-editor-or-notify';
import { openFileByPath } from '@/panels/Editor/editor-file-actions';
import { useEditorStore } from '@/stores/editor.store';
import { useEncodingPickerStore } from '@/plugins/editor-encoding/store';
import { acceptEncodingPick } from '@/plugins/editor-encoding/encoding-actions';
import { notify } from '@/notifications/notify';
import { openSearchMatch } from '@/panels/Search/search-store';

vi.mock('@/panels/Editor/editor-file-actions', async (orig) => ({
  ...(await orig<typeof import('@/panels/Editor/editor-file-actions')>()),
  openFileByPath: vi.fn(),
}));
vi.mock('@/lib/co-api', () => ({ coApi: { fs: { readFile: vi.fn(), writeFile: vi.fn() } } }));

const FILE = '/work/gbk.txt';
const CODES = ['FS_UNKNOWN_ENCODING', 'FS_NOT_UTF8', 'FS_FILE_TOO_LARGE'] as const;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(openFileByPath).mockReset();
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' } as Partial<ReturnType<typeof useEditorStore.getState>>);
  useEncodingPickerStore.getState().close();
});

describe('openFileInEditor 保留宿主错误码', () => {
  it.each(CODES)('%s 原样返回(不收窄成 EXCEPTION)', async (code) => {
    vi.mocked(openFileByPath).mockResolvedValue({ ok: false, code, message: `raw ${code}` });
    expect(await openFileInEditor(FILE, { line: 2 })).toEqual({ ok: false, code, message: `raw ${code}` });
  });

  it.each(CODES)('插件 API editor.openFile 遇 %s 仍收窄成 EXCEPTION(SDK 契约不变)', async (code) => {
    vi.mocked(openFileByPath).mockResolvedValue({ ok: false, code, message: 'm' });
    expect(await coApp.editor.openFile(FILE, { line: 2 })).toEqual({ ok: false, code: 'EXCEPTION', message: 'm' });
  });
});

describe('openFileInEditorOrNotify:与普通打开一致', () => {
  it('不是 UTF-8 → 不报失败,弹编码选择器;选定后按该编码打开并带上行号定位', async () => {
    const err = vi.spyOn(notify, 'error').mockImplementation(() => {});
    vi.mocked(openFileByPath).mockResolvedValueOnce({ ok: false, code: 'FS_UNKNOWN_ENCODING', message: 'x' });
    expect(await openFileInEditorOrNotify([FILE, { line: 2 }, { preview: true }, { clampToDocument: true }])).toBe(false);
    expect(err).not.toHaveBeenCalled();
    const req = useEncodingPickerStore.getState().request;
    expect(req).toMatchObject({ kind: 'open', name: 'gbk.txt' });

    vi.mocked(openFileByPath).mockResolvedValueOnce({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' });
    acceptEncodingPick(req!, 'gbk');
    await vi.waitFor(() => expect(openFileByPath).toHaveBeenCalledTimes(2));
    expect(vi.mocked(openFileByPath).mock.calls[1]![2]).toEqual({ preview: true, encoding: 'gbk', onSuperseded: expect.any(Function) });
    // 按编码重开也失败 → 照常提示(不再弹选择器)
    await vi.waitFor(() => expect(err).toHaveBeenCalledTimes(1));
  });

  it('搜索结果打开 GBK 文件的匹配 → 弹编码选择器(此前报「打开失败 …：file is not valid UTF-8」)', async () => {
    const err = vi.spyOn(notify, 'error').mockImplementation(() => {});
    vi.mocked(openFileByPath).mockResolvedValueOnce({ ok: false, code: 'FS_UNKNOWN_ENCODING', message: 'file is not valid UTF-8' });
    const file = { path: FILE, relPath: 'gbk.txt', matches: [{ line: 2, column: 1, length: 1, preview: 'x' }] };
    expect(await openSearchMatch(file as unknown as Parameters<typeof openSearchMatch>[0], 0)).toBe(false);
    expect(err).not.toHaveBeenCalled();
    expect(useEncodingPickerStore.getState().request).toMatchObject({ kind: 'open', name: 'gbk.txt' });
  });

  it.each([
    ['FS_NOT_UTF8', /二进制|binary|바이너리/],
    ['FS_FILE_TOO_LARGE', /过大|too large|너무 커서/],
  ] as const)('%s → 提示按界面语言的原因(不露主进程原文),不弹选择器', async (code, reason) => {
    const err = vi.spyOn(notify, 'error').mockImplementation(() => {});
    vi.mocked(openFileByPath).mockResolvedValue({ ok: false, code, message: 'file is binary: /work/gbk.txt' });
    expect(await openFileInEditorOrNotify([FILE, { line: 1 }])).toBe(false);
    expect(useEncodingPickerStore.getState().isOpen).toBe(false);
    expect(err).toHaveBeenCalledTimes(1);
    const text = String(err.mock.calls[0]![0]);
    expect(text).toMatch(reason);
    expect(text).toContain('gbk.txt');
    expect(text).not.toContain('file is binary');
  });
});
