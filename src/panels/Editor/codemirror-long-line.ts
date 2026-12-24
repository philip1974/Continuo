// 超长行保护(VSCode editor.maxTokenizationLineLength 默认 20000:达到此长度的行不分词、不着色)。
// CodeMirror 的 Lezer 解析不按行进行,做不到只跳过那一行 —— 文档含超长行时整篇不挂语法解析(CodeEditor 的语言 Compartment 换成
// 不带解析器的同一语言)。6MB 单行 minified JS 每键 ~45ms 全在解析上(同内容纯文本 ~2ms)。
// 超长行的位置随编辑增量维护(只看本次改动触及的行与已知长行),不每键扫全文。BDD: src/__tests__/code-editor-language/
// 去掉的只是解析:语言身份(格式化 / 复制元数据 / 是否正文 …)与语言包的语言数据(注释符 / 括号 / 单词字符)照留(languageWithoutParser)。
import { EditorState, Facet, StateField, type Extension, type Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { language, type Language } from '@codemirror/language';

/** 超长行模式下保留(不挂解析器)的语言。 */
const parserlessLanguage = Facet.define<Language, Language | null>({ combine: (values) => values[0] ?? null });

/** 文档的语言身份:挂着解析的语言,或超长行模式下保留的语言;纯文本 → null。语言名 / 是否正文类按它判断,不看 language facet。 */
export function languageIdentity(state: EditorState): Language | null {
  return state.facet(language) ?? state.facet(parserlessLanguage);
}

const parserlessCache = new WeakMap<Language, Extension>();

/** 只留语言身份与语言包的语言数据(lang.data 含语言包自带的 languageData),不挂解析器(同一语言复用同一实例)。 */
export function languageWithoutParser(lang: Language): Extension {
  let ext = parserlessCache.get(lang);
  if (ext === undefined) {
    ext = [parserlessLanguage.of(lang), EditorState.languageData.of((state) => state.facet(lang.data))];
    parserlessCache.set(lang, ext);
  }
  return ext;
}

/** 长度达到此值的行不分词(VSCode editor.maxTokenizationLineLength 默认 20000)。 */
export const MAX_TOKENIZATION_LINE_LENGTH = 20000;

/** 字符串里是否有一行(不含换行符;LF / CRLF / CR 都算换行)达到上限。打开时尚无 EditorState 用它。 */
export function textHasLongLine(text: string): boolean {
  if (text.length < MAX_TOKENIZATION_LINE_LENGTH) return false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 10 && c !== 13) continue;
    if (i - start >= MAX_TOKENIZATION_LINE_LENGTH) return true;
    start = i + 1;
  }
  return text.length - start >= MAX_TOKENIZATION_LINE_LENGTH;
}

/**
 * Markdown 源码模式里「连续非空行」的总长达到此值 → 整篇不挂解析(同超长行保护)。@lezer/markdown 把一个叶子块(GFM 表格、
 * 不含空行的段落)的所有行放在一次推进里收完,CodeMirror 每事务 20ms 的解析时间片打不断:光标在块里靠后时每敲一个字符都把
 * 「块首 → 可视范围」同步重解析(2.8MB 表格每键约 0.45 秒、8.5MB 约 1.25 秒、28MB 约 4.2 秒;随块长线性)。
 */
export const MAX_MARKDOWN_BLOCK_CHARS = 3_000_000;

/**
 * 文本里是否有一段连续的非空行(只含空白的行算空行)总长达到上限。只在打开 / 换语言 / 重载时判一次,不随编辑维护。
 * 围栏代码块里(到其内第一个空行为止)的行与 ATX 标题行不计(各自打断「连续」):围栏代码逐行解析很快(整篇 20MB 约 30ms),标题会结束它之前的块。
 */
