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

**问题**:SharedTab 的组强调条(`tab-indicator-<groupId>`)挂 motion `layoutId`(标题原先也挂 `panel-title-<panelId>`,已删除:
跨组飞行从未生效,见 `shared-tab/`)。motion 12.38 的根投影节点 `sharedNodes`(Map<layoutId, NodeStack>)只增不删:`NodeStack.remove`
不清 `lead`,条目本身永不删除 → 每个关掉的组留一个 NodeStack 及其整棵投影节点。

**契约**:tab 卸载(关闭)或挪到别的组后,延迟 `SHARED_LAYOUT_RELEASE_DELAY_MS` 检查它用过的(旧)组强调条 layoutId:栈里已没有仍挂在文档上的
成员 → 删掉该条目;仍有(同组别的 tab 接过了强调条)→ 保留。延迟远大于一帧:同一次更新里新成员接手(组内强调条滑动)不受影响。
「仍挂在文档上」按 `nodeType` / `isConnected` 判断,不用 `instanceof Element`:popout 子窗里的元素可能属于子窗 realm,主窗的 `Element`
认不出 → 会把仍挂着的条目误删(此后子窗里第一次切 tab 不滑动)。

VSCode 参考:tab 强调条是 `.tab.active` 的 CSS 边框(`src/vs/workbench/browser/parts/editor/multiEditorTabsControl.ts`),没有全局共享布局表;
此处保留 motion 动效,只补上卸载后的清理。跨窗口元素判断参照 VSCode `src/vs/base/browser/dom.ts` `isHTMLElement`
(同时认主窗与元素所在窗口的构造器,不单靠全局 `instanceof`)。

规范:`shared-layout-release.spec.tsx`(含 motion 内部行为守护:卸载后条目仍在 → 升级 motion 若修了会提示)。
