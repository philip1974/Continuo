import { tWithFallback, type TranslateParams } from '@/i18n';
import { errorMessage } from '@shared/error-message';
import { ERROR_CODES } from '@shared/error-codes';
import { sliceCodeUnits } from '../../electron/shared/slice-code-units';

function isPlaceholderStart(code: number): boolean {
  return (
    code === 95 ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
}

function isPlaceholderRest(code: number): boolean {
  return isPlaceholderStart(code) || (code >= 48 && code <= 57);
}

function hasCatalogPlaceholder(text: string): boolean {
  for (let i = 0; i < text.length - 2; i += 1) {
    if (text.charCodeAt(i) !== 123) continue;
    const first = text.charCodeAt(i + 1);
    if (!isPlaceholderStart(first)) continue;
    let end = i + 2;
    while (end < text.length && isPlaceholderRest(text.charCodeAt(end))) {
      end += 1;
    }
    if (text.charCodeAt(end) === 125) return true;
    i = end;
  }
  return false;
}

/**
 * i18n(I6/I7,复查 P1):把 main/IPC 返回的「带稳定 code 的 error」在 renderer 展示前
 * 按 `errors.<CODE>` catalog 本地化。
 *
 * `errors.*` 是 main/renderer 共享的双语权威(en/zh/ko 全集)。直接展示 main 返回的 raw
 * `message` 会**双向泄漏**:main 中文 message → en/ko 看到中文;main 英文/技术 message →
 * zh/ko 看到英文。统一按 code 经 catalog 翻译:命中 catalog 用本地化文案,未收录的 code
 * (动态错误,如网络/未知异常)回退原 message(保留细节)。
 *
 * 所有「error toast / 错误反馈展示」入口的单一来源(Explorer FolderTree FS toast、Editor
 * 保存失败、等)。新增展示 main error 的入口都应走这里,不要直接 notify.error(r.message)。
 */
/**
 * main 已按当前语言写好完整说明的 code:message 带 catalog 文案装不下的具体信息,有 message 就原样显示。
 * FS_SAVE_ORIGINAL_DAMAGED:原地保存失败且没能还原原文件,message 含完整原内容的恢复副本路径(见 fs.ipc saveEditorFile)。
 */
const MAIN_LOCALIZED_CODES: ReadonlySet<string> = new Set([ERROR_CODES.FS_SAVE_ORIGINAL_DAMAGED]);

export function localizeErrorByCode(code: string, message?: string | null, params?: TranslateParams): string {
  if (MAIN_LOCALIZED_CODES.has(code) && message) return message;
  // 原文缺省 / 空串 → 回退 code(未收录 code 时不显示空原因)。此前由各调用点自带回退,写法分成 `||` / `??` / 不回退三种。
  const fallback = message || code;
  const localized = tWithFallback(`errors.${code}`, fallback, params);
  // 占位符守卫:有些 catalog 模板含插值参数(如 errors.FS_NOT_FOUND='File not found:
  // {path}'、errors.WORKSPACE_NOT_FOUND='...: {workspace}')。本 helper 只有 code+message
  // 无 params(调用方未传),直接返回会渲染**字面 `{path}`**。这类情形退回原 message(main 的 raw message
  // 通常已含具体路径/细节,比露占位符好)。非参数化 code(FS_DENIED/FS_IO/FS_EEXIST 等
  // 绝大多数)正常本地化。
  if (hasCatalogPlaceholder(localized)) return fallback;
  return localized;
}

/**
 * catch 到的任意值 → 展示文本:带 string `code` 按 catalog 本地化(localizeErrorByCode),否则原 message。
 * 与 errorCodeOf 不同,无 code 时不兜底成 'EXCEPTION'。null / undefined 也安全(插件回调可 reject(null))。
 */
export function localizeThrown(err: unknown): string {
  const message = errorMessage(err);
  // 错误自带 catalog key(如 PermissionError 的「manifest 未声明」/「用户拒绝」,带 params)→ 按它本地化。
  const keyed = thrownI18nOf(err);
  if (keyed) return tWithFallback(keyed.i18nKey, message, keyed.params);
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? localizeErrorByCode(code, message) : message;
}

/**
 * 错误自带的 catalog key 与插值参数(PermissionError 的 i18nKey / params;key 须是 1–128 字符的字符串)。localizeThrown 与
 * 插件激活失败(PluginManager 存进 PluginError,plugin-error-text 按它本地化)共用,保证两条路径文案一致。
 */
export function thrownI18nOf(err: unknown): { readonly i18nKey: string; readonly params?: Readonly<Record<string, string>> } | null {
  const i18nKey = (err as { i18nKey?: unknown } | null | undefined)?.i18nKey;
  if (typeof i18nKey !== 'string' || i18nKey.length === 0 || i18nKey.length > 128) return null;
  const raw = stringParamsOf(err);
  if (raw === undefined) return { i18nKey };
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) params[k] = String(v);
  return { i18nKey, params };
}

/**
 * 错误对象上的插值参数(`err.params`,只取字符串 / 有限数值字段),填 err.i18nKey 的模板(如 PermissionError 的
 * plugin_permission.not_declared「…{permission}…」)。
 */
function stringParamsOf(err: unknown): TranslateParams | undefined {
  const raw = (err as { params?: unknown } | null | undefined)?.params;
  if (raw === null || typeof raw !== 'object') return undefined;
  const out: Record<string, string | number> = {};
  let n = 0;
  let seen = 0;
  // 有界迭代(错误对象可能来自插件):最多看 32 个键,不先物化全部键。
  for (const k in raw) {
    if (++seen > 32) break;
    if (!Object.prototype.hasOwnProperty.call(raw, k)) continue;
    const v: unknown = (raw as Record<string, unknown>)[k];
    if (typeof v === 'string') out[k] = sliceCodeUnits(v, 512); // 不切开代理对(插进文案后显示 �)
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else continue;
    n += 1;
  }
  return n > 0 ? out : undefined;
}
