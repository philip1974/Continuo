import { z } from 'zod';

/** 支持的 locale 字面值,zod schema 与 type 都派生自此. */
const LOCALES = ['en', 'zh', 'ko'] as const;
export type Locale = (typeof LOCALES)[number];

/** 纯判定(无 zod,renderer 可直接用)。 */
export function isLocale(v: unknown): v is Locale {
  return (LOCALES as readonly unknown[]).includes(v);
}

/** 单源 zod schema,main IPC + SettingsSchema 都复用. */
export const LocaleSchema = z.enum(LOCALES);

export const LANG_MAP: Record<Locale, string> = {
  en: 'en_US.UTF-8',
  zh: 'zh_CN.UTF-8',
  ko: 'ko_KR.UTF-8',
};

function isAsciiAlphaOrUnderscore(code: number): boolean {
  return (
    code === 95 ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
}

function isAsciiLetterIgnoreCase(code: number, lower: number): boolean {
  return (code | 32) === lower;
}

/** codeset `utf8` / `utf-8`(不区分大小写)是否恰好占 [start, end)。 */
function isUtf8CodesetAt(lang: string, start: number, end: number): boolean {
  if (start < 0) return false;
  const dash = end - start === 5;
  if (!dash && end - start !== 4) return false;
  return (
    isAsciiLetterIgnoreCase(lang.charCodeAt(start), 117) &&
    isAsciiLetterIgnoreCase(lang.charCodeAt(start + 1), 116) &&
    isAsciiLetterIgnoreCase(lang.charCodeAt(start + 2), 102) &&
    (!dash || lang.charCodeAt(start + 3) === 45) &&
    lang.charCodeAt(end - 1) === 56
  );
}

/**
 * 匹配 UTF-8 locale 写法:`<名>.UTF-8` / `<名>.utf8`,可带 `@modifier`(glibc `ca_ES.UTF-8@valencia`),
 * 或只写字符集 `UTF-8`(macOS 有这个 locale,Terminal.app / ssh 常设 `LC_CTYPE=UTF-8`)。
 */
export function isUtf8LangName(lang: string): boolean {
  const at = lang.indexOf('@');
  const end = at < 0 ? lang.length : at;
  // 只写字符集
  if (isUtf8CodesetAt(lang, 0, end)) return true;
  let dotIndex = -1;
  if (isUtf8CodesetAt(lang, end - 4, end)) dotIndex = end - 5;
  else if (isUtf8CodesetAt(lang, end - 5, end)) dotIndex = end - 6;
  if (dotIndex <= 0 || lang.charCodeAt(dotIndex) !== 46) {
    return false;
  }
  for (let i = 0; i < dotIndex; i += 1) {
    if (!isAsciiAlphaOrUnderscore(lang.charCodeAt(i))) {
      return false;
    }
  }
  return true;
}

/**
 * 从系统 locale tag (例 'zh-CN', 'ko-KR', 'en-US') 映射到支持的 Locale。
 * 未识别的 → 'en' fallback。繁体中文(zh-TW / zh-HK / zh-Hant…)刻意也落到简体中文界面(没有繁体界面;设置里标明
 * 「中文(简体)」),编辑器内容另按系统语言设 lang(src/i18n/system-language.ts)。
 */
export function mapSystemLocale(sysTag: string | undefined | null): Locale {
  if (!sysTag) return 'en';
  const lower = sysTag.toLowerCase();
  const dash = lower.indexOf('-');
  const head = dash < 0 ? lower : lower.slice(0, dash);
  if (head === 'zh') return 'zh';
  if (head === 'ko') return 'ko';
  return 'en';
}

/** main settings.json schema（v1，仅含 locale 一项）。 */
export const SettingsSchema = z
  .object({
    version: z.literal(1),
    locale: LocaleSchema,
  })
  .strict();

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  locale: 'en',
};