export function textHasHugeMarkdownBlock(text: string): boolean {
  if (text.length < MAX_MARKDOWN_BLOCK_CHARS) return false;
  let runStart = 0;
  let lineStart = 0;
  let blank = true;
  let fence = 0; // 开着的围栏的字符(` 或 ~);0 = 不在围栏里
  let fenceLen = 0;
  let trusted = false; // 围栏开头到其内第一个空行之前
  for (let i = 0; i <= text.length; i++) {
    const c = i < text.length ? text.charCodeAt(i) : 10;
    if (c !== 10 && c !== 13) {
      if (c !== 32 && c !== 9) blank = false;
      continue;
    }
    // `\r\n` 是一个行尾:`\n` 紧跟 `\r` 时不当成又一个(空)行
    if (c === 10 && i > 0 && text.charCodeAt(i - 1) === 13) {
      lineStart = i + 1;
      if (runStart === i) runStart = i + 1;
      continue;
    }
    let p = lineStart;
    while (p < i && p - lineStart < 3 && text.charCodeAt(p) === 32) p++;
    const first = p < i ? text.charCodeAt(p) : 0;
    let breaks = blank;
    let closes = false;
    if (first === 96 || first === 126) {
      // 按 CommonMark 记围栏:开头 ≥ 3 个同字符(反引号围栏的信息串里不得再有反引号,否则是行内代码);
      // 收尾 = 同字符、不短于开头、其后只有空白。认错开闭会让其后的超大表格漏拦
      let q = p;
      while (q < i && text.charCodeAt(q) === first) q++;
      const len = q - p;
      if (fence === 0) {
        let ok = len >= 3;
        if (ok && first === 96) for (let r = q; r < i; r++) if (text.charCodeAt(r) === 96) ok = false;
        if (ok) {
          fence = first;
          fenceLen = len;
          trusted = true;
        }
      } else if (fence === first && len >= fenceLen) {
        closes = true;
        for (let r = q; r < i; r++) if (text.charCodeAt(r) !== 32 && text.charCodeAt(r) !== 9) closes = false;
      }
    }
    // 围栏里的行只在其内第一个空行之前不计:这里不看容器 / HTML 块上下文,列表项里开的围栏的收尾行、HTML 注释里的围栏行
    // 会被当成顶层开围栏 —— 它们与其后的超大表格之间隔着空行,过了空行就照常累计(围栏里本来也按空行分段)
    if (blank) trusted = false;
    if (fence !== 0 && trusted) breaks = true;
    if (closes) fence = 0;
    if (first === 35) {
      let q = p;
      while (q < i && text.charCodeAt(q) === 35) q++;
      if (q - p <= 6 && (q === i || text.charCodeAt(q) === 32 || text.charCodeAt(q) === 9)) breaks = true;
    }
    if (breaks) runStart = i + 1;
    else if (i - runStart >= MAX_MARKDOWN_BLOCK_CHARS) return true;
    blank = true;
    lineStart = i + 1;
  }
  return false;
}

function longLinesOf(doc: Text): number[] {
  const out: number[] = [];
  if (doc.length < MAX_TOKENIZATION_LINE_LENGTH) return out;
  let pos = 0;
  for (const iter = doc.iterLines(); !iter.next().done; ) {
    if (iter.value.length >= MAX_TOKENIZATION_LINE_LENGTH) out.push(pos);
    pos += iter.value.length + 1;
  }
  return out;
}

/** 超长行的行首位置(升序)。 */
export const longLineStarts = StateField.define<readonly number[]>({
  create: (state) => longLinesOf(state.doc),
  update(starts, tr) {
    if (!tr.docChanged) return starts;
    const doc = tr.state.doc;
    const found = new Set<number>();
    const check = (pos: number): number => {
      const line = doc.lineAt(pos);
      if (line.length >= MAX_TOKENIZATION_LINE_LENGTH) found.add(line.from);
      return line.to;
    };
    for (const p of starts) check(tr.changes.mapPos(p));
    tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
      for (let pos = fromB; ; pos++) {
        pos = check(pos);
        if (pos >= toB) break;
      }
    });
    if (found.size === 0 && starts.length === 0) return starts;
    return [...found].sort((a, b) => a - b);
  },
});

/** 文档是否含超长行(未装 longLineStarts 时为 false)。 */
export const hasLongLine = (state: EditorState): boolean => (state.field(longLineStarts, false)?.length ?? 0) > 0;

/** 有无超长行变化时回调(在视图更新之后;回调里要派发须延后)。 */
export const onLongLineChange = (cb: (view: EditorView) => void) =>
  EditorView.updateListener.of((u) => {
    if (u.docChanged && hasLongLine(u.startState) !== hasLongLine(u.state)) cb(u.view);
  });

/**
 * 缩进代码块(每行 4 个空格 / 制表符起头)连续这么多行 → 同样不挂解析。它的每一行都是同一个节点的直接子节点,@lezer/common 的
 * 混合解析(parseMixed)对每个子节点在旧树里从头线性找一次(随行数平方):2.7 万行每键约 0.66 秒、5.5 万行(2.9MB,低于字符上限)约 2.1 秒。
 */
export const MAX_MARKDOWN_INDENTED_LINES = 25_000;

/** 文本里是否有连续(中间只隔空行)的缩进代码行达到上限。 */
export function textHasHugeIndentedCode(text: string): boolean {
  if (text.length < MAX_MARKDOWN_INDENTED_LINES * 5) return false;
  let run = 0;
  let i = 0;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    let indented = c === 9;
    if (c === 32 && text.charCodeAt(i + 1) === 32 && text.charCodeAt(i + 2) === 32 && text.charCodeAt(i + 3) === 32) indented = true;
    let blank = true;
    let j = i;
    for (; j < text.length; j++) {
      const d = text.charCodeAt(j);
      if (d === 10 || d === 13) break;
      if (d !== 32 && d !== 9) blank = false;
    }
    if (!blank) {
      if (!indented) run = 0;
      else if (++run >= MAX_MARKDOWN_INDENTED_LINES) return true;
    }
    i = text.charCodeAt(j) === 13 && text.charCodeAt(j + 1) === 10 ? j + 2 : j + 1;
  }
  return false;
}

/** Markdown 源码模式是否不挂解析(超大叶子块 / 超长缩进代码块)。 */
export function markdownTooHeavyToParse(text: string): boolean {
  return textHasHugeMarkdownBlock(text) || textHasHugeIndentedCode(text);
}
