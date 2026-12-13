# editor-external-link-feedback

行为契约:**在 Markdown 编辑 / 预览 / 源码模式点链接,打不开时一定有可见反馈,不会「没反应」。**

## 行为

- 外链经 `coApi.shell.openExternal` 打开;被白名单拒绝 / 系统打开失败 / IPC 异常 → `notify.error`。
- 本地文件链接打开失败(不存在 / 读取失败 / 异常)→ `notify.error`。
- 不安全 / 未知 scheme(`javascript:` / `file:` / `data:` / `vbscript:` / 自定义协议 …)→ `notify.warn`
  「出于安全原因未打开此链接：<scheme>」(按 scheme 去重),不调用 openExternal;空链接 / 无法解析的相对路径不提示。
- http(s) / mailto 链接超过 2048 字符(外链长度上限)→ `notify.warn`「链接超过 2048 个字符，未打开」(`errors.EXTERNAL_LINK_TOO_LONG`,
  与终端链接同一文案),不调用 openExternal。
- main 外链出口按 code 拒绝:`EXTERNAL_LINK_BLOCKED` → 同上「出于安全原因未打开此链接：<scheme>」;`EXTERNAL_LINK_TOO_LONG` → 同上过长提示;
  其它失败照旧按 code 本地化的 `notify.error`(`external-link-open.ts`,终端链接共用)。
- 编辑 / 预览模式(Milkdown):危险 scheme 链接的 DOM `href` 在渲染时被清空(`scripts/vite-milkdown-link-href.ts`,
  见 `editor-markdown-link-href`),点击(预览普通点击、编辑 ⌘ / Ctrl+点击或 ⌘ / Ctrl+Enter)仍取链接 mark 的原地址交给
  `EditorPanel.handleLinkClick`,与源码模式同样给出上面的提示;默认导航照样吞掉,绝不导航。

## Modules

| File | Role |
|---|---|
| `src/panels/Editor/EditorPanel.tsx` | `handleLinkClick`:`resolveLink` → 外链 / 本地文件 / `blockedLinkScheme` 提示 |
| `src/panels/Editor/external-link-open.ts` | `openExternalLink` / `notifyBlockedLinkScheme` / `notifyLinkTooLong`:外链打开与打不开的提示(终端链接共用) |
| `src/panels/Editor/MilkdownEditor.tsx` | `activateLink`:DOM href 为空时经 `sourceLinkHref` 取链接 mark 原地址(气泡 `.link-display` 取显示文字) |

## Specs

| File | 覆盖 |
|---|---|
| `external-link-feedback.spec.tsx` | EditorPanel:外链 / 本地文件失败 → error;不安全 scheme → warn(去重);超长外链 → warn;空链接不提示 |
| `blocked-scheme-milkdown.spec.tsx` | 真实 Crepe + 补丁(`milkdown-patched` project):危险 scheme 链接 DOM href 为空,点击(含链接气泡里的地址、⌘ / Ctrl+Enter)交出原地址、吞掉默认导航 |
| `tests/e2e/markdown-link-targets.spec.ts` | 真实 Electron:编辑 / 预览模式点 `javascript:` / `file:` 链接弹出提示,不打开 |
