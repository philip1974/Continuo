# editor-system-language(系统语言与界面语言分开:编辑器内容按系统语言)

界面只有 en / zh / ko。繁体中文(zh-TW / zh-HK / zh-MO / zh-Hant)系统首启仍是简体中文界面(`mapSystemLocale`),设置里的选项写明
「中文(简体)」;编辑器内容另按系统语言(`navigator.language`,与 main `app.getLocale()` 同源;`src/i18n/system-language.ts`)处理:

## 行为(`editor-system-language.spec.tsx`)

- 繁体中文系统:代码编辑器(含 Markdown 源码、冲突比较)内容区与 Milkdown 编辑 / 预览区(ProseMirror 根)带 `lang=<系统标签>`
  (如 `zh-TW`),繁体文本用繁体字形与标点位置(macOS PingFang TC);界面 chrome 仍按界面语言(`<html lang="zh-CN">`)
- 其它系统(简体中文、日文、英文…):不设 `lang`,继承界面语言,行为不变
- 语言选项:`English` / `中文(简体)` / `한국어`(该语言的自称,三种界面下相同)
- 同形字集合按「界面语言 + 系统语言」选(见 `editor-unicode-highlight`)

## 与 VSCode 的差异

- VSCode 没有简体界面配繁体内容的情况(有繁体语言包,`<html lang>` 即界面语言),内容区不单独设 `lang`;Continuo 没有繁体界面,
  按系统语言给内容区设 `lang`,只在繁体中文系统下生效
- 选项标签同 VSCode 语言选择器(标签 = 语言包 `localizedLanguageName`:「中文(简体)」「한국어」);VSCode 另以描述列出语言代码,Continuo 不列
