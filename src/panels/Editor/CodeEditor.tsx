// M-Editor Step E3:CodeMirror 6 包装。
// 从维护者早期原型的 CodeEditor 移植。语言:js/ts/json/css/html/md 同步给出,其余按 @codemirror/language-data
// 懒加载(对齐 VSCode 内置常见语言高亮;BDD: src/__tests__/code-editor-language/)。
//
// 用途:
//   1. 非 markdown 文件(.js/.json/...)的代码编辑
//   2. markdown 的 Source mode(决策 #4:用 CodeMirror markdown 模式,
//      比 Mind 原版 textarea 强,有语法高亮 + 折叠)
//
// 主题:外观走设计 token(亮 / 暗共用),语法高亮走 --md-syntax-* token(见 code-editor-theme.ts)。
// 通过 Compartment.reconfigure 热切,无需重建 EditorView。

import { useEffect, useLayoutEffect, useRef } from 'react';
import { EditorView } from 'codemirror';
import { booleanSetting, codeEditorBasicSetup } from './codemirror-basic-setup';
import { reconfigureKeepingViewport, restoreTrackedViewport, stableViewport } from './codemirror-stable-viewport';
import { clearIfReloadTouched, clearUndoHistory, markReloadInUndoHistory, withoutUndoHistory } from './codemirror-undo-history';
import { mergeConflicts } from './codemirror-merge-conflict';
import {
  hasLongLine,
  languageWithoutParser,
  longLineStarts,
  onLongLineChange,
  markdownTooHeavyToParse,
  textHasLongLine,
} from './codemirror-long-line';
import { emmetExtension } from './codemirror-emmet';
import {
  documentLineBreak,
  lineEndingChangedTo,
  lineEndingUndo,
  mixedLineEndingSource,
  setMixedLineEndingSource,
  type MixedLineEndingSource,
} from './codemirror-line-ending';
import { codeEditorTextCommands } from './codemirror-text-commands';
import { documentChanges, selectionGrowingAtEdges } from './minimal-change';
import {
  Compartment,
  EditorState,
  StateEffect,
  Transaction,
  type ChangeSet,
  type Extension,
  type TransactionSpec,
} from '@codemirror/state';
import { keymap, type ViewUpdate } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';
import { closeCompletion } from '@codemirror/autocomplete';
import { indentLines, outdentLines } from './codemirror-shift-command';
import { javascript } from '@codemirror/lang-javascript';
import { json, jsonLanguage } from '@codemirror/lang-json';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { markdown } from '@codemirror/lang-markdown';
import { yamlFrontmatter } from '@codemirror/lang-yaml';
import { indentNodeProp, indentUnit, LanguageDescription, LanguageSupport, type LRLanguage } from '@codemirror/language';
import { parseMixed } from '@lezer/common';
import { languages } from '@codemirror/language-data';
import {
  associationByFirstLine,
  associationMatch,
  firstLineOf,
  LANGUAGE_DATA_IDS,
  type LanguageMatch,
} from './vscode-language-config';
import { languageConfigExtension, withIndentOnlyFolding } from './codemirror-language-config';
import { withConflictMarkerMask } from './codemirror-conflict-mask';
import { proseDocument } from './codemirror-unicode-highlight';
import { jsxAutoCloseTags } from './codemirror-jsx-auto-close';
import { useSettingValue } from '@/plugins/settings/values-store';
import {
  EDITOR_FONT_FAMILY,
  EDITOR_LINE_HEIGHT,
  EDITOR_DETECT_INDENTATION,
  EDITOR_GUIDES_INDENTATION,
  EDITOR_INSERT_SPACES,
  EDITOR_OCCURRENCES_HIGHLIGHT,
  EDITOR_LINE_NUMBERS,
  EDITOR_SCROLL_BEYOND_LAST_LINE,
  EDITOR_TAB_SIZE,
  EDITOR_WORD_WRAP,
  MERGE_CONFLICT_CODELENS_ENABLED,
  MERGE_CONFLICT_DECORATORS_ENABLED,
} from '@/plugins/settings/core-setting-specs';
import { groupTabsOf, reloadUndoGroupOf, useEditorStore } from '@/stores/editor.store';
import { useTheme } from '@/theme';
import { useLocale } from '@/i18n';
import { codeMirrorContentLabel, codeMirrorPhrases, editorContentLabel } from './codemirror-phrases';
import { useEditorGroupNumber } from './editor-group-number';
import { debugDecorationsExtension } from './decorations/debug-decorations';
import { breakpointGutterToggle } from './decorations/breakpoint-gutter-toggle';
import { moveBreakpointsWithEdit } from './decorations/debug-decoration-sync';
import { lowerIfNeeded } from '../../../electron/shared/lower-if-needed';
import { registerEditorRootRebind } from './editor-root-registry';
import { rebindCodeMirrorRoots } from './codemirror-root';
import { codeEditorTheme } from './code-editor-theme';
import { codeEditorFind, groupFindSync, restoreGroupFind } from './codemirror-find';
import {
  applyChangesToCachedCodeEditorStates,
  fallbackCodeEditorSeed,
  languageFirstLineOf,
  type LanguageSource,
  markEditorViewStateChanged,
  noteCodeEditorLayout,
  noteCodeEditorScroll,
  otherGroupCodeEditorViewState,
  rememberInitialCodeEditorScroll,
  renamedLanguageSourceOf,
  setLanguageSource,
  restoredCodeEditorScroll,
  restorableFoldEffects,
  saveCodeEditorViewState,
  saveMarkdownModeAnchor,
  snapshotCodeEditorView,
  setLanguageFirstLine,
  stateDocIs,
  takeClosedCodeEditorState,
  takeCodeEditorSeed,
  takeCodeEditorViewState,
  takeMarkdownModeAnchor,
  type CodeEditorViewState,
  type FoldRange,
  type PersistedCodeViewState,
} from './editor-view-state-cache';
import { registerEditorFocus } from './editor-focus-registry';
import { useEditorGroupId } from './editor-group-context';
import {
  applySourceModeAnchor,
  restoredTopLineScroll,
  restoredTopLineScrollHandler,
  sourceModeAnchor,
} from './codemirror-mode-anchor';
import { revealRecheck } from './codemirror-reveal-recheck';
import { navigationHistoryExtension } from './codemirror-navigation-history';
import { markdownLinkClickExtension } from './codemirror-markdown-links';
import { lastSeparatorIndex } from '@/lib/path-cross';
import { hasLineBreak, lineEndingStyle } from './editor-encoding';
import { codeMirrorMediaDrop } from './codemirror-media-drop';
import { ensureTabIndentation, indentUnitText, useTabIndentation, type IndentOptions } from './editor-indentation';
import { clearEditorSelectionStatus, selectionStatusOf, setEditorSelectionStatus } from './editor-selection-status';
import { codeEditorContextMenuMarker } from './codemirror-context-menu';
import { editorGuides, type EditorGuidesOptions } from './codemirror-editor-guides';
import { editorWordWrap } from './codemirror-wrapping-indent';
import { editorScrollPastEnd, LINE_NUMBERS_MIN_WIDTH } from './editor-line-layout';
import { goToDefinitionExtension } from './codemirror-go-to-definition';
import { markdownPathCompletion } from './codemirror-markdown-path-completion';
import { SOURCE_MODE_MARKDOWN_EXTENSIONS } from './markdown-fragment';
import { markdownContinueMarkupKeymap } from './codemirror-markdown-continue-markup';
import { editorCursor, useEditorCursorOptions } from './codemirror-cursor';
import { useEditorFontSize, useEditorFontStyle, useEditorMouseWheelZoom } from './editor-font-zoom';
import { snapOutOfSurrogate } from './snap-out-of-surrogate';

interface CodeEditorProps {
  tabId: string;
  value: string;
  /**
   * 磁盘重载代际(tab.reloadEpoch:还原文件 / 外部修改自动重载递增)。变化时随之到来的 value 进撤销栈(⌘Z 找回重载前的内容)——
   * 只进一个组的(reloadUndoGroupOf;同一文件拆在多组时其余组不记且清空撤销历史);其余 value 变化(另一编辑器组的输入等)不进本视图撤销栈,本组撤销只撤本组的输入。与 MilkdownEditor 同口径。
   */
  reloadEpoch?: number;
  onChange?: (value: string) => void;
  fileName?: string;
  /** 强制按 markdown 高亮(高于 fileName 推断;Markdown 的 Source mode 用). */
  forceLanguage?: 'markdown';
  /** Markdown 源码模式 Cmd/Ctrl+click 链接 → 地址(见 codemirror-markdown-links;未给 → 不处理)。 */
  onLinkClick?: (href: string) => void;
}

const mergeCodeLens = booleanSetting(MERGE_CONFLICT_CODELENS_ENABLED.id);
const mergeDecorators = booleanSetting(MERGE_CONFLICT_DECORATORS_ENABLED.id);
/** 合并冲突扩展(模块级:两项设置的读取 / 订阅,任一变化即重算)。 */
const mergeConflictsExtension = mergeConflicts({
  decorators: mergeDecorators.enabled,
  codeLens: mergeCodeLens.enabled,
  subscribe: (onChange) => {
    const a = mergeCodeLens.subscribe(onChange);
    const b = mergeDecorators.subscribe(onChange);
    return () => {
      a();
      b();
    };
  },
});

export function fileExtensionLower(fileName: string): string | undefined {
  const idx = fileName.lastIndexOf('.');
  if (idx < 0 || idx === fileName.length - 1) return undefined;
  return lowerIfNeeded(fileName.slice(idx + 1));
}

