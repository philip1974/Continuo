# 关闭 Chromium 拼写检查(隐私)

行为契约:**Continuo 的所有窗口(主窗、popout 子窗)都不启用 Chromium 内建拼写检查,也不初始化拼写服务** —— 开着时
Windows / Linux 会按界面语言从 Google CDN 下载 hunspell 词典(macOS 用系统拼写服务)。对齐 VSCode
`src/vs/platform/windows/electron-main/windows.ts` `defaultBrowserWindowOptions` 的 `webPreferences.spellcheck: false`
(主窗 `windowImpl.ts` 与辅助窗口 `auxiliaryWindowsMainService.ts` 都经它建窗)。

## 行为

1. `buildCommonWebPreferences()`(主窗 `createMainWindow` 与 popout 子窗 `setWindowOpenHandler` 的
   `overrideBrowserWindowOptions` 共用)带 `spellcheck: false`。
2. 应用就绪后、建任何窗口前,`session.defaultSession.setSpellCheckerEnabled(false)`。
3. 没有功能依赖拼写检查:CodeMirror 正文自带 `spellcheck="false"`;Markdown 编辑模式(Milkdown contenteditable)此前会画
   红色波浪线,但 Continuo 的右键菜单没有拼写建议 / 加入词典入口,关闭后只是不再画线。Continuo 没有插件 webview。

## 刻意差异

- 会话级 `setSpellCheckerEnabled(false)` 是 VSCode 没有的一层(VSCode 只设 webPreferences):保证拼写服务不被初始化、不下载词典。

## 规范

- `spellcheck-disabled.spec.ts`:`buildCommonWebPreferences` 的 `spellcheck === false`;主窗 / popout 都用它建窗;
  `index.ts` 在建窗前关掉会话拼写检查。
- e2e `tests/e2e/privacy-spellcheck.spec.ts`:实际运行时默认会话及主窗 / popout 子窗所在会话 `isSpellCheckerEnabled()` 为 false
  (Electron 不暴露窗口生效的 `webPreferences.spellcheck`,由单测钉住)。
