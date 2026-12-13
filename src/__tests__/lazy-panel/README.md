# lazy-panel(懒加载面板 / 编辑引擎首次挂载不挂起)

React 19 对 Suspense 回退节流:回退提交后 300ms 内解析出的内容推迟到满 300ms 才揭示(react-dom-client
`globalMostRecentFallbackTime + 300`,只作用于 retry lane),且每次回退都重置计时 —— 编辑器面板挂起 → 引擎再挂起,
恢复会话 / 首次打开文件 / 首次新建终端时内容推迟约 300–450ms,编辑器组空白。React.lazy 首次渲染无论 chunk 是否已预取都会挂起。

## 行为

1. `preloadableLazy` 组件:模块已加载(经其 `preload`,或共用该加载器的任何预取)→ 首次渲染同步出内容;未加载 → 先渲染空,
   加载完以普通状态更新换上,**不经 Suspense 挂起**(不受回退节流)。之后父组件重渲染不重挂(状态保留)。
   (`no-suspense-throttle.spec.tsx`、`open-panel-focus/panel-chunk-preload.spec.tsx`)
2. 加载失败抛给最近的错误边界;失败不缓存,边界换 key 重挂即重新加载(编辑引擎的「重试」)。(`no-suspense-throttle.spec.tsx`、
   `perf-audit/editor-engine-error-boundary.spec.tsx`)
3. 编辑器面板(`editorPanelView`)与编辑引擎(CodeEditor / Milkdown / 搜索编辑器)、冲突比较、欢迎页、终端、调试面板、
   屏幕录制浮层都经 `preloadableLazy`;面板 / 引擎预取后首次挂载同步渲染。(`editor-preloaded-sync.spec.tsx`)
4. 防回归:`src` 下(除 `lib/lazy-panel.tsx`)不得 import react 的 `lazy` 或调用 `React.lazy`;`lazy-panel.tsx` 本身也不用。
   (`no-suspense-throttle.spec.tsx`)
5. `lazyPanel` 缺省 props 复用稳定空对象。(`lazy-panel.spec.tsx`)

启动按会话预取见 startup-critical-path 第 4 条;终端 chunk 预热与面板组件共用 `terminal-chunk-warmup` 的加载器。
