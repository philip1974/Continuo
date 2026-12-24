// 只读图片视图(对齐 VSCode media-preview imagePreview.previewEditor)。BDD: src/__tests__/editor-image-preview/
// 居中显示,初始「适应」:大于编辑区按比例缩小(小图不放大);图片背后衬棋盘格(透明像素可辨,语义 token 色,亮暗主题都给值);
// 右下角显示「宽x高 · 大小 · 比例」(VSCode 在状态栏)。数据经主进程 fs:read-image 读为 data URL(不放开 file:)。
// 缩放(同 VSCode imagePreview):单击放大 / 带缩小修饰键(macOS ⌥、其它 ⌃)单击缩小一档(ZOOM_LEVELS),⌥(macOS)/ ⌃(其它)滚轮
// 与触控板捏合连续缩放(以指针为中心),
// 键盘 + / - 按档、0 回适应(⌘0 不处理,留给全局「聚焦侧栏」);放大超过 100% 像素化显示,容器滚动。
// 外部修改 / svg 保存:EditorPanel 换 reloadKey,视图原地重新读图(不重挂,同 VSCode imagePreviewEditor._reloadImage):
// 新图先解码再替换(不闪「加载中」),比例 / 滚动 / 焦点保留;读取失败保留旧图(文件可能正写到一半),解码失败显示错误。
// 比例与滚动位置按 tab 存进 editor-view-state-cache(VSCode webview state 保存 scale 与偏移):切 tab 重挂后恢复,
// 并随会话快照跨重启恢复。BDD: src/__tests__/editor-state-restart/
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { coApi } from '@/lib/co-api';
import { useT } from '@/i18n';
import { basename, dirname, isMacRuntime, pathEquals } from '@/lib/path-cross';
import { failureOf, type Failure } from '@/lib/failure-of';
import { localizeErrorByCode } from '@/lib/localize-error';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import {
  IMAGE_MAX_SCALE,
  IMAGE_MIN_SCALE,
  MAX_IMAGE_PREVIEW_BYTES,
  previewImageMimeOf,
} from '../../../electron/shared/image-preview';
import { useEditorStore } from '@/stores/editor.store';
import { readEncodingOf } from './editor-encoding';
import { registerEditorFocus } from './editor-focus-registry';
import { registerEditorRootRebind } from './editor-root-registry';
import { useEditorGroupId } from './editor-group-context';
import { imageViewStateOf, saveImageViewState } from './editor-view-state-cache';
import { formatBinarySize, readEditorFile, registerFailedImageRetry } from './editor-image';

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly url: string; readonly size: number }
  | { readonly kind: 'error'; readonly failure: Failure }
  /** 路径不是图片扩展名、按文本也读不成(见 effect)。 */
  | { readonly kind: 'text-error'; readonly failure: Failure }
  | { readonly kind: 'decode-error' };

// 棋盘格:两种相邻 surface token,8px 格(VSCode 同尺寸)。
const CHECKERBOARD: CSSProperties = {
  backgroundImage:
    'repeating-conic-gradient(var(--color-panel-soft) 0% 25%, var(--color-hover) 0% 50%)',
  backgroundSize: '16px 16px',
};

const MAX_LABEL = `${MAX_IMAGE_PREVIEW_BYTES / (1024 * 1024)}MB`;

// VSCode imagePreview 的缩放档位与上下限(media/imagePreview.js:zoomLevels / MIN_SCALE / MAX_SCALE / SCALE_PINCH_FACTOR)。
const ZOOM_LEVELS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.5, 2, 3, 5, 7, 10, 15, 20] as const;
const MIN_SCALE = IMAGE_MIN_SCALE;
const MAX_SCALE = IMAGE_MAX_SCALE;
const SCALE_PINCH_FACTOR = 0.075;

/** 'fit' = 适应编辑区;数字 = 相对原始尺寸的比例。 */
type Scale = 'fit' | number;

