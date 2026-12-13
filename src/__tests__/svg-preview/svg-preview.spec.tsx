// @vitest-environment jsdom
// BDD: svg-preview —— 默认预览(<img> + data URL)、读图 MIME、切换(标题栏按钮 / tab 右键 / 命令)、记住与关闭重开、
// 脏 / 保存 / 外部修改后重新读图、预览时不作用于文本项。见同目录 README。
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSvgShownAsText, useEditorStore, type EditorTab } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { openFileByPath } from '../../panels/Editor/editor-file-actions';
import { editorFileDeps } from '../../panels/Editor/editor-file-deps';
import { editorCommandSpecs, reopenSvgAs } from '../../panels/Editor/editor-commands';
import { useExternalFileSync } from '../../panels/Editor/useExternalFileSync';
import { showsImagePreview } from '../../panels/Editor/editor-image';
import { readImage } from '../../../electron/main/ipc/fs/read-image';
import { isImagePreviewPath, isSvgPath, previewImageMimeOf } from '../../../electron/shared/image-preview';
import { setLocale, t } from '../../i18n';
import { setupTempDirs } from '../_helpers/tmp-dir';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  stat: vi.fn(),
  readImage: vi.fn(),
  error: vi.fn(),
  dirChanged: null as null | ((dir: string, files?: string[]) => void),
}));

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  shell: {},
}));
vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: mocks.readFile,
      writeFile: mocks.writeFile,
      stat: mocks.stat,
      readImage: mocks.readImage,
      onDirChanged: (cb: (dir: string, files?: string[]) => void) => {
        mocks.dirChanged = cb;
        return () => {
          mocks.dirChanged = null;
        };
      },
      onRootPresenceChanged: () => () => {},
    },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: mocks.error, info: vi.fn(), success: vi.fn() },
}));

const PATH = '/w/logo.svg';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>window.__pwned = 1</script></svg>';
const DATA_URL = `data:image/svg+xml;base64,${btoa(SVG)}`;
const tmp = setupTempDirs();

beforeEach(() => {
  setLocale('en');
  vi.clearAllMocks();
  mocks.readFile.mockResolvedValue({ ok: true, data: SVG });
  mocks.writeFile.mockResolvedValue({ ok: true, data: undefined });
  mocks.stat.mockResolvedValue({ ok: true, data: { mtimeMs: 1, size: SVG.length, ino: 3 } });
  mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: DATA_URL, size: SVG.length } });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    mode: 'edit',
  });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const textTab = (path: string, content: string): EditorTab => ({ id: path, filePath: path, content, originalContent: content, dirty: false });
const tabOf = () => useEditorStore.getState().tabs.find((x) => x.id === PATH);
/** svg 在组 groupId(缺省活动组)里是否按源文本显示。 */
const asTextIn = (groupId = useEditorStore.getState().activeGroupId, id = PATH) => isSvgShownAsText(useEditorStore.getState(), groupId, id);
const viewerName = (name = 'logo.svg') => t('editor.image.aria', { name });
const SOURCE = () => t('commands.image_preview.reopen_as_text.title');
const PREVIEW = () => t('commands.image_preview.reopen_as_preview.title');

async function openAndRender() {
  expect(await openFileByPath(PATH, editorFileDeps)).toEqual({ ok: true, data: undefined, path: PATH });
  render(<EditorPanel />);
  return screen.findByRole('img', { name: viewerName() });
}

