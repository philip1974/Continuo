// Emmet(对齐 VSCode 内置 emmet 扩展):把展开后的缩写作为补全项(回车接受,展开成带跳转位的片段)、「Emmet: 展开缩写」命令、
// 可选的 Tab 展开(emmet.triggerExpansionOnTab,默认关 —— 默认 Tab 照常缩进)。缩写的提取 / 校验 / 展开在 emmet-abbreviation
//(连同 emmet 核心库按需加载,不进编辑器首屏 chunk)。
// - 语言(VSCode getEmmetMode + MAPPED_MODES):html(php / handlebars 映射到 html)、xml / xsl(含按文本打开的 svg)、
//   jsx(只 .jsx / .tsx —— VSCode 的 .js 是 javascript,不是 javascriptreact)、pug、css / scss / sass / less / stylus;
//   Markdown 默认排除(emmet.excludeLanguages);html 里 <style> 按 css、style="" 按 css,<script> 里不给。
// - 位置(VSCode isValidLocationForEmmetAbbreviation 的意图,按语法树判):注释、字符串、属性值、标签内部(`<div |>`)不给;
//   样式表只在规则体 `{}` 里、且不在属性值位置(`color: re|`)给;行首是 `//` 的行不给。
// - 每键开销:只取光标前至多 1000 / 后至多 200 个字符的同一行文本,语法树按位置查一次。
// BDD: src/__tests__/editor-emmet/

import { EditorState, Facet, Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap, ViewPlugin, type Command } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { completionStatus, snippet, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { getStoredSettingValue } from '@/plugins/settings/values-store';
import { EMMET_SHOW_EXPANDED_ABBREVIATION, EMMET_TRIGGER_EXPANSION_ON_TAB } from '@/plugins/settings/core-setting-specs';
import { translate } from '@/i18n';
import type { EmmetExpansion, EmmetSyntax } from './emmet-abbreviation';

type EmmetCore = typeof import('./emmet-abbreviation');

let core: EmmetCore | null = null;
let loading: Promise<EmmetCore> | null = null;

/** 按需加载缩写引擎(首次打开支持 Emmet 的文件时预取)。 */
export function loadEmmetCore(): Promise<EmmetCore> {
  loading ??= import('./emmet-abbreviation').then((m) => (core = m));
  return loading;
}

/** 文件的 Emmet 语法;mapped = 映射到 html 的语言(php / handlebars;inMarkupAndStylesheetFilesOnly 时不给)。 */
export interface EmmetFileSyntax {
  readonly syntax: EmmetSyntax;
  readonly mapped?: boolean;
}

const BY_EXTENSION: Readonly<Record<string, EmmetFileSyntax>> = {
  jsx: { syntax: 'jsx' },
  tsx: { syntax: 'jsx' },
  xsl: { syntax: 'xsl' },
  xslt: { syntax: 'xsl' },
  sass: { syntax: 'sass' },
  styl: { syntax: 'stylus' },
  hbs: { syntax: 'html', mapped: true },
  handlebars: { syntax: 'html', mapped: true },
};

const BY_LANGUAGE_ID: Readonly<Record<string, EmmetFileSyntax>> = {
  html: { syntax: 'html' },
  php: { syntax: 'html', mapped: true },
  xml: { syntax: 'xml' },
  jade: { syntax: 'pug' },
  css: { syntax: 'css' },
  scss: { syntax: 'scss' },
  less: { syntax: 'less' },
};

/** 文件名(扩展名)+ VSCode 语言 id → Emmet 语法;不支持 → null。 */
export function emmetSyntaxFor(fileName: string, languageId: string | undefined): EmmetFileSyntax | null {
  const sep = Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\'));
  const dot = fileName.lastIndexOf('.');
  const ext = dot > sep + 1 ? fileName.slice(dot + 1).toLowerCase() : '';
  if (Object.hasOwn(BY_EXTENSION, ext)) return BY_EXTENSION[ext]!;
  return languageId !== undefined && Object.hasOwn(BY_LANGUAGE_ID, languageId) ? BY_LANGUAGE_ID[languageId]! : null;
}

/** 本编辑器文件的 Emmet 语法(扩展登记;命令据此判断能不能展开)。 */
const emmetFileSyntax = Facet.define<EmmetFileSyntax, EmmetFileSyntax | null>({ combine: (values) => values[0] ?? null });

const STYLESHEETS: ReadonlySet<EmmetSyntax> = new Set(['css', 'scss', 'sass', 'less', 'stylus']);
/** 规则体必须是 `{}` 的样式表(sass 缩进语法 / stylus 没有花括号)。 */
const BRACED_STYLESHEETS: ReadonlySet<EmmetSyntax> = new Set(['css', 'scss', 'less']);

/** 这些节点里不给 Emmet:注释、字符串、属性值、标签内部(HTML / JSX);小写的是旧式模式语言的 token。 */
const REJECT_NODES: ReadonlySet<string> = new Set([
  'Comment',
  'LineComment',
  'BlockComment',
  'String',
  'StringLiteral',
  'TemplateString',
  'RegExp',
  'AttributeValue',
  'OpenTag',
  'CloseTag',
  'SelfClosingTag',
  'JSXOpenTag',
  'JSXSelfClosingTag',
  'JSXCloseTag',
  'JSXAttributeValue',
  'comment',
  'string',
  'string-2',
  'attribute',
  'tag',
]);

interface EmmetContext {
  readonly syntax: EmmetSyntax;
  /** 光标所在的 CSS 声明(属性值位置判定用)。 */
  readonly declaration?: { readonly colonEnd: number | null };
}

/** 光标处能不能给 Emmet、按哪种语法(html 里的 <style> 按 css)。 */
function contextAt(state: EditorState, pos: number, file: EmmetSyntax): EmmetContext | null {
  let inBlock = false;
  let declaration: EmmetContext['declaration'];
  for (let n: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (REJECT_NODES.has(n.name)) return null;
    if (n.name === 'Block') inBlock = true;
    if (n.name === 'Declaration' && declaration === undefined) {
      let colonEnd: number | null = null;
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.name === ':') {
          colonEnd = c.to;
          break;
        }
      }
      declaration = { colonEnd };
    }
    if (!n.type.isTop) continue;
    if (n.name === 'StyleSheet') {
      const syntax = STYLESHEETS.has(file) ? file : 'css';
      // 顶层(选择器位置)不给
      if (!inBlock && BRACED_STYLESHEETS.has(syntax)) return null;
      return declaration ? { syntax, declaration } : { syntax };
    }
    if (n.name === 'Styles') return declaration ? { syntax: 'css', declaration } : { syntax: 'css' }; // style="" 属性
    if (n.name === 'Script') return file === 'jsx' ? { syntax: 'jsx' } : null; // html 的 <script> 里不给
    return { syntax: file };
  }
  return { syntax: file };
}

