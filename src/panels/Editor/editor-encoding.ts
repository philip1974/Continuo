// 编辑器 tab 的编码 / 行尾(对齐 VSCode 状态栏编码 / 行尾项与 changeEncoding / changeEOL)。纯函数,store / 状态栏 / 命令共用。
// BDD: src/__tests__/editor-text-encoding/
import type { EditorTab } from '@/stores/editor.store';
import { majorityEol } from '@/lib/majority-eol';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import type { IpcFail } from '../../../electron/shared/ipc-result';
import { TEXT_ENCODINGS, type TextEncodingId } from '../../../electron/shared/text-encoding';

/** 保存遇 FS_UNENCODABLE:失败结果带上尝试写入的编码(details.encoding),提示据此写出编码名(见 saveFailureReason)。 */
export function withUnencodableEncoding(r: IpcFail, encoding: TextEncodingId): IpcFail {
  return { ...r, details: { ...r.details, encoding } };
}

/**
 * 写入失败由所写编码决定(换个编码可能写得成):表示不了的字符(FS_UNENCODABLE)、编码后超过写入上限(FS_FILE_TOO_LARGE,上限按编码后
 * 字节算)。「通过编码保存」遇它们不记待写编码、只提示;待写编码写时遇它们即丢弃(否则之后 ⌘S / 自动保存一直按它写、反复失败)。
 */
export function failsForChosenEncoding(code: string): boolean {
  return code === ERROR_CODES.FS_UNENCODABLE || code === ERROR_CODES.FS_FILE_TOO_LARGE;
}

/** tab 的磁盘编码(缺省 utf8)。 */
export function tabEncodingOf(tab: Pick<EditorTab, 'encoding'>): TextEncodingId {
  return tab.encoding ?? 'utf8';
}

/**
 * 保存按哪个编码写:「通过编码保存」选了但还没写成的编码(pendingEncoding,等覆盖确认)优先,否则磁盘编码。状态栏 / 编码选择器显示它
 *(VSCode getEncoding() = preferredEncoding ?? contentEncoding)。读盘仍按 tabEncodingOf / readOptionsForTab。
 */
export function saveEncodingOf(tab: Pick<EditorTab, 'encoding' | 'pendingEncoding'>): TextEncodingId {
  return tab.pendingEncoding ?? tabEncodingOf(tab);
}

/** 读盘失败码中表示「磁盘内容按当前编码解不了码」的(不是 UTF-8 / 所选编码不可逆 / 二进制):外部同步提示、保存前比对视为磁盘已变。 */
export const UNDECODABLE_READ_CODES: ReadonlySet<string> = new Set([
  ERROR_CODES.FS_UNKNOWN_ENCODING,
  ERROR_CODES.FS_DECODE_FAILED,
  ERROR_CODES.FS_NOT_UTF8,
]);

/** 读盘结果所用编码(缺省 utf8)。 */
export function readEncodingOf(r: Extract<FsReadFileResult, { ok: true }>): TextEncodingId {
  return r.encoding ?? 'utf8';
}

/**
 * UTF-8 tab 的文首是 U+FEFF:写出的字节读回即「UTF-8 with BOM + 其后文字」—— 与 tab 内容 `base` 是同一份字节(保存前比对 / 外部同步
 * 重读都不算磁盘已变)。
 */
export function readIsUtf8TabWithLeadingBom(
  tab: Pick<EditorTab, 'encoding'>,
  base: string,
  r: Extract<FsReadFileResult, { ok: true }>,
): boolean {
  return readEncodingOf(r) === 'utf8bom' && tabEncodingOf(tab) === 'utf8' && base === `\uFEFF${r.data}`;
}

/**
 * 为既有 tab 读盘(外部同步 / 还原 / 保存前比对 / 冲突比较)时的解码选项:用户选定过编码 → 按它解码(VSCode preferredEncoding);
 * 否则自动识别(BOM / UTF-8),与打开时同口径。
 */
export function readOptionsForTab(
  tab: Pick<EditorTab, 'encoding' | 'encodingPinned'> | null | undefined,
): { readonly encoding: TextEncodingId } | undefined {
  return tab?.encodingPinned === true ? { encoding: tabEncodingOf(tab) } : undefined;
}

/** 状态栏显示名(VSCode labelShort)。 */
export function encodingLabelShort(id: TextEncodingId): string {
  return TEXT_ENCODINGS[id].labelShort;
}

export type LineEnding = 'LF' | 'CRLF';

/**
 * 文件行尾与它是否统一(CodeEditor 回写拼接、状态栏行尾项同口径)。照 VSCode PieceTreeTextBufferBuilder._getEOL:CR 类换行(孤立 CR +
 * CRLF)超过全部换行的一半 → CRLF,否则 LF(无换行 / 各半也是 LF);VSCode 没有 CR 行尾,只含 CR 的文件是 CRLF。
 * mixed = 按 eol 拼接还原不了原文(VSCode 加载时把这类文件统一成 eol,即 `create` 里 normalizeEOL 的条件)。
 * 两遍原生 indexOf,循环次数 = 换行数。
 */
export function lineEndingStyle(text: string): { readonly eol: '\r\n' | '\n'; readonly mixed: boolean } {
  let lf = 0;
  let crlf = 0;
  let cr = 0;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    if (i > 0 && text.charCodeAt(i - 1) === 13) crlf++;
    else lf++;
  }
  for (let i = text.indexOf('\r'); i >= 0; i = text.indexOf('\r', i + 1)) {
    if (text.charCodeAt(i + 1) !== 10) cr++;
  }
  const eol = majorityEol(lf, crlf, cr);
  return { eol, mixed: eol === '\r\n' ? lf + cr > 0 : cr + crlf > 0 };
}

/** 文件行尾(见 lineEndingStyle):混合换行按多数,编辑后统一为它。 */
export function detectLineEnding(text: string): '\r\n' | '\n' {
  return lineEndingStyle(text).eol;
}

export function lineEndingOf(text: string): LineEnding {
  return detectLineEnding(text) === '\r\n' ? 'CRLF' : 'LF';
}

/** 文本含换行(LF / CR)。 */
export function hasLineBreak(text: string): boolean {
  return text.includes('\n') || text.includes('\r');
}

/**
 * 文档行尾(VSCode 行尾是 TextModel 的属性,不随内容有没有换行而变):有换行 → 按内容判定(编辑都按它拼接,内容与属性一致);
 * 没有换行 → 文档记住的行尾(EditorTab.eol:用户选的 / 换行删光前的),缺省 LF(VSCode files.eol 默认 auto,macOS / Linux 为 LF)。
 * BDD: src/__tests__/editor-crlf-line-endings/
 */
export function documentLineEnding(content: string, eol: LineEnding | undefined): LineEnding {
  return hasLineBreak(content) ? lineEndingOf(content) : (eol ?? 'LF');
}

/** 把全部换行(CRLF / LF / 孤立 CR)统一成 eol(VSCode pushEOL 对整篇生效)。 */
export function convertLineEndings(text: string, eol: LineEnding): string {
  return text.replace(/\r\n|\r|\n/g, eol === 'CRLF' ? '\r\n' : '\n');
}
