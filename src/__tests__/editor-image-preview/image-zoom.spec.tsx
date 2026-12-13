// @vitest-environment jsdom
// 图片预览缩放(对齐 VSCode media-preview imagePreview):初始「适应」;单击放大、⌥(macOS)/ ⌃(其它)单击缩小(按档位);⌥(macOS)/ ⌃ 滚轮与
// 触控板捏合(ctrlKey wheel)连续缩放、横向滚动不缩放;视图不可选中文字;0 回适应(⌘0 不处理),+ / - 按档位;放大超过 100% 像素化;比例 10%–2000%;
// 右下角显示当前比例(适应时为本地化的「整个图像」)。行为见同目录 README。
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageViewer } from '../../panels/Editor/ImageViewer';
import {
  CODE_EDITOR_VIEW_STATE_LIMIT,
  clearEditorViewStates,
  imageViewStateOf,
  persistedEditorViewStateOf,
  saveImageViewState,
} from '../../panels/Editor/editor-view-state-cache';
import { EditorGroupIdContext } from '../../panels/Editor/editor-group-context';
import { rebindEditorRoots } from '../../panels/Editor/editor-root-registry';
import { makeChildDocument } from '../_helpers/child-document';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';
import { t } from '../../i18n';
import { en } from '../../../electron/shared/i18n-locales/en';
import { zh } from '../../../electron/shared/i18n-locales/zh';
import { ko } from '../../../electron/shared/i18n-locales/ko';

const mocks = vi.hoisted(() => ({ readImage: vi.fn() }));
vi.mock('../../lib/co-api', () => ({ coApi: { fs: { readImage: mocks.readImage } } }));

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';

beforeEach(() => {
  clearEditorViewStates(); // 比例按 tab 记在模块级缓存里(切 tab 保留),各用例从「适应」开始
  mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: DATA_URL, size: 2048 } });
});
afterEach(cleanup);

/** 渲染并加载一张 640x480 的图,适应时显示宽 320(适应比例 50%)。 */
async function loaded() {
  const { container } = render(<ImageViewer tabId="/w/a.png" filePath="/w/a.png" />);
  await act(async () => {
    await Promise.resolve();
  });
  const viewer = container.querySelector<HTMLElement>('[data-image-viewer]')!;
  const img = viewer.querySelector('img')!;
  Object.defineProperty(img, 'naturalWidth', { value: 640 });
  Object.defineProperty(img, 'naturalHeight', { value: 480 });
  Object.defineProperty(img, 'clientWidth', { configurable: true, value: 320 });
  fireEvent.load(img);
  return { viewer, img };
}

const zoomLabel = () => screen.getByText(/640x480/).textContent ?? '';