/**
 * 文件换行风格:所有换行都是 CRLF 才返回 '\r\n',否则 '\n'(LF / 混合 / 无换行)。
 *
 * CodeMirror 默认按 /\r\n?|\n/ 切行、doc.toString() 固定用 \n 拼接 → CRLF 文件一次按键后
 * 回传全文全变 LF,与读盘原文永不相等(撤销仍 dirty、保存改成 LF)。纯 CRLF 文件改为在
 * 出口用 '\r\n' 拼接(doc.sliceString(0, len, eol)),逐字节还原原文。
 *
 * 不用 EditorState.lineSeparator facet:它不影响 doc.toString(),且会让粘贴 / 拖放的 LF
 * 文本(state.toText 只按配置分隔符切)整段塞进一行。混合换行文件维持既有行为(统一为 LF)——
 * 任何单一风格拼接都改不回原文,而按 /\r\n?|\n/ 切行显示最稳。
 */
export { detectLineEnding } from './editor-encoding';

const EMPTY_LANGUAGE_EXTENSIONS: Extension[] = [];

/** 文档缩进 → CodeMirror 配置:一级缩进单位与 tab 宽度(BDD: src/__tests__/editor-indentation/)。 */
export function indentationExtension(opts: IndentOptions): Extension {
  return [indentUnit.of(indentUnitText(opts)), EditorState.tabSize.of(opts.tabSize)];
}

/**
 * Markdown:文首 `---` 包起来的 YAML frontmatter 按 YAML 解析(否则 `key: v\n---` 会被当成 Setext 标题)。不装 HTML 标签补全:
 * VSCode 的 Markdown 只有链接路径 / 标题补全(emmet.excludeLanguages 默认含 markdown),`[x](<` ⌃Space 不被标签名占满。
 * 块结构与大纲同一套补丁(GFM 表格、`$$` 公式块;高亮 / 标题折叠与大纲一致,见 markdown-fragment)。
 */
function markdownWithFrontmatter(): Extension {
  // 自带的 markdownKeymap 换成 markdownContinueMarkupKeymap(脚注定义里的列表 / 引用不续写标记)
  const content = markdown({ completeHTMLTags: false, addKeymap: false, extensions: SOURCE_MODE_MARKDOWN_EXTENSIONS });
  const support = yamlFrontmatter({ content });
  // 外层 Document 同 Markdown 的 Document 不给缩进(null):否则文档末尾(正文之外)落到外层顶层缩进 0,与文档中间不一致。
  // 文首 `---` 后面没有闭栏:@codemirror/lang-yaml 的 frontmatter 文法把其后整篇当 YAML(标题不能折叠、⌘/ 插入 YAML 注释)。
  // CommonMark 里它是分隔线(VSCode markdown-it-front-matter 同要求闭栏;大纲 findYamlFrontmatter 同口径)→ 整段改按 Markdown 解析
  const lang = (support.language as LRLanguage).configure({
    props: [indentNodeProp.add({ Document: () => null })],
    wrap: parseMixed((node) =>
      node.name === 'Frontmatter' && node.node.getChildren('DashLine').length < 2 ? { parser: content.language.parser } : null,
    ),
  });
  return new LanguageSupport(lang, [support.support, markdownContinueMarkupKeymap]);
}

// 代码语言(Lezer LR 语法)一律经 withConflictMarkerMask:合并冲突标记行解析前遮成空白,`>>>>>>>` 不再让 JS / TS / YAML / Rust
// 等之后全文失去高亮(codemirror-conflict-mask)。Markdown 源码模式(frontmatter + markdown)不包:`=======` 是 Setext 下划线。
// JSX:输入 `>` 补结束标签按 VSCode / TypeScript 的配对规则(codemirror-jsx-auto-close,先于上游 autoCloseTags)
const jsx = () => [withConflictMarkerMask(javascript({ jsx: true })), jsxAutoCloseTags];
const plainJs = () => withConflictMarkerMask(javascript());
const ts = () => withConflictMarkerMask(javascript({ typescript: true }));
const jsonLang = () => withConflictMarkerMask(json());
// JSON Lines(VSCode jsonl 语言:.jsonl / .ndjson,每行一个 JSON 值):用 JSON 语法着色(多个顶层值经错误恢复逐个解析,折叠按每个
// 对象),但语言名是 jsonl —— 不提供 JSON 格式化(整篇不是一个 JSON 值,格式化必报语法错误;VSCode 的 JSON 语言功能也不含 jsonl)。
// 编辑器本身没有 JSON 校验,不会整篇报错。
const jsonLinesLanguage = jsonLanguage.configure({}, 'jsonl');
const jsonLinesLang = () => withConflictMarkerMask(new LanguageSupport(jsonLinesLanguage));
const htmlLang = () => withConflictMarkerMask(html());

/** 同步给出的内置语言(扩展名 → 工厂;markdown 源码模式的 frontmatter 配置在此)。不在表内的交给语言表。 */
const BUILTIN_LANGUAGES = new Map<string, () => Extension>([
  // VSCode 的 JavaScript 语法在 .js 里也认 JSX(React 项目常见),.mjs / .cjs 按纯 JS。
  ['js', jsx],
  ['jsx', jsx],
  ['mjs', plainJs],
  ['cjs', plainJs],
  // .ts 不开 JSX:否则 `<T>(x: T) => x` 被当成 JSX 标签,后面整段失去高亮。
  ['ts', ts],
  ['mts', ts],
  ['cts', ts],
  ['tsx', () => [withConflictMarkerMask(javascript({ jsx: true, typescript: true })), jsxAutoCloseTags]],
  // lang-json 语法不含注释:jsonc 的注释不着色,其余照常高亮(比整篇纯文本好)。
  ['json', jsonLang],
  ['jsonc', jsonLang],
  ['json5', jsonLang],
  // VSCode extensions/json 归到 JSON / JSON with Comments 的其它扩展名
  ['webmanifest', jsonLang],
  ['har', jsonLang],
  ['geojson', jsonLang],
  ['ipynb', jsonLang],
  ['bowerrc', jsonLang],
  ['jscsrc', jsonLang],
  ['jslintrc', jsonLang],
  ['vuerc', jsonLang],
  ['eslintrc', jsonLang],
  ['babelrc', jsonLang],
  ['jshintrc', jsonLang],
  ['jsfmtrc', jsonLang],
  ['swcrc', jsonLang],
  ['hintrc', jsonLang],
  ['jsonl', jsonLinesLang],
  ['ndjson', jsonLinesLang],
  ['css', () => withConflictMarkerMask(css())],
  ['html', htmlLang],
  ['htm', htmlLang],
  ['md', markdownWithFrontmatter],
  ['markdown', markdownWithFrontmatter],
  ['mdx', markdownWithFrontmatter],
]);

/** 同步内置语言(扩展名)→ VSCode 语言 id(取其语言配置:#region 折叠标记、JSON 注释符)。 */
function builtinLanguageId(ext: string): string {
  const factory = BUILTIN_LANGUAGES.get(ext);
  if (factory === jsonLang || factory === jsonLinesLang) return 'json';
  if (factory === markdownWithFrontmatter) return 'markdown';
  if (factory === htmlLang) return 'html';
  if (ext === 'css') return 'css';
  return /^[mc]?tsx?$/.test(ext) ? 'typescript' : 'javascript';
}

/**
 * 日志(VSCode 内置 Log 语言,extensions/log/package.json:`.log` 与 `*.log.?`,如轮转出的 app.log.1)。语法见
 * codemirror-log-language(按需加载)。语言表里没有日志语言。
 */
const LOG_LANGUAGE = LanguageDescription.of({
  name: 'Log',
  alias: ['log'],
  extensions: ['log'],
  filename: /\.log\..$/i,
  load: () => import('./codemirror-log-language').then((m) => m.logLanguageSupport()),
});

/**
 * Diff / Patch(VSCode 内置 diff 语言,extensions/diff/package.json:.diff / .patch / .rej)。语法见 codemirror-diff-language
 *(按需加载;移植 diff.tmLanguage.json)。语言表里的旧式 diff 模式只看行首字符,`--- a/x` / `+++ b/x` 文件头着成删除 / 新增色。
 */
const DIFF_LANGUAGE = LanguageDescription.of({
  name: 'diff',
  extensions: ['diff', 'patch', 'rej'],
  load: () => import('./codemirror-diff-language').then((m) => m.diffLanguageSupport()),
});

interface ResolvedLanguage {
  /** VSCode 语言 id(取语言配置用;无 → 不补)。 */
  readonly id?: string;
  readonly builtin?: () => Extension;
  readonly desc: LanguageDescription | null;
}

function fromMatch(m: LanguageMatch): ResolvedLanguage {
  if (m.mode?.startsWith('builtin:')) return { id: m.id, builtin: BUILTIN_LANGUAGES.get(m.mode.slice('builtin:'.length)), desc: null };
  return { id: m.id, desc: m.mode === null ? null : LanguageDescription.matchLanguageName(languages, m.mode, false) };
}

/**
 * 按文件名选语言,对齐 VSCode 的优先级:同步内置语言(扩展名)→ VSCode 的文件名 / 文件名模式 / 扩展名表(语言表认不出或认错的几族,
 * 见 vscode-language-config)→ 日志 → 语言表(先按原文件名匹配 R 的 .r / .R 等大小写敏感项,再按小写重试)→ 都认不出才看首行
 * (`#!/usr/bin/env python3` 一类;firstLine = 打开时内容的第一行)。
 */
function resolveLanguage(fileName: string, firstLine = ''): ResolvedLanguage {
  const base = fileName.slice(lastSeparatorIndex(fileName) + 1);
  const lowerBase = lowerIfNeeded(base);
  // VSCode getAssociationByPath:完整文件名 > 文件名模式 > 扩展名 —— `Dockerfile.json` / `.env.json` 先按模式认
  const association = associationMatch(lowerIfNeeded(fileName), lowerBase);
  if (association && association.by !== 'extension') return fromMatch(association.match);
  const ext = fileExtensionLower(fileName);
  const builtin = ext === undefined ? undefined : BUILTIN_LANGUAGES.get(ext);
  if (ext !== undefined && builtin) return { id: builtinLanguageId(ext), builtin, desc: null };
  if (association) return fromMatch(association.match);
  if (LanguageDescription.matchFilename([LOG_LANGUAGE], lowerBase)) return { desc: LOG_LANGUAGE };
  if (LanguageDescription.matchFilename([DIFF_LANGUAGE], lowerBase)) return { desc: DIFF_LANGUAGE };
  const desc = LanguageDescription.matchFilename(languages, base) ?? LanguageDescription.matchFilename(languages, lowerBase);
  if (desc) return { id: LANGUAGE_DATA_IDS.get(desc.name), desc };
  const first = associationByFirstLine(firstLine);
  return first ? fromMatch(first) : { desc: null };
}

