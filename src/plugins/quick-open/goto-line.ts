// Quick Open 的「转到行 / 列」模式(VSCode GotoLineQuickAccessProvider:查询以 `:` 开头)。纯函数:解析与夹取
//(夹取也用于 ⌘P `文件:行` 打开时,见 co-app openFileInEditor clampToDocument)。
// BDD: src/__tests__/editor-goto-line/

/** 转到行模式的查询前缀(VSCode 同:⌃G 打开 Quick Open 并预填它)。 */
export const GOTO_LINE_PREFIX = ':';

export function isGotoLineQuery(query: string): boolean {
  return query.startsWith(GOTO_LINE_PREFIX);
}

/** 解析出的目标:行号可为负(从末尾数,-1 = 最后一行,VSCode 同);列可缺省。 */
export interface GotoLineRequest {
  readonly line: number;
  readonly column?: number;
}

/**
 * `:行`、`:行:列`(也认 `行,列` / `行#列`)→ 目标。照 VSCode 1.108+ gotoLineQuickAccess parsePosition 按位置取:第 1 段是行、第 2 段
 * 是列(`:5:x:7` 的列不是 7);第 1 段不是数字(只有 `:`、`:abc`、`:,5`)→ null。行 0 照样跳(夹到第 1 行);列可为负(从行尾数)。
 */
export function parseGotoLineQuery(query: string): GotoLineRequest | null {
  if (!isGotoLineQuery(query)) return null;
  const parts = query.slice(GOTO_LINE_PREFIX.length).trim().split(/[,:#]/);
  const line = Number.parseInt(parts[0]!.trim(), 10);
  if (Number.isNaN(line)) return null;
  const column = Number.parseInt((parts[1] ?? '').trim(), 10);
  return Number.isNaN(column) ? { line } : { line, column };
}

/** 文档的行数与各行长度(CodeMirror Text 满足)。 */
export interface GotoLineDoc {
  readonly lines: number;
  /** text:行内容(CodeMirror Line 自带;给了才能把落在代理对中间的列退到它之前)。 */
  line(n: number): { readonly length: number; readonly text?: string };
}

/** 纯文本(如 Markdown 标签的源码)按行切开的 GotoLineDoc(\n / \r\n / \r 都算换行,同 CodeMirror)。 */
export function textGotoLineDoc(text: string): GotoLineDoc {
  const lines = text.split(/\r\n|\r|\n/);
  return { lines: lines.length, line: (n) => ({ length: lines[n - 1]?.length ?? 0, text: lines[n - 1] ?? '' }) };
}

const isHighSurrogate = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;
const isLowSurrogate = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff;

/**
 * 夹到文档范围内:行号越界(含 0)→ 第 1 行 / 最后一行;负数行从末尾数;列 < 1 视为未给,超出行长 → 行尾(行长 + 1)。
 */
export function clampGotoLine(req: GotoLineRequest, doc: GotoLineDoc): GotoLineRequest {
  // 负数从末尾数;0 夹到第 1 行(VSCode 1.108+ 只对负数从末尾数)
  const raw = req.line < 0 ? doc.lines + 1 + req.line : req.line;
  const line = Math.min(Math.max(raw, 1), doc.lines);
  if (req.column === undefined || req.column < 1) return { line };
  const { length, text } = doc.line(line);
  let column = Math.min(req.column, length + 1);
  // 落在代理对中间(列前一个码元是高位代理、当前是低位代理)→ 退到该字符之前(VSCode validatePosition)
  if (text !== undefined && column > 1 && isHighSurrogate(text.charCodeAt(column - 2)) && isLowSurrogate(text.charCodeAt(column - 1))) {
    column -= 1;
  }
  return { line, column };
}

/**
 * 记下的位置夹到文档里(VSCode TextModel._validatePosition,打开搜索结果 / 后退等 setSelection 由模型校正):行超出 → 文档末尾
 *(末行行尾,不沿用原列);其余同 clampGotoLine。
 */
export function validateDocumentPosition(req: GotoLineRequest, doc: GotoLineDoc): GotoLineRequest {
  if (req.line > doc.lines) return { line: doc.lines, column: doc.line(doc.lines).length + 1 };
  return clampGotoLine(req, doc);
}

/**
 * 文件查询末尾的行列(照抄 VSCode extractRangeFromFilter 的 LINE_COLON_PATTERN):`file:行`、`file:行:列`、`file#行`、
 * `file(行,列)`、`file (行)`、`file:line 行`、`file:行-行`(范围只取起点)等;只有分隔符没有数字(`file:`)→ 第 1 行(VSCode 同)。
 */
const FILE_LINE_PATTERN = /\s?[#:(](?:line )?(\d*)(?:[#:,](\d*))?(?:-(\d*)(?:[#:,](\d*))?)?\)?:?\s*$/;

/** 文件查询 + 行列。 */
export interface FileLineQuery {
  /** 剥掉行列后的文件查询(拿去模糊匹配)。 */
  readonly filter: string;
  readonly target: GotoLineRequest;
}

/**
 * `long.ts:200` → { filter: 'long.ts', target: { line: 200 } }。不带行列、转到行模式(以 `:` 开头)或剥掉后为空 → null。
 * 行号 0 视为第 1 行(VSCode 打开时按文档范围校正)。
 */
export function parseFileLineQuery(query: string): FileLineQuery | null {
  if (isGotoLineQuery(query)) return null;
  const m = FILE_LINE_PATTERN.exec(query);
  if (!m) return null;
  const filter = query.slice(0, m.index).trim();
  if (!filter) return null;
  const line = Math.max(Number.parseInt(m[1] || '1', 10), 1);
  // 行缺省(`file:,5` / `file::5`)不读列:VSCode extractRangeFromFilter 行号是数字才读列,行为空固定 1:1
  const column = m[1] ? Number.parseInt(m[2] ?? '', 10) : Number.NaN;
  return { filter, target: Number.isNaN(column) || column < 1 ? { line } : { line, column } };
}
