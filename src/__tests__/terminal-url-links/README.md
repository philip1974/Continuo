# 终端 URL 链接的范围

终端输出里可点击的 URL 由 `@xterm/addon-web-links` 识别，匹配正则用 `src/panels/Terminal/terminal-url-regex.ts`。它在 addon 默认正则上
补两点，对齐 VSCode 终端(编辑器 `LinkComputer`):

- 中日韩全角标点(`、。，：；（）「」『』…`,VSCode `FORCE_TERMINATION_CHARACTERS`)不算 URL 字符。此前 `详情见 https://a.com/x。`
  的链接带上 `。`(打开的是 `…/x%E3%80%82`),`访问 https://a.com。` 甚至不显示链接。
- 成对的半角括号算 URL 的一部分(`…/wiki/Python_(programming_language)`);不配对的 `)` 仍截止(`(see https://a.com/x)`)。
- URL 中间的 `!` `*` 算 URL 字符(`#!/x`、`x*y`;VSCode LinkComputer 同;链接前一个字符是 `*` 时 `*` 截止 —— `**https://a.com/x**` 只链 `https://a.com/x`;只看本链接自己前一个字符,同一行前面星号包住的链接不影响后面 `https://b/y*z`);结尾的 `;` 不算(句末分号)。此前在 `!` / `*` 处截断
  (打开的是别的页面),句末 `;` 被带进链接。`'` 仍截止(同 VSCode:只在链接前是 `"` / 反引号时放行),引号括起的 URL 后紧跟
  非空白(`x='https://a.com/a';y=…`、`'…'&&cd b`)时不与后文连成一个链接。

## 规范

- `terminal-url-regex.spec.ts`:中文标点 / 全角括号截止、成对括号保留、句末英文标点去掉、长串括号不回溯爆炸。

## 已知差异

- 主机名为非 ASCII(`https://例子.测试/`)仍不显示链接:addon 内部按 `new URL()` 归一后的 punycode 主机校验前缀(VSCode 显示)。
- 成对的方括号 / 花括号属于 URL(`…/x[1]`、`…/{id}`、`http://[::1]`;VSCode LinkComputer hasOpenSquareBracket / hasOpenCurlyBracket),
  结尾只排除 `. , ; :`(CANNOT_END_WITH_CHARACTERS):`…/Yahoo!`、`…~` 保留末字符。此前截掉，打开的是另一个地址(`http://[::1` 不出链接)。
