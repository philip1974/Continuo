// e2e 界面语言随系统(三语都认):断言文案直接从 catalog 取,catalog 改文案时 e2e 不再过时。
import { en, type TranslationKey } from '../../../electron/shared/i18n-locales/en';
import { ko } from '../../../electron/shared/i18n-locales/ko';
import { zh } from '../../../electron/shared/i18n-locales/zh';

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 匹配 key 在 en / zh / ko 任一语言下的当前文案(插值参数 `{name}` 匹配任意非空文字);exact 时整串匹配(按钮名等)。 */
export function anyLocale(key: TranslationKey, opts: { readonly exact?: boolean } = {}): RegExp {
  const alternatives = [en, zh, ko]
    .map((locale) => escapeRegExp(locale[key]).replace(/\\\{\w+\\\}/g, '.+?'))
    .join('|');
  return new RegExp(opts.exact ? `^(${alternatives})$` : `(${alternatives})`);
}
