# 「从 Git URL 安装」输入行(GitUrlInstallForm)

行为契约:**输入框里按 Enter 等同点「安装」(IME 组合中的 Enter 不算);安装进行中输入框改 readOnly(不 disabled),
焦点不掉回 body;从按钮发起的安装结束后焦点回到输入框。**

对照 VSCode:扩展视图 / Quick Input 里输入后按 Enter 即提交;操作进行中输入框保持可聚焦(进度条提示),不丢焦点。

## 模块

| 文件 | 职责 |
|---|---|
| `src/plugins/GitUrlInstallForm.tsx` | UI(设置 → 插件、插件市场共用) |
| `src/design/ime.ts` | `isImeComposing`(组合中按键判定,仓库共用) |

## 规范文件

- `git-url-install-form.spec.tsx`

## 关键行为

- 输入非空 URL 按 Enter → install(trim 后的 URL)一次
- IME 组合中(isComposing / keyCode 229)的 Enter → 不安装
- 空 / 全空白输入按 Enter → 不安装
- 安装中:输入框 readOnly 且不 disabled,原先在输入框的焦点保持;再按 Enter 不重复安装(单飞)
- 点按钮发起的安装结束后(按钮 busy 时 disabled 会丢焦点)→ 焦点回到输入框
- 安装成功(install 返回 true)→ 清空输入
- 忙碌态 / 单飞闸门 /「覆盖并更新」确认框按 `slot` 存在会话级 `src/plugins/install-ops-store.ts`:安装中卸载(切到别的设置页)再挂载
  → 仍显示安装中、按钮禁用、输入框 readOnly,再提交不重复安装;等确认时卸载再挂载 → 确认框仍在,确认结果照常交回安装流程
- 确认框(`plugins_tab.install.update_confirm_*`)由本组件渲染,两处入口共用 `runGitUrlInstall`(`src/plugins/git-url-install.ts`)
