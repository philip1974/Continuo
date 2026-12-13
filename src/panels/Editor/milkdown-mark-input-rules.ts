// 行内标记的输入规则(斜体 / 加粗 / 删除线 / 行内代码)只在打出的文字按 Markdown 确实解析成该标记时才转换。
// 上游正则不看 CommonMark / GFM 定界规则(左右侧定界、`_` 的词边界、首尾定界符相同、行内代码反引号串等长):
// `cp ~/a ~/b`、`*.ts and *.js`、`2 * 3 = 6 and 4 *`、`a ** b **`、`**foo__` 等会被错误加格式、吞掉 `~` / `*`,保存后不可恢复。
// 做法:沿用上游的候选正则与 markRule(转换方式、行内代码里不转换、紧接退格撤销都不变),候选匹配后把触发处之前的文字
// (prosemirror-inputrules 给的最多 500 字 + 刚打的字)交给与 Milkdown 解析器同一套语法(micromark + GFM + 公式)的行内分词器,
// 只有恰好在这段范围解析出该标记(强调 / 删除线另须按原文定界规则成立;范围里没有同种标记、开收定界符不跨已有标记边界;
// 行内代码范围里没有标记)才转换,否则字符照常输入。
// BDD: src/__tests__/markdown-mark-input-rules/
//
// Ported from Milkdown/milkdown(@milkdown/preset-commonmark 7.23.1 emphasisStarInputRule / emphasisUnderscoreInputRule /
// strongInputRule / inlineCodeInputRule、@milkdown/preset-gfm 7.23.1 strikethroughInputRule 的正则与选项,MIT)。
import type { Editor } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { markRule } from '@milkdown/kit/prose';
import { InputRule } from '@milkdown/kit/prose/inputrules';
import { Mark, type MarkType } from '@milkdown/kit/prose/model';
import type { EditorState, Transaction } from '@milkdown/kit/prose/state';
import {
  emphasisSchema,
  emphasisStarInputRule,
  emphasisUnderscoreInputRule,
  inlineCodeInputRule,
  inlineCodeSchema,
  strongInputRule,
  strongSchema,
} from '@milkdown/kit/preset/commonmark';
import { strikethroughInputRule, strikethroughSchema } from '@milkdown/kit/preset/gfm';
import { $inputRule } from '@milkdown/kit/utils';
import { parse, postprocess, preprocess } from 'micromark';
import { milkdownMicromarkSyntax } from './milkdown-roundtrip-safety';

let syntax: ReturnType<typeof milkdownMicromarkSyntax> | null = null;

/**
 * `text` 接上光标后同一文本块里的文字 `after` 按行内语法分词后,是否恰好有一个 `token` 类型的构造从 `start` 到 `text` 末尾
 *(收定界符能否收尾取决于后继字符:`_a_bar` 的 `_` 后紧跟字母不能收)。
 */
export function endsWithInlineConstruct(text: string, start: number, token: string, after = ''): boolean {
  syntax ??= milkdownMicromarkSyntax();
  const events = postprocess(parse({ extensions: syntax }).text().write(preprocess()(text + after, undefined, true)));
  return events.some(
    ([kind, t]) => kind === 'enter' && t.type === token && t.start.offset === start && t.end.offset === text.length,
  );
}

// 行首 / 行尾当空白;标点按 micromark(Unicode P / S 类)。
const isSpace = (ch: string | undefined): boolean => ch === undefined || /\s/u.test(ch);
const isPunct = (ch: string | undefined): boolean => ch !== undefined && /[\p{P}\p{S}]/u.test(ch);

/**
 * 开定界符 left-flanking、收定界符(在 `text` 末尾,后继字符 `next`,行尾为 undefined)right-flanking,标点一律按标点
 *(CommonMark 6.2 原文)。micromark 另把后面紧跟的 `*` `_` `~`(attention 标记)当作可开(`b*~*`、`中*_a*`),而这些留作文字的
 * 字符写出时转义成 `\~` `\_`,读回就开不了(保存时写不出),故强调 / 删除线另按原文规则再判一次。
 */
export function delimitersFlank(text: string, start: number, next?: string): boolean {
  const c = text[start];
  let n = 0;
  while (text[start + n] === c) n++;
  const flanks = (before: string | undefined, after: string | undefined): boolean =>
    !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
  // 收定界符 right-flanking = 倒过来看 left-flanking
  return flanks(text[start - 1], text[start + n]) && flanks(next, text[text.length - n - 1]);
}

function hasAnyMark(state: EditorState, from: number, to: number): boolean {
  let found = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (node.marks.length > 0) found = true;
    return !found;
  });
  return found;
}

/** 标记写出时的开 / 收定界符(只用到开头字符与连续定界符串);未知标记按标点占位。 */
function delimiter(mark: Mark, open: boolean): string {
  const marker = mark.attrs.marker === '_' ? '_' : '*';
  switch (mark.type.name) {
    case 'emphasis':
      return marker;
    case 'strong':
      return marker + marker;
    case 'strike_through':
      return '~~';
    case 'inlineCode':
      return '`';
    case 'link':
      return open ? '[' : ']';
    default:
      return '￼';
  }
}

type Handler =(state: EditorState, match: RegExpMatchArray, start: number, end: number) => Transaction | null;

