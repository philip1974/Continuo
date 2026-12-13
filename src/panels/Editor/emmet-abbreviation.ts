// Emmet 缩写的提取 / 校验 / 展开(纯函数,不依赖 CodeMirror;由 codemirror-emmet 按需加载,emmet 核心库只进这个 chunk)。
// 照 VSCode 内置 emmet 扩展所用的 microsoft/vscode-emmet-helper(src/emmetHelper.ts,MIT,见 LICENSE-3RD-PARTY.md)移植:
// - doComplete 的「展开后的缩写」一项:不展开正在输入的开始标签(`<div`)、isAbbreviationValid、isExpandedTextNoise、
//   样式表里长于 4 个字符且是某 CSS 属性前缀的不给、样式表缩写须按序出现在展开结果里(`width` 不给 `widows: ;`)。
// - getExpandOptions 的 VSCode 默认选项(jsx 的 class → className、for → htmlFor,自闭合样式,px / em 单位 …)。
// - VSCode emmet 扩展 defaultCompletionProvider 对 js / ts / jsx / tsx 的噪声过滤(`this.` 开头、`[…]` 里没有 `=`)。
// 刻意不做:缩写前缀建议(emmet.showAbbreviationSuggestions 的 `a:link` 一类)、`|bem` / `|c` / `|t` 过滤器、用户片段 / 偏好。
// BDD: src/__tests__/editor-emmet/

import expandAbbreviation, { extract, resolveConfig, type UserConfig } from 'emmet';
import { CSS_PROPERTIES, HTML_TAGS } from './emmet-data';

/** Emmet 语法(VSCode getEmmetMode 的结果集里 Continuo 有语言支持的部分)。 */
export type EmmetSyntax = 'html' | 'xml' | 'xsl' | 'jsx' | 'pug' | 'css' | 'scss' | 'sass' | 'less' | 'stylus';

const STYLESHEET_SYNTAXES: ReadonlySet<EmmetSyntax> = new Set(['css', 'scss', 'sass', 'less', 'stylus']);

export function isStyleSheet(syntax: EmmetSyntax): boolean {
  return STYLESHEET_SYNTAXES.has(syntax);
}

const COMMONLY_USED_TAGS: ReadonlySet<string> = new Set([...HTML_TAGS, 'lorem']);
const HTML_TAG_SET: ReadonlySet<string> = new Set(HTML_TAGS);