const MAX_BEFORE = 1000;
const MAX_AFTER = 200;

/** 光标处的展开(位置已换算成文档偏移);不能给 → null。需要缩写引擎已加载。 */
function expansionAt(
  emmet: EmmetCore,
  state: EditorState,
  pos: number,
  file: EmmetFileSyntax,
  kind: 'completion' | 'command',
): EmmetExpansion | null {
  const line = state.doc.lineAt(pos);
  const start = Math.max(line.from, pos - MAX_BEFORE);
  const text = state.sliceDoc(start, Math.min(line.to, pos + MAX_AFTER));
  const before = text.slice(0, pos - start);
  if (before.trimStart().startsWith('//')) return null;
  // 命令在 html 的 `<div|` 上展开 div:按 `<` 之前的位置判定(光标处还在未闭合的开始标签里)
  const openTag = kind === 'command' && file.syntax === 'html' ? /<\w+$/.exec(before) : null;
  const ctx = contextAt(state, openTag ? pos - openTag[0].length : pos, file.syntax);
  if (!ctx) return null;
  const e = emmet.expandAt(text, pos - start, ctx.syntax, { kind, script: file.syntax === 'jsx' });
  if (!e) return null;
  const from = start + e.from;
  // 样式表属性值位置(`color: re|`)不给
  if (ctx.declaration?.colonEnd != null && ctx.declaration.colonEnd <= from) return null;
  // 标记语言:缩写前同一行最后一个 `<` 在最后一个 `>` 之后 = 还在标签里(旧式模式语言没有标签节点时兜底)
  if (!STYLESHEETS.has(ctx.syntax) && ctx.syntax !== 'pug' && ctx.syntax !== 'jsx') {
    const head = text.slice(0, e.from);
    if (head.lastIndexOf('<') > head.lastIndexOf('>')) return null;
  }
  return { ...e, from, to: start + e.to };
}

type ShowExpanded = 'never' | 'always' | 'inMarkupAndStylesheetFilesOnly';

