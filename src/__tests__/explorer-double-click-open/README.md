# 资源管理器双击打不开的文件只提示一次

行为契约:**双击一个打不开的文件(二进制 / 无权限 / 已删除),「打开失败」只提示一次;真正重复的操作照常再提示(通知计数照常累加)。**

## 背景

双击 = 两次 click(`detail` 1、2):第一下以预览方式打开,第二下常驻打开(BDD: `src/__tests__/editor-preview-tab/`)。此前两下各自
读盘、各自失败,各报一次「打开失败」,通知合并成「×2」—— 用户只做了一次操作。VSCode 双击打开失败只有一条错误通知。

## 模块

| 文件 | 职责 |
|---|---|
| `src/panels/Explorer/click-open-sequencer.ts` | 同一手势里的第二下(detail ≥ 2、同一文件)先等第一下的结果 |
| `src/panels/Explorer/FolderTree.tsx` | 文件行 click(FileRow `onFileOpen`)经 sequencer;键盘 Enter / 右键「打开」不经它 |

## 关键行为

- 第一下失败(或正在进行、随后失败)→ 第二下不再打开、不再提示。
- 第一下成功 → 第二下照常常驻打开(预览 tab 转常驻)并把焦点交给编辑器。
- 新手势照常:隔一会再单击 / 双击同一文件、键盘 Enter → 再次尝试打开并提示(计数 ×2 表示用户确实做了两次)。
- 只有本手势的第一下也经过 sequencer 时第二下才等它:⇧ 双击的第一下是多选单击(不打开),第二下不沿用更早手势留下的结果
  (例:单击非 UTF-8 文件后取消编码选择,再 ⇧ 双击同一文件 → 照常常驻打开;VSCode 每次双击无条件 `_open`)。FileRow 按行记
  「上一下是否调用了 onFileOpen」作为 `chained` 传入。
- 第二下落在另一个文件上(detail ≥ 2 但路径不同)→ 按常驻打开那个文件,不受上一个影响。
- `folder-tree-double-click-superseded-keeps-later-choice.spec.tsx`、`double-click-deferred-open-after-later-click.spec.tsx`(边界审计第 232 轮):
  双击的第一下读盘期间被更晚的用户选择超越 → 序列器按 onSuperseded 视为未打开:第二下不再常驻打开抢回激活,也不聚焦。
- `double-click-after-tab-switch-opens-pinned.spec.tsx`(边界审计第 233 轮):双击两下之间用户切了 tab(第一下因此被超越)→ 第二下才是最新的
  用户选择,照常常驻打开并激活;双击之后才有的用户选择仍让第二下不再打开。
