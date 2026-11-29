# StatusBar(底部 24px 状态栏)

行为契约:**左:workspace basename + 「侧栏已隐藏」hint(sidebarOpen=false 时);
右:active editor 文件名(+dirty ● 圆点) + 行/词/字符;无 active → 不显示文件信息。只显示真实信息,不放写死的占位(分支名 / 编码 / 换行)。
agent terminal 数量 > 0 → 显示「N agent」按钮(点击 → design Modal 确认框,确认后 revoke + IPC revoke;不用原生 window.confirm)。IPC revoke 成功 → 清掉 renderer 仍显示的 agent 授权弹窗(以 `'cancelled'` 结算,应答方不再向 main respond;main 撤销时已结算并删除全部 pending 请求)。
「复制 MCP 配置」按钮调 coApi.mcp.getStdioConfig + clipboard(动作与反馈在 `src/shell/use-copy-mcp-config.ts`,Debug 面板空态共用)。
插件 statusBar items 按 side('left'/'right')分别渲染。**

## 模块

| 文件 | 职责 |
|---|---|
| `src/shell/StatusBar.tsx` | UI |
| `src/lib/text-stats.ts` | `computeTextStats`(行 / 词 / 字符数,已测) |
| `src/plugins/registries/StatusBarRegistry.ts` | 插件 statusBar items |

## 关键行为

### 工作区与 sidebar

- root 缺 → 「未打开文件夹」(与资源管理器空态同一用语;VSCode 中文版无文件夹时说「尚未打开文件夹」,不说「无工作区」)
- root 有 → basename
- sidebarOpen=false → 显示「侧栏已隐藏」

### 右侧文件信息

- activeTab=null → 不显示文件信息
- 主窗活动的是终端等非编辑器 dock 面板 → 不显示文件信息(见 `chrome-active-panel`)
- activeTab + filePath → basename + dirty ●(active.dirty=true 时)
- 行/词/字符 来自 text-stats

### agent 计数

- sessions 中 originHint='agent' 数 > 0 → 显示按钮「N agent」+ ● 标记

### 插件 items

- coApp.statusBar 中 side='left' → 在 root 之后
- side='right' → 在 MCP 按钮之前
- 对齐 VSCode(条目有最大宽度、省略号截断,插件项不能挤没内置项):插件项 `min-w-0 max-w-[40vw] truncate`,收缩权重
  `shrink-[1000]`(空间不够先缩插件项,当前文件名默认权重 1);渲染结果为字符串时 `title` 为全文
- 内置 MCP 复制按钮、Agent 授权 / 撤销指示 `shrink-0`,不被插件长文本挤出 footer(e2e 截图 640 / 800 宽复拍确认)

### 窄宽不折行(VSCode:状态栏项从不折行,空间不够整项隐藏 / 截断)

- 所有条目单行(`whitespace-nowrap` / `truncate`,含插件贡献项);左右两组 `min-w-0 overflow-hidden` 可收缩、溢出裁掉
  (组 `self-stretch -mx-1 px-1`,不裁按钮焦点环)
- footer 是 `@container`:容器 < 2xl(42rem)先隐藏行 / 词 / 字符统计;< xl(36rem)MCP 复制按钮只显示图标(文字隐藏,
  title / aria-label 不变,复制结果仍由 live region 播报)
- 400 宽 + 隐藏侧栏 + 打开文件时 en / zh / ko 都不折行(e2e 截图复拍确认)

### MCP 复制

- 点按钮 → coApi.mcp.getStdioConfig + writeText
- ok → 文案变「已复制」1.5s 后回归
- ok=false 或 unavailable → 文案变「MCP 不可用」/「复制失败」

### 按钮名称含可见文字(WCAG 2.5.3 Label in Name)

- MCP 复制按钮名称 =「复制 MCP 配置」(默认可见文字;复制结果期间与窄宽只剩图标时不变),长说明(`claude mcp add` …)
  只在 `title`(作可访问描述)。
- agent 撤销按钮名称以可见文字开头,再接撤销说明:「1 个 agent，撤销授权并终止…」/「Agent 已授权，撤销授予…」
  (`statusbar.agent_revoke_aria`),`title` 仍是撤销说明。
- 全仓同类排查:其余带可见文字且设 aria-label 的按钮 / 链接(市场卡片、插件行操作、打开最近)名称均以可见文字开头
  或包含可见文字;终端查找条 `.*` / `Aa` / `W` 是符号,不适用。

## 无 agent 会话时的授权撤销入口(终审 P1)

- 只授予了调试域(外部 MCP 客户端 `debug.launch` → 本次启动期间允许)或终端域,但当前没有 agent terminal 时,
  状态栏仍显示撤销入口(文本「Agent 已授权」,带 `data-agent-revoke`),确认后撤销终端 / 调试 / 插件工具三个域的授权
  (调试授权等同任意代码执行,不能只能靠退出应用撤销)。
- 只有外部客户端(stdio 未发 hello)的「本次启动期间允许」(`external*`)时同样显示入口,确认后全部清除。
  可见性判断与撤销都取自 `agent-auth.store` 的单一来源(`hasAnySessionGrant` / `SESSION_GRANT_KEYS`)。
- 撤销 IPC 失败时回滚全部授权位(`SESSION_GRANT_KEYS`,含外部客户端):放行权威在 main,授权位只决定撤销入口
  是否显示;失败时 main 可能仍有授权,不能把它藏起来。
- 既无 agent 会话也无任何授权时不显示入口。
- 无会话时确认框用 `permissions.revoke_all.confirm_grant_only` 文案(不提「终止 N 个 terminal」,但点明任一窗口的
  agent terminal 也会被一并终止)。
- 该确认文案与撤销入口提示 `statusbar.agent_revoke_grant_tooltip` 在 en / zh / ko 中都须列出插件工具域。

## 撤销确认框的数量是全局数

撤销作用于**所有窗口**(main 终止全部 agent terminal、清空全部窗口的授权、轮换 token),而本窗口 terminal store
只含本窗口会话。故:

- 打开确认框时经 `coApi.agentAuth.countAgentTerminals()`(main 通道 `agent-auth:count-agent-terminals`)现取全局数;
  A 窗 1 个、B 窗 2 个,在 A 撤销 → 确认框写 3 个;本窗 0 个而其它窗有 → 照样写「将终止所有窗口共 N 个」。
- 全局数为 0、取数中或取不到 → `confirm_grant_only` 文案(点明任一窗口的 agent terminal 也会被终止,不误导)。
- 状态栏按钮与提示里的数量仍是本窗口数,提示 `statusbar.mcp.revoke_tooltip` 写明「终止所有窗口的 agent terminal
  (本窗口 N 个)」。三语对齐。
