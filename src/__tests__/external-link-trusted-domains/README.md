# external-link-trusted-domains(外链确认 + 受信任的域)

对齐 VSCode 链接保护(`src/vs/workbench/contrib/url/browser/trustedDomainsValidator.ts`、`trustedDomains.ts`、
`src/vs/platform/url/common/trustedDomains.ts`):打开不受信的 http(s) 链接前先确认,用户可信任整个源 / 域名及其子域。
打开不可信项目时,Markdown 链接文字、终端 OSC 8 链接文字都可以与真实地址完全不同;确认框给出完整的真实地址。

## 模块

| 文件 | 职责 |
|---|---|
| `electron/shared/trusted-domains.ts` | 匹配规则 `isUrlTrusted`、「配置受信任的域」选项 `trustChoicesFor`、默认受信、列表规整(main / renderer 共用) |
| `electron/main/services/trusted-domains.service.ts` | 用户受信列表:`userData/trusted-domains.json`,串行读写,变更广播 |
| `electron/main/external-link-confirm.ts` | 原生确认框与「配置受信任的域」 |
| `electron/main/services/shell.service.ts` `openExternalIfAllowed` | 外链唯一出口:长度上限 → scheme 白名单 → sanitize → **受信域名确认** → 系统打开;IPC 入口拒绝时带 code(`EXTERNAL_LINK_TOO_LONG` / `EXTERNAL_LINK_BLOCKED`) |
| `src/plugins/settings/TrustedDomainsSettingRow.tsx` | 设置页「受信任的域」(`workbench.trustedDomains`) |

## 行为

### 确认(`open-external-confirm.spec.ts`)

- 所有外链入口都经 main 的 `openExternalIfAllowed`:编辑器 ⌘ 单击、Markdown 编辑 / 预览(含 mermaid 图链接)、终端 URL 与 OSC 8
  链接、插件页 / 市场页的 `target=_blank`(windowOpenHandler)、页面导航被拦(导航守卫)。帮助菜单的链接(本应用仓库)直接打开
- http(s) 且不受信 → 原生对话框(挂在获焦窗口上):「是否要让 Continuo 打开外部网站?」+ 完整地址(WHATWG 规范化后的 href,
  国际化域名显示 punycode,不截断);按钮「打开」「复制」「配置受信任的域」「取消」
  - 打开 → 系统打开;复制 → 地址进剪贴板、不打开;取消 → 不打开(不算失败,不提示)
  - 配置受信任的域 → 第二个对话框:信任 `<scheme://host[:port]>` / 信任 `<末两级域名[:端口]>` 及其所有子域(同 VSCode 按 authority
    取:非默认端口时模式与标签带端口,`https://a.example.com:8443` → `*.example.com:8443`,否则无端口模式只匹配默认端口、选了也打不开)(IPv4 带端口:该地址的
    所有端口)/ 信任所有域(禁用链接保护)/ 管理受信任的域 / 取消。选了信任 → 写入并按新列表判定、打开;管理 → 打开设置页这一项
- 是否打开由 main 决定(原生对话框):页面内容(Markdown、终端输出、插件页)无法伪造「已确认」
- mailto 不走受信域名(VSCode 只校验 http / https);白名单外的 scheme 仍直接拒绝

### 匹配规则(`trusted-domains.spec.ts`,VSCode isURLDomainTrusted / testUrlMatchesGlob 的子集)

- `https://example.com`:scheme 与主机都相同(不隐式匹配子域);不写 scheme 的模式匹配 http 与 https
- `*.example.com`:example.com 本身及任意层子域
- 其余位置的 `*`(VSCode urlGlob):`https://github.com/microsoft/*`、`https://*-dev.example.com`、`*.example.com/*` —— 主机里的 `*` 只在
  主机名内匹配、路径里的只在路径内匹配(VSCode 整串匹配,`*` 可越过主机边界:`https://*-dev.example.com` 会匹配
  `https://evil.com/x-dev.example.com`,这里不跟);此前只认开头的 `*.`,其余 `*` 当普通字符,存下的模式从不匹配。不转正则
  (多个 `*` 在长链接上指数级回溯)
