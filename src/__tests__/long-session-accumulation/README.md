# long-session-accumulation(整天不关窗口:随操作次数无界累积)

重度用户一整天不关窗口,反复切 tab、开关终端 / 拆分。下列状态必须**不随操作次数增长**(只与当前打开的东西有关)。

## 1. 代码编辑器每次挂载不追加 CSS 规则

**问题**:`EditorView.theme({...})` 每次调用都生成新的主题类名 + 新 StyleModule;style-mod 只挂不卸,模块永久留在文档样式表里。
`CodeEditor` / `ConflictDiffPanel` 在每次挂载构建扩展时调用它 → 每切一次 tab 永久多 5 条规则(2000 次切换:规则 832 → 10832,
切换耗时中位 16 → 30ms;非 adopted 分支每次挂载还要把整张表 `getRules()` 重拼一遍)。

**契约**:内容静态的主题扩展是模块级常量(依赖设置的变体按有限取值缓存,如 `editorCursor`);同一组件连续挂载 / 卸载 N 次后,
`document.styleSheets` 的规则总数与第一次挂载后相同。

VSCode 参考:主题 CSS 由 theming participant 汇总成一张样式表、换主题时整表替换(`src/vs/workbench/services/themes/browser/workbenchThemeService.ts`
`applyTheme` / `src/vs/platform/theme/common/themeService.ts` `registerThemingParticipant`),编辑器实例本身不注入规则。

规范:`code-editor-style-modules.spec.tsx`、`src/__tests__/editor-save-conflict-compare/conflict-diff-panel.spec.tsx`(「重复打开不累积 CSS 规则」)。

## 2. 关闭的 tab / 组不在 motion 共享布局表留残留

**问题**:SharedTab 的标题(`panel-title-<panelId>`)与组强调条(`tab-indicator-<groupId>`)挂 motion `layoutId`。motion 12.38 的
根投影节点 `sharedNodes`(Map<layoutId, NodeStack>)只增不删:`NodeStack.remove` 不清 `lead`(跨组飞行要靠这个刚卸载的旧 lead 起飞),
条目本身永不删除 → 每个关掉的面板 / 组留一个 NodeStack 及其整棵投影节点(约 10KB / 终端,新建 → 拆分 → 全关一轮留 3 个)。

**契约**:tab 卸载后(关闭、拖走),延迟 `SHARED_LAYOUT_RELEASE_DELAY_MS` 检查它用过的两个 layoutId:栈里已没有仍挂在文档上的成员 → 删掉该条目;
仍有(同组别的 tab 接过了强调条、拖到别组后接着显示标题)→ 保留。延迟远大于一帧:同一次更新里新成员接手(跨组飞行 / 组内强调条滑动)不受影响。

VSCode 参考:tab 强调条是 `.tab.active` 的 CSS 边框(`src/vs/workbench/browser/parts/editor/multiEditorTabsControl.ts`),没有全局共享布局表;
此处保留 motion 动效,只补上卸载后的清理。

规范:`shared-layout-release.spec.tsx`(含 motion 内部行为守护:卸载后条目仍在 → 升级 motion 若修了会提示)。
