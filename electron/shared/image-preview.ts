// 编辑器内只读图片预览的格式表与大小上限(main 读图 / renderer 打开路由共用的单一来源)。
// 对齐 VSCode 图片预览(1.97 起 imagePreview.previewEditor,现为内置 mediaPreview IMAGE_PREVIEW_FILE_PATTERN):
// `*.{jpg,jpe,jpeg,png,bmp,gif,ico,webp,avif,svg}`。
// - 位图:按只读图片视图打开,tab 内容只是磁盘指纹(isImagePreviewPath / imageMimeOf)。BDD: src/__tests__/editor-image-preview/
// - svg:文本文件(XML),tab 内容是文本;默认显示图片预览,可「以源文本重新打开」(isSvgPath / previewImageMimeOf)。
//   预览只经 <img> 显示 data URL:不执行脚本、不加载外部资源。BDD: src/__tests__/svg-preview/

const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpe: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  avif: 'image/avif',
};

/** 按只读图片视图打开的位图扩展名(小写,不含点);Explorer 文件图标据此显示图片图标(两处同表;svg 仍是 SVG 图标)。 */
export const IMAGE_PREVIEW_EXTENSIONS: readonly string[] = Object.keys(IMAGE_MIME_BY_EXT);

/** 图片预览读取上限(50 MiB):data URL 经 IPC 整块发送,超限给提示而不读入。 */
export const MAX_IMAGE_PREVIEW_BYTES = 50 * 1024 * 1024;

/** 图片预览缩放比例上下限(VSCode media/imagePreview.js MIN_SCALE / MAX_SCALE;视图与会话持久化 schema 共用)。 */
export const IMAGE_MIN_SCALE = 0.1;
export const IMAGE_MAX_SCALE = 20;

/** 小写扩展名(不含点);无扩展名 / 点开头的隐藏文件名(`.png`)→ null。`/` `\` 都按分隔符。 */
function extensionOf(path: string): string | null {
  const sep = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const dot = path.lastIndexOf('.');
  return dot <= sep + 1 ? null : path.slice(dot + 1).toLowerCase();
}

/** 按扩展名(大小写不敏感)取可预览位图的 MIME;不是 → null(svg 也是 null:svg 是文本文件)。 */
export function imageMimeOf(path: string): string | null {
  const ext = extensionOf(path);
  return ext !== null && Object.hasOwn(IMAGE_MIME_BY_EXT, ext) ? IMAGE_MIME_BY_EXT[ext]! : null;
}

/** 是否按只读图片视图打开(内容不读成文本;svg 不是 —— 它按文本打开,视图另按 tab 选择,见 isSvgPath)。 */
export function isImagePreviewPath(path: string): boolean {
  return imageMimeOf(path) !== null;
}

export const SVG_MIME = 'image/svg+xml';

/** 是否 svg(文本打开,默认显示图片预览,可切换到源文本)。 */
export function isSvgPath(path: string): boolean {
  return extensionOf(path) === 'svg';
}

/** 图片预览读取(fs:read-image)可用的 MIME:位图 + svg;都不是 → null。 */
export function previewImageMimeOf(path: string): string | null {
  return isSvgPath(path) ? SVG_MIME : imageMimeOf(path);
}
