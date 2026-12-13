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

import { EditorSelection, EditorState, Facet, Prec, Transaction, type Extension, type SelectionRange } from '@codemirror/state';
import { EditorView, keymap, ViewPlugin, type Command } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { isolateHistory } from '@codemirror/commands';
import {
  completionStatus,
  pickedCompletion,
  snippet,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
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

/**
 * 补全详情里的展开预览:保留行首 tab / 空格(VSCode suggest.css `.docs { white-space: pre-wrap }`;CodeMirror .cm-completionInfo
 * 自带 pre-line,纯字符串的缩进会被合并),tab 宽度同编辑器 tabSize。
 */
function previewNode(text: string, tabSize: number): HTMLElement {
  const el = document.createElement('div');
  el.textContent = text;
  el.style.whiteSpace = 'pre-wrap';
  el.style.setProperty('tab-size', String(tabSize));
  return el;
}

/**
 * 输入 / 退格时就地同步重算(VSCode 输入时同步更新建议):没有 update / validFor 时 CodeMirror 把本源重置为 pending、等
 * activateOnTypingDelay 后重查,期间整个列表停用、回车换行而不接受(第 210 轮 B 组 1)。这里不再是缩写时也给一个空结果(不是 null,
 * null 同样回到 pending),本源保持「有结果」,下一次输入接着就地重算。
 */
function updateResult(file: EmmetFileSyntax, emmet: EmmetCore): NonNullable<CompletionResult['update']> {
  return (_current, _from, _to, context) =>
    completionResult(context.state, context.pos, file, emmet) ?? {
      from: context.pos,
      options: [],
      filter: false,
      update: updateResult(file, emmet),
    };
}

function completionResult(state: EditorState, pos: number, file: EmmetFileSyntax, emmet: EmmetCore): CompletionResult | null {
  const e = expansionAt(emmet, state, pos, file, 'completion');
  if (!e) return null;
  return {
    from: e.from,
    to: e.to,
    // 每次输入都重新提取 / 展开(缩写随输入整体变化,不按前缀过滤)
    filter: false,
    update: updateResult(file, emmet),
    options: [
      {
        label: e.label,
        detail: translate('editor.emmet.abbreviation'),
        info: () => previewNode(e.preview, state.tabSize),
        type: 'emmet',
        apply: (view, completion, from, to) => applyExpansions(view, sameTextAtCursors(view.state, from, to, e.template), completion),
      },
    ],
  };
}

/**
 * 接受补全项时各光标的替换处(同 CodeMirror insertCompletionText / VSCode 多光标接受补全):主光标替换 from..to;其余光标按同样的
 * 相对位置替换,替换处文字与主光标处不同的光标跳过。
 */
function sameTextAtCursors(state: EditorState, from: number, to: number, template: string): Planned[] {
  const { main } = state.selection;
  const typed = state.sliceDoc(from, to);
  const out: Planned[] = [];
  for (const r of state.selection.ranges) {
    const f = r === main ? from : r.from + (from - main.from);
    const t = r === main ? to : r.from + (to - main.from);
    if (r !== main && (f < 0 || t > state.doc.length || state.sliceDoc(f, t) !== typed)) continue;
    if (!out.some((o) => f < o.to && o.from < t)) out.push({ from: f, to: t, template });
  }
  return out;
}

/** 补全源(经 languageData 并入编辑器的补全列表,与语言自带补全共存)。 */
function emmetCompletionSource(context: CompletionContext): CompletionResult | null | Promise<CompletionResult | null> {
  const file = context.state.facet(emmetFileSyntax);
  if (!file || !completionsAllowed(file)) return null;
  if (core) return completionResult(context.state, context.pos, file, core);
  return loadEmmetCore().then((m) => (context.aborted ? null : completionResult(context.state, context.pos, file, m)));
}

/** 一处要展开的缩写(文档偏移)。 */
type Planned = Pick<EmmetExpansion, 'from' | 'to' | 'template'>;

/**
 * 展开各处缩写(VSCode expandAbbreviationInRange):只有一处 → 片段(跳转位可 Tab 依次跳转);多处且展开结果相同 → 一次编辑插入所有
 * 位置,每处光标落在各自第一个跳转位(VSCode 多光标片段;CodeMirror 的片段会话只能管一处插入,这里不留跳转位会话 —— 刻意差异);
 * 多处结果不同 → VSCode 逐处插入片段、只剩最靠前那处的片段会话与光标:最靠前那处用片段,其余插入展开文本,同一次编辑(一步撤销)。
 * 插入文本与片段同款(各行补上所在行缩进、模板里的 \t 换成缩进单位):借 snippet() 生成各处的事务再合并。
 * 展开前后断开撤销(VSCode 经 insertSnippet 插入,前后 pushUndoStop):补全接受由 basicSetup 按 pickedCompletion 断开,命令 / Tab
 * 展开在这里断开 —— 否则 500ms 内接着输入与展开合成一步。BDD: src/__tests__/editor-completion-undo/
 */
function applyExpansions(view: EditorView, items: readonly Planned[], completion: Completion | null): void {
  const annotations = completion
    ? [pickedCompletion.of(completion), Transaction.userEvent.of('input.complete')]
    : isolateHistory.of('full');
  if (items.length === 1) {
    const e = items[0]!;
    snippet(e.template)(
      {
        state: view.state,
        dispatch: (tr) =>
          view.dispatch({ changes: tr.changes, selection: tr.selection, effects: tr.effects, scrollIntoView: true, annotations }),
      },
      completion,
      e.from,
      e.to,
    );
    return;
  }
  const { state } = view;
  const sorted = [...items].sort((a, b) => a.from - b.from);
  const captured = sorted.map((e) => {
    let tr: Transaction | null = null;
    // snippet() 在 to 等于主选区开头时会把替换延伸到主选区末尾:用光标在 from 处的同文档状态生成,只替换 from..to
    const at = state.update({ selection: EditorSelection.cursor(e.from) }).state;
    snippet(e.template)({ state: at, dispatch: (t) => (tr = t) }, completion, e.from, e.to);
    return tr! as Transaction;
  });
  const insertedLength = (i: number): number => captured[i]!.changes.newLength - state.doc.length + (sorted[i]!.to - sorted[i]!.from);
  if (sorted.some((e) => e.template !== sorted[0]!.template)) {
    const [first, ...rest] = captured;
    // 没有跳转位的片段不设选区:光标放在它的末尾(VSCode 插入片段后光标在末尾)
    const selection = first!.selection ?? EditorSelection.cursor(sorted[0]!.from + insertedLength(0));
    view.dispatch(
      state.update(
        { changes: first!.changes, selection, effects: first!.effects, scrollIntoView: true, annotations },
        { changes: state.changes(rest.map((t) => t.changes)) },
      ),
    );
    return;
  }
  const changes = state.changes(captured.map((t) => t.changes));
  const mainPos = state.selection.main.head;
  let mainIndex = 0;
  let delta = 0;
  const ranges: SelectionRange[] = [];
  sorted.forEach((e, i) => {
    const t = captured[i]!;
    const inserted = insertedLength(i);
    const start = e.from + delta;
    if (e.from <= mainPos && mainPos <= e.to) mainIndex = ranges.length;
    const sel = t.selection?.ranges ?? [EditorSelection.cursor(e.from + inserted)];
    for (const r of sel) ranges.push(EditorSelection.range(start + r.anchor - e.from, start + r.head - e.from));
    delta += inserted - (e.to - e.from);
  });
  view.dispatch({ changes, selection: EditorSelection.create(ranges, mainIndex), scrollIntoView: true, annotations });
}

/**
 * 各选区处的展开(VSCode expandEmmetAbbreviation 逐个选区取缩写):空选区取光标前的缩写,有选区以选中文字作缩写(VSCode 同);
 * 取不到有效缩写的选区跳过、原样不动;和前一处重叠的跳过。
 */
function plannedExpansions(state: EditorState, emmet: EmmetCore, file: EmmetFileSyntax): Planned[] {
  const out: Planned[] = [];
  for (const sel of state.selection.ranges) {
    let e: Planned | null = null;
    if (sel.empty) {
      e = expansionAt(emmet, state, sel.head, file, 'command');
    } else {
      const ctx = contextAt(state, sel.from, file.syntax);
      const text = state.sliceDoc(sel.from, sel.to);
      const x = ctx && !text.includes('\n') ? emmet.expandAt(text, text.length, ctx.syntax, { kind: 'command' }) : null;
      if (x) e = { from: sel.from, to: sel.to, template: x.template };
    }
    if (e && !out.some((o) => e.from < o.to && o.from < e.to)) out.push(e);
  }
  return out;
}

/** 各光标处(或各选区里的文字)能展开的都展开;至少展开一处 → true。 */
function expandInView(view: EditorView, emmet: EmmetCore): boolean {
  const { state } = view;
  const file = state.facet(emmetFileSyntax);
  if (!file || state.readOnly) return false;
  const items = plannedExpansions(state, emmet, file);
  if (!items.length) return false;
  applyExpansions(view, items, null);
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

/** emmet.triggerExpansionOnTab 开 → Tab 先试着展开各光标前的缩写;展开不了(或补全列表开着、有选区、单光标前一个字符是空白)照常缩进。 */
const tabExpansion: Command = (view) => {
  if (getStoredSettingValue(EMMET_TRIGGER_EXPANSION_ON_TAB.id) !== true || !core) return false;
  const { state } = view;
  const sel = state.selection;
  // VSCode:有非空选区 → 照常 Tab;只有一个光标时前一个字符是空白 / 行首也照常 Tab;多光标逐个试展开,一处都展开不了才照常 Tab
  if (sel.ranges.some((r) => !r.empty) || completionStatus(state) === 'active') return false;
  if (sel.ranges.length === 1) {
    const prev = state.sliceDoc(sel.main.head - 1, sel.main.head);
    if (prev === '' || prev === ' ' || prev === '\t') return false;
  }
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