/** 认成纯文本(无内置语言、无语言表条目)。 */
function resolvesToPlainText(fileName: string, firstLine: string): boolean {
  const r = resolveLanguage(fileName, firstLine);
  return !r.builtin && !r.desc;
}

/**
 * tab 认语言所用的来源:改名后新名字(非 .txt)认成纯文本、改名前不是 → 沿用改名前的(VSCode textFileEditorModelManager 的 move 同:
 * `/p/run` 删掉 shebang 后改名为 `run2` 仍是 Shell)。记下实际所用的,供下次改名。
 */
function languageSourceFor(tabId: string, fileName: string, firstLine: string): LanguageSource {
  const latest = renamedLanguageSourceOf(tabId);
  let before = latest;
  // 改名时没挂载过的中间名字:逐个往前试,取第一个认得出语言的(`run` → `run.py` → `run2` 是 Python)
  while (before !== undefined && resolvesToPlainText(before.fileName, before.firstLine)) before = before.before;
  // `.txt` 例外只属于改名(VSCode #125795);另存为不看扩展名(doSaveAsTextFile)
  const keep =
    before !== undefined &&
    (latest?.saveAs === true || fileExtensionLower(fileName) !== 'txt') &&
    resolvesToPlainText(fileName, firstLine);
  const source = keep ? { fileName: before!.fileName, firstLine: before!.firstLine } : { fileName, firstLine };
  setLanguageSource(tabId, source);
  return source;
}

/** 需按语言表(@codemirror/language-data,与 Markdown 代码块同源)懒加载的语言;同步内置语言 / 纯文本 → null。 */
export function languageDescriptionFor(fileName: string, firstLine?: string): LanguageDescription | null {
  return resolveLanguage(fileName, firstLine).desc;
}

/**
 * Markdown 是正文类文件(同形字不加框、LRM / RLM 保留;VSCode [markdown] 默认关 editor.unicodeHighlight.ambiguousCharacters,
 * markdown-basics/package.json)。源码模式的顶层语言是 yaml-frontmatter,故随语言显式声明;没有语言的纯文本由
 * codemirror-unicode-highlight 自己认(保持稳定的空语言扩展)。
 */
const PROSE_DOCUMENT = proseDocument.of(true);

function withLanguageConfig(base: Extension, id: string | undefined, fileName?: string): Extension {
  const config = languageConfigExtension(id);
  // Emmet(html / css / jsx / tsx 等;随语言一起换。BDD: src/__tests__/editor-emmet/)
  const emmet = fileName === undefined ? [] : emmetExtension(fileName, id);
  const prose = id === 'markdown' ? PROSE_DOCUMENT : [];
  const extras = [config, emmet, prose].filter((ext) => !(Array.isArray(ext) && ext.length === 0));
  return extras.length === 0 ? base : [base, ...extras];
}

/** 懒加载完成的语言包 + 该文件的 VSCode 语言配置(注释符 / 闭合括号 / 折叠标记 …)。 */
export function loadedLanguage(fileName: string, support: LanguageSupport, firstLine?: string): Extension {
  return withLanguageConfig(withConflictMarkerMask(withIndentOnlyFolding(support)), resolveLanguage(fileName, firstLine).id, fileName);
}

/** 文档第一行(至多 1000 个字符,不取整篇)。 */
export function docFirstLine(state: EditorState): string {
  return firstLineOf(state.doc.sliceString(0, Math.min(state.doc.length, 1000)));
}

/**
 * 同步可得的语言(内置语言,或语言表里已加载过的;否则含待懒加载的 → 纯文本)+ 该文件的 VSCode 语言配置。
 * longLine:文档含超长行 → 不挂语法解析(只留语言身份与语言数据 + 语言配置)。Markdown 源码模式不看超长行,只在有超大叶子块时
 * 不挂解析(由调用方用 markdownTooHeavyToParse 判,见 codemirror-long-line)。
 */
export function pickLanguage(
  fileName: string,
  forceLanguage?: CodeEditorProps['forceLanguage'],
  firstLine?: string,
  longLine = false,
): Extension {
  if (forceLanguage === 'markdown') {
    // Markdown 源码模式:longLine = 有超大的叶子块(markdownTooHeavyToParse)→ 同样不挂解析
    const md = markdownWithFrontmatter();
    const support = longLine ? languageSupportIn(md) : undefined;
    return withLanguageConfig(support ? languageWithoutParser(support.language) : md, 'markdown');
  }
  const r = resolveLanguage(fileName, firstLine);
  // 认不出语言的文件(未知扩展名 / 无扩展名)在 VSCode 是 plaintext:同 .txt 用它的语言配置(引号不自动闭合;含超长行时也一样)
  const id = r.id ?? (r.builtin || r.desc ? undefined : 'plaintext');
  if (longLine) {
    const support = r.builtin ? languageSupportIn(r.builtin()) : r.desc?.support;
    return withLanguageConfig(support ? languageWithoutParser(support.language) : EMPTY_LANGUAGE_EXTENSIONS, id, fileName);
  }
  const loaded = r.desc?.support;
  const base = r.builtin ? r.builtin() : loaded ? withConflictMarkerMask(withIndentOnlyFolding(loaded)) : EMPTY_LANGUAGE_EXTENSIONS;
  return withLanguageConfig(base, id, fileName);
}

/** 内置语言工厂给出的扩展里的语言包(工厂返回语言包本身,或语言包 + 附加扩展的数组)。 */
function languageSupportIn(ext: Extension): LanguageSupport | undefined {
  if (ext instanceof LanguageSupport) return ext;
  if (!Array.isArray(ext)) return undefined;
  for (const e of ext) {
    const found = languageSupportIn(e);
    if (found) return found;
  }
  return undefined;
}

/** editor.lineNumbers=false → .cm-editor 带 cm-no-gutters(主题据此隐藏行号 gutter)。 */
const lineNumbersAttrs = (show: boolean): Extension => (show ? [] : EditorView.editorAttributes.of({ class: 'cm-no-gutters' }));

// 布局主题(静态):模块级常量。EditorView.theme 每次调用都生成新主题类名 + 新 StyleModule,style-mod 只挂不卸,
// 放在挂载路径里会让每次挂载(每切一次 tab)永久多 5 条规则(BDD: src/__tests__/long-session-accumulation/)。
const CODE_EDITOR_LAYOUT_THEME: Extension = EditorView.theme({
  // fontSize 走 inherit 从外层 div 继承,改 settings 字号无需重建 EditorView。
  // CodeMirror theme 注入的 stylesheet 中 var() 不会响应外部容器 inline
  // style 变化,所以这里用 inherit 而非 var()。
  '&': { height: '100%', fontSize: 'inherit' },
  // 字体族由 code-editor-theme 取 --wm-editor-font-family;行高取 editor.lineHeight 换算的 --wm-editor-line-height
  //(EditorFontFromSettings 写到 <html>),自动 → CodeMirror 默认 1.4
  '.cm-scroller': {
    overflow: 'auto',
    fontSize: 'inherit',
    lineHeight: 'var(--wm-editor-line-height, 1.4)',
  },
  // 横向 padding 16px:不让 markdown / 代码内容贴 editor 容器右边
  // (尤其中文长段无空格 wrap 时贴边格外难读);左侧 gutter 之后加
  // 16px 给视觉呼吸,无行号时(lineNumbers=false)整体往内缩。
  '.cm-content': { padding: '12px 16px', fontSize: 'inherit' },
  '.cm-gutters': { border: 'none', fontSize: 'inherit' },
  // editor.lineNumbers=false 时(.cm-editor 带 .cm-no-gutters)只隐藏行号:VSCode lineNumbers: off 同样只去掉行号,
  // 折叠控件(editor.folding)与断点所在的 glyph margin 是独立选项,照常显示。
  '&.cm-no-gutters .cm-lineNumbers': { display: 'none !important' },
  // 行号栏至少 5 位数字宽(VSCode lineNumbersMinChars 5;行数跨 9 → 10、99 → 100 时正文不横移)
  ...LINE_NUMBERS_MIN_WIDTH,
});

// ── 同一文档的多个视图(拆在多个编辑器组)────────────────────────
// VSCode 各编辑器共享一个 text model,一处编辑就是对 model 的那次编辑本身。这里每组一个 EditorView、各自一个撤销栈:一个视图的
// 修改以**原始 ChangeSet** 套进同一文档的其它视图(及别组缓存着的状态),不在接收端按文本重新求差异 —— 差异算法分不清「别组插在
// 这里的新行」和「本组刚插的那行」,本组撤销历史随之映射错位(第 91 轮审计:两组在同一处各加一行,⌘Z 把行拼坏)。
// 按内容版本对齐:接收方的文档就是发起方修改前的内容(prev)才套;对不上的留给 value 同步按内容差异处理。BDD: src/__tests__/editor-groups/
// 冲突比较的「你的版本」一侧(ConflictDiffPanel)同样登记为接收方、经 shareDocChange 发出(不属于任何组)。
// BDD: src/__tests__/editor-save-conflict-compare/conflict-diff-group-sync.spec.tsx

/** 同一文档的另一个视图把内容 prev 改成 next(changes 是它的原始修改)→ 本视图套用。 */
export type DocChangeReceiver = (prev: string, next: string, changes: ChangeSet) => void;
/** 每个文档(tab id)挂着的视图及其接收函数。 */
const docChangeReceivers = new Map<string, Map<EditorView, DocChangeReceiver>>();