function completionsAllowed(file: EmmetFileSyntax): boolean {
  const mode = (getStoredSettingValue(EMMET_SHOW_EXPANDED_ABBREVIATION.id) as ShowExpanded | undefined) ?? 'always';
  if (mode === 'never') return false;
  return mode === 'always' || (file.syntax !== 'jsx' && !file.mapped);
}

function completionResult(state: EditorState, pos: number, file: EmmetFileSyntax, emmet: EmmetCore): CompletionResult | null {
  const e = expansionAt(emmet, state, pos, file, 'completion');
  if (!e) return null;
  return {
    from: e.from,
    to: e.to,
    // 每次输入都重新提取 / 展开(缩写随输入整体变化,不按前缀过滤)
    filter: false,
    options: [
      {
        label: e.label,
        detail: translate('editor.emmet.abbreviation'),
        info: e.preview,
        type: 'emmet',
        apply: snippet(e.template),
      },
    ],
  };
}

/** 补全源(经 languageData 并入编辑器的补全列表,与语言自带补全共存)。 */
function emmetCompletionSource(context: CompletionContext): CompletionResult | null | Promise<CompletionResult | null> {
  const file = context.state.facet(emmetFileSyntax);
  if (!file || !completionsAllowed(file)) return null;
  if (core) return completionResult(context.state, context.pos, file, core);
  return loadEmmetCore().then((m) => (context.aborted ? null : completionResult(context.state, context.pos, file, m)));
}

/** 用片段替换 from..to(跳转位可 Tab 依次跳转)。 */
function applyExpansion(view: EditorView, e: Pick<EmmetExpansion, 'from' | 'to' | 'template'>): void {
  snippet(e.template)(view, null, e.from, e.to);
}

/** 主光标处(或主选区里的文字)能展开 → 展开并返回 true。 */
function expandInView(view: EditorView, emmet: EmmetCore): boolean {
  const { state } = view;
  const file = state.facet(emmetFileSyntax);
  if (!file || state.readOnly) return false;
  const sel = state.selection.main;
  if (sel.empty) {
    const e = expansionAt(emmet, state, sel.head, file, 'command');
    if (!e) return false;
    applyExpansion(view, e);
    return true;
  }
  // 选中文字作缩写(VSCode 同),替换整个选区
  const ctx = contextAt(state, sel.from, file.syntax);
  const text = state.sliceDoc(sel.from, sel.to);
  if (!ctx || text.includes('\n')) return false;
  const e = emmet.expandAt(text, text.length, ctx.syntax, { kind: 'command' });
  if (!e) return false;
  applyExpansion(view, { from: sel.from, to: sel.to, template: e.template });
  return true;
}

/** 「Emmet: 展开缩写」(editor.emmet.action.expandAbbreviation):缩写引擎未加载时加载完再展开。 */
export const expandEmmetAbbreviation: Command = (view) => {
  if (!view.state.facet(emmetFileSyntax)) return false;
  if (core) return expandInView(view, core);
  void loadEmmetCore().then((m) => {
    if (view.dom.isConnected) expandInView(view, m);
  });
  return true;
};

/** emmet.triggerExpansionOnTab 开 → Tab 先试着展开光标前的缩写;展开不了(或补全列表开着、有选区、前一个字符是空白)照常缩进。 */
const tabExpansion: Command = (view) => {
  if (getStoredSettingValue(EMMET_TRIGGER_EXPANSION_ON_TAB.id) !== true || !core) return false;
  const { state } = view;
  const sel = state.selection;
  if (sel.ranges.length > 1 || !sel.main.empty || completionStatus(state) === 'active') return false;
  const prev = state.sliceDoc(sel.main.head - 1, sel.main.head);
  if (prev === '' || prev === ' ' || prev === '\t') return false;
  return expandInView(view, core);
};

/** 打开支持 Emmet 的文件时预取缩写引擎(Tab 展开要同步判断)。 */
const preload = ViewPlugin.define(() => {
  void loadEmmetCore();
  return {};
});

/** 支持 Emmet 的文件的扩展(随语言一起换;不支持 → 空)。 */
export function emmetExtension(fileName: string, languageId: string | undefined): Extension {
  const file = emmetSyntaxFor(fileName, languageId);
  if (!file) return [];
  return [
    emmetFileSyntax.of(file),
    EditorState.languageData.of(() => [{ autocomplete: emmetCompletionSource }]),
    Prec.high(keymap.of([{ key: 'Tab', run: tabExpansion }])),
    preload,
  ];
}