/** 去掉匹配串开头多吃的那个非定界字符(上游斜体规则的 updateCaptured)。 */
const skipLead =
  (delimiter: string) =>
  ({ fullMatch, start }: { fullMatch: string; start: number }) =>
    fullMatch.startsWith(delimiter) ? {} : { fullMatch: fullMatch.slice(1), start: start + 1 };

/**
 * 上游正则找候选,解析器确认后交给上游 markRule 转换。匹配串的最后一个字符是收尾定界符,开头定界符是匹配串里第一个同样的
 * 字符(斜体正则开头可能多吃一个非定界字符)。范围里已有同种标记不转换:ProseMirror 里同种标记不嵌套、会并成一个,
 * 里层的定界符就丢了(`*a *b* c*` 写成 `*a b c*`);光标前已带标记的文字也没有定界符,解析结果不可靠。
 */
const rule = (pattern: RegExp, token: string, type: (ctx: Ctx) => MarkType, options?: Parameters<typeof markRule>[2]) =>
  $inputRule((ctx) => {
    const markType = type(ctx);
    // prosemirror-inputrules 的 handler 是公开字段,类型声明里标了 internal
    const convert = (markRule(pattern, markType, options) as unknown as { handler: Handler }).handler;
    return new InputRule(pattern, (state, match, start, end) => {
      const text = match.input ?? '';
      const offset = match[0].indexOf(match[0][match[0].length - 1]!);
      const from = (match.index ?? 0) + offset;
      // 光标后同一文本块里的文字(同 prosemirror-inputrules 取光标前文字的方式,最多 500 字):收定界符按真实后继字符判定。
      // 后文标记与刚打的字不同处(进入 / 离开加粗、链接、行内代码、删除线)写出时有定界符:接上它们再接那段文字后截止,
      // 否则 `foo _a_**bar**` 会被当成 `_a_bar`;紧接同一标记的后文转换后并成一段,写出时中间没有定界符。
      const $end = state.doc.resolve(end);
      const typedMarks = state.storedMarks ?? $end.marks();
      const added = markType.create(options?.getAttr?.(match));
      let after = '';
      let done = false;
      $end.parent.forEach((child, offset) => {
        if (done || offset + child.nodeSize <= $end.parentOffset) return;
        const marks = child.marks.filter((m) => !m.eq(added));
        const delimiters =
          typedMarks.filter((m) => !m.isInSet(marks)).reverse().map((m) => delimiter(m, false)).join('') +
          marks.filter((m) => !m.isInSet(typedMarks)).map((m) => delimiter(m, true)).join('');
        after += delimiters + $end.parent.textBetween(Math.max(offset, $end.parentOffset), offset + child.nodeSize, undefined, '￼');
        done = delimiters !== '' || after.length >= 500;
      });
      after = after.slice(0, 500);
      if (!endsWithInlineConstruct(text, from, token, after)) return null;
      if (token !== 'codeText' && !delimitersFlank(text, from, after[0])) return null;
      if (state.doc.rangeHasMark(start + offset, end, markType)) return null;
      // 行内代码里只有文字:范围里已有标记(`` `~a~ `` 的删除线)原文里是代码的字面内容,标记的定界符已不在,转换就丢了
      if (token === 'codeText' && hasAnyMark(state, start + offset, end)) return null;
      // 开定界符与刚打的收定界符所带标记不同 = 这对定界符跨过了已有标记的边界(`*中~a*  ~`:`~` 在斜体里、收尾在外),
      // 原文里已有标记的定界符先配对,这对开不成;光标前的文字没有那些定界符,解析器看不出
      const openerMarks = state.doc.nodeAt(start + offset)?.marks ?? [];
      if (!Mark.sameSet(openerMarks, state.storedMarks ?? state.doc.resolve(end).marks())) return null;
      return convert(state, match, start, end);
    });
  });

const emphasisStar = rule(/(?:^|[^*])\*([^*]+)\*$/, 'emphasis', emphasisSchema.type, {
  getAttr: () => ({ marker: '*' }),
  updateCaptured: skipLead('*'),
});
const emphasisUnderscore = rule(/\b_(?![_\s])(.*?[^_\s])_$/, 'emphasis', emphasisSchema.type, {
  getAttr: () => ({ marker: '_' }),
  updateCaptured: skipLead('_'),
});
const strong = rule(/(?<![\w:/])(?:\*\*|__)([^*_]+?)(?:\*\*|__)(?![\w/])$/, 'strong', strongSchema.type, {
  getAttr: (match) => ({ marker: match[0].startsWith('*') ? '*' : '_' }),
});
const inlineCode = rule(/(?:`)([^`]+)(?:`)$/, 'codeText', inlineCodeSchema.type);
const strikethrough = rule(/(?<![\w:/])(~{1,2})(.+?)\1(?!\w|\/)$/, 'strikethrough', strikethroughSchema.type);

/** 用按定界规则确认的输入规则替换 Crepe(commonmark / gfm 预设)的行内标记输入规则(创建前调用)。 */
export function installMarkInputRules(editor: Editor): void {
  // 创建前摘除:Editor 尚未创建时 remove 同步删掉已登记的插件(同 markdown-heading-id)。
  void editor.remove([emphasisStarInputRule, emphasisUnderscoreInputRule, strongInputRule, inlineCodeInputRule, strikethroughInputRule]);
  editor.use([emphasisStar, emphasisUnderscore, strong, inlineCode, strikethrough]);
}
