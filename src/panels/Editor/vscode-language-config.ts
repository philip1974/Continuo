/*---------------------------------------------------------------------------------------------
 *  Ported from microsoft/vscode extensions/*\/package.json(contributes.languages 的 extensions / filenames /
 *  filenamePatterns / firstLine)与 extensions/*\/language-configuration.json(comments / brackets / folding / autoClosingPairs /
 *  surroundingPairs / autoCloseBefore / indentationRules);按路径 / 首行选语言的规则移植自 src/vs/editor/common/services/languagesAssociations.ts
 *  (getAssociationByPath / getAssociationByFirstline)与 languagesRegistry.ts(firstLine 正则补 `^`)。
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/
// VSCode 内置语言配置里 Continuo 用得上的那部分数据(按 VSCode 语言 id 索引)。只收 CodeMirror 语言包缺的 / 与 VSCode 不一致的:
// 注释符、自动闭合括号(去掉 VSCode 没有的单引号)、包裹选区的字符对、自动闭合的「光标后字符」、折叠标记(#region)与 offSide、
// YAML / Dockerfile 回车缩进。
// BDD: src/__tests__/editor-language-config/

/** 折叠规则(VSCode FoldingRules):markers = `#region` 一类的成对标记;offSide = 缩进折叠时块尾空行归下一块。 */
export interface FoldingRules {
  readonly offSide?: boolean;
  readonly markers?: { readonly start: RegExp; readonly end: RegExp };
}

/** 一种 VSCode 语言在 CodeMirror 里要补上 / 覆盖的配置。 */
export interface VscodeLanguageConfig {
  readonly folding?: FoldingRules;
  /** 覆盖语言包的 commentTokens(⌘/ 与 ⇧⌥A)。 */
  readonly comments?: { readonly line?: string; readonly block?: { readonly open: string; readonly close: string } };
  /** 覆盖语言包的 closeBrackets(自动闭合)。 */
  readonly closeBrackets?: { readonly brackets: readonly string[]; readonly stringPrefixes?: readonly string[] };
  /** surroundingPairs(有选区时输入左侧字符 → 包裹选区;只收单字符的左侧,VSCode 按键入的一个字符查表)。 */
  readonly surroundingPairs?: readonly (readonly [open: string, close: string])[];
  /** 引号的 notIn(autoClosingPairs 各引号项):引号 → 's'(字符串里不闭合)/ 'cs'(字符串与注释里都不闭合)。 */
  readonly quoteNotIn?: Readonly<Record<string, string>>;
  /** autoCloseBefore(光标后是这些字符 / 空白 / 行尾时才自动闭合括号;空白由 CodeMirror 自己判断,这里不列)。 */
  readonly autoCloseBefore?: string;
  /** indentationRules.increaseIndentPattern:回车时光标前的文本匹配 → 下一行多缩一级。 */
  readonly increaseIndent?: RegExp;
  /** brackets 里的单字符右括号(键入时回缩用;未给 = `)]}`)。 */
  readonly electricCloseBrackets?: string;
}

const markers = (start: string, end: string): FoldingRules['markers'] => ({ start: new RegExp(start), end: new RegExp(end) });

