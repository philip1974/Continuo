// @vitest-environment jsdom
// 打开图片文件 → 只读图片视图(不读成文本);⌘S no-op;超限提示;外部修改按 stat 指纹重载;视图可聚焦且有名称。
// 行为见同目录 README。被测:editor-file-actions / editor-file-deps / editor-image / ImageViewer / EditorPanel / useExternalFileSync。
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { openFileByPath, saveFile } from '../../panels/Editor/editor-file-actions';
import { editorFileDeps } from '../../panels/Editor/editor-file-deps';
import { requestEditorFocus } from '../../panels/Editor/editor-focus-registry';
import { useExternalFileSync } from '../../panels/Editor/useExternalFileSync';
import { focusPanelContent } from '../../shell/dock/panel-focus';
import type { DockviewPanelApi } from 'dockview-react';
import { t } from '../../i18n';
import { localizeErrorByCode } from '../../lib/localize-error';
import { detectPlatform } from '../../plugins/command-palette/format-hotkey';

const MOD = detectPlatform() === 'mac' ? { metaKey: true } : { ctrlKey: true };

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  stat: vi.fn(),
  readImage: vi.fn(),
  dirChanged: [] as Array<(dir: string, files?: readonly string[]) => void>,
  error: vi.fn(),
}));

vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: () => <div data-testid="code-editor" />,
}));
vi.mock('../../panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: mocks.readFile,
      writeFile: mocks.writeFile,
      stat: mocks.stat,
      readImage: mocks.readImage,
      onDirChanged: (cb: (dir: string, files?: readonly string[]) => void) => {
        mocks.dirChanged.push(cb);
        return () => {};
      },
      onRootPresenceChanged: () => () => {},
    },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: mocks.error, info: vi.fn(), success: vi.fn() },
}));

const PATH = '/w/a.png';
const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';
const NOT_UTF8 = { ok: false, code: 'FS_NOT_UTF8', message: 'file is not valid UTF-8' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.dirChanged.length = 0;
  mocks.readFile.mockResolvedValue(NOT_UTF8);
  mocks.writeFile.mockResolvedValue({ ok: true, data: undefined });
  mocks.stat.mockResolvedValue({ ok: true, data: { mtimeMs: 1.5, size: 2048, ino: 7 } });
  mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: DATA_URL, size: 2048 } });
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'edit' });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const tabOf = () => useEditorStore.getState().tabs.find((x) => x.id === PATH);
const viewerName = () => t('editor.image.aria', { name: 'a.png' });

async function openAndRender() {
  expect(await openFileByPath(PATH, editorFileDeps)).toEqual({ ok: true, data: undefined, path: PATH });
  render(<EditorPanel />);
  return screen.findByRole('img', { name: viewerName() });
}