/** 登记 view 接收同一文档(tabId)别的视图的原始修改;返回注销函数。 */
export function registerDocChangeReceiver(tabId: string, view: EditorView, receive: DocChangeReceiver): () => void {
  const receivers = docChangeReceivers.get(tabId) ?? new Map<EditorView, DocChangeReceiver>();
  docChangeReceivers.set(tabId, receivers);
  receivers.set(view, receive);
  return () => {
    receivers.delete(view);
    if (receivers.size === 0 && docChangeReceivers.get(tabId) === receivers) docChangeReceivers.delete(tabId);
  };
}

/**
 * view(在 groupId 组;冲突比较不属于任何组,传不匹配任何组的 id)把文档 prev 改成 next:原始修改套进同一文档的其它视图
 * 与各组缓存着的状态(不进它们的撤销栈)。
 */
export function shareDocChange(tabId: string, groupId: string, from: EditorView, prev: string, next: string, changes: ChangeSet): void {
  const receivers = docChangeReceivers.get(tabId);
  if (receivers) {
    for (const [view, receive] of [...receivers]) if (view !== from) receive(prev, next, changes);
  }
  applyChangesToCachedCodeEditorStates(tabId, groupId, prev, next, changes);
}

/**
 * 重挂时的初始状态。缓存的文档与当前内容一致 → 整份 state 复用(撤销历史在 state field 里),配置整体换成本实例的扩展
 *(compartment / 更新监听闭包都属于新实例);两份配置共有的 state field(history、debug 装饰)保值。缓存着的状态平时就随同一文档
 * 别的视图的原始修改、磁盘重载就地更新(applyChangesToCachedCodeEditorStates / reloadCachedCodeEditorStates),通常一致。
 * 取自别的组(adopted:该文件新挂进本组)→ 不带撤销历史(各组撤销栈独立,同一步留在两个组的栈里会被撤 / 重做两次)。
 * 仍不一致(内容在别处以无从映射的方式改了,如 Markdown 编辑模式)→ 新建 state,只把旧光标 / 选区收进新文档范围(滚动由 scrollTo
 * 快照自动收进范围):旧历史对不上新文档。
 */
function restoreState(
  saved: CodeEditorViewState | undefined,
  adopted: boolean,
  value: string,
  extensions: Extension[],
): EditorState {
  if (saved && stateDocIs(saved.state, value)) {
    const state = saved.state.update({ effects: StateEffect.reconfigure.of(extensions) }).state;
    return adopted ? withoutUndoHistory(state) : state;
  }
  const state = EditorState.create({ doc: value, extensions });
  if (!saved) return state;
  const len = state.doc.length;
  const { anchor, head } = saved.state.selection.main;
  return EditorState.create({
    doc: state.doc,
    selection: { anchor: Math.min(anchor, len), head: Math.min(head, len) },
    extensions,
  });
}

/**
 * 重挂时不带补全列表(VSCode 编辑器失焦 / 换模型即取消建议):卸载时存下的整份 state 含补全状态,原样复用会在切回 tab 时把旧列表
 * 重新弹出、回车直接接受。其它视图状态照旧保留;查找面板随后按所在组套用(restoreGroupFind)。BDD: src/__tests__/editor-view-state/
 */
function withoutCompletion(state: EditorState): EditorState {
  let out = state;
  // closeCompletion 只读 target.state、经 target.dispatch 派发关闭效果
  closeCompletion({ state, dispatch: (spec: TransactionSpec) => void (out = state.update(spec).state) } as unknown as EditorView);
  return out;
}

type LineEndingStyle = ReturnType<typeof lineEndingStyle>;

/**
 * 打开 / 外部同步时文档的行尾:value 有换行 → 按内容(style);没有 → 文档记住的行尾(EditorTab.eol,缺省 LF;VSCode 行尾是模型属性,
 * 不随换行删光而变,也不随重挂重判)。BDD: src/__tests__/editor-crlf-line-endings/
 */
function documentEolOf(tabId: string, value: string, style: LineEndingStyle): '\r\n' | '\n' {
  if (hasLineBreak(value)) return style.eol;
  return useEditorStore.getState().tabs?.find((t) => t.id === tabId)?.eol === 'CRLF' ? '\r\n' : '\n';
}

/** 外部内容 v 是混合换行(含只含 CR)且就是 state 文档的各行 → 它的原文记录(见 mixedLineEndingSource);否则 null。 */
function mixedSourceOf(state: EditorState, v: string, style: LineEndingStyle): MixedLineEndingSource | null {
  return style.mixed && state.doc.eq(state.toText(v)) ? { doc: state.doc, value: v, eol: style.eol } : null;
}

/**
 * 挂载时的混合换行原文:value 是混合原文 → 记它;否则沿用复用状态里的记录(改后切走再切回,撤销仍回到原文)—— 除非文档就是那份
 * 行内容而 value 不是原文本身(没挂视图时行尾在别处被统一了,如更改行尾序列直接改内容)→ 清掉,之后撤销不再回到混合原文。
 */
function withMountedMixedSource(state: EditorState, value: string, style: LineEndingStyle): EditorState {
  const next = mixedSourceOf(state, value, style);
  const cur = state.field(mixedLineEndingSource, false) ?? null;
  if (next === null && (cur === null || cur.value === value || !state.doc.eq(cur.doc))) return state;
  return state.update({ effects: setMixedLineEndingSource.of(next) }).state;
}

/**
 * 上次会话快照的选区 / 折叠 → 初始状态(选区收进当前文档范围;文档以换行规范化后的长度为准;折叠只恢复仍可原样折叠的,
 * 见 restorableFoldEffects)。
 */
function seededState(seed: PersistedCodeViewState, value: string, extensions: Extension[]): EditorState {
  const doc = EditorState.create({ doc: value }).doc;
  const len = doc.length;
  const state = EditorState.create({
    doc,
    // 文件在关闭期间被外部改过:旧偏移可能落在 emoji 中间 → 退到它之前(VSCode restoreViewState 经 validatePosition)
    selection: { anchor: snapOutOfSurrogate(doc, Math.min(seed.anchor, len)), head: snapOutOfSurrogate(doc, Math.min(seed.head, len)) },
    extensions,
  });
  const effects = restorableFoldEffects(state, seed.folds);
  return effects.length > 0 ? state.update({ effects }).state : state;
}