describe('图片预览缩放', () => {
  // 缩小修饰键按平台(VSCode imageViewer `isMacintosh ? e.altKey : e.ctrlKey`):本组默认 macOS,其它平台见下方「Windows / Linux」
  pinNavigatorPlatform('MacIntel');

  it('初始为适应:按比例缩小适应(max-w/max-h),角落显示「整个图像」;光标为放大镜', async () => {
    const { viewer, img } = await loaded();
    expect(img.style.width).toBe('');
    expect(img.className).toContain('max-w-full');
    expect(zoomLabel()).toContain(t('editor.image.zoom_fit'));
    expect(viewer.style.cursor).toBe('zoom-in');
  });

  it('单击放大到下一档(从适应比例 50% 起 → 60%);⌥单击缩小一档(→ 50%)', async () => {
    const { viewer, img } = await loaded();
    fireEvent.click(img, { button: 0 });
    expect(img.style.width).toBe('384px');
    // 只设较长一边,高按宽高比自动(VSCode getLargerDimension)
    expect(img.style.height).toBe('');
    expect(zoomLabel()).toContain('60%');
    fireEvent.click(img, { button: 0, altKey: true });
    expect(zoomLabel()).toContain('50%');
    // 按住 ⌥ 时光标为缩小镜;按住 ⌃ 不变
    fireEvent.keyDown(window, { key: 'Control', ctrlKey: true });
    expect(viewer.style.cursor).toBe('zoom-in');
    fireEvent.keyUp(window, { key: 'Control' });
    fireEvent.keyDown(window, { key: 'Alt', altKey: true });
    expect(viewer.style.cursor).toBe('zoom-out');
    fireEvent.keyUp(window, { key: 'Alt' });
    expect(viewer.style.cursor).toBe('zoom-in');
  });

  it('popout 子窗里按住 ⌥ 光标同样换缩小镜:按键跟视图所在的窗口,弹出 / 收回后随编辑器 root 重绑换窗口', async () => {
    const { viewer } = await loaded();
    const container = viewer.parentElement!.parentElement!;
    const child = makeChildDocument();
    const press = (win: Window, type: 'keydown' | 'keyup', altKey: boolean) => {
      const Ctor = (win as Window & typeof globalThis).KeyboardEvent;
      act(() => {
        win.dispatchEvent(new Ctor(type, { key: 'Alt', altKey }));
      });
    };
    try {
      // 弹出:dockview 只把面板 DOM 移进子窗文档,不重挂;移动落定后 EditorPanel 调 rebindEditorRoots
      child.host.appendChild(container);
      act(() => rebindEditorRoots());
      press(child.win, 'keydown', true);
      expect(viewer.style.cursor).toBe('zoom-out');
      press(child.win, 'keyup', false);
      expect(viewer.style.cursor).toBe('zoom-in');
      // 主窗的按键不影响子窗里的视图
      press(window, 'keydown', true);
      expect(viewer.style.cursor).toBe('zoom-in');
      // 子窗失焦复位
      press(child.win, 'keydown', true);
      act(() => {
        child.win.dispatchEvent(new (child.win as Window & typeof globalThis).Event('blur'));
      });
      expect(viewer.style.cursor).toBe('zoom-in');
      // 收回主窗:按键回到主窗,子窗的不再算
      document.body.appendChild(container);
      act(() => rebindEditorRoots());
      press(child.win, 'keydown', true);
      expect(viewer.style.cursor).toBe('zoom-in');
      press(window, 'keydown', true);
      expect(viewer.style.cursor).toBe('zoom-out');
      press(window, 'keyup', false);
    } finally {
      child.dispose();
    }
  });

  it('焦点不在图片视图时,第一下点击只激活(聚焦)不缩放;之后的点击才缩放(VSCode imagePreview consumeClick)', async () => {
    const { viewer, img } = await loaded();
    const other = document.createElement('button');
    document.body.appendChild(other);
    other.focus();
    // 真实点击序列:mousedown(此刻焦点尚在别处)→ 默认动作聚焦视图 → click
    fireEvent.mouseDown(img, { button: 0 });
    viewer.focus();
    fireEvent.click(img, { button: 0 });
    expect(zoomLabel()).toContain(t('editor.image.zoom_fit'));
    expect(document.activeElement).toBe(viewer);
    fireEvent.mouseDown(img, { button: 0 });
    fireEvent.click(img, { button: 0 });
    expect(zoomLabel()).toContain('60%');
    other.remove();
  });

  const wheel = (viewer: HTMLElement, init: WheelEventInit) => {
    const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
    act(() => {
      viewer.dispatchEvent(e);
    });
    return e;
  };

  describe('macOS', () => {
    pinNavigatorPlatform('MacIntel');

    it('⌥ 滚轮与触控板捏合(ctrlKey wheel)连续缩放;⌘ 滚轮与不带修饰键的滚轮不缩放(照常滚动)', async () => {
      const { viewer } = await loaded();
      expect(wheel(viewer, { deltaY: 10 }).defaultPrevented).toBe(false);
      expect(wheel(viewer, { deltaY: 10, metaKey: true }).defaultPrevented).toBe(false);
      expect(zoomLabel()).toContain(t('editor.image.zoom_fit'));
      expect(wheel(viewer, { deltaY: -10, ctrlKey: true }).defaultPrevented).toBe(true);
      expect(zoomLabel()).toMatch(/54%/); // 50% × 1.075
      expect(wheel(viewer, { deltaY: 10, altKey: true }).defaultPrevented).toBe(true);
      expect(zoomLabel()).toMatch(/50%/);
    });

    it('带缩放修饰键的横向滚动(deltaY 为 0)不缩放(VSCode imageViewer:deltaY === 0 时返回)', async () => {
      const { viewer } = await loaded();
      wheel(viewer, { deltaX: 10, deltaY: 0, altKey: true });
      wheel(viewer, { deltaX: -10, deltaY: 0, altKey: true });
      wheel(viewer, { deltaX: 10, deltaY: 0, ctrlKey: true });
      expect(zoomLabel()).toContain(t('editor.image.zoom_fit'));
    });
  });

  describe('Windows / Linux', () => {
    pinNavigatorPlatform('Win32');

    it('⌃ 滚轮(含捏合)连续缩放;Alt / Meta 滚轮不缩放', async () => {
      const { viewer } = await loaded();
      expect(wheel(viewer, { deltaY: 10, altKey: true }).defaultPrevented).toBe(false);
      expect(wheel(viewer, { deltaY: 10, metaKey: true }).defaultPrevented).toBe(false);
      expect(zoomLabel()).toContain(t('editor.image.zoom_fit'));
      expect(wheel(viewer, { deltaY: -10, ctrlKey: true }).defaultPrevented).toBe(true);
      expect(zoomLabel()).toMatch(/54%/);
    });

    it('Ctrl+单击缩小、Alt+单击放大;按住 Ctrl 光标为缩小镜,按住 Alt 不变(第一百八十四轮:曾全平台按 ⌥)', async () => {
      const { viewer, img } = await loaded();
      fireEvent.click(img, { button: 0, altKey: true });
      expect(zoomLabel()).toContain('60%');
      fireEvent.click(img, { button: 0, ctrlKey: true });
      expect(zoomLabel()).toContain('50%');
      fireEvent.keyDown(window, { key: 'Alt', altKey: true });
      expect(viewer.style.cursor).toBe('zoom-in');
      fireEvent.keyUp(window, { key: 'Alt' });
      fireEvent.keyDown(window, { key: 'Control', ctrlKey: true });
      expect(viewer.style.cursor).toBe('zoom-out');
      fireEvent.keyUp(window, { key: 'Control' });
      expect(viewer.style.cursor).toBe('zoom-in');
      // mousemove 同样按平台:Ctrl 换缩小镜,Alt 不变
      fireEvent.mouseMove(viewer, { altKey: true });
      expect(viewer.style.cursor).toBe('zoom-in');
      fireEvent.mouseMove(viewer, { ctrlKey: true });
      expect(viewer.style.cursor).toBe('zoom-out');
    });
  });

  it('视图不可选中文字(VSCode .image-viewer user-select: none):⌘A / 双击不选中右下角信息', async () => {
    await loaded();
    const label = screen.getByText(/640x480/);
    expect(label.closest('.select-none')).not.toBeNull();
  });

  it('键盘:+ / = 放大、- 缩小、0 回适应', async () => {
    const { viewer } = await loaded();
    fireEvent.keyDown(viewer, { key: '+' });
    expect(zoomLabel()).toContain('60%');
    fireEvent.keyDown(viewer, { key: '=' });
    expect(zoomLabel()).toContain('70%');
    fireEvent.keyDown(viewer, { key: '-' });
    expect(zoomLabel()).toContain('60%');
    fireEvent.keyDown(viewer, { key: '0' });
    expect(zoomLabel()).toContain(t('editor.image.zoom_fit'));
  });

  // 第 232 轮:⌘0 在视图里回适应且 preventDefault,同时全局 ⌘0(聚焦侧栏)照常 → 缩放变了、焦点又跳走。VSCode 图片预览不绑 ⌘0。
  it('⌘0 / Ctrl+0 不处理(交给全局「聚焦侧栏」):比例不变,不拦默认动作', async () => {
    const { viewer } = await loaded();
    fireEvent.keyDown(viewer, { key: '+' });
    for (const mod of [{ metaKey: true }, { ctrlKey: true }]) {
      const notCanceled = fireEvent.keyDown(viewer, { key: '0', ...mod });
      expect(notCanceled).toBe(true);
      expect(zoomLabel()).toContain('60%');
    }
  });

  // 第 232 轮:VSCode updateZoomOutCursor 也挂在 mousemove 上 —— 在别处按下修饰键后移进视图(keydown 未送达,如窗口外按下)光标也跟上。
  it('mousemove 按事件的修饰键更新缩小镜光标', async () => {
    const { viewer } = await loaded();
    fireEvent.mouseMove(viewer, { altKey: true });
    expect(viewer.style.cursor).toBe('zoom-out');
    fireEvent.mouseMove(viewer, { altKey: false });
    expect(viewer.style.cursor).toBe('zoom-in');
  });

  // 第 232 轮:加载中 / 出错 / 过大提示贴在左上角;与 EditorEngineErrorBoundary 一样居中。
  it('加载中 / 出错提示在视图中居中', async () => {
    mocks.readImage.mockReturnValue(new Promise(() => {}));
    render(<ImageViewer tabId="/w/a.png" filePath="/w/a.png" />);
    const msg = screen.getByText(t('common.loading'));
    expect(msg.className).toContain('m-auto');
    expect(msg.className).toContain('text-center');
  });

  it('超过 100% 像素化显示;比例封顶 2000%、下限 10%', async () => {
    const { viewer, img } = await loaded();
    for (let i = 0; i < 5; i++) fireEvent.keyDown(viewer, { key: '+' }); // 60 70 80 90 100
    expect(zoomLabel()).toContain('100%');
    expect(img.style.imageRendering).not.toBe('pixelated');
    fireEvent.keyDown(viewer, { key: '+' });
    expect(zoomLabel()).toContain('150%');
    expect(img.style.imageRendering).toBe('pixelated');
    for (let i = 0; i < 20; i++) fireEvent.keyDown(viewer, { key: '+' });
    expect(zoomLabel()).toContain('2000%');
    for (let i = 0; i < 40; i++) fireEvent.keyDown(viewer, { key: '-' });
    expect(zoomLabel()).toContain('10%');
  });

  // 第 342 轮:Chromium 把 SVG 固有尺寸取整,width="2000" height="0.4" 的 naturalHeight 为 0 —— 按两边相乘放大后高 0px 图消失;
  // 反向细竖条 naturalWidth 为 0,完全不能缩放。VSCode imageViewer getLargerDimension / _getNumericScale:只取较长一边。
  describe('极细 SVG(短边固有尺寸取整为 0)', () => {
    async function thin(w: number, h: number, client: { readonly width: number; readonly height: number }) {
      const { container } = render(<ImageViewer tabId="/w/thin.svg" filePath="/w/thin.svg" />);
      await act(async () => {
        await Promise.resolve();
      });
      const viewer = container.querySelector<HTMLElement>('[data-image-viewer]')!;
      const img = viewer.querySelector('img')!;
      Object.defineProperty(img, 'naturalWidth', { value: w });
      Object.defineProperty(img, 'naturalHeight', { value: h });
      Object.defineProperty(img, 'clientWidth', { configurable: true, value: client.width });
      Object.defineProperty(img, 'clientHeight', { configurable: true, value: client.height });
      fireEvent.load(img);
      return { viewer, img };
    }

    it('细横条(2000x0):放大只设宽、高按宽高比自动,不被设成 0px;右下角尺寸照 VSCode 显示 2000x0', async () => {
      const { viewer, img } = await thin(2000, 0, { width: 920, height: 0 });
      expect(screen.getByText(/2000x0/)).toBeTruthy();
      fireEvent.keyDown(viewer, { key: '=' }); // 适应 46% → 50%
      expect(screen.getByText(/2000x0/).textContent).toContain('50%');
      expect(img.style.width).toBe('1000px');
      expect(img.style.height).toBe('');
    });

    it('细竖条(0x2000):适应比例按高算,单击 / + / - / ⌥ 滚轮都能缩放,放大只设高', async () => {
      const { viewer, img } = await thin(0, 2000, { width: 0, height: 920 });
      const label = () => screen.getByText(/0x2000/).textContent ?? '';
      fireEvent.keyDown(viewer, { key: '+' }); // 适应 46% → 50%
      expect(label()).toContain('50%');
      expect(img.style.height).toBe('1000px');
      expect(img.style.width).toBe('');
      fireEvent.keyDown(viewer, { key: '-' });
      expect(label()).toContain('40%');
      act(() => viewer.focus());
      fireEvent.mouseDown(viewer, { button: 0 });
      fireEvent.click(viewer, { button: 0 });
      expect(label()).toContain('50%');
      fireEvent.wheel(viewer, { deltaY: -10, altKey: true });
      expect(label()).toContain('54%');
      expect(img.style.height).toBe(`${2000 * (0.5 * (1 + 0.075))}px`);
    });
  });

  // 第 165 轮:外部修改 / svg 保存后重新读图此前按 key 整个重挂 —— 获焦的视图被卸载、焦点掉到 body、键盘缩放失效,并闪「加载中」。
  // VSCode imagePreviewEditor._reloadImage 复用视图:先解码新图再替换,比例 / 滚动 / 焦点不变;读失败保留旧图。
  describe('重新读图(reloadKey 变化)原地替换', () => {
    const NEW_URL = 'data:image/png;base64,AAAA';
    async function mountWithKey() {
      const utils = render(<ImageViewer tabId="/w/a.png" filePath="/w/a.png" reloadKey="0" />);
      await act(async () => {
        await Promise.resolve();
      });
      const viewer = utils.container.querySelector<HTMLElement>('[data-image-viewer]')!;
      const img = viewer.querySelector('img')!;
      Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 640 });
      Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 480 });
      Object.defineProperty(img, 'clientWidth', { configurable: true, value: 320 });
      fireEvent.load(img);
      return { ...utils, viewer, img };
    }
    const rerenderKey = async (rerender: (ui: React.ReactElement) => void, key: string) => {
      rerender(<ImageViewer tabId="/w/a.png" filePath="/w/a.png" reloadKey={key} />);
      await act(async () => {
        for (let i = 0; i < 5; i++) await Promise.resolve();
      });
    };

    it('视图不重挂:焦点、比例保留,键盘缩放照常;不出现「加载中」;换上新图', async () => {
      const { viewer, rerender, container } = await mountWithKey();
      viewer.focus();
      fireEvent.keyDown(viewer, { key: '+' });
      expect(zoomLabel()).toContain('60%');
      mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: NEW_URL, size: 4096 } });
      const reads = mocks.readImage.mock.calls.length;
      rerender(<ImageViewer tabId="/w/a.png" filePath="/w/a.png" reloadKey="1" />);
      // 读取在途:仍显示旧图,不闪「加载中」
      expect(screen.queryByText(t('common.loading'))).toBeNull();
      await rerenderKey(rerender, '1');
      expect(mocks.readImage.mock.calls.length).toBe(reads + 1);
      expect(container.querySelector('[data-image-viewer]')).toBe(viewer);
      expect(document.activeElement).toBe(viewer);
      expect(viewer.querySelector('img')!.getAttribute('src')).toBe(NEW_URL);
      expect(zoomLabel()).toContain('60%');
      fireEvent.keyDown(viewer, { key: '+' });
      expect(zoomLabel()).toContain('70%');
    });

    it('重新读取失败 → 保留旧图(VSCode:文件可能正写到一半)', async () => {
      const { viewer, rerender } = await mountWithKey();
      mocks.readImage.mockResolvedValue({ ok: false, code: 'FS_IO', message: 'busy' });
      await rerenderKey(rerender, '1');
      expect(viewer.querySelector('img')!.getAttribute('src')).toBe(DATA_URL);
    });

    it('新图解码失败 → 显示解码错误(视图不重挂,焦点仍在)', async () => {
      const { viewer, rerender, container } = await mountWithKey();
      viewer.focus();
      const proto = HTMLImageElement.prototype as { decode?: () => Promise<void> };
      const had = Object.hasOwn(proto, 'decode');
      const prev = proto.decode;
      proto.decode = () => Promise.reject(new Error('bad'));
      try {
        mocks.readImage.mockResolvedValue({ ok: true, data: { dataUrl: NEW_URL, size: 4 } });
        await rerenderKey(rerender, '1');
      } finally {
        if (had) proto.decode = prev;
        else delete proto.decode;
      }
      expect(screen.getByText(t('editor.image.decode_failed'))).toBeTruthy();
      expect(container.querySelector('[data-image-viewer]')).toBe(viewer);
      expect(document.activeElement).toBe(viewer);
    });
  });

  // 第 233 轮:拆分后新组挂载时取用别组的状态(imageViewStateOf 回退)但不记成本组的 —— 初始比例不写、滚动 (0,0) 恢复不触发 scroll,
  // 本组永远无条目:组 1 回适应 / 关图 / 重启后,组 2 切走切回变成组 1 的状态或适应。代码编辑器视图卸载时回写本组状态(同口径)。
  it('拆分后新组挂载取到别组的状态 → 立即记成本组自己的(组 1 回适应后组 2 重挂仍 300%)', async () => {
    const P = '/w/a.png';
    const G1 = 'editor';
    const G2 = 'editor:2';
    const zoomed = { scale: 3, scrollLeft: 0, scrollTop: 0 } as const;
    saveImageViewState(P, zoomed, G1);
    const mountIn2 = async () => {
      const r = render(
        <EditorGroupIdContext.Provider value={G2}>
          <ImageViewer tabId={P} filePath={P} />
        </EditorGroupIdContext.Provider>,
      );
      await act(async () => {
        await Promise.resolve();
      });
      return r;
    };
    const first = await mountIn2();
    expect(first.container.textContent).toContain('300%');
    expect(persistedEditorViewStateOf(P, undefined, G2)).toEqual({ image: zoomed });
    first.unmount();
    // 组 1 按 0 回适应(写组 1 自己的条目)
    saveImageViewState(P, { scale: 'fit', scrollLeft: 0, scrollTop: 0 }, G1);
    const again = await mountIn2();
    expect(again.container.textContent).toContain('300%');
  });

  // 第 234 轮:挂载回写同值也算「最近」→ 组 2 切走切回后成了别的组里最近的,新挂进的组拿到组 2 的旧缩放而不是组 1 新近的。
  it('挂载时本组已有同一状态 → 不改变「别的组最近」的顺序', async () => {
    const P = '/w/a.png';
    const at200 = { scale: 2, scrollLeft: 0, scrollTop: 0 } as const;
    const at400 = { scale: 4, scrollLeft: 0, scrollTop: 0 } as const;
    saveImageViewState(P, at200, 'editor:2');
    saveImageViewState(P, at400, 'editor');
    render(
      <EditorGroupIdContext.Provider value="editor:2">
        <ImageViewer tabId={P} filePath={P} />
      </EditorGroupIdContext.Provider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(imageViewStateOf(P, 'editor:3')).toEqual(at400);
  });

  // 第 235 轮:同值挂载回写直接返回,连缓存的「最近使用」也不刷新 → 常看的图片按最久未用先被淘汰(VSCode LRUCache.get 读取即刷新)。
  it('挂载时本组已有同一状态 → 仍算最近使用,不被优先淘汰(「别的组最近」的回退顺序仍按写入)', async () => {
    const P = '/w/a.png';
    const at200 = { scale: 2, scrollLeft: 0, scrollTop: 0 } as const;
    const at400 = { scale: 4, scrollLeft: 0, scrollTop: 0 } as const;
    saveImageViewState(P, at200, 'editor:2');
    saveImageViewState(P, at400, 'editor');
    for (let i = 0; i < CODE_EDITOR_VIEW_STATE_LIMIT - 2; i += 1) saveImageViewState(`/w/o${i}.png`, at200, 'editor');
    render(
      <EditorGroupIdContext.Provider value="editor:2">
        <ImageViewer tabId={P} filePath={P} />
      </EditorGroupIdContext.Provider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    // 再写一条 → 超出上限淘汰最久未用的:是组 1 的 P(组 2 的 P 刚挂载用过)
    saveImageViewState('/w/new.png', at200, 'editor');
    expect(persistedEditorViewStateOf(P, undefined, 'editor:2')?.image).toEqual(at200);
    expect(persistedEditorViewStateOf(P, undefined, 'editor')).toBeUndefined();
    expect(persistedEditorViewStateOf('/w/o0.png', undefined, 'editor')?.image).toEqual(at200);
  });

  it('同值挂载回写不改变「别的组最近」的回退:组 1 后写的仍优先', async () => {
    const P = '/w/a.png';
    const at200 = { scale: 2, scrollLeft: 0, scrollTop: 0 } as const;
    const at400 = { scale: 4, scrollLeft: 0, scrollTop: 0 } as const;
    saveImageViewState(P, at200, 'editor:2');
    saveImageViewState(P, at400, 'editor');
    saveImageViewState(P, at200, 'editor:2');
    expect(imageViewStateOf(P, 'editor:3')).toEqual(at400);
  });

  it('「整个图像」三语都有', () => {
    expect(en['editor.image.zoom_fit']).toBe('Whole Image');
    expect(zh['editor.image.zoom_fit']).toBe('整个图像');
    expect(ko['editor.image.zoom_fit']).toBe('전체 이미지');
  });
});