describe('打开 svg', () => {
  it('svg 是文本文件、默认显示预览;位图之外只有 svg 走预览读图(MIME image/svg+xml)', () => {
    expect(isSvgPath('/a/B.SVG')).toBe(true);
    expect(isImagePreviewPath('/a/b.svg')).toBe(false); // 内容按文本读,不是 stat 指纹
    expect(previewImageMimeOf('/a/b.svg')).toBe('image/svg+xml');
    expect(previewImageMimeOf('/a/b.png')).toBe('image/png');
    expect(previewImageMimeOf('/a/b.txt')).toBeNull();
    expect(showsImagePreview({ filePath: '/a/b.svg' })).toBe(true);
    expect(showsImagePreview({ filePath: '/a/b.svg' }, true)).toBe(false);
    expect(showsImagePreview({ filePath: '/a/b.png' }, true)).toBe(true);
    expect(showsImagePreview({ filePath: '/a/b.xml' })).toBe(false);
  });

  it('按文本读入(tab 内容是文本),编辑区是图片预览:只用 <img src=data:image/svg+xml>,不内联 svg、不执行脚本', async () => {
    const viewer = await openAndRender();
    expect(mocks.readFile).toHaveBeenCalledWith(PATH);
    expect(tabOf()?.content).toBe(SVG);
    expect(mocks.readImage).toHaveBeenCalledWith(PATH);
    const img = viewer.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(DATA_URL);
    expect(viewer.querySelector('svg, iframe, object, embed, script')).toBeNull();
    expect((window as { __pwned?: number }).__pwned).toBeUndefined();
    expect(screen.queryByTestId('code-editor')).toBeNull();
  });

  it('主进程读图:svg → image/svg+xml data URL(字节原样)', async () => {
    const d = await tmp.make('continuo-svg-');
    const f = join(d, 'Icon.SVG');
    await writeFile(f, SVG);
    const r = await readImage(f);
    expect(r.dataUrl).toBe(`data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`);
  });
});

describe('切换源文本 / 图片预览', () => {
  it('标题栏按钮:预览时「以源文本重新打开」→ 源文本;再点「以图片预览重新打开」→ 预览;内容不变', async () => {
    await openAndRender();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: SOURCE() }));
    });
    expect((await screen.findByTestId('code-editor')).textContent).toBe(SVG);
    expect(screen.queryByRole('img', { name: viewerName() })).toBeNull();
    expect(asTextIn()).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: PREVIEW() }));
    });
    expect(await screen.findByRole('img', { name: viewerName() })).toBeTruthy();
    expect(screen.queryByTestId('code-editor')).toBeNull();
    expect(asTextIn()).toBe(false);
    expect(tabOf()?.content).toBe(SVG);
  });

  it('tab 右键:svg 有「以源文本重新打开」(源文本时为「以图片预览重新打开」);非 svg 没有', async () => {
    useEditorStore.getState().openTab(textTab('/w/a.ts', 'x'));
    await openAndRender();
    const tabEl = (name: string) => screen.getAllByRole('tab').find((el) => el.textContent?.includes(name))!;
    const menuItems = () => Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).map((el) => el.textContent ?? '');
    await act(async () => {
      fireEvent.contextMenu(tabEl('a.ts'));
    });
    expect(menuItems().some((x) => x.includes(SOURCE()) || x.includes(PREVIEW()))).toBe(false);
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    });
    await act(async () => {
      fireEvent.contextMenu(tabEl('logo.svg'));
    });
    const item = Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find((el) => el.textContent?.includes(SOURCE()))!;
    expect(item).toBeTruthy();
    await act(async () => {
      fireEvent.click(item);
    });
    // 菜单项在菜单关闭、焦点还原后才执行(Radix 在 setTimeout 里还原,见 TabContextMenu)
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(asTextIn()).toBe(true);
    await act(async () => {
      fireEvent.contextMenu(tabEl('logo.svg'));
    });
    expect(menuItems().some((x) => x.includes(PREVIEW()))).toBe(true);
  });

  it('命令 imagePreview.reopenAsText / reopenAsPreview(分类 Image Preview)作用于活动 svg;非 svg / 已是该视图 → 无操作', async () => {
    const specs = editorCommandSpecs('mac');
    const asText = specs.find((c) => c.id === 'imagePreview.reopenAsText')!;
    const asPreview = specs.find((c) => c.id === 'imagePreview.reopenAsPreview')!;
    expect(asText.title).toBe('Reopen as Source Text');
    expect(asText.categoryKey).toBe('commands.image_preview.category');
    expect(asPreview.title).toBe('Reopen as Image Preview');
    await openAndRender();
    await act(async () => {
      await asPreview.fn();
    });
    expect(asTextIn()).toBe(false);
    await act(async () => {
      await asText.fn();
    });
    expect(asTextIn()).toBe(true);
    expect(await screen.findByTestId('code-editor')).toBeTruthy();
    await act(async () => {
      await asPreview.fn();
    });
    expect(await screen.findByRole('img', { name: viewerName() })).toBeTruthy();
    useEditorStore.getState().openTab(textTab('/w/a.xml', '<a/>'));
    act(() => reopenSvgAs(true));
    expect(asTextIn(undefined, '/w/a.xml')).toBe(false);
  });

  it('选择跟着 tab;关闭后重新打开回到预览', async () => {
    await openAndRender();
    act(() => reopenSvgAs(true, { tabId: PATH, groupId: useEditorStore.getState().activeGroupId }));
    expect(asTextIn()).toBe(true);
    act(() => useEditorStore.getState().closeTab(PATH));
    expect(await openFileByPath(PATH, editorFileDeps)).toEqual({ ok: true, data: undefined, path: PATH });
    expect(asTextIn()).toBe(false);
    expect(await screen.findByRole('img', { name: viewerName() })).toBeTruthy();
  });
});