/** 各语言 language-configuration.json 的 folding(原样)。 */
const FOLDING: Readonly<Record<string, FoldingRules>> = {
  bat: { markers: markers('^\\s*(::|@?[Rr][Ee][Mm])\\s*#region', '^\\s*(::|@?[Rr][Ee][Mm])\\s*#endregion') },
  clojure: { offSide: true },
  coffeescript: { offSide: true, markers: markers('^\\s*#region\\b', '^\\s*#endregion\\b') },
  cpp: { markers: markers('^\\s*#\\s*pragma\\s+region\\b', '^\\s*#\\s*pragma\\s+endregion\\b') },
  csharp: { markers: markers('^\\s*#region\\b', '^\\s*#endregion\\b') },
  css: { markers: markers('^\\s*\\/\\*\\s*#region\\b\\s*(?<label>.*?)\\s*\\*\\/', '^\\s*\\/\\*\\s*#endregion\\b.*\\*\\/') },
  fsharp: {
    offSide: true,
    markers: markers(
      '^\\s*//\\s*#region\\b|^\\s*\\(\\*\\s*#region\\s*(?<label>.*?)\\s*\\*\\)',
      '^\\s*//\\s*#endregion\\b|^\\s*\\(\\*\\s*#endregion\\s*\\*\\)',
    ),
  },
  go: { markers: markers('^\\s*//\\s*#?region\\b', '^\\s*//\\s*#?endregion\\b') },
  html: { markers: markers('^\\s*<!--\\s*#region\\b\\s*(?<label>.*?)\\s*-->', '^\\s*<!--\\s*#endregion\\b.*-->') },
  java: {
    markers: markers('^\\s*//\\s*(?:(?:#?region\\b)|(?:<editor-fold\\b))', '^\\s*//\\s*(?:(?:#?endregion\\b)|(?:</editor-fold>))'),
  },
  javascript: { markers: markers('^\\s*//\\s*#?region\\b', '^\\s*//\\s*#?endregion\\b') },
  json: { markers: markers('^\\s*//\\s*#?region\\b', '^\\s*//\\s*#?endregion\\b') },
  julia: { markers: markers('^\\s*#region', '^\\s*#endregion') },
  latex: { markers: markers('^\\s*(%\\s*region|%?\\s*\\\\begingroup)\\b', '^\\s*(%\\s*endregion|%?\\s*\\\\endgroup)\\b') },
  less: { markers: markers('^\\s*\\/\\*\\s*#region\\b\\s*(?<label>.*?)\\s*\\*\\/', '^\\s*\\/\\*\\s*#endregion\\b.*\\*\\/') },
  markdown: {
    offSide: true,
    markers: markers('^\\s*<!--\\s*#?region\\b\\s*(?<label>.*?)\\s*-->', '^\\s*<!--\\s*#?endregion\\b.*-->'),
  },
  perl: { markers: markers('^(?:(?:=pod\\s*$)|(?:\\s*#region\\b))', '^(?:(?:=cut\\s*$)|(?:\\s*#endregion\\b))') },
  php: { markers: markers('^\\s*(#|//|// #)region\\b', '^\\s*(#|//|// #)endregion\\b') },
  powershell: { markers: markers('^\\s*#[rR]egion\\b', '^\\s*#[eE]nd[rR]egion\\b') },
  jade: { offSide: true },
  python: { offSide: true, markers: markers('^\\s*#\\s*region\\b', '^\\s*#\\s*endregion\\b') },
  rust: { markers: markers('^\\s*//\\s*#?region\\b', '^\\s*//\\s*#?endregion\\b') },
  scss: { markers: markers('^\\s*\\/\\*\\s*#region\\b\\s*(?<label>.*?)\\s*\\*\\/', '^\\s*\\/\\*\\s*#endregion\\b.*\\*\\/') },
  shellscript: { markers: markers('^\\s*#\\s*#?region\\b', '^\\s*#\\s*#?endregion\\b.*') },
  sql: { offSide: true, markers: markers('^\\s*--\\s*#region\\b', '^\\s*--\\s*#endregion\\b') },
  typescript: { markers: markers('^\\s*//\\s*#?region\\b', '^\\s*//\\s*#?endregion\\b') },
  vb: { markers: markers('^\\s*#Region\\b', '^\\s*#End Region\\b') },
  xml: { markers: markers('^\\s*<!--\\s*#region\\b\\s*(?<label>.*?)\\s*-->', '^\\s*<!--\\s*#endregion\\b.*-->') },
  yaml: { offSide: true, markers: markers('^\\s*#\\s*region\\b', '^\\s*#\\s*endregion\\b') },
};

/**
 * comments:只列 CodeMirror 语言包没有 / 与 VSCode 不同的(其余语言包的注释符与 VSCode 一致;JSX 里 `{/* *\/}` 这类嵌套语言的
 * 注释符由语言包按位置给出,不能整篇覆盖)。properties / ini 的 blockComment(`#` / `;` 加空格)不移植:那是 VSCode 的占位写法,
 * CodeMirror 判断块注释时会把任意行尾空格当成闭合符。
 */
