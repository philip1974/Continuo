// 跟随 Markdown 文件链接(编辑 / 预览 / 源码三种模式点链接,见 EditorPanel handleLinkClick):打开文件;带 `#片段` 时定位到
// 对应标题(GitHub slug)或行号(`#L10`),VSCode markdown 语言服务同。BDD: src/__tests__/markdown-anchor-links/
// - 跳转前记下当前位置(后退 ⌃- 回到这里);
// - 同一文档内的锚点不重新打开;跨文件先打开(失败照常提示),再按打开后标签的内容找片段;
// - 找不到对应标题 / 行:只打开(同文档则不动),不报错(VSCode 同)。
// 打开哪个文件(VSCode vscode-markdown-languageservice #resolveInternalLinkTarget + openDocumentLink):目标是文件夹 → 在资源管理器
// 中显示(revealInExplorer);不存在 → 试补 `.md`(tryAppendMarkdownFileExtension),也不存在则按原路径报打开失败。
// BDD: src/__tests__/markdown-link-resolve/

import { openFileInEditor } from '@/plugins/co-app';
import { coApi } from '@/lib/co-api';
import { useEditorStore } from '@/stores/editor.store';
import { pathEquals } from '@/lib/path-cross';
import { findEditorFileTabByPath } from './editor-tab-lookup';
import { isMarkdownPath } from './editor-path-utils';
import { recordNavigationOrigin } from './navigation-history';
import { tryAppendMarkdownFileExtension, workspaceFolderForDocument } from './link-resolve';
import { useWorkspaceStore } from '@/stores/workspace.store';
import type { FileOpResult, OpenFileResult } from './editor-file-actions';
import { openFileOrNotify } from '@/notifications/notify-open-failed';
import { revealInExplorerView } from '@/panels/Explorer/explorer-commands';
import { basenameForChrome } from '@/lib/path-label';
import { captureEditorFocusIntent, type EditorFocusIntent } from './editor-focus-registry';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';

/** 本窗口里 `/` 开头链接的基准文件夹(resolveLink 的 rootFolder):Continuo 一个窗口一个工作区文件夹;没打开文件夹 → null。 */
export function linkRootFolder(docPath: string | null): string | null {
  const root = useWorkspaceStore.getState().root;
  return workspaceFolderForDocument(docPath, root === null ? [] : [root]);
}

/** 打开文件;成功结果带 path(openFileByPath)= 实际打开 / 切换到的标签路径(磁盘上的拼写,可能与链接写的大小写不同)。 */
type OpenFile = (
  path: string,
  opts?: { readonly encoding?: TextEncodingId; readonly onSuperseded?: () => void },
) => Promise<FileOpResult | OpenFileResult>;
type OpenResult = FileOpResult | OpenFileResult;
type LinkOpen = { readonly kind: 'file'; readonly path: string; readonly result: OpenResult } | { readonly kind: 'folder'; readonly path: string };

/** 打开结果对应的标签路径(结果没带 → 请求的路径)。 */
function openedPathOf(result: OpenResult, requested: string): string {
  return result.ok && 'path' in result ? result.path : requested;
}

/** 是目录(fs:stat 的 isDirectory);查不到 / 旧主进程不带类型 → 按目录(原行为)。 */
async function statIsDirectory(path: string): Promise<boolean> {
  try {
    const r = await coApi.fs.stat(path);
    return !r.ok || r.data.isDirectory !== false;
  } catch {
    return true;
  }
}

/**
 * 按链接打开:先打开 absPath;是文件夹(FS_NOT_FILE)→ folder;不存在(FS_NOT_FOUND)且可补 `.md` → 打开补后的路径,它也不存在
 * → 报原路径的失败(VSCode 同:回退没找到就按原目标打开)。其它失败原样返回。
 */
export async function openLinkedPath(
  absPath: string,
  openFile: OpenFile,
  isDirectory: (path: string) => Promise<boolean> = statIsDirectory,
): Promise<LinkOpen> {
  // 「不是文件」:目录 → 在资源管理器中显示;FIFO / socket / 设备 → 照常提示打开失败(VSCode 只在 stat 为 Directory 时 reveal;
  // 此前一律当文件夹,点链接到命名管道只在资源管理器里选中它、没有提示)
  const notFile = async (path: string, result: OpenResult): Promise<LinkOpen> =>
    (await isDirectory(path)) ? { kind: 'folder', path } : { kind: 'file', path, result };
  const first = await openFile(absPath);
  if (first.ok || first.code !== ERROR_CODES.FS_NOT_FOUND) {
    return !first.ok && first.code === ERROR_CODES.FS_NOT_FILE ? notFile(absPath, first) : { kind: 'file', path: absPath, result: first };
  }
  const withMd = tryAppendMarkdownFileExtension(absPath);
  if (withMd === null) return { kind: 'file', path: absPath, result: first };
  const second = await openFile(withMd);
  if (!second.ok && second.code === ERROR_CODES.FS_NOT_FILE) return notFile(withMd, second);
  if (!second.ok && second.code === ERROR_CODES.FS_NOT_FOUND) return { kind: 'file', path: absPath, result: first };
  return { kind: 'file', path: withMd, result: second };
}

/**
 * 点 Markdown 文件链接(三种模式共用,EditorPanel handleLinkClick):打开(文件夹 → 资源管理器中显示;失败照常提示 /
 * 非 UTF-8 弹编码选择),再按 fragment 定位。
 */
