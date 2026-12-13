# editor-completion-ime(输入法组字期间不弹补全)

对齐 VSCode:`src/vs/editor/contrib/suggest/browser/suggestModel.ts` 用 `editorIsComposing` 挡住组字期间的光标变化(不触发快速建议)与
内容变化(不重新过滤),`_onCompositionEnd` 在组字结束后:没开就触发快速建议,开着就重新过滤。

## 现象(第 288 轮 B 组)

`d.js`(有 `const nihao`)空行用拼音输入法组字 `n` → `ni`:补全列表弹出 `nihao`,与输入法候选窗重叠;上屏「你」后才关闭。上游
`@codemirror/autocomplete` 把组字事务(userEvent `input.type.compose`)当普通键入激活补全;开着的列表也随拼音重新过滤。

## 修复

`src/panels/Editor/codemirror-completion-composition.ts`(`compositionCompletionGuard`,并入 CodeEditor 的 basicSetup 与 Markdown 预览
代码块的 basicSetup):

- 改动文档的组字事务之后关掉补全(更新中不能派发,微任务里关:早于上游键入后的查询延迟与绘制),在途查询的结果随之作废。
- `compositionend` 后等组字的最后一次改动落定(20ms,同上游组字结束重查),本次组字改过文档就派发一次空的 `input.type` 事务
 (不进撤销历史),走上游普通键入的激活路径:非显式查询,弹不弹由各补全源按光标前文字决定(同键入一个字)。

同一补全机制的 HTML Emmet 项、Markdown 链接路径补全一并覆盖(链接路径「组字前列表开着、组字后重新请求」另见
`src/__tests__/markdown-path-completion/`)。

## 刻意差异

- 组字前已开着的列表在组字中关闭,而不是 VSCode 的保持原样不更新:上游没有冻结列表的公开 API;组字结束后重查,效果同 VSCode 的
  重新过滤。

## 行为(`completion-ime.spec.ts`,真实 `codeEditorBasicSetup`;e2e `tests/e2e/editor-completion-ime.spec.ts` 用 CDP 真实组字)

- 空行组字 `n` → `ni`:组字期间不弹;上屏「你」后不弹(没有匹配)
- 组字结束上屏为字母 `ni` → 重查弹出 `nihao`;之后普通键入照常
- 组字前列表已开:组字中途关闭,组字结束后重查
- 只有 compositionstart / compositionend、没改文档 → 不弹
- Markdown 预览代码块同样
- HTML 组字 `ul` → 组字期间不弹 Emmet 项,结束后弹出
