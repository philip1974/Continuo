# dock-panel-error-boundary — 内置面板加载失败只影响该面板,可就地重试

## 背景 / 缺陷

内置面板(终端、设置、调试等)多是懒加载 chunk(`preloadableLazy`,`src/lib/lazy-panel.tsx`)。chunk 缺失 / 损坏(安装不完整、
升级时旧窗口请求已被替换的 chunk)时加载失败作为渲染错误抛出;dock 只给第三方插件面板包了 `PluginRenderBoundary`,内置面板
没有局部边界 → 错误一路冒泡到根,**整个窗口白屏**,界面里无从恢复。

## 对齐 VSCode

编辑器打开失败时 `ErrorPlaceholderEditor`(`src/vs/workbench/browser/parts/editor/editorPlaceholder.ts`)只在该编辑器位置显示
错误与「Try Again」,工作台其余照常。

## 行为契约(`panel-error-boundary.spec.tsx`)

- dock 的 `PanelHost`(`src/shell/dock/panel-components.tsx`)给内置面板内容包 `PanelErrorBoundary`
  (`src/shell/dock/PanelErrorBoundary.tsx`);第三方插件面板仍走 `PluginRenderBoundary`(`plugin-render-isolation/`)。
- 出错时只有该面板显示错误块:`role="alert"` 只包文案「此面板加载失败。」,「重试」按钮在 alert 区外(三语;按钮文字不读进警报);其它面板与窗口其余部分照常可用。
- 「重试」换 key 重挂面板内容;`preloadableLazy` 不缓存失败的加载 → 重新请求 chunk,成功即显示面板内容;焦点在错误块内时
  交给重挂出的面板内容(等落点出现,不掉到 body)。
- e2e:`tests/e2e/panel-chunk-load-failure.spec.ts`(删掉终端 chunk 后新建终端只有该面板报错、其余界面可用;放回后点「重试」恢复)。
