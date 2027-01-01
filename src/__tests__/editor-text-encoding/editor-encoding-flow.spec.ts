// @vitest-environment jsdom
// 编辑器侧:tab 记住编码、按编码保存 / 读盘、通过编码重新打开 / 保存、更改行尾、打开非 UTF-8 文件弹编码选择器。
// 行为见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetLmApiForTest, captureLmApi } from '../../lib/co-api';
import {
  openFileByPath,
  reopenWithEncoding,
  revertFile,
  saveFile,
  type EditorFileDeps,
} from '../../panels/Editor/editor-file-actions';
import { findEditorFileTabById } from '../../panels/Editor/editor-tab-lookup';
import { convertLineEndings, lineEndingOf, readOptionsForTab } from '../../panels/Editor/editor-encoding';
import { clearRecentlyClosedEditors, popRecentlyClosedEditor } from '../../panels/Editor/recently-closed-editors';
import { createTab, useEditorStore, type EditorTab } from '../../stores/editor.store';
import { toFsReadFileResult, type FsReadFileResult } from '../../../electron/shared/fs-channels';
import { encodingPickItems } from '../../plugins/editor-encoding/encoding-picks';
import {
  acceptEncodingPick,
  changeLineEnding,
  dismissEncodingPick,
  openChangeEncoding,
  openChangeEol,
  runReopen,
} from '../../plugins/editor-encoding/encoding-actions';
import { registerEditorFocus } from '../../panels/Editor/editor-focus-registry';
import { useEncodingPickerStore } from '../../plugins/editor-encoding/store';
import { notifySaveFailed, openFileOrNotify, saveFailureReason } from '../../notifications/notify-open-failed';
import { failureOf } from '../../lib/failure-of';
import { saveTabAs } from '../../panels/Editor/save-as';
import { notify } from '../../notifications/notify';
import { registerEditorPanelActions, type EditorPanelActions } from '../../panels/Editor/editor-commands';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';

type ReadOpts = { readonly encoding?: TextEncodingId } | undefined;

/** 磁盘:path → { 文本, 编码 };readFile 按请求的编码「解码」(编码不符 → FS_UNKNOWN_ENCODING,模拟 GBK 自动识别失败)。 */
function diskFs(disk: Map<string, { text: string; encoding: TextEncodingId; autoDetectable: boolean }>) {
  const readFile = vi.fn(async (p: string, opts?: ReadOpts): Promise<FsReadFileResult> => {
    const f = disk.get(p);
    if (!f) return { ok: false, code: 'FS_NOT_FOUND', message: 'nf' };
    if (opts?.encoding === undefined && !f.autoDetectable) return { ok: false, code: 'FS_UNKNOWN_ENCODING', message: 'x' };
    const encoding = opts?.encoding ?? f.encoding;
    return encoding === 'utf8' ? { ok: true, data: f.text } : { ok: true, data: f.text, encoding };
  });
  const writeFile = vi.fn(async (p: string, content: string, opts?: { readonly encoding?: TextEncodingId }) => {
    if (opts?.encoding === 'gbk' && /\p{Extended_Pictographic}/u.test(content)) {
      return { ok: false as const, code: 'FS_UNENCODABLE', message: 'x' };
    }
    const prev = disk.get(p);
    disk.set(p, { text: content, encoding: opts?.encoding ?? 'utf8', autoDetectable: prev?.autoDetectable ?? true });
    return { ok: true as const, data: undefined };
  });
  return { readFile, writeFile };
}

let disk: Map<string, { text: string; encoding: TextEncodingId; autoDetectable: boolean }>;
let fs: ReturnType<typeof diskFs>;
let deps: EditorFileDeps;

beforeEach(() => {
  disk = new Map();
  fs = diskFs(disk);
  deps = { fs };
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' });
  _resetLmApiForTest();
  Object.defineProperty(window, 'api', { value: { fs }, writable: true, configurable: true });
  captureLmApi();
  useEncodingPickerStore.getState().close();
  useEncodingPickerStore.getState().setConfirmReopen(null);
  clearRecentlyClosedEditors();
});
afterEach(() => {
  delete (window as { api?: unknown }).api;
  vi.restoreAllMocks();
});

const tabOf = (id: string): EditorTab => findEditorFileTabById(useEditorStore.getState().tabs, id)!;