const COMMENTS: Readonly<Record<string, VscodeLanguageConfig['comments']>> = {
  // json / jsonc / jsonl 共用 extensions/json/language-configuration.json
  json: { line: '//', block: { open: '/*', close: '*/' } },
  python: { line: '#', block: { open: '"""', close: '"""' } },
  ruby: { line: '#', block: { open: '=begin', close: '=end' } },
  lua: { line: '--', block: { open: '--[[', close: ']]' } },
  ini: { line: ';' },
  properties: { line: '#' },
  dotenv: { line: '#' },
  ignore: { line: '#' },
  // VSCode 写作 "@REM "(带尾随空格);CodeMirror 加注释时自己补一个空格
  bat: { line: '@REM' },
  // 语言包(legacy-modes vb / vbscript、pug、coffeescript)缺的注释符,照 VSCode extensions/{vb,pug,coffeescript,handlebars,xml}
  vb: { line: "'" },
  jade: { line: '//-' },
  coffeescript: { line: '#', block: { open: '###', close: '###' } },
  // 模板注释(不输出到页面);不是 HTML 的 <!-- -->
  handlebars: { block: { open: '{{!--', close: '--}}' } },
  xml: { block: { open: '<!--', close: '-->' } },
  // vscode-go extension/languages/go.mod.language-configuration.json(go.mod 与 go.work 共用)
  'go.mod': { line: '//' },
};

/** autoClosingPairs 里没有单引号的语言(CodeMirror 语言包缺省会自动闭合 `'`)。 */
const CLOSE_BRACKETS: Readonly<Record<string, VscodeLanguageConfig['closeBrackets']>> = {
  // stringPrefixes 沿用 @codemirror/lang-rust(b"…" / r"…" / br"…")
  rust: { brackets: ['(', '[', '{', '"'], stringPrefixes: ['b', 'r', 'br'] },
  fsharp: { brackets: ['(', '[', '{', '"'] },
  properties: { brackets: ['(', '[', '{', '"'] },
  bat: { brackets: ['(', '[', '{', '"'] },
  // VSCode python:autoClosingPairs 另有反引号(@codemirror/lang-python 的表没有;其余项与 stringPrefixes 照抄语言包)
  python: {
    brackets: ['(', '[', '{', "'", '"', "'''", '"""', '`'],
    stringPrefixes: ['f', 'fr', 'rf', 'r', 'u', 'b', 'br', 'rb', 'F', 'FR', 'RF', 'R', 'U', 'B', 'BR', 'RB'],
  },
  // markdown-basics:{} [] () <>(无引号;`<>` 的 notIn string 不移植,Markdown 语法树没有字符串)
  markdown: { brackets: ['(', '[', '{', '<'] },
  // languageConfigurationRegistry 给 plaintext 登记 brackets () [] {},autoClosingPairs 没写 = brackets:引号不自动闭合
  plaintext: { brackets: ['(', '[', '{'] },
};

/** `'() [] $'` → [['(', ')'], ['[', ']'], ['$', '']](两个字符 = 左右;一个字符 = 右侧为空,VSCode JS 的 `["$", ""]`)。 */
const pairs = (spec: string): readonly (readonly [string, string])[] =>
  spec.split(' ').map((p) => [p[0]!, p.slice(1)] as const);

const BRACES_QUOTES = pairs(`{} [] () "" ''`);
const BRACES_QUOTES_TICK = pairs('{} [] () "" \'\' ``');

/**
 * surroundingPairs(各语言 language-configuration.json;没写的 = 其 autoClosingPairs,如 json / ignore / makefile)。只收单字符
 * 左侧(`${` 一类多字符的键入一个字符永远对不上)。不在表里的语言按 closeBrackets 的括号表。
 */