describe('打开图片文件', () => {
  it('png 不走文本 readFile(不报 FS_NOT_UTF8),按 stat 建 tab,tab 不脏', async () => {
    expect(await openFileByPath(PATH, editorFileDeps)).toEqual({ ok: true, data: undefined, path: PATH });
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(mocks.stat).toHaveBeenCalledWith(PATH);
    expect(tabOf()?.dirty).toBe(false);
    expect(useEditorStore.getState().activeTabId).toBe(PATH);
  });

  it('svg 是文本文件:按文本读入(走 readFile;预览 / 源文本切换见 svg-preview)', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: '<svg/>' });
    await openFileByPath('/w/a.svg', editorFileDeps);
    expect(mocks.readFile).toHaveBeenCalledWith('/w/a.svg');
  });

  it('编辑区渲染只读图片视图:名称「<文件名>，图片预览」,经 readImage 读 data URL,显示尺寸与大小', async () => {
    const viewer = await openAndRender();
    expect(mocks.readImage).toHaveBeenCalledWith(PATH);
    const img = viewer.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(DATA_URL);
    Object.defineProperty(img, 'naturalWidth', { value: 640 });
    Object.defineProperty(img, 'naturalHeight', { value: 480 });
    fireEvent.load(img);
    expect(await screen.findByText(/640x480/)).toBeTruthy();
    expect(screen.getByText(/2\.00KB/)).toBeTruthy();
    expect(screen.queryByTestId('code-editor')).toBeNull();
    expect(viewer.tabIndex).toBe(0);
  });

  it('⌘S 在图片 tab 上无操作:不写盘、不报错;saveFile 直接成功', async () => {
    const viewer = await openAndRender();
    await act(async () => {
      fireEvent.keyDown(viewer, { key: 's', ...MOD });
    });
    expect(await saveFile(PATH, editorFileDeps)).toEqual({ ok: true, data: undefined });
    expect(mocks.writeFile).not.toHaveBeenCalled();
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('超过上限 → 视图显示「图片过大」提示,不弹错误 toast', async () => {
    mocks.readImage.mockResolvedValue({ ok: false, code: 'FS_FILE_TOO_LARGE', message: 'too large' });
    await openFileByPath(PATH, editorFileDeps);
    render(<EditorPanel />);
    expect(await screen.findByText(t('editor.image.too_large', { max: '50MB' }))).toBeTruthy();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('打开后焦点请求落到图片视图根', async () => {
    const viewer = await openAndRender();
    act(() => requestEditorFocus(PATH));
    expect(document.activeElement).toBe(viewer);
  });

  it('F6 / 点 dock tab 把焦点交给面板内容时落到图片视图(而不是面板根)', async () => {
    const viewer = await openAndRender();
    const element = viewer.closest('[data-editor-panel-root]')!.parentElement!;
    const api = { id: 'editor', group: { panels: [{ id: 'editor', view: { content: { element } } }] } };
    act(() => focusPanelContent(api as unknown as DockviewPanelApi));
    expect(document.activeElement).toBe(viewer);
  });
});

describe('外部修改', () => {
  it('dir-changed 命中图片 tab → 只 stat;指纹变化 → reloadEpoch 递增(视图重新读图)', async () => {
    await openFileByPath(PATH, editorFileDeps);
    renderHook(() => useExternalFileSync());
    mocks.stat.mockResolvedValue({ ok: true, data: { mtimeMs: 9.5, size: 4096, ino: 7 } });
    await act(async () => {
      for (const cb of mocks.dirChanged) cb('/w', ['a.png']);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(tabOf()?.reloadEpoch).toBe(1);
    expect(tabOf()?.dirty).toBe(false);
  });

  // 第 314 轮 B:经符号链接打开的位图(a.png -> assets/real.png)。watcher 报的是目标的目录项;此前位图读盘只 stat、不带 realPath,
  // tab.realPath 为空 → 目标被改不刷新、被删不标「已删除」(文本经 fs:read-file 带回 realPath,正常)。
  it('经符号链接打开:stat 带回的 realPath 记到 tab;目标目录变更 → 重载;目标被删 → 标记已删除', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const REAL = '/w/assets/real.png';
      mocks.stat.mockResolvedValue({ ok: true, data: { mtimeMs: 1.5, size: 2048, ino: 7, realPath: REAL } });
      await openFileByPath(PATH, editorFileDeps);
      expect(tabOf()?.realPath).toBe(REAL);
      renderHook(() => useExternalFileSync());
      mocks.stat.mockResolvedValue({ ok: true, data: { mtimeMs: 9.5, size: 4096, ino: 7, realPath: REAL } });
      await act(async () => {
        for (const cb of mocks.dirChanged) cb('/w/assets', ['real.png']);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(tabOf()?.reloadEpoch).toBe(1);

      mocks.stat.mockResolvedValue({ ok: false, code: 'FS_NOT_FOUND', message: 'gone' });
      await act(async () => {
        for (const cb of mocks.dirChanged) cb('/w/assets', ['real.png']);
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(tabOf()?.orphaned).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

// 第 165 轮:改名 / 移动改变了查看器类型(位图 ↔ 非位图)。此前 tab 内容不变、只按新路径换视图:图片 tab 改成 .txt 把 stat 指纹当
// 可编辑文本显示;脏文本 tab 改成 .png 显示加载出错,⌘S 当图片 no-op、未保存修改存不了。VSCode 改名后按新资源重新解析编辑器,
// 脏的文本模型不被替换。
describe('改名改变了查看器类型', () => {
  const flush = () =>
    act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });

  it('干净的图片 tab 改名为 .txt → 按文本重新读盘,显示文本编辑器(不显示指纹)', async () => {
    renderHook(() => useExternalFileSync());
    await openAndRender();
    const fingerprint = tabOf()!.content;
    mocks.readFile.mockResolvedValue({ ok: true, data: 'plain text' });
    act(() => useEditorStore.getState().renamePath(PATH, '/w/a.txt'));
    await flush();
    expect(mocks.readFile).toHaveBeenCalledWith('/w/a.txt');
    const tab = useEditorStore.getState().tabs.find((x) => x.id === '/w/a.txt')!;
    expect(tab.content).not.toBe(fingerprint);
    expect(tab).toMatchObject({ content: 'plain text', dirty: false });
    expect(tab.contentKind).toBeUndefined();
    expect(screen.getByTestId('code-editor')).toBeTruthy();
  });

  // 第 166 轮:此前仍按图片读 a.txt,主进程按扩展名拒绝 → 只显示「无法加载图片:拒绝访问」。VSCode 按新资源重新解析:.txt 进文本
  // 编辑器,二进制显示「二进制或编码不受支持」占位。
  it('图片 tab 改名为 .txt 但内容不是文本(二进制)→ 显示「二进制 / 编码不受支持,无法在文本编辑器中打开」,不把指纹当文本', async () => {
    renderHook(() => useExternalFileSync());
    await openAndRender();
    act(() => useEditorStore.getState().renamePath(PATH, '/w/a.txt'));
    await flush();
    expect(useEditorStore.getState().tabs.find((x) => x.id === '/w/a.txt')?.contentKind).toBe('image');
    expect(screen.queryByTestId('code-editor')).toBeNull();
    expect(await screen.findByText(localizeErrorByCode('FS_NOT_UTF8', NOT_UTF8.message))).toBeTruthy();
    expect(screen.queryByText(/拒绝访问|denied/i)).toBeNull();
    expect(mocks.readImage).not.toHaveBeenCalledWith('/w/a.txt');
    expect(await saveFile('/w/a.txt', editorFileDeps)).toEqual({ ok: true, data: undefined });
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });

  it('改名为 .txt 时二进制、之后磁盘内容变成文本(外部修改)→ 换成文本编辑器显示该文本', async () => {
    renderHook(() => useExternalFileSync());
    await openAndRender();
    act(() => useEditorStore.getState().renamePath(PATH, '/w/a.txt'));
    await flush();
    await screen.findByText(localizeErrorByCode('FS_NOT_UTF8', NOT_UTF8.message));
    mocks.readFile.mockResolvedValue({ ok: true, data: 'now text' });
    mocks.stat.mockResolvedValue({ ok: true, data: { mtimeMs: 9, size: 8, ino: 7 } });
    act(() => {
      for (const cb of mocks.dirChanged) cb('/w', ['a.txt']);
    });
    await flush();
    await flush();
    expect(useEditorStore.getState().tabs.find((x) => x.id === '/w/a.txt')).toMatchObject({ content: 'now text', dirty: false });
    expect(useEditorStore.getState().tabs.find((x) => x.id === '/w/a.txt')?.contentKind).toBeUndefined();
    expect(screen.getByTestId('code-editor')).toBeTruthy();
  });

  it('干净的文本 tab 改名为 .png → 按图片重新读盘(stat 指纹),显示图片视图', async () => {
    renderHook(() => useExternalFileSync());
    mocks.readFile.mockResolvedValue({ ok: true, data: 'hello' });
    await openFileByPath('/w/n.txt', editorFileDeps);
    render(<EditorPanel />);
    act(() => useEditorStore.getState().renamePath('/w/n.txt', '/w/n.png'));
    await flush();
    const tab = useEditorStore.getState().tabs.find((x) => x.id === '/w/n.png')!;
    expect(tab.content).toBe('1.5:2048:7');
    expect(tab.contentKind).toBeUndefined();
    expect(await screen.findByRole('img', { name: t('editor.image.aria', { name: 'n.png' }) })).toBeTruthy();
  });

  it('脏的文本 tab 改名为 .png → 留在文本编辑器;保存按文本写盘(磁盘比对也按文本读)', async () => {
    renderHook(() => useExternalFileSync());
    mocks.readFile.mockResolvedValue({ ok: true, data: 'hello' });
    await openFileByPath('/w/n.txt', editorFileDeps);
    act(() => useEditorStore.getState().updateContent('/w/n.txt', 'hello edited'));
    render(<EditorPanel />);
    act(() => useEditorStore.getState().renamePath('/w/n.txt', '/w/n.png'));
    await flush();
    const tab = () => useEditorStore.getState().tabs.find((x) => x.id === '/w/n.png')!;
    expect(tab()).toMatchObject({ content: 'hello edited', dirty: true, contentKind: 'text' });
    expect(screen.getByTestId('code-editor')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    mocks.stat.mockClear();
    expect(await saveFile('/w/n.png', editorFileDeps)).toMatchObject({ ok: true });
    expect(mocks.readFile).toHaveBeenLastCalledWith('/w/n.png');
    expect(mocks.writeFile).toHaveBeenCalledWith('/w/n.png', 'hello edited');
    expect(tab().dirty).toBe(false);
  });
});