export function followMarkdownFileLink(
  target: { readonly absPath: string; readonly fragment?: string },
  currentPath: string | null,
  openFile: OpenFile,
): Promise<boolean> {
  // 焦点意图在点链接这一刻记(读盘期间用户移到别处的输入框 → 打开 / 定位后不抢回;见 editor-focus-registry)
  const focusIntent = captureEditorFocusIntent();
  // 读盘期间被更晚的用户选择超越(只在后台加入)→ 不再把焦点拉进编辑器
  const onSuperseded = (): void => focusIntent.cancel();
  return followMarkdownLink(target.absPath, target.fragment, currentPath, focusIntent, async () => {
    let opened: LinkOpen;
    try {
      opened = await openLinkedPath(target.absPath, (p) => openFile(p, { onSuperseded }));
    } catch (err) {
      await openFileOrNotify(() => Promise.reject(err), basenameForChrome(target.absPath));
      return null;
    }
    if (opened.kind === 'folder') {
      revealInExplorerView(opened.path);
      return null;
    }
    const { path, result } = opened;
    // 链接与已开标签只差大小写(macOS)→ 打开的是那个标签:片段按它的路径找
    let openedPath = openedPathOf(result, path);
    // 打开成功 → 焦点进新编辑器(VSCode openDocumentLink 打开链接目标不保留原焦点;否则点链接所在的旧编辑器随 tab 切换卸载,
    // 焦点掉到 body)。带片段且定位成功时 reveal 同样聚焦,重复请求无害。BDD: src/__tests__/editor-focus-on-open/
    const ok = await openFileOrNotify(() => Promise.resolve(result), basenameForChrome(path), undefined, (encoding) =>
      openFile(path, { encoding, onSuperseded }).then((r) => {
        openedPath = openedPathOf(r, path);
        if (r.ok) focusIntent.focus();
        return r;
      }),
    );
    if (ok) focusIntent.focus();
    return ok ? openedPath : null;
  });
}

/**
 * 打开 absPath(currentPath = 链接所在文档;同一文档不重新打开),再定位到 fragment。open = 打开文件(失败已提示);返回实际打开的
 * 文件路径(补了 `.md` 时是补后的路径),没打开 → null。返回是否定位到了片段。
 */
export async function followMarkdownLink(
  absPath: string,
  fragment: string | undefined,
  currentPath: string | null,
  /** 点链接那一刻记下的焦点意图(定位时据此决定是否聚焦)。 */
  focusIntent: EditorFocusIntent,
  open: () => Promise<string | null>,
): Promise<boolean> {
  const sameDocument = currentPath !== null && pathEquals(absPath, currentPath);
  if (!fragment) {
    if (!sameDocument) await open();
    return false;
  }
  if (sameDocument) {
    // 同一文档:先确认片段存在,找不到则什么都不做(不记导航)
    const at = await fragmentTarget(absPath, fragment);
    if (!at) return false;
    recordNavigationOrigin();
    // 预览里标题滚到顶部(VSCode 预览把 `#` 链接交给浏览器片段导航)
    return reveal(absPath, at, focusIntent, true);
  }
  recordNavigationOrigin();
  const opened = await open();
  if (opened === null) return false;
  const at = await fragmentTarget(opened, fragment);
  if (!at) return false;
  // 读盘期间用户又点了别的链接 / 切了 tab:打开那一步已按「被更晚的选择超越」只在后台加入标签 → 定位也不做
  // (否则这里另发的带位置打开把用户拉回先点的文件;不带片段的链接本来就留在后选的编辑器)。
  const now = useEditorStore.getState();
  if (findEditorFileTabByPath(now.tabs, opened)?.id !== now.activeTabId) return false;
  return reveal(opened, at, focusIntent);
}

/** 已打开标签里片段的目标位置:Markdown 先找标题;其它文件只认行号片段(VSCode 同)。解析器(lezer)动态加载。 */
async function fragmentTarget(absPath: string, fragment: string): Promise<{ line: number; column?: number } | null> {
  const { resolveMarkdownFragment } = await import('./markdown-fragment');
  const tab = findEditorFileTabByPath(useEditorStore.getState().tabs, absPath);
  if (!tab) return null;
  // 与索引同口径:解析工作量超限的 Markdown 不找标题(只认行号片段),否则这一下同步解析要数秒
  const { markdownParseWorkExceeds } = await import('./markdown-parse-budget');
  const headings = isMarkdownPath(tab.filePath) && !markdownParseWorkExceeds(tab.content);
  return resolveMarkdownFragment(tab.content, fragment, headings);
}

async function reveal(
  absPath: string,
  at: { line: number; column?: number },
  focusIntent: EditorFocusIntent,
  fragmentNavigation = false,
): Promise<boolean> {
  const r = await openFileInEditor(
    absPath,
    at.column === undefined ? { line: at.line } : { line: at.line, column: at.column },
    undefined,
    // 跳转前位置已在打开前记下(followMarkdownLink);目标位置由 openFileInEditor 按带位置打开(navigation 来源)记,三种模式同
    // 行号片段超出文档(#L999)夹到末行(VSCode 由编辑器校正选区);此前光标原地不动
    fragmentNavigation
      ? { focusIntent, originRecorded: true, fragmentNavigation, clampToDocument: true }
      : { focusIntent, originRecorded: true, clampToDocument: true },
  );
  return r.ok && r.lineApplied;
}