- 模式主机里带用户信息(`https://github.com@*.com`)或反斜杠 → 不匹配任何链接(此前规范化时 `x@` 被丢掉，成了信任所有 .com)
- 链接的完整域名写法(`docs.example.com.`)与去掉末尾点的主机等价;「信任末两级域名」对它给出 `*.example.com`(不是 `*.com.`);通配模式原样比较 —— 旧版给出并已保存的 `*.com.` 不会扩权成信任所有 .com;精确主机模式(含「信任此源」存下的带点写法)照常去点匹配
- 路径前缀按段匹配(`/a` 匹配 `/a`、`/a/b`,不匹配 `/ab`;`..` 先由 URL 解析消去);github.com 路径不区分大小写
- 端口:不写 = 默认端口;`:*` = 任意端口
- localhost / 127.0.0.1 / [::1] 始终受信;带用户信息(`https://github.com@evil.test`)的链接一律不受信;`*` = 信任所有
- 主机名按 punycode 比较:同形字域名不会匹配到 ASCII 域名

### 默认受信

- `https://github.com/philip1974/Continuo`(本应用仓库;帮助菜单的文档 / 发行说明 / 报告问题都在其下)。VSCode 的默认列表
  (product.json `linkProtectionTrustedDomains`,只在官方发行版里,OSS 构建为空)是它自己的产品域名;Continuo 的产品域名就是这个仓库,
  其余由用户添加。默认项在设置页标「默认」、不可删除

### 设置页(`trusted-domains-settings.spec.tsx`)

- 通用页「受信任的域」(`workbench.trustedDomains`,可搜索、`@id:` 定位):默认项只读;用户项可移除;输入框 + 「添加」
- 添加 main 规整时会丢掉的模式(无主机:`http:`、`https://`、`ftp://`)或列表已满(500 项)→ 不提交，保留输入、行内说明原因
  (`aria-invalid`、播报),改输入即清除;此前照常提交、main 丢掉后返回成功，输入框清空而列表不变，看起来像已添加
- 移除后焦点(见 `settings-focus-after-action`):原位置下一项(没有则上一项)的移除按钮,用户项清空则到添加输入框;写回期间
  焦点已移到列表外不抢,写回失败焦点留在原按钮
- 描述行带 id(`setting-description-<id>`),添加输入框 `aria-describedby` 引用它(同 `setting-item-row`;本行无「已修改」);
  列表项的移除按钮不引用(VSCode 列表 widget 行 aria-label 只读该项)
- 值在 main(不进设置值 store),经 IPC 读写;确认框里「信任 <域名>」等别处的变更经广播实时出现
- 命令「首选项: 管理受信任的域」(`workbench.action.manageTrustedDomain`,VSCode 同 id)打开设置并以 `@id:workbench.trustedDomains` 过滤

### 持久化

- `userData/trusted-domains.json` = `{ version: 1, domains: [...] }`(只存用户项);缺文件 = 空
- 读得出来但内容不对(JSON 损坏 / 格式不符 / 超大)→ 原文件隔离为 `.corrupt` 留证(不覆盖更早的证据),`domains` 里能抢救出的
  合法条目保留并立即写回,之后照常保存(同 workspace-trust 的损坏隔离;不因一次损坏让以后信任的域永远存不下来)
- 读不出来(权限 / IO 错误,内容未知)→ 本次运行按空列表处理(只会多问),且不写盘(不覆盖原文件);「配置受信任的域」对话框与
  设置页写明「本次修改只在退出 Continuo 前有效，不会保存。」(设置页这行是挂载时读到的静态状态说明,不带 role / aria-live)

## 与 VSCode 的差异