const htmlAbbreviationStartRegex = /^[a-z,A-Z,!,(,[,#,.{]/;
const jsxAbbreviationStartRegex = /^[a-z,A-Z,!,(,[,#,.]/;
const cssAbbreviationRegex = /^-?[a-z,A-Z,!,@,#]/;
const htmlAbbreviationRegex = /[a-z,A-Z.]/;

/** 缩写是否值得展开(emmetHelper.isAbbreviationValid)。 */
export function isAbbreviationValid(syntax: EmmetSyntax, abbreviation: string): boolean {
  if (!abbreviation) return false;
  if (isStyleSheet(syntax)) {
    if (abbreviation.includes('#')) {
      if (abbreviation.startsWith('#')) return /^#[\d,a-f,A-F]{1,6}$/.test(abbreviation);
      if (COMMONLY_USED_TAGS.has(abbreviation.substring(0, abbreviation.indexOf('#')))) return false;
    }
    return cssAbbreviationRegex.test(abbreviation);
  }
  if (abbreviation.startsWith('!')) return !/[^!]/.test(abbreviation);
  // 括号里的普通文字不是缩写;分组只在文本节点里,或前后紧挨 > + * ^ 时有效;`span[onclick="alert();"]` 也有效
  if (
    /[()]/.test(abbreviation) &&
    !/\{[^}{]*[()]+[^}{]*\}(?:[>+*^]|$)/.test(abbreviation) &&
    !/\(.*\)[>+*^]/.test(abbreviation) &&
    !/\[[^[\]()]+=".*"\]/.test(abbreviation) &&
    !/[>+*^]\(.*\)/.test(abbreviation)
  ) {
    return false;
  }
  if (syntax === 'jsx') return jsxAbbreviationStartRegex.test(abbreviation) && htmlAbbreviationRegex.test(abbreviation);
  if (/^{%|{#|{{/.test(abbreviation)) return false; // jinja
  return htmlAbbreviationStartRegex.test(abbreviation) && htmlAbbreviationRegex.test(abbreviation);
}

/** 展开结果是否只是噪声(emmetHelper.isExpandedTextNoise;expanded 为 VSCode 片段格式 `${1}` / `${1:x}`)。 */
function isExpandedTextNoise(syntax: EmmetSyntax, abbreviation: string, expanded: string, snippetKeys: ReadonlySet<string>): boolean {
  if (isStyleSheet(syntax)) {
    // 认不出的样式缩写展开成空值属性(`abc` → `abc: ;`)
    const between = syntax === 'stylus' ? ' ' : ': ';
    const after = syntax === 'sass' || syntax === 'stylus' ? '' : ';';
    let endPrefixIndex = abbreviation.indexOf(between[0]!, Math.max(abbreviation.length - between.length, 0));
    endPrefixIndex = endPrefixIndex >= 0 ? endPrefixIndex : abbreviation.length;
    const abbr = abbreviation.substring(0, endPrefixIndex);
    return (
      expanded === `${abbr}${between}\${0}${after}` || expanded.replace(/\s/g, '') === abbreviation.replace(/\s/g, '') + after
    );
  }
  const lower = abbreviation.toLowerCase();
  // xml 里不建议常见 HTML 标签
  if (syntax === 'xml' && [...COMMONLY_USED_TAGS].some((tag) => tag.startsWith(lower))) return true;
  if (COMMONLY_USED_TAGS.has(lower) || snippetKeys.has(abbreviation)) return false;
  // 自定义标签可含 - 或 :
  if (/[-,:]/.test(abbreviation) && !/--|::/.test(abbreviation) && !abbreviation.endsWith(':')) return false;
  if (/^\.{2,}$/.test(abbreviation)) return true; // `..` / `...`
  if (abbreviation === '.') return false;
  // 以句点结尾的普通文字(`div.` 这类合法标签除外)
  const dotMatches = /^([a-z,A-Z,\d]*)\.$/.exec(abbreviation);
  if (dotMatches) return !(dotMatches[1] && HTML_TAG_SET.has(dotMatches[1]));
  // JSX 的 PascalCase 组件名不算噪声
  if (syntax === 'jsx' && /^([A-Z][A-Za-z0-9]*)+$/.test(abbreviation)) return false;
  // 认不出的单词按标签展开(`abc` → `<abc></abc>`)
  return expanded.toLowerCase() === `<${lower}>\${1}</${lower}>`;
}

/**
 * js / ts / jsx / tsx 里的噪声(VSCode emmet 扩展 defaultCompletionProvider:`this.` 开头,或 `[…]` 里没有 `=` 的,如 `a[i]`)。
 * VSCode 另查文档符号(`foo.bar` 的 foo 是文档里的符号且缩写无 > * + 时不给);Continuo 没有文档符号,近似为:无 > * + 的
 * `标识符.…` 里,小写开头的标识符不是 HTML 标签名时不给(`console.log`、`props.value`);`div.a`、`Foo.bar` 照常。
 */
function isJsNoise(abbreviation: string): boolean {
  if (abbreviation.startsWith('this.') || /\[[^\]=]*\]/.test(abbreviation)) return true;
  if (/[>*+]/.test(abbreviation)) return false;
  const head = /^([a-z_$][\w$]*)\./.exec(abbreviation);
  return head !== null && !HTML_TAG_SET.has(head[1]!);
}

// 展开结果里的跳转位(VSCode emmetSnippetField 产出 `${n:占位}`);先用哨兵(私用区字符)记下,再分别转成 VSCode 格式(噪声判定)与 CodeMirror 片段格式
const FIELD_START = '\uE000';
const FIELD_SEP = '\uE001';
const FIELD_RE = /\uE000(\d+)\uE001([^\uE000]*)\uE000/g;

function closingStyle(syntax: EmmetSyntax): 'html' | 'xhtml' | 'xml' {
  if (syntax === 'jsx') return 'xhtml';
  if (syntax === 'xml' || syntax === 'xsl') return 'xml';
  return 'html';
}

/** emmetHelper.getExpandOptions 的 VSCode 默认值(无用户偏好 / 配置档)。 */
function configFor(syntax: EmmetSyntax): UserConfig {
  const stylesheet = isStyleSheet(syntax);
  return {
    type: stylesheet ? 'stylesheet' : 'markup',
    syntax,
    maxRepeat: 1000,
    options: {
      'output.field': (index: number, placeholder: string) => `${FIELD_START}${index}${FIELD_SEP}${placeholder}${FIELD_START}`,
      'output.format': true,
      'output.formatSkip': ['html'],
      'output.formatForce': ['body'],
      'output.inlineBreak': 0,
      'output.compactBoolean': false,
      'output.reverseAttributes': false,
      'output.selfClosingStyle': closingStyle(syntax),
      'markup.href': true,
      'comment.enabled': false,
      'bem.enabled': false,
      'jsx.enabled': syntax === 'jsx',
      'stylesheet.shortHex': true,
      'stylesheet.between': syntax === 'stylus' ? ' ' : ': ',
      'stylesheet.after': syntax === 'sass' || syntax === 'stylus' ? '' : ';',
      'stylesheet.intUnit': 'px',
      'stylesheet.floatUnit': 'em',
      'stylesheet.unitAliases': { e: 'em', p: '%', x: 'ex', r: 'rem' },
      'stylesheet.fuzzySearchMinScore': 0.3,
    },
  };
}

const snippetKeyCache = new Map<EmmetSyntax, ReadonlySet<string>>();

/** 标记语言的内置片段名(`a:link`、`btn` …;xml 不给 HTML 片段,同 emmetHelper.getDefaultSnippets)。 */
function markupSnippetKeys(syntax: EmmetSyntax): ReadonlySet<string> {
  let keys = snippetKeyCache.get(syntax);
  if (!keys) {
    keys = new Set(syntax === 'xml' ? [] : Object.keys(resolveConfig({ type: 'markup', syntax }).snippets));
    snippetKeyCache.set(syntax, keys);
  }
  return keys;
}

/** 哨兵 → VSCode 片段格式(`${1}` / `${1:x}`)。 */
function toVscodeSnippet(expanded: string): string {
  return expanded.replace(FIELD_RE, (_m, index: string, placeholder: string) =>
    placeholder ? `\${${index}:${placeholder}}` : `\${${index}}`,
  );
}

/**
 * 哨兵 → CodeMirror 片段模板(`${1:x}`;正文里的 `{` `}` 转义;占位文字里的花括号去掉 —— CodeMirror 编号跳转位不允许)。
 * CodeMirror 按编号升序跳转,0 号排最前;VSCode 的 `${0}` 是最后一站 → 改成最大编号 + 1。有跳转位却没有 `${0}` 时在末尾补一个
 *(VSCode SnippetParser.ensureFinalTabstop:片段插入时 insertFinalTabstop)—— 最后一个跳转位上再按 Tab 跳到展开结果末尾、退出片段,
 * 而不是在跳转位上缩进。
 */
function toCodeMirrorTemplate(expanded: string): string {
  let max = 0;
  let hasFinal = false;
  let hasField = false;
  for (const m of expanded.matchAll(FIELD_RE)) {
    max = Math.max(max, Number(m[1]));
    hasField = true;
    if (Number(m[1]) === 0) hasFinal = true;
  }
  let out = '';
  let last = 0;
  for (const m of expanded.matchAll(FIELD_RE)) {
    out += expanded.slice(last, m.index).replace(/[{}]/g, '\\$&');
    const index = Number(m[1]) === 0 ? max + 1 : Number(m[1]);
    const placeholder = m[2]!.replace(/[{}]/g, '');
    out += placeholder ? `\${${index}:${placeholder}}` : `\${${index}}`;
    last = m.index + m[0].length;
  }
  out += expanded.slice(last).replace(/[{}]/g, '\\$&');
  return hasField && !hasFinal ? `${out}\${${max + 1}}` : out;
}

/** 展开结果的可读预览:跳转位换成占位文字(空跳转位去掉)。 */
function plainText(expanded: string): string {
  return expanded.replace(FIELD_RE, (_m, _i: string, placeholder: string) => placeholder);
}

/** 文本里某处的一次 Emmet 展开(from / to 为 text 内偏移)。 */
export interface EmmetExpansion {
  readonly from: number;
  readonly to: number;
  readonly abbreviation: string;
  /** CodeMirror snippet() 模板。 */
  readonly template: string;
  /** 补全项标题:标记语言 = 缩写;样式表 = 展开后的文本(VSCode 同)。 */
  readonly label: string;
  /** 展开结果预览(补全项说明)。 */
  readonly preview: string;
}

export interface ExpandOptions {
  /**
   * 'completion' = 补全项(向后多看一段、套用噪声过滤,VSCode 补全提供程序);'command' = 「Emmet: 展开缩写」/ Tab 展开
   *(VSCode expandEmmetAbbreviation:只取光标前的缩写,有效就展开;html 里 `<div|` 展开 div)。
   */
  readonly kind: 'completion' | 'command';
  /** 所在文件是 js / ts / jsx / tsx(补全时多一层噪声过滤)。 */
  readonly script?: boolean;
}

function expandRaw(abbreviation: string, syntax: EmmetSyntax): string {
  try {
    return expandAbbreviation(abbreviation, configFor(syntax));
  } catch {
    return '';
  }
}

/**
 * 在 text 的 pos 处(光标)取缩写并展开;取不到 / 无效 / 是噪声 → null。text 为光标所在行(调用方可截取光标附近一段)。
 */
export function expandAt(text: string, pos: number, syntax: EmmetSyntax, opts: ExpandOptions): EmmetExpansion | null {
  const stylesheet = isStyleSheet(syntax);
  const completion = opts.kind === 'completion';
  const before = text.slice(0, pos);
  let from: number;
  let abbreviation: string;
  const openTag = !completion && syntax === 'html' ? /<(\w+)$/.exec(before) : null;
  if (openTag) {
    abbreviation = openTag[1]!;
    from = pos - abbreviation.length;
  } else {
    const extracted = extract(text, pos, { type: stylesheet ? 'stylesheet' : 'markup', lookAhead: completion && !stylesheet });
    if (!extracted) return null;
    ({ abbreviation, location: from } = extracted);
  }
  // `<div|` 的命令展开连同 `<` 一起替换
  const to = from + abbreviation.length;
  if (openTag) from -= 1;
  if (completion && !stylesheet) {
    // 不展开正在输入的开始标签(`<div|`)
    const currentWord = /[\w,:,\-.]*$/.exec(before)?.[0];
    if (currentWord === abbreviation && before.endsWith(`<${abbreviation}`)) return null;
  }
  if (!isAbbreviationValid(syntax, abbreviation)) return null;
  if (completion && opts.script && !stylesheet && isJsNoise(abbreviation)) return null;
  let expanded = expandRaw(abbreviation, syntax);
  if (stylesheet && '!important'.startsWith(abbreviation)) expanded = '!important';
  if (!expanded) return null;
  const vscodeForm = toVscodeSnippet(expanded);
  const label = stylesheet ? plainText(expanded) : abbreviation;
  if (completion) {
    if (isExpandedTextNoise(syntax, abbreviation, vscodeForm, stylesheet ? new Set() : markupSnippetKeys(syntax))) return null;
    if (stylesheet) {
      // 长于 4 个字符且是某 CSS 属性名前缀 → 交给属性名补全(`displ` 不给 Emmet 项)
      if (abbreviation.length > 4 && CSS_PROPERTIES.some((p) => p.startsWith(abbreviation))) return null;
      // 缩写的字符须按序出现在展开结果里(`width` 不给模糊匹配出的 `widows: ;`)
      const fuzzy = new RegExp(`.*${[...abbreviation].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}.*`, 'i');
      if (!/\d/.test(abbreviation) && !fuzzy.test(label)) return null;
    }
  }
  return { from, to, abbreviation, template: toCodeMirrorTemplate(expanded), label, preview: plainText(expanded) };
}