// 第七十八轮审计:视图选择按「组 + tab」记(VSCode reopenActiveEditorWith 只替换当前组的编辑器;splitEditor → copyEditor 复制同一种
// 编辑器,新组继承原组当前视图)。
describe('按组记视图', () => {
  const api = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
  const st = () => useEditorStore.getState();

  it('拆分:新组继承原组当前视图;之后一组切换不影响另一组(各组面板各自显示)', async () => {
    expect(await openFileByPath(PATH, editorFileDeps)).toEqual({ ok: true, data: undefined, path: PATH });
    act(() => reopenSvgAs(true, { tabId: PATH, groupId: 'editor' }));
    act(() => void st().splitGroup('editor', 'editor:2', PATH));
    expect(asTextIn('editor')).toBe(true);
    expect(asTextIn('editor:2')).toBe(true);
    act(() => reopenSvgAs(false, { tabId: PATH, groupId: 'editor:2' }));
    expect(asTextIn('editor:2')).toBe(false);
    expect(asTextIn('editor')).toBe(true);
    render(
      <div>
        <div data-testid="left">
          <EditorPanel api={api('editor')} />
        </div>
        <div data-testid="right">
          <EditorPanel api={api('editor:2')} />
        </div>
      </div>,
    );
    const left = screen.getByTestId('left');
    const right = screen.getByTestId('right');
    expect(left.querySelector('[data-testid=code-editor]')).not.toBeNull();
    expect(await within(right).findByRole('img', { name: viewerName() })).toBeTruthy();
    // 标题栏按钮作用于本组
    await act(async () => {
      fireEvent.click(within(right).getByRole('button', { name: SOURCE() }));
    });
    expect(asTextIn('editor:2')).toBe(true);
    await act(async () => {
      fireEvent.click(within(left).getByRole('button', { name: PREVIEW() }));
    });
    expect(asTextIn('editor')).toBe(false);
    expect(asTextIn('editor:2')).toBe(true);
    expect(await within(left).findByRole('img', { name: viewerName() })).toBeTruthy();
    expect(right.querySelector('[data-testid=code-editor]')).not.toBeNull();
  });

  it('预览时拆分 → 新组也是预览;移到别的组 / 合并组时带上视图;关闭组 / 关闭 tab 清除;改名随文件走', async () => {
    st().openTab(textTab('/w/a.ts', 'x'));
    expect(await openFileByPath(PATH, editorFileDeps)).toEqual({ ok: true, data: undefined, path: PATH });
    act(() => void st().splitGroup('editor', 'editor:2', PATH));
    expect(asTextIn('editor:2')).toBe(false);
    // 组 2 改成源文本后移到组 3(组 3 原本没有它)→ 组 3 是源文本
    act(() => reopenSvgAs(true, { tabId: PATH, groupId: 'editor:2' }));
    act(() => void st().splitGroup('editor:2', 'editor:3', null));
    act(() => void st().moveTab(PATH, 'editor:2', 'editor:3'));
    expect(asTextIn('editor:3')).toBe(true);
    expect(asTextIn('editor:2')).toBe(false);
    expect(asTextIn('editor')).toBe(false);
    // 合并:组 3 关闭、它独有的 tab 移到相邻组时带上视图(先让组 1 不再有它)
    act(() => st().closeTab(PATH, 'editor'));
    expect(asTextIn('editor')).toBe(false);
    act(() => st().removeGroup('editor:3', 'all'));
    const target = 'editor';
    expect(st().groups.map((g) => g.id)).toEqual([target]);
    expect(st().tabs.map((t) => t.id)).toContain(PATH);
    expect(asTextIn(target)).toBe(true);
    // 改名 / 移动文件:随新 id
    act(() => st().renamePath(PATH, '/w/logo2.svg'));
    expect(asTextIn(target, '/w/logo2.svg')).toBe(true);
    // 关闭 tab 清除:重新打开回到预览
    act(() => st().closeTab('/w/logo2.svg', target));
    expect([...st().svgTextTabs.values()].flat()).toEqual([]);
  });

  it('命令只在对应视图时可用(VSCode precondition:活动编辑器是 svg 预览 / svg 文本),命令面板据此列出', async () => {
    const specs = editorCommandSpecs('mac');
    const asText = specs.find((c) => c.id === 'imagePreview.reopenAsText')!;
    const asPreview = specs.find((c) => c.id === 'imagePreview.reopenAsPreview')!;
    expect(asText.precondition?.()).toBe(false); // 没有活动编辑器
    expect(asPreview.precondition?.()).toBe(false);
    st().openTab(textTab('/w/a.ts', 'x'));
    expect(asText.precondition?.()).toBe(false);
    expect(asPreview.precondition?.()).toBe(false);
    expect(await openFileByPath(PATH, editorFileDeps)).toEqual({ ok: true, data: undefined, path: PATH });
    expect(asText.precondition?.()).toBe(true);
    expect(asPreview.precondition?.()).toBe(false);
    act(() => reopenSvgAs(true));
    expect(asText.precondition?.()).toBe(false);
    expect(asPreview.precondition?.()).toBe(true);
  });
});

