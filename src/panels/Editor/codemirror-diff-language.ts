/*---------------------------------------------------------------------------------------------
 *  Ported from microsoft/vscode extensions/diff/syntaxes/diff.tmLanguage.json
 *  (converted there from textmate/diff.tmbundle Syntaxes/Diff.plist, TextMate Bundle License)
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/
// Diff / Patch 语法高亮(VSCode 内置 diff 语言:.diff / .patch / .rej;BDD: src/__tests__/code-editor-language/)。
// 此前用语言表的旧式 diff 模式,只看行首字符:`--- a/x` / `+++ b/x` 文件头被着成删除 / 新增色,`diff --git` 不着色。
// TextMate 规则按原顺序移植成一个交替正则(同位置按规则顺序、取最早开始的匹配,同 codemirror-log-language);`$\n?` 去掉
//(逐行解析)。VSCode 默认主题只给 meta.diff.header(文件头)、markup.inserted / deleted / changed 与 comment 配色 ——
// `@@` 区间、`index …`、分隔线、`Only in` 等 scope 存在但不着色,这里同样不着色。

import { LanguageSupport, StreamLanguage, type StreamParser } from '@codemirror/language';
import { tags as t, type Tag } from '@lezer/highlight';
import { diffTags } from './codemirror-diff-tags';
import { MAX_TOKENIZATION_LINE_LENGTH } from './codemirror-long-line';

/** 规则的 scope(去掉 `.diff` 后缀的 TextMate 名的末段语义)。 */
export type DiffToken =
  | 'separator'
  | 'range'
  | 'header'
  | 'inserted'
  | 'changed'
  | 'deleted'
  | 'comment'
  | 'index'
  | 'onlyIn';

/** [scope, 正则源](顺序 = 原语法 patterns 顺序;各源内部只用非捕获组)。 */
const RULES: ReadonlyArray<readonly [DiffToken, string]> = [
  // meta.separator.diff
  ['separator', '^(?:\\*{15}|={67}|-{3})$'],
  // meta.diff.range.normal
  ['range', '^\\d+(?:,\\d+)*[adc]\\d+(?:,\\d+)*$'],
  // meta.diff.range.unified(`@@ … @@` 之后的函数上下文不在 scope 里)。原式 `^@@\s*.+?\s*@@` 在长串空白上回溯呈平方:
  // 它匹配到第 3 个字符起的第一个 `@@`,与 `^@@.+?@@` 相同(只在行内含 U+2028 / U+2029 时有别)
  ['range', '^@@.+?@@'],
  // meta.diff.range.context
  ['range', '^(?:-{3} .+ -{4}|\\*{3} .+ \\*{4})$'],
  // meta.diff.header.git / meta.diff.header.command
  ['header', '^diff --git a/.*$'],
  ['header', '^diff (?:-|\\S+\\s+\\S+).*$'],
  // meta.diff.header.from-file / meta.diff.header.to-file
  ['header', '^(?:-{3} .+|\\*{3} .+)$|^={4} .+(?= - )'],
  ['header', '^\\+{3} .+$'],
  // 唯一不锚定行首的规则(Perforce `==== a#1 - b ====` 的后半段):每个 ` - ` 处都试着匹配到行尾,行内 ` - ` 多时呈平方 ——
  // 行尾不是 ` ====` 时它不可能匹配,改用不含它的正则(TAIL_RULE)
  ['header', ' - .* ={4}$'],
  // markup.inserted / markup.changed / markup.deleted
  ['inserted', '^(?:>(?: .*)?|\\+.*)$'],
  ['changed', '^!.*$'],
  ['deleted', '^(?:<(?: .*)?|-.*)$'],
  // comment.line.number-sign.diff(begin `^#`,end 行尾)
  ['comment', '^#.*$'],
  // meta.diff.index.git / meta.diff.index / meta.diff.only-in
  ['index', '^index [0-9a-f]{7,40}\\.\\.[0-9a-f]{7,40}.*$'],
  ['index', '^Index: .+$'],
  ['onlyIn', '^Only in .*: .*$'],
];

const TAIL_RULE = ' - .* ={4}$';
const ruleRe = (skipTail: boolean): RegExp =>
  // 跳过的规则换成永不匹配的 `(?!)`,捕获组序号不变
  new RegExp(RULES.map(([, src]) => `(${skipTail && src === TAIL_RULE ? '(?!)' : src})`).join('|'), 'g');
const RULE_RE = ruleRe(false);
const RULE_RE_NO_TAIL = ruleRe(true);

/**
 * 从 pos 起的下一个 token:[scope, 终点];到下一个匹配之前的文本为 null。
 * 长度达到 MAX_TOKENIZATION_LINE_LENGTH 的行不分词、整行无 scope(VSCode TokenizationSupportWithLineLimit:
 * `line.length >= max` → nullTokenize;编辑器里含这种行的文档已整篇不挂语言,见 codemirror-long-line,这里供单独分词)。
 */
function nextToken(line: string, pos: number): [DiffToken | null, number] {
  if (line.length >= MAX_TOKENIZATION_LINE_LENGTH) return [null, line.length];
  const re = line.endsWith(' ====') ? RULE_RE : RULE_RE_NO_TAIL;
  re.lastIndex = pos;
  const m = re.exec(line);
  if (!m) return [null, line.length];
  if (m.index > pos) return [null, m.index];
  let i = 1;
  while (m[i] === undefined) i++;
  // 规则都不匹配空串;防御:至少前进一个字符
  return [RULES[i - 1]![0], Math.max(pos + 1, pos + m[0].length)];
}

/** 测试用:一行的 token 序列 [文本, scope | null]。 */
export function tokenizeDiffLine(line: string): Array<[string, DiffToken | null]> {
  const out: Array<[string, DiffToken | null]> = [];
  for (let pos = 0; pos < line.length; ) {
    const [token, end] = nextToken(line, pos);
    out.push([line.slice(pos, end), token]);
    pos = end;
  }
  return out;
}

/** 着色的 scope → 高亮 tag(其余 scope VSCode 默认主题不配色)。 */
const STYLED: Partial<Record<DiffToken, Tag>> = {
  header: diffTags.header,
  inserted: t.inserted,
  deleted: t.deleted,
  changed: diffTags.changed,
  comment: t.comment,
};

// StreamLanguage 解析 token 名时先查旧 CodeMirror 5 的名字表(`header` / `comment` …),命中就不看 tokenTable —— 统一加 `diff`
// 前缀,只从这张表解析(同 codemirror-log-language)。
const tokenName = (token: DiffToken): string => `diff${token[0]!.toUpperCase()}${token.slice(1)}`;
const TOKEN_TABLE = Object.fromEntries(
  (Object.entries(STYLED) as Array<[DiffToken, Tag]>).map(([token, tag]) => [tokenName(token), tag]),
);

const diffParser: StreamParser<null> = {
  name: 'diff',
  token(stream) {
    const [token, end] = nextToken(stream.string, stream.pos);
    stream.pos = end;
    return token && STYLED[token] ? tokenName(token) : null;
  },
  tokenTable: TOKEN_TABLE,
  // VSCode extensions/diff/language-configuration.json:lineComment `#`
  languageData: { commentTokens: { line: '#' } },
};

export function diffLanguageSupport(): LanguageSupport {
  return new LanguageSupport(StreamLanguage.define(diffParser));
}