const SURROUNDING_PAIRS: Readonly<Record<string, readonly (readonly [string, string])[]>> = {
  plaintext: pairs('{} [] () <> "" \'\' ``'),
  bat: pairs('{} [] () %% ""'),
  clojure: pairs('{} [] () ""'),
  coffeescript: BRACES_QUOTES,
  cpp: pairs(`{} [] () "" '' <>`),
  csharp: pairs(`{} [] () <> '' ""`),
  css: BRACES_QUOTES,
  less: BRACES_QUOTES,
  scss: BRACES_QUOTES,
  dockerfile: BRACES_QUOTES,
  dotenv: BRACES_QUOTES,
  fsharp: BRACES_QUOTES,
  groovy: BRACES_QUOTES,
  ini: BRACES_QUOTES,
  properties: BRACES_QUOTES,
  lua: BRACES_QUOTES,
  powershell: BRACES_QUOTES,
  yaml: BRACES_QUOTES,
  jade: BRACES_QUOTES,
  makefile: BRACES_QUOTES,
  go: BRACES_QUOTES_TICK,
  perl: BRACES_QUOTES_TICK,
  php: BRACES_QUOTES_TICK,
  python: BRACES_QUOTES_TICK,
  ruby: BRACES_QUOTES_TICK,
  shellscript: BRACES_QUOTES_TICK,
  sql: BRACES_QUOTES_TICK,
  json: BRACES_QUOTES_TICK,
  ignore: BRACES_QUOTES_TICK,
  html: pairs(`'' "" {} [] () <>`),
  xml: pairs(`'' "" {} [] () <>`),
  java: pairs(`{} [] () "" '' <>`),
  javascript: pairs('$ {} [] () \'\' "" `` <>'),
  typescript: pairs('$ {} [] () \'\' "" `` <>'),
  julia: pairs('{} [] () "" ``'),
  latex: pairs('{} [] () "" \'\' `\' $$'),
  markdown: pairs('() [] `` __ ** {} \'\' "" <> ~~ $$'),
  rust: pairs('{} [] () "" <>'),
  vb: pairs('{} [] () "" <>'),
};

/**
 * 引号的 notIn(各语言 language-configuration.json 的 autoClosingPairs;`"s 'cs` = `"` 在字符串里不闭合、`'` 在字符串与注释里不闭合)。
 * 没列的语言 / 引号 = 不限制(html / yaml / dockerfile 的引号没写 notIn)。
 */
const QUOTE_NOT_IN_SPEC: Readonly<Record<string, string>> = {
  javascript: `"s 'cs \`cs`,
  typescript: `"s 'cs \`cs`,
  json: `"cs 's \`cs`,
  python: `"s 'cs \`s`,
  go: `"s 'cs \`s`,
  rust: `"s`,
  cpp: `"s 'cs`,
  csharp: `"cs 'cs`,
  css: `"cs 'cs`,
  less: `"cs 'cs`,
  scss: `"cs 'cs`,
  java: `"s 's`,
  lua: `"s 's`,
  perl: `"s 's \`s`,
  php: `"cs 'cs`,
  powershell: `"s 'cs`,
  properties: `"s`,
  jade: `"s 's`,
  // `#i`:不是引号规则 —— 标记字符串里的 `#{}` 插值是代码(见 codemirror-auto-closing inHashInterpolation)
  ruby: `"s 's \`s #i`,
  shellscript: `"s 's \`s`,
  sql: `"s 'cs`,
  vb: `"s`,
  xml: `"s 's`,
  coffeescript: `"s 's`,
  clojure: `"s`,
  fsharp: `"s`,
  groovy: `"s 's`,
  ini: `"s 's`,
  makefile: `"cs 'cs`,
  julia: `"cs`,
  // `\\i`:同 ruby 的 `#i`,标记字符串里的 `\\(…)` 插值是代码
  swift: `"s 's \`s \\i`,
  'objective-c': `"s 's`,
  dart: `"s 'cs \`cs`,
  r: `"s 'cs`,
  bat: `"s`,
  ignore: `"s 'cs \`cs`,
  // 引号没有 notIn;列空表 = VSCode 内置语言(引号的 autoCloseBefore 用不含引号的默认集合)
  html: '',
  yaml: '',
  dockerfile: '',
};
const QUOTE_NOT_IN: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.fromEntries(
  Object.entries(QUOTE_NOT_IN_SPEC).map(([id, spec]) => [id, Object.fromEntries(spec === '' ? [] : spec.split(' ').map((p) => [p[0]!, p.slice(1)]))]),
);

/** 引号用的 autoCloseBefore 默认值(CharacterPairSupport.DEFAULT_AUTOCLOSE_BEFORE_LANGUAGE_DEFINED_QUOTES:不含引号本身)。 */
export const DEFAULT_QUOTE_AUTO_CLOSE_BEFORE = ';:.,=}])>';

/**
 * autoCloseBefore(括号用;光标后是其中字符才自动闭合)。默认 = CharacterPairSupport.DEFAULT_AUTOCLOSE_BEFORE_LANGUAGE_DEFINED_BRACKETS
 *(src/vs/editor/common/languages/supports/characterPair.ts)。空白(空格 / tab / 换行)CodeMirror 本就放行,不列。
 */
