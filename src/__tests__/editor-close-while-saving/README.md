# 保存进行中关闭编辑器(editor-close-while-saving)

行为契约:**慢盘上 ⌘S 后马上 ⌘W(或点 tab ×、关闭编辑器组、全部关闭)不弹过时的「是否保存」:先等该文档进行中的保存
结束再判脏;「是否保存」框开着时文档变干净 → 自动收起并继续这次关闭。**

参考 VSCode `editorGroupView.shouldConfirmClose`:`editor.isDirty() && !editor.isSaving()` 才确认(正在保存的编辑器不问);
`closeEditors` 批量关闭同样跳过 `isSaving()` 的;确认结束后再查一次 `shouldConfirmClose`,已不需要确认就直接关。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/editor-file-actions.ts` | `pendingSavesOf` / `settleSavesOf`:按 tab 的保存串行链(`saveChains`)查 / 等进行中(含排队)的保存 |
| `src/panels/Editor/EditorPanel.tsx` | 关闭 tab(`onTabsCloseRequest`,× / ⌘W / 右键关闭类)与关闭编辑器组 / 全部关闭(`confirmCloseDocs`)前等保存;确认框开着时监视列出的 tab |

## 关键行为

1. 关闭 tab 时这批里有正在保存的 tab → 不立即判脏,等保存结束(成败都算)后再走原关闭流程:保存成功 → 不弹框直接关闭,
   内容已落盘;保存失败(仍脏)→ 照常弹「保存 / 不保存 / 取消」。等待期间 tab 保持打开。
2. 关闭编辑器组(dock tab × 的关闭守卫 `editorGroupCloseGuard`、命令「关闭编辑器组」)/ 全部关闭:`confirmCloseDocs` 先等这些文档
   进行中的保存再判脏;没有进行中的保存时同步往下走(未上抛输入的回写仍在调用方后续同步动作之前)。
3. 「是否保存」框(单个 tab、合并框、关闭组 / 全部关闭的框)开着时,框里列出的 tab 全部变干净 → 框收起、继续这次关闭
   (单个 tab = 同「不保存」推进这批,合并框 = 按这批重新推进,关闭组 = 按「不保存」结算);没有可丢的修改,不丢数据。
   仍脏(内容又变了)/ tab 已被别处关掉 → 框保持,由用户决定。

## 规范

- `editor-close-while-saving.spec.tsx`(jsdom,渲染两个 EditorPanel,写盘桩挂起模拟慢盘)
