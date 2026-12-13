// Editor 面板 / 编辑引擎 chunk 的共享加载器(perf E2 的配套)。
//
// EditorPlugin(面板)、EditorPanel(引擎)、co-app(openFile({line}) 预加载)、启动预取(main-app 按会话)与
// 首次打开文件的预热共用同一组 preloadableLazy:谁先触发谁下载,其余调用拿同一 promise,不重复发起 import;
// 已加载后组件首次挂载即同步渲染(不经 Suspense,不吃 React 的 300ms 回退节流)。失败的 promise 不缓存 ——
// 下次调用重新 import,配合 EditorPanel 的引擎错误边界「重试」(换 key 重挂即重新加载)。
//
// 本模块不得静态 import CodeMirror / Milkdown(co-app 与 EditorPlugin 在 main-app 启动路径上)。

import { preloadableLazy } from '@/lib/lazy-panel';

export const editorPanelView = preloadableLazy(() =>
  import('./EditorPanel').then((m) => ({ default: m.EditorPanel })),
);
const codeEditorView = preloadableLazy(() =>
  import('./CodeEditor').then((m) => ({ default: m.CodeEditor })),
);
const milkdownEditorView = preloadableLazy(() =>
  import('./MilkdownEditor').then((m) => ({ default: m.MilkdownEditor })),
);
const searchEditorView = preloadableLazy(() =>
  import('../SearchEditor/SearchEditor').then((m) => ({ default: m.SearchEditor })),
);

export const loadEditorPanelModule = editorPanelView.preload;
export const loadCodeEditorModule = codeEditorView.preload;
export const loadMilkdownEditorModule = milkdownEditorView.preload;
export const loadSearchEditorModule = searchEditorView.preload;

/** 编辑引擎组件:已加载同步渲染;加载失败抛给 EditorPanel 的引擎错误边界,重试换 key 重挂即重新加载。 */
export const CodeEditorEngine = codeEditorView.Component;
export const MilkdownEditorEngine = milkdownEditorView.Component;
export const SearchEditorEngine = searchEditorView.Component;

/**
 * 预加载 CodeEditor 挂载所需的全部 chunk(Editor 面板 + CodeEditor 引擎)。冷启动时二者
 * 是串行的两级懒加载;openFile({line}) 先并行拉齐,再开始有界的 view 挂载等待。
 */
export function preloadCodeEditorEngine(): Promise<void> {
  return Promise.all([loadEditorPanelModule(), loadCodeEditorModule()]).then(
    () => undefined,
  );
}