export const DEFAULT_AUTO_CLOSE_BEFORE = '\'"`;:.,=}])>';
const AUTO_CLOSE_BEFORE: Readonly<Record<string, string>> = {
  javascript: ';:.,=}])>`',
  typescript: ';:.,=}])>`',
  latex: ';:.,={}])>\\`$',
};

/**
 * indentationRules.increaseIndentPattern(yaml 与 docker 同一条;原文就写作 `&amp;`,即锚点 `&x` 结尾的行不加缩进,照搬)。
 * decreaseIndentPattern(`^\s+\}$`)不另做:CodeMirror YAML 的 indentOnInput 已在输入 `}` 时重新缩进。
 */
const YAML_INCREASE_INDENT = /^\s*.*(:|-) ?(&amp;\w+)?(\{[^}"']*|\([^)"']*)?$/;

/**
 * brackets 不含全部 `()` / `[]` / `{}` 的语言(键入右括号回缩只认 brackets 里的):html / xml 没有 `[]`,json 没有 `()`,
 * ignore 没写 brackets(VSCode 不回缩)。其余语言都是 `{} [] ()`。
 */
const ELECTRIC_CLOSE_BRACKETS: Readonly<Record<string, string>> = { html: ')}', xml: ')}', json: ']}', ignore: '' };

const CONFIGS = new Map<string, VscodeLanguageConfig>();
for (const id of new Set([
  ...Object.keys(FOLDING),
  ...Object.keys(COMMENTS),
  ...Object.keys(CLOSE_BRACKETS),
  ...Object.keys(SURROUNDING_PAIRS),
  ...Object.keys(QUOTE_NOT_IN),
  'yaml',
  'dockerfile',
])) {
  CONFIGS.set(id, {
    folding: FOLDING[id],
    comments: COMMENTS[id],
    closeBrackets: CLOSE_BRACKETS[id],
    surroundingPairs: SURROUNDING_PAIRS[id],
    quoteNotIn: QUOTE_NOT_IN[id],
    autoCloseBefore: AUTO_CLOSE_BEFORE[id],
    increaseIndent: id === 'yaml' || id === 'dockerfile' ? YAML_INCREASE_INDENT : undefined,
    electricCloseBrackets: ELECTRIC_CLOSE_BRACKETS[id],
  });
}

// handlebars 的编辑配置(包裹 `<>`、引号闭合、括号集合)同 html(extensions/handlebars/language-configuration.json),只注释符不同
CONFIGS.set('handlebars', { ...CONFIGS.get('html'), comments: COMMENTS.handlebars });

/** VSCode 语言 id 的配置;没有要补的 → undefined。 */
export function vscodeLanguageConfig(id: string | undefined): VscodeLanguageConfig | undefined {
  return id === undefined ? undefined : CONFIGS.get(id);
}

/** @codemirror/language-data 语言名 → VSCode 语言 id(只列有配置的)。 */
export const LANGUAGE_DATA_IDS: ReadonlyMap<string, string> = new Map([
  ['C', 'cpp'],
  ['C++', 'cpp'],
  ['C#', 'csharp'],
  ['Clojure', 'clojure'],
  ['ClojureScript', 'clojure'],
  ['edn', 'clojure'],
  ['CoffeeScript', 'coffeescript'],
  ['CSS', 'css'],
  ['Dart', 'dart'],
  ['Dockerfile', 'dockerfile'],
  ['F#', 'fsharp'],
  ['Go', 'go'],
  ['Groovy', 'groovy'],
  ['HTML', 'html'],
  ['Java', 'java'],
  ['JavaScript', 'javascript'],
  ['JSX', 'javascript'],
  ['JSON', 'json'],
  ['Julia', 'julia'],
  ['LaTeX', 'latex'],
  ['sTeX', 'latex'],
  ['LESS', 'less'],
  ['Lua', 'lua'],
  ['Objective-C', 'objective-c'],
  ['Objective-C++', 'objective-c'],
  ['Markdown', 'markdown'],
  ['Perl', 'perl'],
  ['PHP', 'php'],
  ['PowerShell', 'powershell'],
  ['Properties files', 'properties'],
  ['Pug', 'jade'],
  ['Python', 'python'],
  ['R', 'r'],
  ['Ruby', 'ruby'],
  ['Rust', 'rust'],
  ['SCSS', 'scss'],
  ['Shell', 'shellscript'],
  ['SQL', 'sql'],
  ['Swift', 'swift'],
  ['TypeScript', 'typescript'],
  ['TSX', 'typescript'],
  ['VB.NET', 'vb'],
  ['VBScript', 'vb'],
  ['XML', 'xml'],
  ['YAML', 'yaml'],
]);

/**
 * 按文件名 / 路径认语言(VSCode contributes.languages,只收语言表 @codemirror/language-data 认不出或认错的那几族)。
 * mode = 用哪个 language-data 语言包着色;null = 无对应语言包,纯文本(仍按 id 补注释符等)。
 */
interface Association {
  readonly id: string;
  readonly mode: string | null;
  /** 扩展名(含点,小写;VSCode 的 extension = 文件名以它结尾,不分大小写)。 */
  readonly extensions?: readonly string[];
  /** 完整文件名(小写;VSCode 不分大小写比较)。 */
  readonly filenames?: readonly string[];
  /** filenamePatterns(glob 换成正则):对小写文件名测;onPath = 对小写完整路径测。 */
  readonly patterns?: readonly RegExp[];
  readonly pathPatterns?: readonly RegExp[];
}

const ASSOCIATIONS: readonly Association[] = [
  { id: 'json', mode: 'JSON', filenames: ['composer.lock', '.watchmanconfig'] },
  {
    id: 'dockerfile',
    mode: 'Dockerfile',
    extensions: ['.dockerfile', '.containerfile'],
    filenames: ['dockerfile', 'containerfile'],
    patterns: [/^dockerfile\./, /^containerfile\./],
  },
  // VSCode 的 dotenv 语言;着色用 Properties(KEY=VALUE)
  { id: 'dotenv', mode: 'Properties files', extensions: ['.env'], filenames: ['.env', '.flaskenv', 'user-dirs.dirs'], patterns: [/^\.env\./] },
  {
    id: 'shellscript',
    mode: 'Shell',
    extensions: [
      '.sh', '.bash', '.bashrc', '.bash_aliases', '.bash_profile', '.bash_login', '.ebuild', '.eclass', '.profile', '.bash_logout',
      '.xprofile', '.xsession', '.xsessionrc', '.zsh', '.zshrc', '.zprofile', '.zlogin', '.zlogout', '.zshenv', '.zsh-theme',
      '.fish', '.ksh', '.csh', '.cshrc', '.tcshrc', '.yashrc', '.yash_profile',
    ],
    filenames: [
      'apkbuild', 'pkgbuild', '.envrc', '.hushlogin', 'zshrc', 'zshenv', 'zlogin', 'zprofile', 'zlogout', 'bashrc_apple_terminal',
      'zshrc_apple_terminal',
    ],
  },
  // 语言表无 Makefile 语法,recipe 行本就是 shell,取 Shell 最接近(VSCode makefile 语言)
  { id: 'makefile', mode: 'Shell', extensions: ['.mak', '.mk'], filenames: ['makefile', 'gnumakefile', 'ocamlmakefile'] },
  {
    id: 'python',
    mode: 'Python',
    extensions: ['.py', '.rpy', '.pyw', '.cpy', '.gyp', '.gypi', '.pyi', '.ipy', '.pyt'],
    filenames: ['sconstruct', 'sconscript'],
  },
  {
    id: 'ruby',
    mode: 'Ruby',
    extensions: ['.rb', '.rbx', '.rjs', '.gemspec', '.rake', '.ru', '.erb', '.podspec', '.rbi'],
    filenames: [
      'rakefile', 'gemfile', 'guardfile', 'podfile', 'capfile', 'cheffile', 'hobofile', 'vagrantfile', 'appraisals', 'rantfile',
      'berksfile', 'berksfile.lock', 'thorfile', 'puppetfile', 'dangerfile', 'brewfile', 'fastfile', 'appfile', 'deliverfile',
      'matchfile', 'scanfile', 'snapfile', 'gymfile',
    ],
  },
  { id: 'ini', mode: 'Properties files', extensions: ['.ini'] },
  {
    id: 'properties',
    mode: 'Properties files',
    extensions: [
      '.conf', '.properties', '.cfg', '.directory', '.gitattributes', '.gitconfig', '.gitmodules', '.editorconfig', '.repo',
    ],
    filenames: ['gitconfig'],
    pathPatterns: [/(?:^|[\\/])\.config[\\/]git[\\/]config$/, /(?:^|[\\/])\.git[\\/]config$/],
  },
  // 非 VSCode:nginx*.conf 保留语言表的 Nginx 着色(VSCode 按 properties),注释符等按 properties 配置
  { id: 'properties', mode: 'Nginx', patterns: [/nginx.*\.conf$/] },
  // VSCode 的 ignore 语言(git-base);无对应语言包,取同为 `#` 注释、按 glob 路径书写的 Shell 着色
  { id: 'ignore', mode: 'Shell', extensions: ['.gitignore_global', '.gitignore', '.git-blame-ignore-revs'] },
  {
    id: 'xml',
    mode: 'XML',
    // 不含 .dtd(语言表有更贴切的 DTD 语法)
    extensions: [
      '.xml', '.xsd', '.ascx', '.atom', '.axml', '.axaml', '.bpmn', '.cpt', '.csl', '.csproj', '.csproj.user', '.dita', '.ditamap',
      '.ent', '.mod', '.dtml', '.fsproj', '.fxml', '.iml', '.isml', '.jmx', '.launch', '.menu', '.mxml', '.nuspec', '.opml',
      '.owl', '.proj', '.props', '.pt', '.publishsettings', '.pubxml', '.pubxml.user', '.rbxlx', '.rbxmx', '.rdf', '.rng', '.rss',
      '.shproj', '.slnx', '.storyboard', '.svg', '.targets', '.tld', '.tmx', '.vbproj', '.vbproj.user', '.vcxproj',
      '.vcxproj.filters', '.wixproj', '.wsdl', '.wxi', '.wxl', '.wxs', '.xaml', '.xbl', '.xib', '.xlf', '.xliff', '.xpdl', '.xul',
      '.xoml',
    ],
  },
  // VSCode xml 也登记 .dtd(着色仍用语言表的 DTD 语法);json 登记 .jsonld(着色用 JSON-LD);handlebars 是独立语言(语言表把它并进 HTML)
  { id: 'xml', mode: 'DTD', extensions: ['.dtd'] },
  { id: 'json', mode: 'JSON-LD', extensions: ['.jsonld'] },
  { id: 'handlebars', mode: 'HTML', extensions: ['.handlebars', '.hbs'] },
  { id: 'bat', mode: null, extensions: ['.bat', '.cmd'] },
  // 非 VSCode 内置:Go 扩展(golang/vscode-go extension/package.json)的 go.mod / go.work / go.sum 语言;语言表无对应语法 → 纯文本。
  // 文件名优先于扩展名,否则 go.mod 落到 XML 的 `.mod`,⌘/ 写 `<!-- -->` 弄坏文件
  { id: 'go.mod', mode: null, filenames: ['go.mod', 'go.work'] },
  { id: 'go.sum', mode: null, filenames: ['go.sum'] },
  // VSCode plaintext 登记了 `.txt`:按路径认出,不再看首行(`#!/bin/bash` 开头的 notes.txt 不成 Shell,⌘/ 不改它)。CMakeLists.txt 非
  // VSCode 内置(CMake 扩展),保留语言表的 CMake 着色(文件名优先于扩展名)
  { id: 'plaintext', mode: null, extensions: ['.txt'] },
  { id: 'cmake', mode: 'CMake', filenames: ['cmakelists.txt'] },
  // VSCode objective-c 登记 `.m`(Mathematica / Octave 不认领);语言表按顺序取到 Mathematica,⌘/ 写 `(* *)`
  { id: 'objective-c', mode: 'Objective-C', extensions: ['.m'] },
];

export interface LanguageMatch {
  readonly id: string;
  readonly mode: string | null;
}

/**
 * getAssociationByPath:完整文件名 > filenamePatterns(最长)> 扩展名(最长),都不分大小写。
 * lowerPath = 小写完整路径,lowerName = 小写文件名。
 */
export function associationByPath(lowerPath: string, lowerName: string): LanguageMatch | undefined {
  return associationMatch(lowerPath, lowerName)?.match;
}

/** 同 associationByPath,另给出按什么认出的(文件名 / 模式优先于任何扩展名,含同步内置语言的扩展名)。 */
export function associationMatch(
  lowerPath: string,
  lowerName: string,
): { readonly match: LanguageMatch; readonly by: 'filename' | 'pattern' | 'extension' } | undefined {
  let pattern: Association | undefined;
  let extension: { a: Association; len: number } | undefined;
  for (const a of ASSOCIATIONS) {
    if (a.filenames?.includes(lowerName)) return { match: a, by: 'filename' };
    if (!pattern && (a.patterns?.some((p) => p.test(lowerName)) || a.pathPatterns?.some((p) => p.test(lowerPath)))) pattern = a;
    for (const ext of a.extensions ?? []) {
      if (lowerName.endsWith(ext) && (!extension || ext.length > extension.len)) extension = { a, len: ext.length };
    }
  }
  if (pattern) return { match: pattern, by: 'pattern' };
  return extension ? { match: extension.a, by: 'extension' } : undefined;
}

/**
 * 各语言的 firstLine(VSCode 注册时不以 `^` 开头的补上 `^`,区分大小写)。VSCode 后注册的先测;此处按扩展目录名倒序近似
 * (这些正则实际互不重叠)。javascript / typescript 落到 Continuo 同步内置的语言,mode 写 builtin:<扩展名>。
 */
const FIRST_LINES: ReadonlyArray<readonly [RegExp, LanguageMatch]> = [
  [new RegExp('^#cloud-config'), { id: 'yaml', mode: 'YAML' }],
  [new RegExp('^(\\<\\?xml.*)|(\\<svg)|(\\<\\!doctype\\s+svg)'), { id: 'xml', mode: 'XML' }],
  [new RegExp('^#!.*\\b(deno|bun|ts-node)\\b'), { id: 'typescript', mode: 'builtin:ts' }],
  [new RegExp('^#!.*\\b(bash|fish|zsh|sh|ksh|dtksh|pdksh|mksh|ash|dash|yash|sh|csh|jcsh|tcsh|itcsh).*|^#\\s*-\\*-[^*]*mode:\\s*shell-script[^*]*-\\*-'), { id: 'shellscript', mode: 'Shell' }],
  [new RegExp('^#!\\s*/.*\\bruby\\b'), { id: 'ruby', mode: 'Ruby' }],
  [new RegExp('^#!\\s*/?.*\\bpython[0-9.-]*\\b'), { id: 'python', mode: 'Python' }],
  [new RegExp('^#!\\s*/.*\\bpwsh\\b'), { id: 'powershell', mode: 'PowerShell' }],
  [new RegExp('^#!\\s*/.*\\bphp\\b'), { id: 'php', mode: 'PHP' }],
  [new RegExp('^#!.*\\bperl\\b'), { id: 'perl', mode: 'Perl' }],
  [new RegExp('^#!\\s*/usr/bin/make'), { id: 'makefile', mode: 'Shell' }],
  [new RegExp('^#!\\s*/.*\\bjulia[0-9.-]*\\b'), { id: 'julia', mode: 'Julia' }],
  [new RegExp('^#!.*\\bnode'), { id: 'javascript', mode: 'builtin:js' }],
  [new RegExp('^#!.*\\bgroovy\\b'), { id: 'groovy', mode: 'Groovy' }],
];

/** VSCode 读首行时的长度上限(ModelConstants.FIRST_LINE_DETECTION_LENGTH_LIMIT)。 */
const FIRST_LINE_LIMIT = 1000;

/** 内容的第一行(至多 1000 个字符;只看开头,不扫全文)。 */
export function firstLineOf(text: string): string {
  const head = text.length > FIRST_LINE_LIMIT ? text.slice(0, FIRST_LINE_LIMIT) : text;
  const nl = head.search(/[\r\n]/);
  return nl < 0 ? head : head.slice(0, nl);
}

/** getAssociationByFirstline:去掉 BOM,首行非空才测。 */
export function associationByFirstLine(firstLine: string): LanguageMatch | undefined {
  const line = firstLine.charCodeAt(0) === 0xfeff ? firstLine.slice(1) : firstLine;
  if (line.length === 0) return undefined;
  return FIRST_LINES.find(([re]) => re.test(line))?.[1];
}
