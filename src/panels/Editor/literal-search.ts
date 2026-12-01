// 非正则(字面量)查找的匹配语义,对齐 VSCode TextModelSearch(src/vs/editor/common/model/textModelSearch.ts 的
// SearchParams.parseSearchRequest):非正则同样经 strings.createRegExp(escapeRegExpCharacters(查找词), { unicode: true }),
// 不区分大小写即 /…/giu、区分大小写 /…/gu —— 按原文匹配(不做 NFKD;`e` 不匹配 `é`、`か` 不匹配 `が`),大小写按 Unicode 简单
// 折叠逐字比较(Σ / σ / ς 互相匹配,ſ ~ s,µ ~ μ,ϐ ~ β;不按整段 toLowerCase 的词尾 ς 上下文规则)。正则模式本就如此
//(@codemirror/search 的 RegExpCursor 同样带 `u`)。@codemirror/search 的 SearchCursor 按 NFKD + 逐字符 toLowerCase 比较、查找词
// 整段 toLowerCase,两条路径都与 VSCode 不同,这里一律改用转义后的正则(RegExpCursor)。
// 用于 ⌘F 查找(LiteralSearchQuery:计数 / 高亮 / 跳转 / 替换 / 全部替换 / 选中所有匹配)、⌘D / ⇧⌘L(literalCursor)与
// 选区 / 光标处单词高亮(codemirror-selection-match)。
// Ported from microsoft/vscode src/vs/base/common/strings.ts(escapeRegExpCharacters),MIT License,© Microsoft Corporation
//(见 LICENSE-3RD-PARTY.md)。
// BDD: src/__tests__/editor-find-widget/、src/__tests__/editor-text-commands/、src/__tests__/editor-occurrences-highlight/

import type { EditorState, Text } from '@codemirror/state';
import { RegExpCursor, SearchQuery } from '@codemirror/search';

/** 正则元字符转义(VSCode strings.escapeRegExpCharacters:`u` 模式下 `\-` 等多余转义是语法错误,不能多转)。 */
export const escapeRegExpCharacters = (text: string): string => text.replace(/[\\{}*+?|^$.[\]()]/g, '\\$&');

/** 文本 text 在 [from, to] 内的匹配(VSCode 非正则匹配语义,见文件头)。test 同 RegExpCursor 的 options.test。 */
export function literalCursor(
  doc: Text,
  text: string,
  matchCase: boolean,
  from: number,
  to: number,
  test?: (from: number, to: number, match: RegExpExecArray) => boolean,
): RegExpCursor {
  return new RegExpCursor(doc, escapeRegExpCharacters(text), { ignoreCase: !matchCase, test }, from, to);
}

type SearchConfig = ConstructorParameters<typeof SearchQuery>[0];

/**
 * 非正则查询(查询一律 literal):字段 / 复选框 / eq 同普通 SearchQuery(regexp 为 false),匹配改走同一查找词转义后的正则查询
 *(见文件头)。getCursor 是公开 API;@codemirror/search 内部的高亮 / findNext / selectMatches / replaceNext 经 create()(@internal)
 * 取查询实现 —— 换成正则那份的实现,但其 spec 仍指本查询(getSearchQuery / 面板复选框看到的是非正则)。替换文本里的 `$` 转义成
 * `$$`,正则实现的 getReplacement 交回原文(非正则替换按字面量,VSCode ReplacePattern.fromStaticValue)。
 */
export class LiteralSearchQuery extends SearchQuery {
  private readonly pattern: SearchQuery;

  constructor(config: SearchConfig) {
    super({ ...config, regexp: false, literal: true });
    this.pattern = new SearchQuery({
      ...config,
      search: escapeRegExpCharacters(config.search),
      replace: (config.replace ?? '').replace(/\$/g, '$$$$'),
      regexp: true,
      literal: true,
    });
  }

  override getCursor(state: EditorState | Text, from?: number, to?: number): ReturnType<SearchQuery['getCursor']> {
    return this.pattern.getCursor(state, from, to);
  }

  /** @internal(@codemirror/search searchState 用) */
  create(): object {
    const impl = (this.pattern as unknown as { create(): object }).create();
    return new Proxy(impl, {
      get: (target, key) => {
        if (key === 'spec') return this;
        const value: unknown = Reflect.get(target, key);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
  }
}