export function CodeEditor({
  tabId,
  value,
  reloadEpoch = 0,
  onChange,
  fileName = '',
  forceLanguage,
  onLinkClick,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const fileNameRef = useRef(fileName);
  fileNameRef.current = fileName;
  const onLinkClickRef = useRef(onLinkClick);
  onLinkClickRef.current = onLinkClick;
  const langCompartment = useRef(new Compartment());
  const themeCompartment = useRef(new Compartment());
  // 内建文案(⌘F 查找面板等)随界面语言:语言切换时 reconfigure,不重建编辑器(BDD: src/__tests__/editor-find-i18n/)。
  const phrasesCompartment = useRef(new Compartment());
  const locale = useLocale();
  const appliedLocaleRef = useRef<string | null>(null);
  // 文本区可访问名称「<文件名>，编辑器」(对齐 VSCode;BDD: src/__tests__/editor-accessible-name/):文件名(改名)/
  // 界面语言变化时 reconfigure,不重建编辑器。
  const labelCompartment = useRef(new Compartment());
  const appliedLabelRef = useRef<string | null>(null);
  // 自动换行(设置 editor.wordWrap,⌥Z 切换):变化时 reconfigure,不重建编辑器(BDD: src/__tests__/workbench-missing-commands/)。
  // 续行与首行缩进对齐(VSCode editor.wrappingIndent 默认 same;BDD: src/__tests__/editor-wrapping-indent/)。
  const wrapCompartment = useRef(new Compartment());
  const wordWrap = useSettingValue(EDITOR_WORD_WRAP.id, EDITOR_WORD_WRAP.default);
  const latestWrapRef = useRef(wordWrap);
  latestWrapRef.current = wordWrap;
  const appliedWrapRef = useRef(wordWrap);
  // 折行布局键(换行 / 字体 / 字号 / 行高;字体 hook 之后赋值):重挂时与视图状态记下时的比较,不同则按视觉行恢复滚动
  const layoutKeyRef = useRef('');
  // 滚动超过最后一行(设置 editor.scrollBeyondLastLine,默认开;CodeMirror scrollPastEnd):变化时 reconfigure。
  // BDD: src/__tests__/editor-scroll-beyond-last-line/
  const scrollPastEndCompartment = useRef(new Compartment());
  const scrollBeyondLastLine = useSettingValue(EDITOR_SCROLL_BEYOND_LAST_LINE.id, EDITOR_SCROLL_BEYOND_LAST_LINE.default);
  const latestScrollBeyondRef = useRef(scrollBeyondLastLine);
  latestScrollBeyondRef.current = scrollBeyondLastLine;
  const appliedScrollBeyondRef = useRef(scrollBeyondLastLine);
  // 缩进参考线(editor.guides.indentation)与光标处单词的其它出现处高亮(editor.occurrencesHighlight):变化时 reconfigure。
  // BDD: src/__tests__/editor-indent-guides/、src/__tests__/editor-occurrences-highlight/
  const guidesCompartment = useRef(new Compartment());
  const guideIndentation = useSettingValue(EDITOR_GUIDES_INDENTATION.id, EDITOR_GUIDES_INDENTATION.default);
  const guideOccurrences =
    useSettingValue(EDITOR_OCCURRENCES_HIGHLIGHT.id, EDITOR_OCCURRENCES_HIGHLIGHT.default) !== 'off';
  const latestGuidesRef = useRef<EditorGuidesOptions>({ indentation: guideIndentation, occurrences: guideOccurrences });
  latestGuidesRef.current = { indentation: guideIndentation, occurrences: guideOccurrences };
  const appliedGuidesRef = useRef(latestGuidesRef.current);
  // 缩进(indentUnit + tabSize):打开时按设置 / 内容推断,之后随状态栏缩进项 / 命令 / 设置变化 reconfigure(BDD: src/__tests__/editor-indentation/)。
  const indentCompartment = useRef(new Compartment());
  // 关闭行号(editor.lineNumbers=false):经 editorAttributes 给 .cm-editor 声明 cm-no-gutters 类,随设置 reconfigure。
  // 不能手动 classList.toggle —— CodeMirror 在编辑器属性变化(cm-focused、断点 gutter 的 cm-breakpoints-allowed)时整串重写 class,
  // 手加的类被抹掉,行号又出现。BDD: src/__tests__/51-debug-breakpoint-ui/
  const lineNumbersCompartment = useRef(new Compartment());
  const lineNumbers = useSettingValue(EDITOR_LINE_NUMBERS.id, EDITOR_LINE_NUMBERS.default);
  const latestLineNumbersRef = useRef(lineNumbers);
  latestLineNumbersRef.current = lineNumbers;
  const appliedLineNumbersRef = useRef(lineNumbers);
  // 光标样式 / 宽度 / 闪烁(editor.cursorStyle / cursorWidth / cursorBlinking):变化时 reconfigure。BDD: src/__tests__/editor-cursor-options/
  const cursorCompartment = useRef(new Compartment());
  const cursorOptions = useEditorCursorOptions();
  const latestCursorRef = useRef(cursorOptions);
  latestCursorRef.current = cursorOptions;
  const appliedCursorRef = useRef(cursorOptions);
  const indentation = useTabIndentation(tabId);
  // 打开时的缩进默认值(经 useSettingValue 取:按 spec 规整;设置之后的变化由 installIndentationSync 统一重定)
  const indentSettings = {
    tabSize: useSettingValue(EDITOR_TAB_SIZE.id, EDITOR_TAB_SIZE.default),
    insertSpaces: useSettingValue(EDITOR_INSERT_SPACES.id, EDITOR_INSERT_SPACES.default),
    detectIndentation: useSettingValue(EDITOR_DETECT_INDENTATION.id, EDITOR_DETECT_INDENTATION.default),
  };
  const appliedIndentRef = useRef<IndentOptions | null>(null);
  const suppressNextChange = useRef(false);
  // 性能 P6:记录「editor doc 当前反映的字符串」。本地打字时 onChange emit 的值会作为
  // value 回传(受控回声),此 ref 让 value-sync effect 直接 `value === lastSynced` 跳过,
  // 连 doc.toString() 比较都省 —— 否则长文件每按键多一次 O(file) 全文拷贝。初始 = 首个
  // value(EditorState.create 用它建 doc,故 doc 一开始就反映它)。
  const lastSyncedValueRef = useRef(value);
  // 当前文件换行风格(创建时 / 外部重读时按内容判定);emit 全文用它拼接行。
  const eolRef = useRef<'\r\n' | '\n'>('\n');
  const { resolved } = useTheme();
  // 所在编辑器组:聚焦句柄按组登记(同一文件可在两个组各有一个视图)。挂载时取定(组面板不变)。
  const groupId = useEditorGroupId();
  // 多个编辑器组时可访问名称带组号(随拖动换位 / 增删组变化,见 editor-group-number)
  const groupNumber = useEditorGroupNumber(groupId);
  // 创建时已用的语言 / 主题输入:挂载时语言 / 主题 effect 也会跑一次,输入未变就不 reconfigure ——
  // markdown() 每次调用新建 Language,重配置会让整篇从 0 重新解析(每次切到 .md tab 首屏解析两遍)。
  const appliedLangKeyRef = useRef<string | null>(null);
  const appliedThemeRef = useRef<string | null>(null);
  // 上次会话的折叠区域,语言包尚未加载(创建时无语法树、无从校验)→ 加载完再恢复一次
  const pendingFoldsRef = useRef<readonly FoldRange[] | null>(null);

  // 语言表里的语言包尚未加载 → 先纯文本,加载完再换上。加载期间改名 / 换文件 / 卸载:语言 key 或 view 已变 →
  // 旧结果丢弃(不套到新文件上)。加载失败保持纯文本。含超长行时同样加载,只取语言身份与语言数据(注释符等),不挂解析。
  // 认语言用的第一行:打开时内容的(改名 / 换文件名时取当时的);之后编辑不再改语言(VSCode 模型的语言在创建时定下),超长行出现 /
  // 消失、语言包加载完都按它,不按此刻文档的第一行(此前删掉 shebang 后再出现超长行,语言丢了回不来)
  const langFirstLineRef = useRef('');
  // 认语言所用的文件名:一般即 fileName;改名后沿用改名前的语言时是改名前的(见 languageSourceFor)
  const langNameRef = useRef(fileName);
  const loadPendingLanguage = (view: EditorView, key: string) => {
    if (forceLanguage) return;
    const firstLine = langFirstLineRef.current;
    const langName = langNameRef.current;
    const desc = languageDescriptionFor(langName, firstLine);
    if (!desc || desc.support) return;
    desc.load().then(
      (support) => {
        if (viewRef.current !== view || appliedLangKeyRef.current !== key) return;
        const longLine = appliedLongLineRef.current;
        const lang = longLine ? pickLanguage(langName, undefined, firstLine, true) : loadedLanguage(langName, support, firstLine);
        view.dispatch({ effects: langCompartment.current.reconfigure(lang) });
        const folds = pendingFoldsRef.current;
        pendingFoldsRef.current = null;
        const effects = restorableFoldEffects(view.state, folds ?? undefined);
        if (effects.length > 0) view.dispatch({ effects });
      },
      () => {},
    );
  };

  // 文档有无超长行(codemirror-long-line)变化 → 语言在纯文本与该文件的语言之间切换(每次渲染取最新的文件名 / 模式)
  const appliedLongLineRef = useRef(false);
  const syncLongLineLanguageRef = useRef((_view: EditorView) => {});
  syncLongLineLanguageRef.current = (view) => {
    if (forceLanguage) return; // Markdown 源码模式不看超长行(超大叶子块只在打开 / 换语言时判)
    const longLine = hasLongLine(view.state);
    if (viewRef.current !== view || longLine === appliedLongLineRef.current) return;
    appliedLongLineRef.current = longLine;
    view.dispatch({
      effects: langCompartment.current.reconfigure(pickLanguage(langNameRef.current, forceLanguage, langFirstLineRef.current, longLine)),
    });
    loadPendingLanguage(view, appliedLangKeyRef.current ?? '');
  };

  // 挂载 effect 的后半段:登记新建的视图,返回卸载清理(为何单独成函数见下方调用处)
  const attachView = (view: EditorView) => {
    // 同一文档另一个视图的修改:版本对齐(本视图的文档就是对方修改前的内容)→ 原样套用,不进本组撤销栈(本组撤销只撤本组的输入,
    // 已有历史按原始修改精确映射);光标 / 选区随之映射,恰在边上的插入并入(同 value 同步)。对不上 → 不套,由 value 同步处理。
    const unregisterReceiver = registerDocChangeReceiver(tabId, view, (prev, next, changes) => {
      if (lastSyncedValueRef.current !== prev || changes.length !== view.state.doc.length) return;
      suppressNextChange.current = true;
      // 碰到本组栈里重载改动的区段 → 清空本组撤销历史(重载落点有歧义,见 codemirror-undo-history 的 reloadRanges)
      clearIfReloadTouched(view, changes, () =>
        view.dispatch({
          changes,
          selection: selectionGrowingAtEdges(view.state.selection, changes),
          annotations: Transaction.addToHistory.of(false),
        }),
      );
      lastSyncedValueRef.current = next;
    });
    useEditorStore.getState().registerView(tabId, view, groupId);
    const unregisterFocus = registerEditorFocus(tabId, () => view.focus(), groupId);
    // popout 弹出 / 收回只移 DOM:按所在文档重绑 root(创建时面板 DOM 可能已不在主窗,先对齐一次)。
    const rebindRoot = () => rebindCodeMirrorRoots(view.dom);
    rebindRoot();
    const unregisterRoot = registerEditorRootRebind(rebindRoot);
    return () => {
      unregisterRoot();
      unregisterFocus();
      useEditorStore.getState().unregisterView(tabId, view);
      unregisterReceiver();
      clearEditorSelectionStatus(tabId, groupId);
      view.destroy();
      viewRef.current = null;
    };
  };

  // 创建 editor 一次,父用 key={tabId} 强制 remount 切 tab(视图状态经 editor-view-state-cache 按 tab 保留)
  useEffect(() => {
    if (!containerRef.current) return;
    // 文件名认不出时按打开时内容的第一行(shebang 等)选语言,VSCode 同;之后编辑不再改语言
    const source = languageSourceFor(tabId, fileName, languageFirstLineOf(tabId, firstLineOf(value)));
    const firstLine = source.firstLine;
    langFirstLineRef.current = firstLine;
    langNameRef.current = source.fileName;
    appliedLongLineRef.current = forceLanguage ? markdownTooHeavyToParse(value) : textHasLongLine(value);
    const lang = pickLanguage(source.fileName, forceLanguage, firstLine, appliedLongLineRef.current);
    const themeExt = codeEditorTheme(resolved);
    appliedLangKeyRef.current = `${fileName}\u0000${forceLanguage ?? ''}`;
    appliedThemeRef.current = resolved;
    appliedLocaleRef.current = locale;
    appliedLabelRef.current = editorContentLabel(fileName, groupNumber);
    const lineStyle = lineEndingStyle(value);
    eolRef.current = documentEolOf(tabId, value, lineStyle);
    appliedWrapRef.current = latestWrapRef.current;
    appliedScrollBeyondRef.current = latestScrollBeyondRef.current;
    appliedGuidesRef.current = latestGuidesRef.current;
    appliedLineNumbersRef.current = latestLineNumbersRef.current;
    appliedCursorRef.current = latestCursorRef.current;
    appliedIndentRef.current = ensureTabIndentation(tabId, fileName, value, indentSettings);

    const publishSelectionStatus = (state: EditorState) =>
      setEditorSelectionStatus(tabId, groupId, selectionStatusOf(state, eolRef.current.length));
    const store = useEditorStore.getState();
    const inGroup = !!store.tabs?.some((t) => t.id === tabId) && groupTabsOf(store, groupId).some((t) => t.id === tabId);

    const extensions: Extension[] = [
      // basicSetup 去掉与 VSCode 冲突的查找键(⌘⌥G 转到行小面板、Win/Linux 的 Ctrl+G 查找下一个),⌃G 归 workbench.action.gotoLine。
      // BDD: src/__tests__/editor-goto-line/
      codeEditorBasicSetup,
      // 文本编辑命令(⌘/ 切换注释、⌥↑ 上移行、⌘L 选中行 …)经命令注册表分发:登记实现 + CodeEditor 标记(editorTextFocus)。
      // BDD: src/__tests__/editor-text-commands/
      codeEditorTextCommands(),
      // Tab 缩进 / ⇧Tab 反缩进(VSCode 有选区时同走 ShiftCommand:对齐 tab stop、多行选区跳过空行;无选区时整行缩进是已登记差异)。
      // 键盘用户逃逸:Esc 后紧接着 Tab(2 秒内)交给浏览器移出焦点,
      // ⌃M(mac ⌃⇧M,另保留 ⇧⌥M)切换常驻模式并播报 —— VSCode editor.action.toggleTabFocusMode(codeEditorBasicSetup 里的
      // codemirror-tab-focus-mode;用户把该组合绑给别的命令时让出)。
      // BDD: src/__tests__/keyboard-focus-parity/、src/__tests__/editor-indentation/
      keymap.of([{ key: 'Tab', run: indentLines, shift: outdentLines }]),
      // ⌘F 面板补强(对齐 VSCode 查找控件):匹配计数 / 无结果、⌥⌘C/W/R 切换选项、↑↓ 历史。查找 / 替换 / 查找下一个·上一个的
      // 键经命令注册表分发(可改键)。BDD: src/__tests__/editor-find-widget/、src/__tests__/editor-find-keybindings/
      codeEditorFind,
      // 组内换 tab 时查找部件开着则重新显示、带上查找词 / 替换词,选项窗口内共享(VSCode findController.onDidChangeModel);
      // 只对属于本组的 tab(对比视图等不属于任何组)
      inGroup ? groupFindSync(groupId) : [],
      themeCompartment.current.of(themeExt),
      phrasesCompartment.current.of(codeMirrorPhrases()),
      labelCompartment.current.of(codeMirrorContentLabel(appliedLabelRef.current)),
      langCompartment.current.of(lang),
      // 含超长行(≥ 20000 字符)的文档不挂语法解析,有无变化时切换(派发延到本次更新之后)
      longLineStarts,
      onLongLineChange((v) => queueMicrotask(() => syncLongLineLanguageRef.current(v))),
      wrapCompartment.current.of(editorWordWrap(appliedWrapRef.current)),
      scrollPastEndCompartment.current.of(editorScrollPastEnd(appliedScrollBeyondRef.current)),
      // 回车自动缩进 / Tab / ⇧Tab / ⌘] / ⌘[ 都按文档缩进(4 空格文件缩 4 格,tab 文件插 tab;此前写死 CodeMirror 默认 2 空格)
      indentCompartment.current.of(indentationExtension(appliedIndentRef.current)),
      lineNumbersCompartment.current.of(lineNumbersAttrs(appliedLineNumbersRef.current)),
      cursorCompartment.current.of(editorCursor(appliedCursorRef.current)),
      // 缩进参考线按上面的文档缩进计级(Markdown 源码模式同样显示,VSCode 同)
      guidesCompartment.current.of(editorGuides(appliedGuidesRef.current)),
      debugDecorationsExtension(),
      // 合并冲突着色 + 接受动作(VSCode merge-conflict;代码 / 纯文本 / Markdown 源码模式;BDD: src/__tests__/editor-merge-conflict/)
      mergeConflictsExtension,
      // 点断点 gutter 切换断点(VSCode 点行号左侧;BDD: src/__tests__/debug-user-controls/)
      breakpointGutterToggle(() => fileNameRef.current),
      // 选区变化 → 后退 / 前进的导航记录(BDD: src/__tests__/editor-navigation-history/)
      navigationHistoryExtension(tabId, groupId),
      // 资源管理器拖来的文件只打开(⇧ 放下插入路径 / Markdown 链接);Markdown 源码视图粘贴 / 拖入图片存成文件再插相对路径。
      // BDD: src/__tests__/explorer-drag-out/、src/__tests__/markdown-image-paste/
      codeMirrorMediaDrop({ documentPath: () => fileNameRef.current, markdown: forceLanguage === 'markdown' }),
      // Markdown 源码模式写链接时的路径 / 标题补全(BDD: src/__tests__/markdown-path-completion/)
      markdownPathCompletion({ documentPath: () => fileNameRef.current, markdown: forceLanguage === 'markdown' }),
      // Markdown 源码模式 Cmd/Ctrl+click 链接跳转(含 `#标题` 锚点;BDD: src/__tests__/markdown-anchor-links/)
      markdownLinkClickExtension(() => onLinkClickRef.current),
      // TS / JS 转到定义:⌘ 单击 / ⌘ 悬停下划线 / F12 接语言服务(其它文件不做事;BDD: src/__tests__/editor-go-to-definition/)
      goToDefinitionExtension(() => fileNameRef.current),
      // 右键菜单追加编辑器项(更改所有匹配项 / 格式化文档 / 命令面板;BDD: src/__tests__/edit-context-menu/)
      codeEditorContextMenuMarker,
      // 更改行尾序列 / 撤销 / 重做它(codemirror-line-ending):换行风格切过去,全文写回 store
      lineEndingUndo,
      // 复制 / 剪切按文档行尾拼接行(codemirror-clipboard)
      documentLineBreak.of(() => eolRef.current),
      // 混合换行原文(撤销回加载时的各行 → emit 原文,不脏;BDD: src/__tests__/editor-crlf-line-endings/)
      mixedLineEndingSource,
      EditorView.updateListener.of((update: ViewUpdate) => {
        const eolTo = lineEndingChangedTo(update.transactions);
        if (eolTo !== null) {
          eolRef.current = eolTo;
          // 文档行尾属性随之改(撤销 / 重做更改行尾序列;无换行的文档据此变脏 / 不脏)
          useEditorStore.getState().setLineEnding(tabId, eolTo === '\r\n' ? 'CRLF' : 'LF');
        }
        if (
          ((update.docChanged && !suppressNextChange.current) || eolTo !== null) &&
          onChangeRef.current
        ) {
          const doc = update.state.doc;
          const mixed = update.state.field(mixedLineEndingSource, false) ?? null;
          // 原文只在磁盘上还是它时交回(保存后磁盘已是统一行尾:撤销回加载版本得统一行尾的各行,VSCode 加载即 normalizeEOL)
          const next =
            mixed !== null &&
            mixed.eol === eolRef.current &&
            doc.eq(mixed.doc) &&
            useEditorStore.getState().tabs?.find((t) => t.id === tabId)?.originalContent === mixed.value
              ? mixed.value
              : doc.sliceString(0, doc.length, eolRef.current);
          const prev = lastSyncedValueRef.current;
          // doc 现反映 next;记下来,value-sync effect 据此跳过本地回声(P6)。
          lastSyncedValueRef.current = next;
          // 先把原始修改套进同一文档的其它视图 / 缓存状态(它们随后收到同一 value 时已一致,不再按差异重套)。
          // 只改行尾(文本没变)不套:别的视图随 value 同步按新内容定行尾。
          if (update.docChanged) shareDocChange(tabId, groupId, update.view, prev, next, update.changes);
          onChangeRef.current(next);
          // 该文件的断点随这次编辑移动(只在发起编辑的视图做一次;BDD: src/__tests__/debug-user-controls/breakpoint-tracking.spec.tsx)
          if (update.docChanged) moveBreakpointsWithEdit(tabId, update.startState.doc, update.changes, update.state.doc);
        }
        suppressNextChange.current = false;
        // 选区变化 → 会话快照的视图状态可能变了(关窗 / 退出时重取;BDD: src/__tests__/editor-state-restart/)
        if (update.selectionSet) markEditorViewStateChanged();
        // 状态栏「行 X，列 Y」(BDD: src/__tests__/statusbar-editor-selection/)
        if (update.selectionSet || update.docChanged || eolTo !== null || update.startState.tabSize !== update.state.tabSize) {
          publishSelectionStatus(update.state);
        }
      }),
      EditorView.domEventObservers({
        scroll: (_e, v) => {
          markEditorViewStateChanged();
          noteCodeEditorScroll(v);
        },
      }),
      CODE_EDITOR_LAYOUT_THEME,
      // 跨重启首次挂载的滚动按「首行行顶 + 行内偏移」还原(BDD: src/__tests__/editor-state-restart/)
      restoredTopLineScrollHandler,
      // 跳到未渲染区域后下一帧复查光标是否在视口内(估算高度在跳转途中被重估时补滚;BDD 同上)
      revealRecheck,
      // 换行 / 字体 / 行高变化前后视口顶部那一视觉行不动(BDD: src/__tests__/editor-word-wrap-viewport/)
      stableViewport,
    ];

    // 视图状态按「本组 + 该 tab」取(同一文件在两个组各自一份;BDD: src/__tests__/editor-view-state-groups/),依次:
    //   本组本会话上次卸载时的状态(切 tab / 重命名 / 切模式后重挂;BDD: src/__tests__/editor-view-state/;tab 从别的组移过来时
    //   store 已把源组的状态连同撤销历史交到本组名下,见 handOverEditorViewState;拆分出的新组 store 已把源组的状态(不带撤销历史)
    //   记到本组名下,见 copyEditorViewStateForSplit)
    //   → 上次会话留给本组的摘要(跨重启首次挂载;越界收进文档范围;BDD: src/__tests__/editor-state-restart/)
    //   → 别的组本会话的状态(文件同时开在别的组、新挂进本组;不带撤销历史)→ 上次会话不分组的摘要(旧数据 / 单组)。
    const own = takeCodeEditorViewState(tabId, groupId);
    // 关闭后重新打开:关闭时留下的撤销历史,内容未变才复用(VSCode files.restoreUndoStack;BDD: src/__tests__/editor-reopen-closed/)
    const closed = own ? undefined : takeClosedCodeEditorState(tabId);
    const reopened = closed && stateDocIs(closed, value) ? closed : undefined;
    const ownSeed = own ? undefined : takeCodeEditorSeed(tabId, groupId);
    const saved = own ?? (ownSeed ? undefined : otherGroupCodeEditorViewState(tabId, groupId));
    const seed = ownSeed ?? (saved ? undefined : fallbackCodeEditorSeed(tabId));
    // Markdown 源码视图:刚从编辑 / 预览切过来 → 滚到切换前顶部可见的源码行,光标带到原光标行(BDD: src/__tests__/markdown-mode-position/)。
    const anchor = forceLanguage === 'markdown' ? takeMarkdownModeAnchor(tabId, 'source', groupId) : undefined;
    const restored = reopened
      ? reopened.update({ effects: StateEffect.reconfigure.of(extensions) }).state
      : seed
        ? seededState(seed, value, extensions)
        : restoreState(saved, own === undefined, value, extensions);
    const pendingLanguage = forceLanguage ? null : languageDescriptionFor(source.fileName, firstLine);
    if (seed?.folds && pendingLanguage && !pendingLanguage.support) pendingFoldsRef.current = seed.folds;
    const anchored = anchor ? applySourceModeAnchor(restored, anchor) : null;
    // 跨重启:还原到保存时的视觉位置(首行行顶 + 行内偏移;未滚动过的文件 scrollTop 0)
    const seededScroll = seed && !anchor ? restoredTopLineScroll(restored, seed.topLine, seed.topOffset) : undefined;
    // 本会话的视图状态:卸载期间折行布局变了(切了换行 / 改了字体)→ 按记下时顶部那一视觉行恢复,否则像素快照
    //(BDD: src/__tests__/editor-word-wrap-viewport/)
    const scrollTo = anchored?.scrollTo ?? seededScroll ?? (saved ? restoredCodeEditorScroll(saved, layoutKeyRef.current) : undefined);
    const view = new EditorView({
      state: withoutCompletion(withMountedMixedSource(anchored?.state ?? restored, value, lineStyle)),
      parent: containerRef.current,
      ...(scrollTo ? { scrollTo } : {}),
    });
    noteCodeEditorLayout(view, layoutKeyRef.current);
    // 初始滚动要等视图有高度才应用;在那之前(所在面板隐藏 / 尚未显示)的快照按它记,不记成「滚在顶部」
    if (scrollTo) {
      const topOffset = anchor ? undefined : seed ? seed.topOffset : saved?.topOffset;
      const topLine = anchor?.topLine ?? seed?.topLine ?? saved?.topLine ?? 1;
      // 恢复本会话状态时记原像素快照 + 视觉行位置 + 当时的布局(再次重挂时仍按布局重新选)
      const { stable, layout } = anchor || seed ? {} : (saved ?? {});
      rememberInitialCodeEditorScroll(view, {
        scroll: anchor || seed || !saved ? scrollTo : saved.scroll,
        topLine,
        ...(topOffset === undefined ? null : { topOffset }),
        ...(stable ? { stable } : null),
        ...(layout === undefined ? null : { layout }),
      });
    }
    viewRef.current = view;
    // 先于 attachView:登记聚焦句柄时兑现的待聚焦请求不被打开面板抢走
    restoreGroupFind(view);
    publishSelectionStatus(view.state);
    // 引用 view 的闭包(接收修改 / 聚焦 / 卸载清理)放在 attachView 的作用域里:与上面进了 state.config 的扩展闭包同一作用域的话,
    // V8 共享闭包上下文 → 扩展闭包都保留 view;状态经视图状态缓存交给新视图后(语言字段仍指旧 state)旧视图连同 DOM 逐个成链留存。
    // e2e: tests/e2e/editor-view-leak.spec.ts
    const detach = attachView(view);
    // 恢复的状态与打开时内容的超长行判定不一致(少见)→ 先对齐
    syncLongLineLanguageRef.current(view);
    loadPendingLanguage(view, appliedLangKeyRef.current);
    return detach;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 卸载时存下视图状态供该 tab 重挂时取回。layout 清理:此时 DOM 尚未移除,滚动快照才准(passive 清理时已脱离文档)。
  // tab 已关闭 / 已改名(旧 id 不在了;改名时 store 已把状态迁到新 id)/ 已不在本组(在本组关掉、移到别的组、组被关闭)→ 不存:
  // 否则文档之后再进本组时取回这份带撤销历史的旧状态,同一步撤销同时留在两个组的栈里(移到别的组时 store 已把状态交给目标组)。
  useLayoutEffect(
    () => () => {
      const view = viewRef.current;
      if (!view) return;
      const s = useEditorStore.getState();
      if (!s.tabs?.some((t) => t.id === tabId) || !groupTabsOf(s, groupId).some((t) => t.id === tabId)) return;
      saveCodeEditorViewState(tabId, { ...snapshotCodeEditorView(view), synced: lastSyncedValueRef.current }, groupId);
      // 切到编辑 / 预览时据此定位(切 tab 时也记,回到源码模式本身不取用)
      if (forceLanguage === 'markdown') saveMarkdownModeAnchor(tabId, sourceModeAnchor(view), groupId);
    },
    // tabId 挂载时取定(父按 tab id 换 key 重挂)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // 外部 value 变化(rare:外部进程改盘后 reloadFromDisk,或程序化改 content)→ 同步到
  // editor。正常打字走 `cur === value` early-return,不进这里;同一文档别的视图的修改已按原始修改套进来(shareDocChange),同样跳过。
  // reloadEpoch 变了 → 这次的 value 是磁盘重载,进撤销栈;其余(另一视图对不上版本时、Markdown 编辑模式等)不进本视图撤销栈(已有历史
  // 随变化映射):否则在本组撤销会撤掉别组的输入、把别组刚撤掉的修改加回来。重载只进一个组的撤销栈(reloadUndoGroupOf),其余组清空
  // 撤销历史:两组都记的话一组撤掉后,另一组栈里的那一步被映射成再插入一遍原文;别组重载前的输入(如删掉的一段,撤销 = 插回)已被重载
  // 盖过(VSCode 共享撤销栈里它们在重载之下,不先撤重载够不着),留着再撤会把重载已恢复的内容再插一遍 —— 各组独立的撤销栈排不出这个
  // 先后,只能清空。Milkdown 侧同口径。BDD: src/__tests__/editor-groups/
  // 文档记住的行尾变了(别的组对无换行的文档更改行尾序列 —— 内容没变、不走下面的 value 同步)→ 之后的换行按它
  const docEol = useEditorStore((s) => s.tabs?.find((t) => t.id === tabId)?.eol);
  useEffect(() => {
    if (!viewRef.current || hasLineBreak(lastSyncedValueRef.current)) return;
    eolRef.current = docEol === 'CRLF' ? '\r\n' : '\n';
  }, [docEol]);

  const appliedEpochRef = useRef(reloadEpoch);
  useEffect(() => {
    const reload = reloadEpoch !== appliedEpochRef.current;
    appliedEpochRef.current = reloadEpoch;
    const view = viewRef.current;
    if (!view) return;
    // P6:doc 已反映该 value(本地打字回声 / 已同步过)→ 直接跳过,省一次全文 toString。
    if (value === lastSyncedValueRef.current) return;
    // 外部内容可能换了换行风格:先按新内容定风格,再比较。仅风格不同(行内容相同)时
    // 下面相等分支直接对齐,不整篇替换(后续 emit 按新风格拼接)。
    const style = lineEndingStyle(value);
    eolRef.current = documentEolOf(tabId, value, style);
    const doc = view.state.doc;
    const cur = doc.sliceString(0, doc.length, eolRef.current);
    if (cur === value) {
      lastSyncedValueRef.current = value; // 实际相等但 ref 滞后:对齐,后续回声免 toString
      // 行尾已统一(如更改行尾序列直接改了内容):之后撤销不再回到混合原文
      if (view.state.field(mixedLineEndingSource, false)) view.dispatch({ effects: setMixedLineEndingSource.of(null) });
      // 只换了行尾(别的组更改行尾序列 / 重载):没有事务,状态栏「已选择 N」按新行尾重算(CRLF 换行算 2;VSCode 激活编辑器即 updateStatusBar)
      setEditorSelectionStatus(tabId, groupId, selectionStatusOf(view.state, eolRef.current.length));
      return;
    }
    const store = useEditorStore.getState();
    // 另存为覆盖了别的组里开着的这个文件:发起组不记(EditorTab.reloadUndoSkipGroups)
    const owner = reload ? reloadUndoGroupOf(store, tabId, store.tabs.find((t) => t.id === tabId)?.reloadUndoSkipGroups) : null;
    const undoable = reload && (owner === null || owner === groupId);
    // 细粒度差异(文档坐标:CRLF 在 doc 里只占 1 位),只替换真正改了的区段:本视图的光标 / 选区与撤销历史按区段映射,不跳动。
    // 恰在光标 / 选区边上的插入并入选区、空光标跟到插入之后(VSCode AlwaysGrowsWhenTypingAtEdges:光标在末尾时外部追加跟随到新末尾);
    // 不滚动(第十五轮 P2-AQ:外部修改不把阅读位置拽走)。
    // 同一次重载各视图 / 缓存状态求的是同一对内容,差异只算一次(documentChanges 共享结果)。
    const changes = view.state.changes(documentChanges(doc.toString(), view.state.toText(value).toString()));
    suppressNextChange.current = true;
    const apply = (): void =>
      view.dispatch({
        changes,
        selection: selectionGrowingAtEdges(view.state.selection, changes, reload ? view.state.doc : undefined),
        // 重载自成一个撤销组(不与之前的输入合并,VSCode updateModel 前后 pushStackElement;Milkdown 侧同为 closeHistory),并记下它改动的
        // 区段(别组之后的修改碰到这些区段就清空本组历史,见 codemirror-undo-history 的 reloadRanges)
        annotations: undoable ? isolateHistory.of('full') : Transaction.addToHistory.of(false),
        ...(undoable ? { effects: markReloadInUndoHistory(changes) } : null),
      });
    if (reload) {
      apply();
      if (!undoable) clearUndoHistory(view);
    } else {
      // 不是重载(别的视图对不上版本 / Markdown 编辑模式等别处的修改):同接收别组的原始修改,碰到重载改动的区段就清空
      clearIfReloadTouched(view, changes, apply);
    }
    const mixed = mixedSourceOf(view.state, value, style);
    if (mixed !== null || view.state.field(mixedLineEndingSource, false)) {
      view.dispatch({ effects: setMixedLineEndingSource.of(mixed) });
    }
    lastSyncedValueRef.current = value; // doc 现反映 value(P6)
    // 重载(外部修改 / 还原 / 另存为覆盖)不是编辑:Markdown 的「超大叶子块 → 不挂解析」按新内容重判一次
    if (reload && forceLanguage) {
      const huge = markdownTooHeavyToParse(value);
      if (huge !== appliedLongLineRef.current) {
        appliedLongLineRef.current = huge;
        view.dispatch({
          effects: langCompartment.current.reconfigure(pickLanguage(fileName, forceLanguage, langFirstLineRef.current, huge)),
        });
      }
    }
  }, [value, reloadEpoch, tabId, groupId, fileName, forceLanguage]);

  // 可访问名称随文件名 / 界面语言变化:与 language / phrases 的 reconfigure 合并在同一次 dispatch 里(不额外派发)。
  const labelEffects = (): StateEffect<unknown>[] => {
    const label = editorContentLabel(fileName, groupNumber);
    if (appliedLabelRef.current === label) return [];
    appliedLabelRef.current = label;
    return [labelCompartment.current.reconfigure(codeMirrorContentLabel(label))];
  };

  // fileName 或 forceLanguage 变化 → 重配置 language(与可访问名称)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const key = `${fileName}\u0000${forceLanguage ?? ''}`;
    if (appliedLangKeyRef.current === key) return;
    appliedLangKeyRef.current = key;
    appliedLongLineRef.current = forceLanguage ? markdownTooHeavyToParse(view.state.doc.toString()) : hasLongLine(view.state);
    langFirstLineRef.current = docFirstLine(view.state);
    setLanguageFirstLine(tabId, langFirstLineRef.current);
    langNameRef.current = fileName;
    setLanguageSource(tabId, { fileName, firstLine: langFirstLineRef.current });
    view.dispatch({
      effects: [
        langCompartment.current.reconfigure(
          pickLanguage(fileName, forceLanguage, langFirstLineRef.current, appliedLongLineRef.current),
        ),
        ...labelEffects(),
      ],
    });
    loadPendingLanguage(view, key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileName, forceLanguage]);

  // 主题切换 → 热替换亮 / 暗主题,避免重建 editor
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (appliedThemeRef.current === resolved) return;
    appliedThemeRef.current = resolved;
    const themeExt = codeEditorTheme(resolved);
    view.dispatch({
      effects: themeCompartment.current.reconfigure(themeExt),
    });
  }, [resolved]);

  // 磁盘内容(originalContent)离开了混合换行原文(写盘期间撤销回加载版本、随后保存完成):已交回的原文改按行尾重新拼接交回
  //(否则 tab 内容留着混合原文,下次 ⌘S 又写回混合换行;VSCode 加载即统一行尾)
  const savedContent = useEditorStore((s) => s.tabs?.find((t) => t.id === tabId)?.originalContent);
  useEffect(() => {
    const view = viewRef.current;
    const mixed = view?.state.field(mixedLineEndingSource, false) ?? null;
    if (!view || mixed === null || savedContent === undefined || savedContent === mixed.value) return;
    if (lastSyncedValueRef.current !== mixed.value) return;
    const next = view.state.doc.sliceString(0, view.state.doc.length, eolRef.current);
    lastSyncedValueRef.current = next;
    onChangeRef.current?.(next);
  }, [savedContent]);

  // 组号变化(拖动换位 / 增删组)→ 更新可访问名称
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const effects = labelEffects();
    if (effects.length > 0) view.dispatch({ effects });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupNumber]);

  // 界面语言切换 → 热替换内建文案(已打开的查找面板保持原文,关闭重开即新语言 —— 面板 DOM 在打开时生成)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (appliedLocaleRef.current === locale) return;
    appliedLocaleRef.current = locale;
    view.dispatch({ effects: [phrasesCompartment.current.reconfigure(codeMirrorPhrases()), ...labelEffects()] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);

  // 外层 div 设 fontSize,内部 .cm-editor / .cm-content / .cm-gutters
  // 都 inherit。改 settings 字号 / 字体缩放(editor.action.fontZoomIn 等,BDD: src/__tests__/font-zoom/)→ React 重渲外层 →
  // CodeMirror 立即跟新。
  const fontSize = useEditorFontSize();
  const fontStyle = useEditorFontStyle();
  useEditorMouseWheelZoom(containerRef);
  const fontFamily = useSettingValue(EDITOR_FONT_FAMILY.id, EDITOR_FONT_FAMILY.default);
  const lineHeight = useSettingValue(EDITOR_LINE_HEIGHT.id, EDITOR_LINE_HEIGHT.default);
  const layoutKey = JSON.stringify([wordWrap, fontFamily, lineHeight, fontSize]);
  layoutKeyRef.current = layoutKey;
  // 之后记下的滚动位置带上当前折行布局(先于下面换行 / 字体的重配,BDD: src/__tests__/editor-word-wrap-viewport/)
  useEffect(() => {
    if (viewRef.current) noteCodeEditorLayout(viewRef.current, layoutKey);
  }, [layoutKey]);

  // 字体族 / 行高 / 字号变了 → 让 CodeMirror 重新量行高与字符宽(样式经 CSS 变量变化,CodeMirror 自己不一定察觉,
  // 不重量则光标 / 选区 / 点击定位按旧行高算)
  // 折行随之变化 → 视口顶部那一视觉行保持在顶部(VSCode StableViewport;此时 DOM 已按新字体排版,用最近一次滚动后记下的顶部)。
  const appliedFontRef = useRef({ fontFamily, lineHeight, fontSize });
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const applied = appliedFontRef.current;
    appliedFontRef.current = { fontFamily, lineHeight, fontSize };
    if (applied.fontFamily !== fontFamily || applied.lineHeight !== lineHeight || applied.fontSize !== fontSize) {
      restoreTrackedViewport(view);
    }
    view.requestMeasure();
  }, [fontFamily, lineHeight, fontSize]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedWrapRef.current === wordWrap) return;
    appliedWrapRef.current = wordWrap;
    // 视口顶部落在长折行中间时,关 / 开换行后该位置所在的视觉行仍在顶部(VSCode _captureStableViewport / recoverViewportStart;
    // BDD: src/__tests__/editor-word-wrap-viewport/)
    reconfigureKeepingViewport(view, wrapCompartment.current.reconfigure(editorWordWrap(wordWrap)));
  }, [wordWrap]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedScrollBeyondRef.current === scrollBeyondLastLine) return;
    appliedScrollBeyondRef.current = scrollBeyondLastLine;
    view.dispatch({ effects: scrollPastEndCompartment.current.reconfigure(editorScrollPastEnd(scrollBeyondLastLine)) });
  }, [scrollBeyondLastLine]);

  useEffect(() => {
    const view = viewRef.current;
    const applied = appliedGuidesRef.current;
    if (!view || (applied.indentation === guideIndentation && applied.occurrences === guideOccurrences)) return;
    appliedGuidesRef.current = { indentation: guideIndentation, occurrences: guideOccurrences };
    // 带上原选区:highlightSelectionMatches 只在选区 / 文档 / 视口变化时重算,单换配置时光标处单词的高亮要等移光标才更新
    //(关掉后残留、打开后不出现)。选区不变,光标 / 滚动 / 导航历史都不动。
    view.dispatch({
      effects: guidesCompartment.current.reconfigure(editorGuides(appliedGuidesRef.current)),
      selection: view.state.selection,
    });
  }, [guideIndentation, guideOccurrences]);

  useEffect(() => {
    const view = viewRef.current;
    const applied = appliedIndentRef.current;
    if (!view || !indentation || indentation === applied) return;
    appliedIndentRef.current = indentation;
    if (applied && applied.tabSize === indentation.tabSize && applied.insertSpaces === indentation.insertSpaces) return;
    view.dispatch({ effects: indentCompartment.current.reconfigure(indentationExtension(indentation)) });
  }, [indentation]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedLineNumbersRef.current === lineNumbers) return;
    appliedLineNumbersRef.current = lineNumbers;
    view.dispatch({ effects: lineNumbersCompartment.current.reconfigure(lineNumbersAttrs(lineNumbers)) });
  }, [lineNumbers]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedCursorRef.current === cursorOptions) return;
    appliedCursorRef.current = cursorOptions;
    view.dispatch({ effects: cursorCompartment.current.reconfigure(editorCursor(cursorOptions)) });
  }, [cursorOptions]);

  return (
    <div
      ref={containerRef}
      className="h-full w-full"
      style={fontStyle}
    />
  );
}