describe('脏 / 保存 / 外部修改', () => {
  it('源文本里改了未保存 → 切回预览仍读磁盘(不重新读图)、tab 仍脏;保存后预览按新的磁盘内容重新读图', async () => {
    await openAndRender();
    act(() => reopenSvgAs(true, { tabId: PATH, groupId: useEditorStore.getState().activeGroupId }));
    act(() => useEditorStore.getState().updateContent(PATH, `${SVG}\n<!-- edit -->`));
    act(() => reopenSvgAs(false, { tabId: PATH, groupId: useEditorStore.getState().activeGroupId }));
    await screen.findByRole('img', { name: viewerName() });
    expect(tabOf()?.dirty).toBe(true);
    const reads = mocks.readImage.mock.calls.length;
    // 预览期间输入别处的改动(未保存):预览不重挂
    act(() => useEditorStore.getState().updateContent(PATH, `${SVG}\n<!-- edit 2 -->`));
    expect(mocks.readImage.mock.calls.length).toBe(reads);
    // 保存(磁盘内容变了)→ 重新读图;视图原地换图不重挂(第 165 轮:此前按 key 重挂,获焦的视图被卸载、焦点掉到 body)
    const viewer = screen.getByRole('img', { name: viewerName() });
    act(() => useEditorStore.getState().markSaved(PATH));
    await screen.findByRole('img', { name: viewerName() });
    expect(mocks.readImage.mock.calls.length).toBe(reads + 1);
    expect(screen.getByRole('img', { name: viewerName() })).toBe(viewer);
    expect(tabOf()?.dirty).toBe(false);
  });

  // 第七十八轮审计:有未保存修改时外部改了磁盘 → 文本不重载(保留修改),预览照样重新读图(VSCode imagePreviewEditor 监视文件)
  it('有未保存修改时外部修改 → 预览重新读图,文本修改保留', async () => {
    function Sync() {
      useExternalFileSync();
      return null;
    }
    render(<Sync />);
    await openAndRender();
    act(() => useEditorStore.getState().updateContent(PATH, `${SVG}\n<!-- edit -->`));
    const reads = mocks.readImage.mock.calls.length;
    await act(async () => {
      mocks.dirChanged!('/w', ['logo.svg']);
    });
    await screen.findByRole('img', { name: viewerName() });
    expect(mocks.readImage.mock.calls.length).toBe(reads + 1);
    expect(tabOf()?.dirty).toBe(true);
    expect(tabOf()?.content).toBe(`${SVG}\n<!-- edit -->`);
    // 别的文件变化不重新读图
    await act(async () => {
      mocks.dirChanged!('/w', ['other.svg']);
    });
    expect(mocks.readImage.mock.calls.length).toBe(reads + 1);
  });

  it('外部修改(重新读盘换了内容)→ 预览重新读图', async () => {
    await openAndRender();
    const reads = mocks.readImage.mock.calls.length;
    act(() => useEditorStore.getState().reloadFromDisk(PATH, SVG.replace('10', '20')));
    await screen.findByRole('img', { name: viewerName() });
    expect(mocks.readImage.mock.calls.length).toBe(reads + 1);
  });
});