const clampScale = (scale: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/** 单击缩小 / 缩小镜光标的修饰键:macOS ⌥、其它平台 ⌃(VSCode imageViewer `isMacintosh ? e.altKey : e.ctrlKey`)。 */
const zoomOutModifier = (e: { altKey: boolean; ctrlKey: boolean }): boolean => (isMacRuntime() ? e.altKey : e.ctrlKey);

/** 下一档(严格大于当前比例的最小档位;已到顶则封顶)。 */
function zoomInFrom(scale: number): number {
  return ZOOM_LEVELS.find((level) => level > scale + 1e-6) ?? MAX_SCALE;
}

/** 上一档(严格小于当前比例的最大档位;已到底则封底)。 */
function zoomOutFrom(scale: number): number {
  return [...ZOOM_LEVELS].reverse().find((level) => level < scale - 1e-6) ?? MIN_SCALE;
}

/**
 * 比例为 1 时的尺寸只取较长一边,另一边按宽高比由浏览器推出:固有尺寸被取整,极细 SVG 的短边可能报成 0
 * (`width="2000" height="0.4"` → naturalHeight 0),按两边分别乘比例会把它缩成 0 高。
 * Ported from microsoft/vscode src/vs/workbench/contrib/mediaPreview/browser/imageViewer.ts(`getLargerDimension` / `_getBaseSize` / `_getNumericScale`)。
 */
function largerDimension(width: number, height: number): { readonly width: number } | { readonly height: number } {
  return width >= height ? { width } : { height };
}

/** 缩放锚点:指针(客户区坐标)下的图片点在缩放后保持不动;无指针(键盘)取视图中心。 */
interface ZoomAnchor {
  readonly clientX: number;
  readonly clientY: number;
  /** 锚点在图片上的相对位置(0–1)。 */
  readonly fx: number;
  readonly fy: number;
}

export interface ImageViewerProps {
  readonly tabId: string;
  readonly filePath: string;
  /** 磁盘内容代号(外部修改 / svg 已保存内容):变化 → 原地重新读图(见文件头)。 */
  readonly reloadKey?: string;
}

/**
 * 先在离屏 Image 里解码 url(解码完才替换,切换不闪)。解码失败 → false。
 * Ported from microsoft/vscode src/vs/workbench/contrib/mediaPreview/browser/imageViewer.ts(`ImageViewer.setSource`);
 * 读失败保留旧图同 imagePreviewEditor.ts `_reloadImage`。
 * 环境没有 decode(jsdom)→ 视为成功,交给 <img> 的 onError。
 */
function decodeImage(url: string, doc: Document): Promise<boolean> {
  const ImageCtor = doc.defaultView?.Image;
  if (!ImageCtor) return Promise.resolve(true);
  const loader = new ImageCtor();
  if (typeof loader.decode !== 'function') return Promise.resolve(true);
  loader.src = url;
  return loader.decode().then(
    () => true,
    () => false,
  );
}

const FAILED_RETRY_DEBOUNCE_MS = 300;

export function ImageViewer({ tabId, filePath, reloadKey }: ImageViewerProps) {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const stateRef = useRef(state);
  stateRef.current = state;
  const [dims, setDims] = useState<{ readonly w: number; readonly h: number } | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let live = true;
    if (previewImageMimeOf(filePath) === null) {
      // 图片 tab 改名 / 另存为到不是图片的扩展名、按文本读不成(见 EditorTab.contentKind;主进程不按图片读这种扩展名)。照 VSCode 按
      // 新资源重新解析:按文本读,读到 → 换成文本内容(清除内容类别标记,EditorPanel 换文本编辑器);读不成 → 显示原因(二进制 /
      // 编码不受支持等,同 VSCode 二进制占位)。外部修改换 reloadKey 时再读一次。
      readEditorFile(coApi.fs, filePath).then(
        (r) => {
          if (!live) return;
          if (r.ok) {
            useEditorStore
              .getState()
              .reloadFromDisk(tabId, r.data, r.realPath, { encoding: readEncodingOf(r), resetContentKind: true });
          } else setState({ kind: 'text-error', failure: r });
        },
        (err: unknown) => {
          if (live) setState({ kind: 'text-error', failure: failureOf(err) });
        },
      );
      return () => {
        live = false;
      };
    }
    // 已在显示图片 = 重新读图:读失败保留旧图,新图解码后才替换
    const reload = stateRef.current.kind === 'ok';
    coApi.fs.readImage(filePath).then(
      async (r) => {
        if (!live) return;
        if (!r.ok) {
          if (!reload) setState({ kind: 'error', failure: r });
          return;
        }
        if (reload && rootRef.current && !(await decodeImage(r.data.dataUrl, rootRef.current.ownerDocument))) {
          if (live) setState({ kind: 'decode-error' });
          return;
        }
        if (live) setState({ kind: 'ok', url: r.data.dataUrl, size: r.data.size });
      },
      (err: unknown) => {
        if (live && !reload) setState({ kind: 'error', failure: failureOf(err) });
      },
    );
    return () => {
      live = false;
    };
  }, [tabId, filePath, reloadKey, retry]);

  // 停在读取失败的错误页:再次打开该文件、或它所在目录有变更事件(chmod 等不改指纹的恢复没有 reload 信号)→ 重试
  const failed = state.kind === 'error' || state.kind === 'text-error';
  useEffect(() => {
    if (!failed) return;
    // 再次打开:立即重试。目录事件:尾随防抖(文件持续读不出时,连续的事件不各读一次)
    let timer: ReturnType<typeof setTimeout> | undefined;
    const now = () => setRetry((n) => n + 1);
    const again = () => {
      clearTimeout(timer);
      timer = setTimeout(now, FAILED_RETRY_DEBOUNCE_MS);
    };
    const offRetry = registerFailedImageRetry(filePath, now);
    const dir = dirname(filePath);
    const name = basename(filePath);
    const offDir = coApi.fs.onDirChanged((changed, files) => {
      if (pathEquals(changed, dir) && (files === undefined || files.includes(name))) again();
    });
    return () => {
      clearTimeout(timer);
      offRetry();
      offDir();
    };
  }, [failed, filePath]);

  // 打开 / 关闭其它 tab 后的焦点落点(同 CodeEditor / Milkdown 登记聚焦句柄)
  const groupId = useEditorGroupId();
  useEffect(() => registerEditorFocus(tabId, () => rootRef.current?.focus(), groupId), [tabId, groupId]);

  const imgRef = useRef<HTMLImageElement>(null);
  // 挂载时取回该 tab 上次的比例与滚动位置(滚动在图片尺寸就绪后恢复一次)
  const [initialView] = useState(() => imageViewStateOf(tabId, groupId));
  const [scale, setScale] = useState<Scale>(initialView?.scale ?? 'fit');
  const scaleRef = useRef<Scale>(scale);
  scaleRef.current = scale;
  const pendingScrollRef = useRef(initialView);
  const anchorRef = useRef<ZoomAnchor | null>(null);
  // 按住缩小修饰键(zoomOutModifier)时光标换缩小镜(VSCode 同:按键状态挂在视图所在的 window 上,焦点不在视图里也跟随)。
  // popout 弹出 / 收回只移动 DOM、不重挂,代码仍跑在主窗:监听挂到视图当前所在文档的窗口,面板 location 变化后
  // 随编辑器 root 重绑一起换窗口(BDD: src/__tests__/editor-popout-root/)。
  const [zoomOutHeld, setZoomOutHeld] = useState(false);
  const [hostWindow, setHostWindow] = useState<Window | null>(null);
  useEffect(() => {
    const sync = () => setHostWindow(rootRef.current?.ownerDocument.defaultView ?? null);
    sync();
    return registerEditorRootRebind(sync);
  }, []);
  useEffect(() => {
    if (!hostWindow) return;
    const sync = (e: KeyboardEvent) => setZoomOutHeld(zoomOutModifier(e));
    const reset = () => setZoomOutHeld(false);
    hostWindow.addEventListener('keydown', sync);
    hostWindow.addEventListener('keyup', sync);
    hostWindow.addEventListener('blur', reset);
    return () => {
      hostWindow.removeEventListener('keydown', sync);
      hostWindow.removeEventListener('keyup', sync);
      hostWindow.removeEventListener('blur', reset);
      // 换窗口:旧窗口里按着的修饰键收不到松开,不能带过去
      setZoomOutHeld(false);
    };
  }, [hostWindow]);

  /** 换到新比例;'fit' 之外先按适应时的实际显示比例起算(VSCode firstZoom)。point = 指针客户区坐标(缺省取视图中心)。 */
  const zoomTo = (next: (current: number) => Scale, point?: { readonly clientX: number; readonly clientY: number }) => {
    const img = imgRef.current;
    const root = rootRef.current;
    if (!img || !root || !(img.naturalWidth || img.naturalHeight)) return;
    // 适应时的实际比例按较长一边算(细竖条 naturalWidth 为 0,VSCode _getNumericScale 同)
    const base = largerDimension(img.naturalWidth, img.naturalHeight);
    const current =
      scaleRef.current !== 'fit'
        ? scaleRef.current
        : 'width' in base
          ? img.clientWidth / base.width
          : img.clientHeight / base.height;
    const target = next(current);
    const rect = img.getBoundingClientRect();
    const view = root.getBoundingClientRect();
    const clientX = point?.clientX ?? view.left + view.width / 2;
    const clientY = point?.clientY ?? view.top + view.height / 2;
    const ratio = (v: number, start: number, size: number) => (size > 0 ? Math.min(1, Math.max(0, (v - start) / size)) : 0.5);
    anchorRef.current = { clientX, clientY, fx: ratio(clientX, rect.left, rect.width), fy: ratio(clientY, rect.top, rect.height) };
    scaleRef.current = target;
    setScale(target);
  };

  // 缩放后把锚点对应的图片点滚回原客户区位置(以指针 / 视图中心为中心缩放)
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    anchorRef.current = null;
    const img = imgRef.current;
    const root = rootRef.current;
    if (!anchor || !img || !root) return;
    const rect = img.getBoundingClientRect();
    root.scrollLeft += rect.left + anchor.fx * rect.width - anchor.clientX;
    root.scrollTop += rect.top + anchor.fy * rect.height - anchor.clientY;
  }, [scale]);

  // 图片尺寸就绪(放大后的布局已定)→ 恢复上次的滚动位置一次
  useLayoutEffect(() => {
    const pending = pendingScrollRef.current;
    const root = rootRef.current;
    if (!pending || !dims || !root) return;
    pendingScrollRef.current = undefined;
    root.scrollLeft = pending.scrollLeft;
    root.scrollTop = pending.scrollTop;
  }, [dims]);

  // 比例 / 滚动变化时记下(滚动恢复前不记,免得初始 0 覆盖待恢复的位置)
  const saveView = () => {
    const root = rootRef.current;
    if (!root || pendingScrollRef.current) return;
    saveImageViewState(tabId, { scale: scaleRef.current, scrollLeft: root.scrollLeft, scrollTop: root.scrollTop }, groupId);
  };
  // 挂载时取到的状态(可能来自别的组 / 不分组的回退值,见 imageViewStateOf)立即记成本组自己的:初始比例不触发上面的记录、
  // 滚动 (0,0) 恢复也不触发 scroll,否则本组一直没有条目,别组改动 / 关图 / 重启后切回就变了(代码编辑器卸载时同样回写本组状态)。
  // 未缩放过的图片(取不到状态)不留状态。与本组已有条目相同时 saveImageViewState 只刷新最近使用(淘汰顺序),不打乱「别的组最近」的回退。
  useEffect(() => {
    if (initialView) saveImageViewState(tabId, initialView, groupId);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const scaleSavedRef = useRef(scale);
  useEffect(() => {
    if (scaleSavedRef.current === scale) return;
    scaleSavedRef.current = scale;
    saveView();
  }, [scale]); // eslint-disable-line react-hooks/exhaustive-deps

  // 滚轮缩放(同 VSCode imageViewer):macOS ⌥ 滚轮、其它平台 ⌃ 滚轮,触控板捏合(Chromium 以 ctrlKey wheel 上报)各平台都缩放;
  // ⌘ 滚轮与不带修饰键的滚轮照常滚动;纯横向滚动(deltaY 为 0)不缩放。React 的 wheel 监听是 passive,拦不住页面缩放 / 滚动,
  // 故原生挂(passive: false)。
  const loaded = state.kind === 'ok';
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !loaded) return;
    const isMac = isMacRuntime();
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !(isMac && e.altKey)) return;
      e.preventDefault();
      if (e.deltaY === 0) return;
      const delta = e.deltaY > 0 ? 1 : -1;
      zoomTo((current) => clampScale(current * (1 - delta * SCALE_PINCH_FACTOR)), e);
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [loaded]);

  // 单击视图(VSCode 挂在整个容器上,点图片外的空白处同样缩放)。焦点不在视图里时第一下点击只激活(聚焦)不缩放 ——
  // VSCode imagePreview:mousedown 时 consumeClick = !isActive,随后的 click 被吞掉。mousedown 时焦点尚未移入视图。
  const consumeClickRef = useRef(false);
  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!loaded || e.button !== 0) return;
    consumeClickRef.current = !rootRef.current?.contains(rootRef.current.ownerDocument.activeElement);
  };
  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!loaded || e.button !== 0) return;
    if (consumeClickRef.current) {
      consumeClickRef.current = false;
      return;
    }
    zoomTo(zoomOutModifier(e) ? zoomOutFrom : zoomInFrom, e);
  };

  // 键盘(焦点在视图上,不带修饰键):+ / = 放大、- 缩小(按档),0 回适应。带修饰键的组合交给全局快捷键(⌘0 = 聚焦侧栏,
  // VSCode 图片预览不绑 ⌘0)。
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!loaded || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === '0') {
      e.preventDefault();
      zoomTo(() => 'fit');
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      zoomTo(zoomInFrom);
    } else if (e.key === '-') {
      e.preventDefault();
      zoomTo(zoomOutFrom);
    }
  };

  const fit = scale === 'fit';
  const zoomText = fit ? t('editor.image.zoom_fit') : `${Math.round(scale * 100)}%`;
  const base = dims && largerDimension(dims.w, dims.h);
  const imageStyle: CSSProperties =
    fit || !base
      ? CHECKERBOARD
      : {
          ...CHECKERBOARD,
          // 只设较长一边,另一边 auto 按宽高比(见 largerDimension)
          ...('width' in base ? { width: `${base.width * scale}px` } : { height: `${base.height * scale}px` }),
          // 放大超过原始尺寸:按像素显示(看清单个像素),不做平滑插值
          ...(scale > 1 ? { imageRendering: 'pixelated' } : null),
        };

  let message: string | null = null;
  if (state.kind === 'error') {
    message =
      state.failure.code === ERROR_CODES.FS_FILE_TOO_LARGE
        ? t('editor.image.too_large', { max: MAX_LABEL })
        : t('editor.image.load_failed', { reason: localizeErrorByCode(state.failure.code, state.failure.message) });
  } else if (state.kind === 'text-error') {
    message = localizeErrorByCode(state.failure.code, state.failure.message);
  } else if (state.kind === 'decode-error') {
    message = t('editor.image.decode_failed');
  } else if (state.kind === 'loading') {
    message = t('common.loading');
  }

  return (
    // select-none:同 VSCode .image-viewer { user-select: none },⌘A / 双击不选中提示与右下角信息文字
    <div className="relative h-full w-full select-none bg-canvas">
      <div
        ref={rootRef}
        // 编辑区焦点落点(F6 / 点 tab / 打开后):panel-focus 按 data-editor-focus-target 优先聚焦
        tabIndex={0}
        data-editor-focus-target=""
        data-image-viewer=""
        role={state.kind === 'ok' ? 'img' : 'group'}
        aria-label={t('editor.image.aria', { name: basename(filePath) })}
        // 居中用 m-auto(非 justify/items-center):放大超出视图时左 / 上侧也能滚到
        className="flex h-full w-full overflow-auto p-4 outline-none focus-visible:outline-solid focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-focus-ring"
        style={loaded ? { cursor: zoomOutHeld ? 'zoom-out' : 'zoom-in' } : undefined}
        onKeyDown={onKeyDown}
        onMouseDown={onMouseDown}
        // 指针移动也按事件的修饰键更新(VSCode updateZoomOutCursor 挂 mousemove:别处按下修饰键后移进来光标也跟上)
        onMouseMove={(e) => setZoomOutHeld(zoomOutModifier(e))}
        onClick={onClick}
        onScroll={saveView}
      >
        {state.kind === 'ok' ? (
          <img
            ref={imgRef}
            src={state.url}
            alt=""
            draggable={false}
            style={imageStyle}
            className={fit ? 'm-auto max-h-full max-w-full object-contain' : 'm-auto max-w-none shrink-0'}
            onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => setState({ kind: 'decode-error' })}
          />
        ) : (
          // 提示居中(同 EditorEngineErrorBoundary;m-auto 在 flex 容器里两向居中)
          <p className="m-auto text-center text-sm text-fg-muted">{message}</p>
        )}
      </div>
      {state.kind === 'ok' && (
        <div data-hc-border="" className="pointer-events-none absolute bottom-2 right-3 rounded bg-panel px-2 py-0.5 text-xs text-fg-muted">
          {dims ? `${dims.w}x${dims.h} · ` : ''}
          {formatBinarySize(state.size)}
          {` · ${zoomText}`}
        </div>
      )}
    </div>
  );
}
