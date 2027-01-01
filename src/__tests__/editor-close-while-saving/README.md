# 保存进行中关闭编辑器(editor-close-while-saving)

行为契约:**慢盘上 ⌘S 后马上 ⌘W(或点 tab ×、关闭编辑器组、全部关闭)不弹过时的「是否保存」:先等该文档进行中的保存
结束再判脏;「是否保存」框开着时文档变干净 → 自动收起并继续这次关闭。**

参考 VSCode `editorGroupView.shouldConfirmClose`:`editor.isDirty() && !editor.isSaving()` 才确认(正在保存的编辑器不问);
`closeEditors` 批量关闭同样跳过 `isSaving()` 的;确认结束后再查一次 `shouldConfirmClose`,已不需要确认就直接关。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Editor/editor-file-actions.ts` | `pendingSavesOf`:按 tab 的保存串行链(`saveChains`)查进行中(含排队)的保存 |
| `src/panels/Editor/EditorPanel.tsx` | 关闭 tab(`onTabsCloseRequest`,× / ⌘W / 右键关闭类)与关闭编辑器组 / 全部关闭(`confirmCloseDocs`)共用 `whenCloseSettled`:等保存及其失败弹出的覆盖确认框(各组面板登记,跨组可见)结束;确认框开着时监视列出的 tab |

## 关键行为

1. 关闭 tab 时这批里有正在保存的 tab → 不立即判脏,等保存结束(成败都算)后再走原关闭流程:保存成功 → 不弹框直接关闭,
   内容已落盘;保存失败(仍脏)→ 照常弹「保存 / 不保存 / 取消」。等待期间 tab 保持打开。
   - 等待期间该 tab 算作**关闭中**:再按 ⌘W 不重复排队,改关它关掉后会成为活动的 tab(同组最近使用的、不在关闭中的;是固定 tab
     或没有 → 不动),连按 ⌘W 每按一次关一个(VSCode 正在保存的编辑器直接关闭,下一个立即成为活动的)。
   - 保存失败弹出覆盖确认框(写保护「覆盖」/ 磁盘已被外部修改)→ 等该框结束再判脏,不把「是否保存」叠在它上面:覆盖 → 又一次保存,
     接着等;取消 → 仍脏,弹「是否保存」。
   - 刻意差异:VSCode 关闭时不等保存(编辑器立即关闭,脏 model 留在内存里,保存失败以通知告知);Continuo 的未保存内容在 tab 里,
     先关 tab 再后台保存失败会丢修改 → tab 留到保存结束,失败照常确认,不丢数据。
2. 关闭编辑器组(dock tab × 的关闭守卫 `editorGroupCloseGuard`、命令「关闭编辑器组」)/ 全部关闭:`confirmCloseDocs` 先等这些文档
   进行中的保存再判脏;没有进行中的保存时同步往下走(未上抛输入的回写仍在调用方后续同步动作之前)。
   - 同关闭 tab:保存失败弹出的覆盖确认框(可能在别的组,如从另一组发起全部关闭)结束后再判脏,不叠放「是否保存」;
     覆盖成功 → 不再问,照常关闭;取消 → 仍脏,弹「是否保存」(第八十九轮审计 A)。
   - ⌘W 正在等保存时再关闭编辑器组 / 全部关闭(可能从另一个组发起):`confirmCloseDocs` 开始时把各组面板里等着关闭的同一文档
     吸收过来(`absorbTabCloseWaits`,模块级登记),同一次关闭只问一次 —— 只弹一个「是否保存」;取消 → 两处都不关(第九十轮审计 A)。
3. 「是否保存」框(单个 tab、合并框、关闭组 / 全部关闭的框)开着时,框里列出的 tab 全部变干净 → 框收起、继续这次关闭
   (单个 tab = 同「不保存」推进这批,合并框 = 按这批重新推进,关闭组 = 按「不保存」结算);没有可丢的修改,不丢数据。
   仍脏(内容又变了)/ 只有部分 tab 被别处关掉 → 框保持,由用户决定;列出的 tab **全都**已被关掉(关闭 tab 的框按本组看)→
   没有可问的了,按取消收起,不留残留框。
4. 「关闭已保存」把正在保存的 tab 算作已保存(VSCode `doGetEditorsToClose` savedOnly:`!isDirty() || isSaving()`),一并关闭(关闭时
   照常等保存结束再判脏);此前保存中的仍按脏留下。

## 规范

- `editor-close-while-saving.spec.tsx`(jsdom,渲染两个 EditorPanel,写盘桩挂起模拟慢盘)
- `close-saved-while-saving.spec.tsx`(第 4 条)
- `close-image-tab-during-case-rename.spec.tsx`(边界审计第 251 轮):只改大小写的另存为(图片 / 文本)在途时点 × → 等它结束再关;期间 tab
  在保存链里换了 id,关闭跟着换成新 id(onSaveChainMove),不被吞掉。
- `close-tab-case-renamed-in-chain-then-cmd-w-closes-next.spec.tsx`(边界审计第 252 轮):等保存结束再关期间 tab 在链里换了 id,面板的关闭
  等待表同样跟着换 → ⌘W 认得出它已在关闭中,改关下一个。