- 管理界面是设置页里的列表,不是 VSCode 的 `trustedDomains:/Trusted Domains` JSON 编辑器
- 「配置受信任的域」是第二个原生对话框(VSCode 是快速选择)
- 持久化:VSCode 存在应用级 storage(SQLite;`readTrustedDomains` 对 JSON 解析失败静默当空,数据库打不开时删库改用 `.backup`,
  再不行用内存库)。Continuo 是独立 JSON 文件:损坏隔离留证并抢救条目,读不出来时不写盘并明确提示
- 确认框显示完整地址(VSCode 超过 60 字符时截掉 query / fragment 的中段)
- 不区分「来自工作区的链接」与受信工作区(VSCode `workbench.trustedDomains.promptInTrustedWorkspace`):始终确认

## e2e

`tests/e2e/external-link-confirm.spec.ts`:main 的 `shell.openExternal` 换成只记录的替身、`dialog.showMessageBox` 换成按序应答的替身
(绝不真的打开浏览器);Markdown 预览单击 / 编辑器 ⌘ 单击 / 终端 OSC 8 ⌘ 单击外链 → 确认框带完整地址,取消不打开、打开才打开;
「信任域名」后不再询问,设置页出现该项;非默认端口链接「信任 <域名:端口> 及其所有子域」后本次打开、同端口子域不再询问;
Markdown 预览悬停链接显示真实地址;Markdown 超过 2048 字符的链接提示过长;终端 OSC 8 `ftp:` 链接 ⌘ 单击给出本地化的「出于安全原因
未打开此链接」提示(不打开、不弹确认框)。

- 带路径的通配子域模式(`*.github.com/Foo`):路径大小写口径按链接的实际主机定,模式与链接同口径(边界审计第 106 轮;此前模式按 `github.com` 转小写、`gist.github.com` 的链接不转,带大写的路径永远匹配不到)。

- 确认框里选了「信任 <域>」但存不下来(写盘失败 / 列表已满 500 项):照常打开这一次,并另弹一条说明「未能保存」(边界审计第 126 轮;此前链接不打开、无任何提示)。
  - 「未能保存」只在确实没存下时出现;存下了就按新列表判定 —— 带用户名 / 密码的链接每次都确认,选了信任这次也不打开(第 127 轮复审)。

- 解析不了的 http(s) 链接(边界审计第 159 轮):`https://xn--a.evil.example/`(非法 punycode 标签)、主机里有 `|` `^` 空格、端口越界等 —— 以前因「不是 http 链接」跳过确认、原样交给系统打开。现在 scheme 是 http(s) 而解析不出主机的直接拒绝,不打开。
- 确认框生成的规则自洽(边界审计第 161 轮):主机去掉一个末尾点后仍以点结尾(`docs.example.com..`)、或主机名里有字面 `*` 时,不再给「信任此源 / 信任域名及子域」,只给「信任所有域」—— 否则生成的规则匹配不上链接自己(点了没反应),或被当成通配(`https://*.com` = 所有 .com)。
- 「配置受信任的域」的默认按钮(第 162 轮):只剩「信任所有域」一项时默认按钮是「取消」,不是它 —— 否则一按回车就关掉整个链接保护。
- `trusted-domains-add-keeps-newer-draft.spec.tsx`(边界审计第 221 轮):添加写回在途时用户已输入下一项 → 应答到达后只清仍是这次提交的那份草稿,不抹掉新输入。

- 模式路径含非 ASCII / 空格(`https://example.com/文档`、`example.com/my docs`):链接 pathname 是百分号编码、模式按原文比较,永远匹配不上。两边统一成 URL 解析后的编码形式、转义大写(VSCode encodeURLPathForMatching)。(边界审计第 371 轮,`path-pattern-encoding`)

- 路径编码拼在固定主机后解析,不当相对 URL:链接路径以 `//` 开头时(`github.com//attacker/philip1974/Continuo`)第一段曾被当成主机吞掉,借受信路径免确认打开(33790dec6 引入)。(边界审计第 372 轮,`trusted-path-double-slash`)