describe('tab 记住磁盘编码,保存按它写回', () => {
  it('打开 UTF-16 LE 文件 → tab.encoding = utf16le(未选定);保存带 encoding;UTF-8 文件保存载荷不变', async () => {
    disk.set('/w/a.txt', { text: 'x\r\n', encoding: 'utf16le', autoDetectable: true });
    disk.set('/w/b.txt', { text: 'y', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    await openFileByPath('/w/b.txt', deps);
    expect(tabOf('/w/a.txt')).toMatchObject({ encoding: 'utf16le' });
    expect(tabOf('/w/a.txt').encodingPinned).toBeUndefined();
    expect('encoding' in tabOf('/w/b.txt')).toBe(false);
    useEditorStore.getState().updateContent('/w/a.txt', 'x!\r\n');
    useEditorStore.getState().updateContent('/w/b.txt', 'y!');
    expect((await saveFile('/w/a.txt', deps)).ok).toBe(true);
    expect((await saveFile('/w/b.txt', deps)).ok).toBe(true);
    expect(fs.writeFile).toHaveBeenCalledWith('/w/a.txt', 'x!\r\n', { encoding: 'utf16le' });
    expect(fs.writeFile).toHaveBeenCalledWith('/w/b.txt', 'y!');
    // 未选定编码:保存前比对按自动识别读(不带 encoding)
    expect(fs.readFile).toHaveBeenCalledWith('/w/a.txt');
  });

  it('以 GBK 打开(选定)→ 保存前比对 / 还原都按 GBK 读,保存按 GBK 写', async () => {
    disk.set('/w/g.txt', { text: '中文', encoding: 'gbk', autoDetectable: false });
    expect((await openFileByPath('/w/g.txt', deps)).ok).toBe(false); // 自动识别失败
    expect((await openFileByPath('/w/g.txt', deps, { encoding: 'gbk' })).ok).toBe(true);
    expect(tabOf('/w/g.txt')).toMatchObject({ encoding: 'gbk', encodingPinned: true, content: '中文' });
    useEditorStore.getState().updateContent('/w/g.txt', '中文改');
    fs.readFile.mockClear();
    expect((await saveFile('/w/g.txt', deps)).ok).toBe(true);
    expect(fs.readFile).toHaveBeenCalledWith('/w/g.txt', { encoding: 'gbk' });
    expect(fs.writeFile).toHaveBeenLastCalledWith('/w/g.txt', '中文改', { encoding: 'gbk' });
    useEditorStore.getState().updateContent('/w/g.txt', 'dirty');
    expect((await revertFile('/w/g.txt', deps)).ok).toBe(true);
    expect(tabOf('/w/g.txt')).toMatchObject({ content: '中文改', dirty: false, encoding: 'gbk', encodingPinned: true });
  });

  // UTF-8 tab 的文首是 U+FEFF(粘贴带 BOM 的文本):写出的字节自动识别读回是「UTF-8 with BOM + 其后文字」,与 tab 等价;
  // 此前之后每次整读比对都误报「磁盘已更改」
  it('UTF-8 tab 文首 U+FEFF 保存后再保存:磁盘读回 utf8bom + 其后文字视为未变', async () => {
    disk.set('/w/b.txt', { text: 'abc', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/b.txt', deps);
    useEditorStore.getState().updateContent('/w/b.txt', '\uFEFFabc');
    expect((await saveFile('/w/b.txt', deps)).ok).toBe(true);
    disk.set('/w/b.txt', { text: 'abc', encoding: 'utf8bom', autoDetectable: true }); // 真实编解码的读回
    useEditorStore.getState().updateContent('/w/b.txt', '\uFEFFabcd');
    expect((await saveFile('/w/b.txt', deps)).ok).toBe(true);
  });

  // 第一百二十轮 B 组:保存前比对此前只比解码后的文字 —— 外部只加 / 去 BOM、转 UTF-16(文字不变)时 ⌘S 不提示,
  // 按 tab 原编码写回,把外部改的编码悄悄改回。VSCode validateWriteFile 比磁盘字节(mtime 变新且大小变 → FILE_MODIFIED_SINCE)。
  it.each([
    ['UTF-8 → UTF-8 with BOM', 'utf8', 'utf8bom'],
    ['UTF-8 → UTF-16 LE', 'utf8', 'utf16le'],
    ['UTF-8 with BOM → UTF-8(去掉 BOM)', 'utf8bom', 'utf8'],
  ] as const)('脏 tab 的文件被外部只改编码(%s,文字不变)→ 保存报 EDITOR_DISK_CHANGED,不写', async (_n, from, to) => {
    disk.set('/w/e.ts', { text: 'const a = 1;\n', encoding: from, autoDetectable: true });
    await openFileByPath('/w/e.ts', deps);
    useEditorStore.getState().updateContent('/w/e.ts', '//x\nconst a = 1;\n');
    disk.set('/w/e.ts', { text: 'const a = 1;\n', encoding: to, autoDetectable: true });
    fs.writeFile.mockClear();
    expect(await saveFile('/w/e.ts', deps)).toMatchObject({ ok: false, code: 'EDITOR_DISK_CHANGED' });
    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(tabOf('/w/e.ts').dirty).toBe(true);
    expect(disk.get('/w/e.ts')).toMatchObject({ encoding: to });
    // 用户确认覆盖(force)→ 按 tab 的编码写回
    expect((await saveFile('/w/e.ts', deps, { force: true })).ok).toBe(true);
    expect(disk.get('/w/e.ts')).toMatchObject({ text: '//x\nconst a = 1;\n', encoding: from });
  });

  it('编码与文字都没变 → 照常保存(UTF-16 LE / 选定 GBK 都不误报)', async () => {
    disk.set('/w/u.txt', { text: 'u', encoding: 'utf16le', autoDetectable: true });
    disk.set('/w/g.txt', { text: '中', encoding: 'gbk', autoDetectable: false });
    await openFileByPath('/w/u.txt', deps);
    await openFileByPath('/w/g.txt', deps, { encoding: 'gbk' });
    useEditorStore.getState().updateContent('/w/u.txt', 'u2');
    useEditorStore.getState().updateContent('/w/g.txt', '中2');
    expect((await saveFile('/w/u.txt', deps)).ok).toBe(true);
    expect((await saveFile('/w/g.txt', deps)).ok).toBe(true);
  });
});

describe('通过编码保存 / 重新打开', () => {
  it('通过编码保存成功 → tab 改为该编码并选定;表示不了的字符 → FS_UNENCODABLE,不写,编码与脏态不变', async () => {
    disk.set('/w/a.txt', { text: '中文', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    expect((await saveFile('/w/a.txt', deps, { encoding: 'gbk' })).ok).toBe(true);
    expect(fs.writeFile).toHaveBeenLastCalledWith('/w/a.txt', '中文', { encoding: 'gbk' });
    expect(tabOf('/w/a.txt')).toMatchObject({ encoding: 'gbk', encodingPinned: true });

    useEditorStore.getState().updateContent('/w/a.txt', '中文😀');
    const r = await saveFile('/w/a.txt', deps, { encoding: 'gbk' });
    expect(r).toMatchObject({ ok: false, code: 'FS_UNENCODABLE' });
    expect(disk.get('/w/a.txt')!.text).toBe('中文');
    expect(tabOf('/w/a.txt')).toMatchObject({ encoding: 'gbk', dirty: true, content: '中文😀' });
  });

  it('通过编码重新打开:按所选编码重读,丢弃未保存修改并选定编码;读失败 tab 不变', async () => {
    disk.set('/w/a.txt', { text: 'abc', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    useEditorStore.getState().updateContent('/w/a.txt', 'abc edited');
    expect((await reopenWithEncoding('/w/a.txt', 'windows1252', deps)).ok).toBe(true);
    expect(fs.readFile).toHaveBeenLastCalledWith('/w/a.txt', { encoding: 'windows1252' });
    expect(tabOf('/w/a.txt')).toMatchObject({ content: 'abc', dirty: false, encoding: 'windows1252', encodingPinned: true });
    expect(readOptionsForTab(tabOf('/w/a.txt'))).toEqual({ encoding: 'windows1252' });

    fs.readFile.mockResolvedValueOnce({ ok: false, code: 'FS_DECODE_FAILED', message: 'x' });
    expect(await reopenWithEncoding('/w/a.txt', 'shiftjis', deps)).toMatchObject({ ok: false, code: 'FS_DECODE_FAILED' });
    expect(tabOf('/w/a.txt')).toMatchObject({ encoding: 'windows1252' });
  });

  it('外部同步 reloadFromDisk:干净 tab 随读盘更新编码;脏 tab 不重载也不改编码', () => {
    const store = useEditorStore.getState();
    store.openTab(createTab('/w/c.txt', 'same'));
    store.reloadFromDisk('/w/c.txt', 'same', undefined, { encoding: 'utf8bom' });
    expect(tabOf('/w/c.txt')).toMatchObject({ content: 'same', encoding: 'utf8bom' });
    store.updateContent('/w/c.txt', 'mine');
    store.reloadFromDisk('/w/c.txt', 'theirs', undefined, { encoding: 'utf16le' });
    expect(tabOf('/w/c.txt')).toMatchObject({ content: 'mine', encoding: 'utf8bom' });
  });

  it('选定的编码随 ⇧⌘T 最近关闭条目保留', () => {
    const store = useEditorStore.getState();
    store.openTab({ ...createTab('/w/g.txt', '中', undefined, 'gbk'), encodingPinned: true });
    store.closeTab('/w/g.txt');
    expect(popRecentlyClosedEditor()).toMatchObject({ path: '/w/g.txt', encoding: 'gbk' });
  });
});

describe('preload 读结果的编码字段', () => {
  it('utf8 / 缺省不带;合法编码透传;未知编码 → 失败(不按 UTF-8 理解别的编码)', () => {
    expect(toFsReadFileResult({ ok: true, data: { content: 'a', encoding: 'utf8' } }, 100)).toEqual({ ok: true, data: 'a' });
    expect(toFsReadFileResult({ ok: true, data: { content: 'a', encoding: 'gbk' } }, 100)).toEqual({
      ok: true,
      data: 'a',
      encoding: 'gbk',
    });
    const bad = toFsReadFileResult({ ok: true, data: { content: 'a', encoding: 'ebcdic' as TextEncodingId } }, 100);
    expect(bad.ok).toBe(false);
  });
});

describe('更改行尾序列', () => {
  it('行尾判定与整篇转换', () => {
    expect(lineEndingOf('a\r\nb\r\n')).toBe('CRLF');
    expect(lineEndingOf('a\nb')).toBe('LF');
    // 混合按多数(VSCode PieceTreeTextBufferBuilder._getEOL:CR 类 = CR + CRLF,超过全部换行一半才是 CRLF;各半 → LF)
    expect(lineEndingOf('a\r\nb\n')).toBe('LF');
    expect(lineEndingOf('a\r\nb\r\nc\n')).toBe('CRLF');
    expect(lineEndingOf('a\rb\r\nc\n')).toBe('CRLF');
    expect(lineEndingOf('a\rb\nc\n')).toBe('LF');
    // 只含 CR(VSCode 没有 CR 行尾):CRLF
    expect(lineEndingOf('a\rb\rc')).toBe('CRLF');
    expect(lineEndingOf('abc')).toBe('LF');
    expect(convertLineEndings('a\nb\r\nc\rd', 'CRLF')).toBe('a\r\nb\r\nc\r\nd');
    expect(convertLineEndings('a\r\nb\r\n', 'LF')).toBe('a\nb\n');
  });

  it('切到 CRLF → tab 变脏,保存写回 CRLF', async () => {
    disk.set('/w/a.txt', { text: 'a\nb\n', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    changeLineEnding('/w/a.txt', 'CRLF');
    expect(tabOf('/w/a.txt')).toMatchObject({ content: 'a\r\nb\r\n', dirty: true });
    await saveFile('/w/a.txt', deps);
    expect(disk.get('/w/a.txt')!.text).toBe('a\r\nb\r\n');
  });
});

describe('编码 / 行尾选择器', () => {
  it('第一步两项;重新打开不列 UTF-8 with BOM(utf8bom 的 tab 选中 UTF-8);保存列出全部;行尾选中当前', () => {
    expect(encodingPickItems({ kind: 'action', tabId: 't' }).items.map((i) => i.id)).toEqual(['reopen', 'save']);
    const reopen = encodingPickItems({ kind: 'reopen', tabId: 't' }, { encoding: 'utf8bom' });
    expect(reopen.items.map((i) => i.id)).not.toContain('utf8bom');
    expect(reopen.items[reopen.selectedIndex]!.id).toBe('utf8');
    expect(reopen.items.map((i) => i.id)).toEqual(expect.arrayContaining(['gbk', 'gb18030', 'cp950', 'shiftjis', 'eucjp', 'euckr', 'windows1252', 'iso88591']));
    const save = encodingPickItems({ kind: 'save', tabId: 't' }, { encoding: 'utf16le' });
    expect(save.items.map((i) => i.id)).toContain('utf8bom');
    expect(save.items[save.selectedIndex]!.label).toBe('UTF-16 LE');
    const eol = encodingPickItems({ kind: 'eol', tabId: 't' }, { eol: 'CRLF' });
    expect(eol.items.map((i) => i.id)).toEqual(['LF', 'CRLF']);
    expect(eol.selectedIndex).toBe(1);
  });

  it('脏 tab 选「通过编码重新打开」→ 先要求确认,不读盘;干净 tab 直接按编码重读', async () => {
    disk.set('/w/a.txt', { text: 'abc', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    useEditorStore.getState().updateContent('/w/a.txt', 'edited');
    fs.readFile.mockClear();
    acceptEncodingPick({ kind: 'reopen', tabId: '/w/a.txt' }, 'iso88591');
    expect(useEncodingPickerStore.getState().confirmReopen).toEqual({ tabId: '/w/a.txt', encoding: 'iso88591' });
    expect(fs.readFile).not.toHaveBeenCalled();

    useEditorStore.getState().updateContent('/w/a.txt', 'abc');
    useEncodingPickerStore.getState().setConfirmReopen(null);
    acceptEncodingPick({ kind: 'reopen', tabId: '/w/a.txt' }, 'iso88591');
    await vi.waitFor(() => expect(tabOf('/w/a.txt').encoding).toBe('iso88591'));
    expect(fs.readFile).toHaveBeenCalledWith('/w/a.txt', { encoding: 'iso88591' });
    expect(useEncodingPickerStore.getState().confirmReopen).toBeNull();
  });

  it('选「通过编码保存」+ GBK 遇 emoji → 提示无法表示,文件不变', async () => {
    disk.set('/w/a.txt', { text: 'hi😀', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    const err = vi.spyOn(notify, 'error').mockImplementation(() => {});
    acceptEncodingPick({ kind: 'save', tabId: '/w/a.txt' }, 'gbk');
    await vi.waitFor(() => expect(err).toHaveBeenCalled());
    expect(err.mock.calls[0]![0]).toContain('Simplified Chinese (GBK)');
    // 同其它保存失败提示:同一文件只留最新一条(replaceKey)
    expect(err.mock.calls[0]![1]).toEqual({ code: 'FS_UNENCODABLE', replaceKey: 'editor.save-failed:/w/a.txt' });
    expect(disk.get('/w/a.txt')).toMatchObject({ text: 'hi😀', encoding: 'utf8' });
    expect(tabOf('/w/a.txt').encoding).toBeUndefined();
    // 表示不了的字符不记待写编码(只提示,编码不变 —— 登记差异)
    expect(tabOf('/w/a.txt').pendingEncoding).toBeUndefined();
    expect(tabOf('/w/a.txt').dirty).toBe(false);
  });
});

// 第一百七十四轮 B 组:从状态栏点行尾 / 编码 / 缩进项选定后焦点停在状态栏按钮。VSCode ChangeEOLAction / ChangeEncodingAction /
// showIndentationPicker 选定后都 activeTextEditorControl.focus();ChangeEOLAction 取消同样聚焦编辑器,ChangeEncodingAction 取消直接返回
//(Quick Input 把焦点还给打开前的元素)。BDD: src/__tests__/editor-text-encoding/README.md
describe('选定后焦点交回编辑器', () => {
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
  let focus: ReturnType<typeof vi.fn<() => void>>;
  let unregister: () => void;
  beforeEach(async () => {
    disk.set('/w/a.txt', { text: 'a\nb\n', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    focus = vi.fn<() => void>();
    unregister = registerEditorFocus('/w/a.txt', focus, useEditorStore.getState().activeGroupId);
  });
  afterEach(() => unregister());

  it('选行尾 → 改行尾并在下一帧聚焦该 tab 的编辑器', async () => {
    acceptEncodingPick({ kind: 'eol', tabId: '/w/a.txt' }, 'CRLF');
    expect(tabOf('/w/a.txt').content).toBe('a\r\nb\r\n');
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('行尾选择器取消(Esc / 点遮罩)→ 同样聚焦编辑器;编码第一步取消 → 不聚焦(焦点由选择器还给打开前的元素)', async () => {
    useEncodingPickerStore.getState().show({ kind: 'eol', tabId: '/w/a.txt' });
    dismissEncodingPick();
    expect(useEncodingPickerStore.getState().isOpen).toBe(false);
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);

    useEncodingPickerStore.getState().show({ kind: 'action', tabId: '/w/a.txt' });
    dismissEncodingPick();
    expect(useEncodingPickerStore.getState().isOpen).toBe(false);
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('通过编码保存 / 通过编码重新打开(干净 tab)选定 → 聚焦编辑器;第一步选动作不聚焦', async () => {
    acceptEncodingPick({ kind: 'action', tabId: '/w/a.txt' }, 'save');
    await nextFrame();
    expect(focus).not.toHaveBeenCalled();
    acceptEncodingPick({ kind: 'save', tabId: '/w/a.txt' }, 'utf16le');
    await vi.waitFor(() => expect(tabOf('/w/a.txt').encoding).toBe('utf16le'));
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);
    acceptEncodingPick({ kind: 'reopen', tabId: '/w/a.txt' }, 'iso88591');
    await vi.waitFor(() => expect(tabOf('/w/a.txt').encoding).toBe('iso88591'));
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(2);
  });

  // 第一百七十五轮:干净 tab 选当前编码(无需重读)提前返回、漏了聚焦(VSCode ChangeEncodingAction 末尾无条件 focus)
  it('干净 tab 通过编码重新打开选当前编码 → 不重读,同样聚焦编辑器', async () => {
    fs.readFile.mockClear();
    acceptEncodingPick({ kind: 'reopen', tabId: '/w/a.txt' }, 'utf8');
    await nextFrame();
    expect(fs.readFile).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  // 第一百七十五轮:聚焦缺省用活动编辑器组;活动组在 popout 子窗时,主窗状态栏发起的选择把焦点给了子窗里同一文件的那份(或焦点留在
  // 状态栏)。状态栏发起 → 聚焦状态栏所显示的组(发起时记下)。
  it('状态栏发起(带所显示的组):活动组在 popout 子窗、那里也开着同一文件 → 仍聚焦状态栏所显示的组', async () => {
    const shown = useEditorStore.getState().activeGroupId;
    const popoutFocus = vi.fn<() => void>();
    const unregisterPopout = registerEditorFocus('/w/a.txt', popoutFocus, 'editor:2');
    useEditorStore.setState({ activeGroupId: 'editor:2' });
    try {
      openChangeEol('/w/a.txt', shown);
      acceptEncodingPick(useEncodingPickerStore.getState().request!, 'CRLF');
      await nextFrame();
      openChangeEol('/w/a.txt', shown);
      dismissEncodingPick();
      await nextFrame();
      openChangeEncoding('/w/a.txt', shown);
      acceptEncodingPick(useEncodingPickerStore.getState().request!, 'save');
      acceptEncodingPick(useEncodingPickerStore.getState().request!, 'utf16le');
      await vi.waitFor(() => expect(tabOf('/w/a.txt').encoding).toBe('utf16le'));
      await nextFrame();
      openChangeEncoding('/w/a.txt', shown);
      acceptEncodingPick(useEncodingPickerStore.getState().request!, 'reopen');
      useEditorStore.getState().updateContent('/w/a.txt', 'edited');
      acceptEncodingPick(useEncodingPickerStore.getState().request!, 'iso88591');
      const confirm = useEncodingPickerStore.getState().confirmReopen!;
      await runReopen(confirm.tabId, confirm.encoding, confirm.groupId);
      await nextFrame();
      expect(focus).toHaveBeenCalledTimes(4);
      expect(popoutFocus).not.toHaveBeenCalled();
    } finally {
      useEditorStore.setState({ activeGroupId: shown });
      unregisterPopout();
    }
  });

  it('脏 tab 通过编码重新打开:确认后才聚焦(取消确认不动焦点,VSCode 同)', async () => {
    useEditorStore.getState().updateContent('/w/a.txt', 'edited');
    acceptEncodingPick({ kind: 'reopen', tabId: '/w/a.txt' }, 'iso88591');
    await nextFrame();
    expect(focus).not.toHaveBeenCalled();
    await runReopen('/w/a.txt', 'iso88591');
    await nextFrame();
    expect(focus).toHaveBeenCalledTimes(1);
  });
});

// 第一百三十二轮 B 组:「通过编码保存」遇写保护此前只弹提示,之后 ⌘S 覆盖写回旧编码。VSCode setEncodingInternal(Encode):
// updatePreferredEncoding + setDirty(true) 后保存,写保护给带 Overwrite 的保存错误,覆盖按新编码写。
// 第一百七十四轮 B 组:其它写入失败(目录被删 / 无权限 / IO)此前只弹无按钮提示,所选编码丢弃、tab 不脏,之后 ⌘S 仍按旧编码写。
// VSCode setEncodingInternal 先 updatePreferredEncoding + setDirty 再保存,失败保持脏与新编码,一般错误给 Retry / Save As…
//(同 ⌘S:由编辑器组面板的保存流程 onSaveFailed 提示并附按钮,重试按待写编码写)。
describe('通过编码保存遇写保护 / 磁盘已被修改 / 其它写入失败', () => {
  it.each(['FS_READONLY', 'EDITOR_DISK_CHANGED', 'FS_NOT_FOUND', 'FS_DENIED', 'FS_IO'] as const)(
    '%s → 所选编码记为待写并置脏、交给编辑器组面板的保存流程(覆盖确认 / 另存为… 重试);之后的保存按所选编码写,写成后成为 tab 的编码',
    async (code) => {
      disk.set('/w/a.txt', { text: 'hi', encoding: 'utf8', autoDetectable: true });
      await openFileByPath('/w/a.txt', deps);
      const realWrite = fs.writeFile.getMockImplementation()!;
      fs.writeFile.mockImplementationOnce(async () => ({ ok: false as const, code, message: 'x' }));
      if (code === 'EDITOR_DISK_CHANGED') fs.writeFile.mockImplementationOnce(realWrite);
      const saveTabForSaveAll = vi.fn(async () => true);
      const unregister = registerEditorPanelActions({ saveTabForSaveAll } as unknown as EditorPanelActions);
      const err = vi.spyOn(notify, 'error').mockImplementation(() => {});
      try {
        acceptEncodingPick({ kind: 'save', tabId: '/w/a.txt' }, 'utf16le');
        await vi.waitFor(() => expect(saveTabForSaveAll).toHaveBeenCalledWith('/w/a.txt', true));
      } finally {
        unregister();
      }
      expect(err).not.toHaveBeenCalled();
      expect(tabOf('/w/a.txt')).toMatchObject({ pendingEncoding: 'utf16le', dirty: true, content: 'hi' });
      expect(tabOf('/w/a.txt').encoding).toBeUndefined(); // 磁盘编码不变(保存前比对仍按它读)

      // 覆盖确认 / ⌘S:按所选编码写
      fs.writeFile.mockClear();
      expect((await saveFile('/w/a.txt', deps, { force: true, overwriteReadonly: true })).ok).toBe(true);
      expect(fs.writeFile).toHaveBeenLastCalledWith('/w/a.txt', 'hi', { overwriteReadonly: true, encoding: 'utf16le' });
      expect(tabOf('/w/a.txt')).toMatchObject({ encoding: 'utf16le', encodingPinned: true, dirty: false });
      expect(tabOf('/w/a.txt').pendingEncoding).toBeUndefined();
    },
  );

  // 第一百七十五轮:写入上限按编码后字节算(UTF-16 约翻倍),FS_FILE_TOO_LARGE 由所选编码决定;此前同其它写入失败记下待写编码并置脏,
  // 之后每次 ⌘S / 自动保存都按它写、反复失败。同表示不了的字符:不记待写编码、不置脏,只提示(保存失败提示「文件过大」)。
  it('FS_FILE_TOO_LARGE → 不记待写编码、不置脏、不交给保存流程,只提示;之后按磁盘编码保存', async () => {
    disk.set('/w/a.txt', { text: 'hi', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    fs.writeFile.mockImplementationOnce(async () => ({ ok: false as const, code: 'FS_FILE_TOO_LARGE', message: 'x' }));
    const saveTabForSaveAll = vi.fn(async () => true);
    const unregister = registerEditorPanelActions({ saveTabForSaveAll } as unknown as EditorPanelActions);
    const err = vi.spyOn(notify, 'error').mockImplementation(() => {});
    try {
      acceptEncodingPick({ kind: 'save', tabId: '/w/a.txt' }, 'utf16le');
      await vi.waitFor(() => expect(err).toHaveBeenCalled());
    } finally {
      unregister();
    }
    expect(saveTabForSaveAll).not.toHaveBeenCalled();
    expect(err.mock.calls[0]![1]).toMatchObject({ code: 'FS_FILE_TOO_LARGE' });
    expect(tabOf('/w/a.txt').pendingEncoding).toBeUndefined();
    expect(tabOf('/w/a.txt')).toMatchObject({ dirty: false, content: 'hi' });
    fs.writeFile.mockClear();
    expect((await saveFile('/w/a.txt', deps, { force: true })).ok).toBe(true);
    expect(fs.writeFile).toHaveBeenLastCalledWith('/w/a.txt', 'hi');
  });

  // 同族兄弟入口:磁盘已被修改时记下的待写编码,覆盖写 / 原路径另存为遇 FS_FILE_TOO_LARGE → 同 FS_UNENCODABLE 丢弃待写编码
  it.each(['overwrite', 'save-as'] as const)(
    '待写编码写时遇 FS_FILE_TOO_LARGE(%s)→ 丢弃待写编码、不再脏',
    async (via) => {
      disk.set('/w/a.txt', { text: 'hi', encoding: 'utf8', autoDetectable: true });
      await openFileByPath('/w/a.txt', deps);
      useEditorStore.getState().setPendingEncoding('/w/a.txt', 'utf16le');
      expect(tabOf('/w/a.txt')).toMatchObject({ pendingEncoding: 'utf16le', dirty: true });
      fs.writeFile.mockImplementationOnce(async () => ({ ok: false as const, code: 'FS_FILE_TOO_LARGE', message: 'x' }));
      const r =
        via === 'overwrite'
          ? await saveFile('/w/a.txt', deps, { force: true })
          : await saveTabAs('/w/a.txt', {
              showSaveDialog: async () => ({ ok: true, data: '/w/a.txt' }),
              writeFile: fs.writeFile,
              copyFile: async () => ({ ok: true, data: undefined }),
              readFile: async () => ({ ok: false, code: 'FS_IO', message: 'unused' }),
            });
      expect(r).toMatchObject({ ok: false, code: 'FS_FILE_TOO_LARGE' });
      expect(tabOf('/w/a.txt').pendingEncoding).toBeUndefined();
      expect(tabOf('/w/a.txt').dirty).toBe(false);
    },
  );

  // 第一百三十三轮:磁盘已被外部修改在渲染端比对阶段就返回,所选编码没经主进程的可编码检查就记成待写;覆盖写 FS_UNENCODABLE 后
  // pendingEncoding 仍是 GBK,之后 ⌘S / 自动保存反复失败。登记的差异是「表示不了的字符只提示、编码不变」。
  it('磁盘已被修改时选的编码表示不了内容:覆盖写 FS_UNENCODABLE → 丢弃待写编码(不再脏),之后按磁盘编码保存', async () => {
    disk.set('/w/a.txt', { text: 'hi😀', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    fs.writeFile.mockImplementationOnce(async () => ({ ok: false as const, code: 'EDITOR_DISK_CHANGED', message: 'x' }));
    // 编辑器组面板的覆盖确认:用户选「覆盖」→ 强制保存
    let overwrite: Awaited<ReturnType<typeof saveFile>> | undefined;
    const saveTabForSaveAll = vi.fn(async (tabId: string) => {
      overwrite = await saveFile(tabId, deps, { force: true });
      return overwrite.ok;
    });
    const unregister = registerEditorPanelActions({ saveTabForSaveAll } as unknown as EditorPanelActions);
    vi.spyOn(notify, 'error').mockImplementation(() => {});
    try {
      acceptEncodingPick({ kind: 'save', tabId: '/w/a.txt' }, 'gbk');
      await vi.waitFor(() => expect(overwrite).toBeDefined());
    } finally {
      unregister();
    }
    expect(overwrite).toMatchObject({ ok: false, code: 'FS_UNENCODABLE' });
    // 第一百三十四轮:待写编码已丢弃、状态栏回到磁盘编码 —— 保存失败提示须写出实际尝试写入的编码,否则读起来像磁盘编码表示不了
    const err = vi.mocked(notify.error);
    err.mockClear();
    notifySaveFailed('a.txt', overwrite as Extract<typeof overwrite, { ok: false }>, undefined, '/w/a.txt');
    expect(err.mock.calls[0]![0]).toContain('Simplified Chinese (GBK)');
    expect(tabOf('/w/a.txt').pendingEncoding).toBeUndefined();
    expect(tabOf('/w/a.txt')).toMatchObject({ dirty: false, content: 'hi😀' });
    expect(tabOf('/w/a.txt').encoding).toBeUndefined();
    fs.writeFile.mockClear();
    expect((await saveFile('/w/a.txt', deps, { force: true })).ok).toBe(true);
    expect(fs.writeFile).toHaveBeenLastCalledWith('/w/a.txt', 'hi😀');
  });

  // 第一百三十三轮:不脏时「通过编码重新打开」选磁盘编码按 tab.encoding 判「编码没变」→ 空操作,待写编码留着。
  // VSCode isNewEncoding 与 preferredEncoding(待写)比较:不同 → 按所选编码重读,待写编码随之丢弃。
  it('有待写编码且不脏时「通过编码重新打开」选磁盘编码 → 按它重读并丢弃待写编码', async () => {
    disk.set('/w/a.txt', { text: 'hi', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    useEditorStore.getState().setPendingEncoding('/w/a.txt', 'gbk');
    useEditorStore.getState().updateContent('/w/a.txt', 'edited');
    useEditorStore.getState().updateContent('/w/a.txt', 'hi');
    expect(tabOf('/w/a.txt')).toMatchObject({ pendingEncoding: 'gbk', dirty: false });
    fs.readFile.mockClear();
    acceptEncodingPick({ kind: 'reopen', tabId: '/w/a.txt' }, 'utf8');
    await vi.waitFor(() => expect(tabOf('/w/a.txt').pendingEncoding).toBeUndefined());
    expect(fs.readFile).toHaveBeenCalledWith('/w/a.txt', { encoding: 'utf8' });
    expect(useEncodingPickerStore.getState().confirmReopen).toBeNull();
  });

  it('待写的编码在还原时丢弃(不再脏,之后按磁盘编码保存)', async () => {
    disk.set('/w/a.txt', { text: 'hi', encoding: 'utf8', autoDetectable: true });
    await openFileByPath('/w/a.txt', deps);
    useEditorStore.getState().setPendingEncoding('/w/a.txt', 'gbk');
    expect(tabOf('/w/a.txt')).toMatchObject({ pendingEncoding: 'gbk', dirty: true });
    expect((await revertFile('/w/a.txt', deps)).ok).toBe(true);
    expect(tabOf('/w/a.txt').pendingEncoding).toBeUndefined();
    expect(tabOf('/w/a.txt').dirty).toBe(false);
    fs.writeFile.mockClear();
    expect((await saveFile('/w/a.txt', deps)).ok).toBe(true);
    expect(fs.writeFile).toHaveBeenLastCalledWith('/w/a.txt', 'hi');
  });

  // 第一百三十四轮:FS_UNENCODABLE 的提示各入口统一写出实际尝试写入的编码(复用「通过编码保存」的「无法用 {encoding} 表示」文案)
  it('FS_UNENCODABLE:⌘S / 另存为 / 自动保存的失败结果带上尝试写入的编码,提示写出它;未带编码时回退通用文案', async () => {
    disk.set('/w/g.txt', { text: '中文', encoding: 'gbk', autoDetectable: true });
    await openFileByPath('/w/g.txt', deps);
    useEditorStore.getState().updateContent('/w/g.txt', '中文😀');
    const saved = await saveFile('/w/g.txt', deps);
    expect(saved).toMatchObject({ ok: false, code: 'FS_UNENCODABLE', details: { encoding: 'gbk' } });
    const failure = saved as Extract<typeof saved, { ok: false }>;
    expect(saveFailureReason(failure)).toContain('Simplified Chinese (GBK)');
    // 自动保存:失败结果经 failureOf 转成提示用的失败描述,编码随之保留
    expect(saveFailureReason(failureOf(failure))).toContain('Simplified Chinese (GBK)');

    const asResult = await saveTabAs('/w/g.txt', {
      showSaveDialog: async () => ({ ok: true, data: '/w/h.txt' }),
      writeFile: fs.writeFile,
      copyFile: async () => ({ ok: true, data: undefined }),
      readFile: async () => ({ ok: false, code: 'FS_IO', message: 'unused' }),
    });
    expect(asResult).toMatchObject({ ok: false, code: 'FS_UNENCODABLE', details: { encoding: 'gbk' } });

    const generic = saveFailureReason({ code: 'FS_UNENCODABLE', message: 'x' });
    expect(generic).not.toContain('GBK');
    expect(generic.length).toBeGreaterThan(0);
  });
});

describe('打开非 UTF-8 文件:弹编码选择器', () => {
  it('FS_UNKNOWN_ENCODING 且给了按编码打开 → 不弹打开失败,选择器列出编码;选定后按该编码打开', async () => {
    disk.set('/w/g.txt', { text: '中文', encoding: 'gbk', autoDetectable: false });
    const err = vi.spyOn(notify, 'error').mockImplementation(() => {});
    const opened = await openFileOrNotify(
      () => openFileByPath('/w/g.txt', deps),
      'g.txt',
      undefined,
      (encoding) => openFileByPath('/w/g.txt', deps, { encoding }),
    );
    expect(opened).toBe(false);
    expect(err).not.toHaveBeenCalled();
    const req = useEncodingPickerStore.getState().request;
    expect(useEncodingPickerStore.getState().isOpen).toBe(true);
    expect(req).toMatchObject({ kind: 'open', name: 'g.txt' });
    acceptEncodingPick(req!, 'gbk');
    await vi.waitFor(() => expect(tabOf('/w/g.txt')).toMatchObject({ content: '中文', encoding: 'gbk', encodingPinned: true }));
    expect(useEncodingPickerStore.getState().isOpen).toBe(false);
  });

  it('二进制(FS_NOT_UTF8)照常提示打开失败,不弹选择器', async () => {
    const err = vi.spyOn(notify, 'error').mockImplementation(() => {});
    fs.readFile.mockResolvedValueOnce({ ok: false, code: 'FS_NOT_UTF8', message: 'bin' });
    await openFileOrNotify(() => openFileByPath('/w/bin', deps), 'bin', undefined, () => openFileByPath('/w/bin', deps));
    expect(err).toHaveBeenCalledTimes(1);
    expect(useEncodingPickerStore.getState().isOpen).toBe(false);
  });
});
