// 系统语言(与界面语言分开):界面只有 en / zh / ko,繁体中文、日文、德文等系统下界面落到英文或简体中文,
// 但编辑器里的内容按系统语言处理更合适 —— 同形字集合(VSCode editor.unicodeHighlight.allowedLocales 的 _os)、
// 繁体中文的字形与标点位置(内容区 lang 属性)。
// BDD: src/__tests__/editor-system-language/

/** 系统语言的 BCP 47 标签。Chromium 按系统首选语言(或 --lang)设定 navigator.language,与 main app.getLocale() 同源。 */
export function systemLanguageTag(): string {
  return (typeof navigator !== 'undefined' && navigator.language) || 'en';
}

/** 补全了文字 / 地区的语言标签(zh-TW → zh-Hant-TW);不合法的标签 → null。 */
export function maximizedLocale(tag: string): Intl.Locale | null {
  try {
    return new Intl.Locale(tag).maximize();
  } catch {
    return null;
  }
}

/** 是否繁体中文(zh-TW / zh-HK / zh-MO / zh-Hant…)。 */
export function isTraditionalChinese(tag: string): boolean {
  const loc = maximizedLocale(tag);
  return loc?.language === 'zh' && loc.script === 'Hant';
}

/**
 * 编辑器内容区(代码编辑器、Markdown 编辑 / 源码 / 预览)的 lang 属性:系统是繁体中文时用系统标签,让繁体文本用繁体字形与
 * 标点位置(macOS PingFang TC);其它系统 → null(不设,继承界面语言的 <html lang>,行为不变)。界面 chrome 不受影响。
 */
export function editorContentLang(sysTag: string = systemLanguageTag()): string | null {
  return isTraditionalChinese(sysTag) ? sysTag : null;
}
