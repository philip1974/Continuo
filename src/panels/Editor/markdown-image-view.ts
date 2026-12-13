// Markdown 图片(Milkdown 行内 image 节点)的渲染:相对路径按文档目录解析、经受控通道加载,失败给 alt 占位。
// BDD: src/__tests__/editor-image-preview/
// 对齐 VSCode markdown 预览:相对图片按文档目录解析,只能加载 localResourceRoots 内的文件 —— 工作区,文档在工作区外时
// 加文档所在目录(主进程只认本窗口打开过的文档,见 fs:read-image documentPath);严格安全级别 CSP
// `img-src 'self' https: data:` —— https 远程图片允许,http 不允许。Continuo 的 CSP 现状同(index.html,不扩大到 http)。
// 不启用 Crepe ImageBlock(上传 / 尺寸 / 标题 UI 且改变序列化):只替换 image 节点的 DOM 视图,文档里的 src 原样保留,
// 序列化与保存不受影响(保存后文件里仍是 ./q.png)。
import { t } from '@/i18n';
import { watchMarkdownImage } from './markdown-image-watch';
import { resolveLink } from './link-resolve';
import { isImagePreviewPath } from './editor-image';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { isSameOrInsidePath } from '@/lib/path-cross';

export type MarkdownImageSource =
  | { readonly kind: 'file'; readonly absPath: string }
  | { readonly kind: 'url'; readonly url: string };

/**
 * 图片 src → 加载来源:本地(相对 / 绝对)路径 → 按 docPath 所在目录解析(同链接解析,含 %20 解码、`..` 折叠、UNC 限制),
 * 且须是可预览图片扩展名;`https:` / `data:image/…` → 原样;其它(http / file: / javascript: / 非图片 / 空)→ null(不加载)。
 * `/` 开头:文档在工作区内 → 相对工作区文件夹,否则按磁盘绝对路径(VSCode markdownEngine toResourceUri 同)。
 */
export function resolveMarkdownImageSource(src: string, docPath: string | null): MarkdownImageSource | null {
  if (!src) return null;
  const lower = src.slice(0, 11).toLowerCase();
  if (lower.startsWith('https:') || lower.startsWith('data:image/')) return { kind: 'url', url: src };
  const root = useWorkspaceStore.getState().root;
  const inWorkspace = root !== null && docPath !== null && isSameOrInsidePath(root, docPath);
  const target = resolveLink(src, docPath, inWorkspace ? root : undefined);
  if (target?.kind !== 'file' || !isImagePreviewPath(target.absPath)) return null;
  return { kind: 'file', absPath: target.absPath };
}

/** nodeView 用到的 ProseMirror 节点子集(@milkdown/kit / prosemirror 非直接依赖,按结构取)。 */
interface PmImageNode {
  readonly attrs: { readonly src?: unknown; readonly alt?: unknown; readonly title?: unknown };
  sameMarkup(other: PmImageNode): boolean;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Milkdown nodeView 工厂(注册到 'nodeView' slice 的 'image' 项)。docPath = 当前 md 文件路径(挂载时取定)。
 * 本地图片经 fs:read-image(workspaceOnly + documentPath:主进程按发送窗口工作区 / 已打开文档目录 realpath 判定)读为 data URL;
 * 不加载 / 读取失败 / 解码失败 → alt 文字占位(虚线框,role=img + 名称),不出现破图图标。
 */
export function markdownImageNodeView(docPath: string | null) {
  return (node: PmImageNode, view: { readonly dom: HTMLElement }) => {
    const doc = view.dom.ownerDocument;
    const src = str(node.attrs.src);
    const alt = str(node.attrs.alt);
    const title = str(node.attrs.title);
    const dom = doc.createElement('span');
    dom.className = 'co-md-image';
    let disposed = false;
    // 每次换显示内容递增:迟到的解码 / 旧 <img> 的 error 不覆盖更新的内容
    let gen = 0;

    const showPlaceholder = (): void => {
      if (disposed) return;
      gen++;
      const ph = doc.createElement('span');
      ph.setAttribute('role', 'img');
      ph.setAttribute('aria-label', t('editor.md.image_unavailable', { name: alt || src }));
      if (src) ph.title = src;
      ph.className = 'inline-block rounded border border-dashed border-line px-1 text-fg-muted';
      ph.textContent = alt || src;
      dom.replaceChildren(ph);
    };
    const showImage = (url: string): void => {
      if (disposed) return;
      const my = ++gen;
      const img = doc.createElement('img');
      img.alt = alt;
      if (title) img.title = title;
      img.addEventListener('error', () => my === gen && showPlaceholder(), { once: true });
      img.src = url;
      // 外部修改后重读:已显示图片时先解码再替换(不闪空 / 不跳动,同图片 tab ImageViewer);环境没有 decode(jsdom)→ 直接替换
      if (dom.firstElementChild?.tagName !== 'IMG' || typeof img.decode !== 'function') {
        dom.replaceChildren(img);
        return;
      }
      img.decode().then(
        () => !disposed && my === gen && dom.replaceChildren(img),
        () => !disposed && my === gen && showPlaceholder(),
      );
    };

    const source = resolveMarkdownImageSource(src, docPath);
    let unwatch: (() => void) | null = null;
    if (source === null) showPlaceholder();
    else if (source.kind === 'url') showImage(source.url);
    // 本地图片:首次读取,之后磁盘变化(含删除 → 占位、再建 → 恢复)重读(见 markdown-image-watch)
    else unwatch = watchMarkdownImage(source.absPath, docPath, (url) => (url === null ? showPlaceholder() : showImage(url)));

    return {
      dom,
      // src / alt / title 变了 → 返回 false 让 ProseMirror 重建视图(重新解析加载)
      update: (next: PmImageNode): boolean => next.sameMarkup(node),
      // 异步替换子节点是视图自身的渲染,不是文档编辑
      ignoreMutation: (): boolean => true,
      destroy: (): void => {
        disposed = true;
        unwatch?.();
      },
    };
  };
}
