// 启动按会话预取首屏面板 chunk(main-app 在 explorer.read 预取返回时调用,与 layout.read 预取并行)。
//
// 编辑器面板 / 编辑引擎 / 欢迎页都是懒加载 chunk(不进首屏同步 bundle)。此前要等 dock 恢复挂载面板、tab 读盘后渲染引擎才
// 开始拉,且 React.lazy 首次渲染挂起再吃 300ms 回退节流。这里按上次会话提前发起:有编辑器 tab → 编辑器面板 + 各组活动 tab
// 的引擎(活动组优先);没有 → 欢迎页(按 workbench.startupEditor 将打开)。只是提示:按原始快照防御性读取(校验仍由
// initExplorerPersistence 做),读不出 / 新窗口按空会话处理;预取失败吞掉(面板真挂载时再加载)。终端由 watchTerminalIntent 预热。

import { isImagePreviewPath } from '../../electron/shared/image-preview';
import { isMarkdownPath } from '@/panels/Editor/editor-path-utils';
import { isSearchEditorTabPath } from '@/panels/SearchEditor/search-editor-serialization';
import {
  loadCodeEditorModule,
  loadEditorPanelModule,
  loadMilkdownEditorModule,
  loadSearchEditorModule,
} from '@/panels/Editor/editor-engine-loaders';
import { preloadWelcomePage } from '@/core-plugins/WelcomePlugin';

export type StartupChunk = 'editor' | 'code' | 'milkdown' | 'search' | 'welcome';

type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** 该路径的 tab 用哪个引擎渲染(同 EditorPanel:搜索编辑器 / 图片无引擎 / Markdown 非源码模式 → Milkdown / 其余 CodeEditor)。 */
function engineFor(path: string, mode: unknown): StartupChunk | null {
  if (isSearchEditorTabPath(path)) return 'search';
  if (isImagePreviewPath(path)) return null;
  // 编辑器 store 的默认模式是 source(会话未记模式时同)
  if (isMarkdownPath(path) && (mode === 'edit' || mode === 'preview')) return 'milkdown';
  return 'code';
}

/** 各编辑器组将显示的 tab 路径,活动组在前(单组:activePath,缺省第一个 tab)。 */
function visiblePaths(editor: Rec, openFilePaths: readonly unknown[]): string[] {
  const groups = Array.isArray(editor['groups']) ? editor['groups'].filter(isRec) : [];
  if (groups.length > 1) {
    const activeGroup = str(editor['activeGroup']);
    const ordered = [...groups].sort((a, b) => Number(b['id'] === activeGroup) - Number(a['id'] === activeGroup));
    return ordered.flatMap((g) => {
      const p = str(g['activePath']) ?? (Array.isArray(g['openFilePaths']) ? str(g['openFilePaths'][0]) : null);
      return p === null ? [] : [p];
    });
  }
  const p = str(editor['activePath']) ?? str(openFilePaths[0]);
  return p === null ? [] : [p];
}

/** 上次会话(explorer.read 的原始结果)恢复时首屏要挂载的懒加载 chunk,按需要的先后排列。 */
export function startupChunksForSession(read: unknown, windowSeq: number, fresh: boolean): StartupChunk[] {
  const data = isRec(read) && read['ok'] === true ? read['data'] : null;
  const windows = !fresh && isRec(data) && Array.isArray(data['windows']) ? data['windows'] : [];
  const entry = windows.find((w): w is Rec => isRec(w) && w['windowSeq'] === windowSeq);
  const editor = entry && isRec(entry['editor']) ? entry['editor'] : null;
  const openFilePaths = editor && Array.isArray(editor['openFilePaths']) ? editor['openFilePaths'] : [];
  if (editor === null || openFilePaths.length === 0) return ['welcome'];
  const out: StartupChunk[] = ['editor'];
  for (const path of visiblePaths(editor, openFilePaths)) {
    const engine = engineFor(path, editor['mode']);
    if (engine !== null && !out.includes(engine)) out.push(engine);
  }
  return out;
}

const LOADERS: Record<StartupChunk, () => Promise<unknown>> = {
  editor: loadEditorPanelModule,
  code: loadCodeEditorModule,
  milkdown: loadMilkdownEditorModule,
  search: loadSearchEditorModule,
  welcome: preloadWelcomePage,
};

/** 按顺序发起预取(fire-and-forget;失败吞掉,面板真挂载时再加载)。 */
export function preloadStartupChunks(chunks: readonly StartupChunk[]): void {
  for (const c of chunks) LOADERS[c]().catch(() => {});
}
