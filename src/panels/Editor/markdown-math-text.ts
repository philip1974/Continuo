// 行内公式的分词规则(remark-math + Pandoc 规则),编辑 / 预览(Milkdown,见 milkdown-math)与源码侧(标题 slug 跳过行内公式,
// 见 markdown-fragment)共用。不依赖 Milkdown。
// BDD: src/__tests__/markdown-math/
import { parse, postprocess, preprocess } from 'micromark';
import { math } from 'micromark-extension-math';

/** micromark 字符码:null = 文末,负数 = 制表符 / 虚拟空格 / 换行。 */
type Code = number | null;
interface Effects {
  enter(type: string): { type: string };
  exit(type: string): unknown;
  consume(code: Code): void;
}
type State = (code: Code) => State | undefined;
export interface Construct {
  name?: string;
  tokenize: (this: unknown, effects: Effects, ok: State, nok: State) => State;
  [key: string]: unknown;
}

export const DOLLAR = 36;
const BACKSLASH = 92;
function isWhitespace(code: Code): boolean {
  return code === null || code < 0 || code === 32;
}
function isLineEnding(code: Code): boolean {
  return code === -5 || code === -4 || code === -3;
}
function isDigit(code: Code): boolean {
  return code !== null && code >= 48 && code <= 57;
}

/**
 * micromark-extension-math 的 tokenizeMathText,加 Pandoc 规则(只对单个 `$`):开头 `$` 后是空白 → 不是公式;
 * 候选结尾 `$` 前是空白 / 反斜杠或后面是数字 → 当作公式内的普通字符继续找。找不到结尾 → 开头 `$` 是普通字符。
 */
export function tokenizePandocMathText(effects: Effects, ok: State, nok: State): State {
  let sizeOpen = 0;
  let size = 0;
  let token: { type: string } | null = null;
  let last: Code = null;
  let closerPrev: Code = null;

  const sequenceOpen: State = (code) => {
    if (code === DOLLAR) {
      effects.consume(code);
      sizeOpen += 1;
      return sequenceOpen;
    }
    if (sizeOpen === 1 && isWhitespace(code)) return nok(code);
    effects.exit('mathTextSequence');
    return between(code);
  };
  const between: State = (code) => {
    if (code === null) return nok(code);
    if (code === DOLLAR) {
      closerPrev = last;
      token = effects.enter('mathTextSequence');
      size = 0;
      return sequenceClose(code);
    }
    if (code === 32) {
      effects.enter('space');
      effects.consume(code);
      effects.exit('space');
      last = code;
      return between;
    }
    if (isLineEnding(code)) {
      effects.enter('lineEnding');
      effects.consume(code);
      effects.exit('lineEnding');
      last = code;
      return between;
    }
    effects.enter('mathTextData');
    return data(code);
  };
  const data: State = (code) => {
    if (code === null || code === 32 || code === DOLLAR || isLineEnding(code)) {
      effects.exit('mathTextData');
      return between(code);
    }
    effects.consume(code);
    last = code;
    return data;
  };
  const sequenceClose: State = (code) => {
    if (code === DOLLAR) {
      effects.consume(code);
      size += 1;
      return sequenceClose;
    }
    const pandocReject = sizeOpen === 1 && (isWhitespace(closerPrev) || closerPrev === BACKSLASH || isDigit(code));
    if (size === sizeOpen && !pandocReject) {
      effects.exit('mathTextSequence');
      effects.exit('mathText');
      return ok(code);
    }
    // 长度不同或不合 Pandoc 规则:这串 `$` 是公式内容
    token!.type = 'mathTextData';
    last = DOLLAR;
    return data(code);
  };
  return (code) => {
    effects.enter('mathText');
    effects.enter('mathTextSequence');
    return sequenceOpen(code);
  };
}

type TextConstructs = Record<number, Construct>;
let syntax: ReturnType<typeof math>[] | null = null;

/** 与编辑 / 预览同一套行内公式规则:remark-math 的语法,行内分词器换成 Pandoc 版。 */
function mathSyntax(): ReturnType<typeof math>[] {
  if (syntax) return syntax;
  const ext = math();
  const text = ext.text as TextConstructs | undefined;
  const construct = text?.[DOLLAR];
  if (text && construct) text[DOLLAR] = { ...construct, tokenize: tokenizePandocMathText as Construct['tokenize'] };
  syntax = [ext];
  return syntax;
}

/** 一段行内 Markdown(如标题)里行内公式 `$…$` 的范围 [from, to)(相对 src);没有 `$` → []。 */
export function inlineMathRanges(src: string): [number, number][] {
  if (!src.includes('$')) return [];
  const events = postprocess(parse({ extensions: mathSyntax() }).document().write(preprocess()(src, undefined, true)));
  const out: [number, number][] = [];
  for (const [kind, token] of events) {
    if (kind === 'enter' && (token.type as string) === 'mathText') out.push([token.start.offset, token.end.offset]);
  }
  return out;
}
