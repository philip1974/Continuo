# e2e 测试钩子就绪 = 应用已能响应按键

e2e 用 `waitForTestHooks`(等 `window.__continuoTest` 出现)作为「可以开始操作」的信号,218 个 spec 在它之后立即按快捷键。

此前钩子在 `renderApp` 之后**同步**挂上,这时 React 还没提交首帧,`App` 里 `useCommandHotkeys` 的 keydown 监听也还没注册
(实测 8 次启动里 6 次钩子出现时 `#root` 仍为空)。按键若先于监听到达就被丢掉:全量 e2e 负载高时
`search-preview-whitespace` 的 ⇧⌘F 两轮都在同一位置没打开搜索(单独跑 10/10 通过)。

## 行为(`mounted-signal.spec.tsx`)

1. `renderApp` 返回的 Promise 在根组件首次挂载的 effect 里 resolve —— 父组件的 effect 在子树全部 effect 之后执行,
   resolve 时 `App` 的 effect(含快捷键监听注册)都已跑完
2. StrictMode 下 effect 重复执行只 resolve 一次
3. e2e 钩子 `window.__continuoTest` 在该 Promise resolve 后才挂上(`src/main-app.ts`)
