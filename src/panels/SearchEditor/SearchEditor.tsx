// 搜索编辑器视图(VSCode SearchEditor,`workbench.editor.searchEditor`):编辑器 tab 里的整页搜索。上方查询区 —— 查询框 + Aa / ab / .*、
// 上下文行(开关 + 行数,VSCode showContextToggle)、「切换搜索详细信息」展开包含 / 排除(含「使用排除设置与忽略文件」);下方结果
// 为只读 CodeMirror,显示 `.code-search` 格式的结果文本(文件行 / `  12: 命中行` / `  11  上下文行`),命中高亮。
// 搜索:输入时去抖 300ms(VSCode search.searchOnType)、Enter 立即、改选项 / 上下文行立即;搜索完成才写入结果(tab 内容 = 头部 + 结果)。
// 双击结果按 search.searchEditor.doubleClickBehaviour(默认 goToLocation:在本组打开并定位;openLocationToSide:在侧边;selectWord:只选词),
// ⌘ / Ctrl 单击同「转到位置」;F4 / ⇧F4 在命中间跳转(见 search-editor-open 的登记,由 SearchPlugin 的命令分发)。结果里 Esc → 查询框。
// 键:查询框内 ⌥⌘C/W/R 切换选项;⌥⌘L(Windows / Linux Alt+L)切换上下文行,⌥= / ⌥- 增减行数(VSCode searchEditor.contribution)。
// 未保存的搜索编辑器(untitled:Search-N)写入结果后保持未修改(VSCode:未保存的搜索编辑器搜索后不算脏,关闭不提示);
// `.code-search` 文件写入新结果后内容变了即为已修改,⌘S 存回。BDD: src/__tests__/search-editor/

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { EditorView } from 'codemirror';
import { Compartment, EditorSelection, EditorState, Prec, RangeSetBuilder } from '@codemirror/state';
import { Decoration, keymap, type DecorationSet } from '@codemirror/view';
import { searchPanelOpen } from '@codemirror/search';
import { IconButton, Input, ProgressBar } from '@/design';
import { isImeComposing } from '@/design/ime';
import { useLocale, useT } from '@/i18n';
import { t as translate, translateCount } from '@/i18n/translate';
import { announce } from '@/lib/announce';
import { useAnnounceText } from '@/lib/use-announce-text';
import { matchFindOptionHotkey, type FindOption } from '@/lib/find-options';
import { FindOptionToggles } from '@/lib/FindOptionToggles';
import { basename, isMacRuntime } from '@/lib/path-cross';
import { localizeErrorByCode } from '@/lib/localize-error';
import { clampSearchQuery, MAX_SEARCH_QUERY_LEN, regexSyntaxError } from '@/lib/search-query';
import { sliceCodeUnits } from '../../../electron/shared/slice-code-units';
import { ContextLinesIcon, ExcludeIcon, MoreActionsIcon } from '@/lib/ui-icons';
import { openFileInEditorOrNotify } from '@/plugins/open-file-in-editor-or-notify';
import { openUntitledInEditor } from '@/plugins/co-app';
import { openFileOrNotify } from '@/notifications/notify-open-failed';
import { getStoredSettingValue, useSettingValue } from '@/plugins/settings/values-store';
import {
  EDITOR_FONT_FAMILY,
  EDITOR_GUIDES_INDENTATION,
  EDITOR_LINE_HEIGHT,
  EDITOR_OCCURRENCES_HIGHLIGHT,
  EDITOR_SCROLL_BEYOND_LAST_LINE,
  EDITOR_TAB_SIZE,
  EDITOR_WORD_WRAP,
  SEARCH_EDITOR_DOUBLE_CLICK,
} from '@/plugins/settings/core-setting-specs';
import { takeSideEditorGroup } from '@/shell/dock/explorer-editor-drop';
import { useEditorStore } from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useTheme } from '@/theme';
import { codeEditorBasicSetup } from '../Editor/codemirror-basic-setup';
import { codeEditorTheme } from '../Editor/code-editor-theme';
import { codeEditorFind } from '../Editor/codemirror-find';
import { codeEditorContextMenuMarker } from '../Editor/codemirror-context-menu';
import { editorGuides } from '../Editor/codemirror-editor-guides';
import { textCommandTarget } from '../Editor/codemirror-text-commands';
import { codeMirrorContentLabel, codeMirrorPhrases } from '../Editor/codemirror-phrases';
import { registerEditorFocus } from '../Editor/editor-focus-registry';
import { registerEditorRootRebind } from '../Editor/editor-root-registry';
import { rebindCodeMirrorRoots } from '../Editor/codemirror-root';
import { useEditorGroupId } from '../Editor/editor-group-context';
import { clearEditorSelectionStatus, selectionStatusOf, setEditorSelectionStatus } from '../Editor/editor-selection-status';
import { editorWordWrap } from '../Editor/codemirror-wrapping-indent';
import { reconfigureKeepingViewport, restoreTrackedViewport, stableViewport } from '../Editor/codemirror-stable-viewport';
import { EDITOR_LINE_LAYOUT_THEME, editorLineNumbersAttrs, editorScrollPastEnd } from '../Editor/editor-line-layout';
import { useEditorFontSize, useEditorFontStyle, useEditorMouseWheelZoom } from '../Editor/editor-font-zoom';
import { editorCursor, useEditorCursorOptions } from '../Editor/codemirror-cursor';
import { clampTabSize } from '../Editor/editor-indentation';
import { isUntitledPath, UNTITLED_PREFIX } from '../../../electron/shared/untitled';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import { SEARCH_CONTEXT_LINES_MAX } from '../../../electron/shared/search-editor-lines';
import { SEARCH_GLOB_MAX, searchRegExpFlags, searchRegExpSource } from '../../../electron/shared/workspace-search';
import { defaultSearchEditorContextLines, registerSearchEditorHandle, takeInitialSearch } from './search-editor-open';
import { runSearchEditorSearch, type SearchEditorRun } from './search-editor-search';
import {
  nextMatchRange,
  parseSearchEditorContent,
  searchEditorLocationAt,
  searchEditorMarks,
  noteSearchEditorRun,
  searchEditorHighlightRanges,
  serializeSearchEditor,
  serializeSearchResultForEditor,
  type SearchEditorConfig,
  type SearchEditorLocation,
  type SearchEditorMarkKind,
} from './search-editor-serialization';

/** 输入去抖(VSCode search.searchOnTypeDebouncePeriod 默认 300)。 */
export const SEARCH_EDITOR_DEBOUNCE_MS = 300;
/** 进度条出现延迟(同搜索视图)。 */
const PROGRESS_DELAY_MS = 300;
/** 跳转目标是编号不合法的无标题(不可能已打开):同已关闭的无标题(openUntitledInEditor)按「未找到」提示。 */
const UNTITLED_NOT_FOUND = { ok: false, code: ERROR_CODES.FS_NOT_FOUND, message: 'untitled editor is closed' } as const;

interface Form {
  readonly query: string;
  readonly isRegexp: boolean;
  readonly isCaseSensitive: boolean;
  readonly matchWholeWord: boolean;
  readonly filesToInclude: string;
  readonly filesToExclude: string;
  readonly useExcludeSettingsAndIgnoreFiles: boolean;
  readonly onlyOpenEditors: boolean;
  /** 上下文行开关(VSCode showContextToggle)与行数输入框的值。 */
  readonly contextOn: boolean;
  readonly contextValue: string;
  readonly showDetails: boolean;
}

function formOf(config: SearchEditorConfig): Form {
  return {
    query: config.query,
    isRegexp: config.isRegexp,
    isCaseSensitive: config.isCaseSensitive,
    matchWholeWord: config.matchWholeWord,
    filesToInclude: config.filesToInclude,
    filesToExclude: config.filesToExclude,
    useExcludeSettingsAndIgnoreFiles: config.useExcludeSettingsAndIgnoreFiles,
    onlyOpenEditors: config.onlyOpenEditors,
    // VSCode:行数框初值 = 设置的默认行数;配置里行数非 0 → 开关打开并填入
    contextOn: config.contextLines > 0,
    contextValue: String(config.contextLines > 0 ? config.contextLines : defaultSearchEditorContextLines()),
    showDetails: config.showIncludesExcludes,
  };
}

function contextLinesOf(f: Form): number {
  if (!f.contextOn) return 0;
  const n = Math.floor(Number(f.contextValue));
  return Number.isFinite(n) ? Math.max(0, Math.min(SEARCH_CONTEXT_LINES_MAX, n)) : 0;
}

/**
 * 超长查询 / 包含 / 排除(粘贴、打开 VSCode 存的 .code-search)同搜索视图在存储值上截到 IPC 上限:正则校验、头部、保存的文件与实际
 * 搜索用同一个值(只在发起搜索时截会把合法正则截成非法、校验却看的是截断前的,一直停在「搜索中」)。
 */
function clampForm(f: Form): Form {
  const query = clampSearchQuery(f.query);
  const filesToInclude = sliceCodeUnits(f.filesToInclude, SEARCH_GLOB_MAX);
  const filesToExclude = sliceCodeUnits(f.filesToExclude, SEARCH_GLOB_MAX);
  return query === f.query && filesToInclude === f.filesToInclude && filesToExclude === f.filesToExclude
    ? f
    : { ...f, query, filesToInclude, filesToExclude };
}

function configOf(f: Form): SearchEditorConfig {
  return {
    query: f.query,
    filesToInclude: f.filesToInclude,
    filesToExclude: f.filesToExclude,
    contextLines: contextLinesOf(f),
    matchWholeWord: f.matchWholeWord,
    isCaseSensitive: f.isCaseSensitive,
    isRegexp: f.isRegexp,
    useExcludeSettingsAndIgnoreFiles: f.useExcludeSettingsAndIgnoreFiles,
    showIncludesExcludes: f.showDetails,
    onlyOpenEditors: f.onlyOpenEditors,
  };
}

const regexErrorOf = (f: Form): string | null =>
  f.isRegexp && f.query !== ''
    ? regexSyntaxError(
        searchRegExpSource({ pattern: f.query, isRegex: true, wholeWord: f.matchWholeWord }),
        searchRegExpFlags(f.isCaseSensitive),
      )
    : null;

const STORE_OPTION: Readonly<Record<FindOption, 'isCaseSensitive' | 'matchWholeWord' | 'isRegexp'>> = {
  caseSensitive: 'isCaseSensitive',
  wholeWord: 'matchWholeWord',
  regex: 'isRegexp',
};

const MARK_DECORATION: Readonly<Record<SearchEditorMarkKind, Decoration>> = {
  file: Decoration.mark({ class: 'cm-search-editor-file' }),
  'match-prefix': Decoration.mark({ class: 'cm-search-editor-prefix cm-search-editor-match-prefix' }),
  'context-prefix': Decoration.mark({ class: 'cm-search-editor-prefix cm-search-editor-context-prefix' }),
  // 与编辑器查找同一底色 / 高对比度轮廓(code-editor-theme 的 .cm-searchMatch)
  match: Decoration.mark({ class: 'cm-searchMatch' }),
};

/** 结果区随界面语言的部分:CodeMirror 内建文案(查找面板等)与文本区名称。 */
const resultsLocaleExtensions = () => [codeMirrorPhrases(), codeMirrorContentLabel(translate('search_editor.results_label'))];

function decorationsOf(text: string, ranges: readonly { from: number; to: number }[]): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  for (const m of searchEditorMarks(text, ranges)) if (m.to > m.from) b.add(m.from, m.to, MARK_DECORATION[m.kind]);
  return b.finish();
}

/** 文件行用字符串色、行号前缀用常量色(VSCode search-result 语法);命中行前缀加粗、上下文行前缀淡化(search-result 扩展的装饰)。 */
const RESULTS_THEME = EditorView.theme({
  '.cm-search-editor-file': { color: 'var(--md-syntax-string)' },
  '.cm-search-editor-prefix': { color: 'var(--md-syntax-constant)' },
  '.cm-search-editor-match-prefix': { fontWeight: 'bold' },
  '.cm-search-editor-context-prefix': { opacity: '0.7' },
});

interface SearchEditorProps {
  readonly tabId: string;
  readonly filePath: string;
  readonly content: string;
}

let viewSeq = 0;

export function SearchEditor({ tabId, filePath, content }: SearchEditorProps) {
  const t = useT();
  const groupId = useEditorGroupId();
  const { resolved } = useTheme();
  const idPrefix = useId();
  const parsed = useMemo(() => parseSearchEditorContent(content), [content]);
  // 跑完一次搜索 +1:结果与原内容逐字相同时 parsed 不变,高亮也要重算(从磁盘打开的正则结果重新运行后恢复高亮)
  const [ranGen, setRanGen] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- ranGen 只为触发重算
  const matchRanges = useMemo(() => searchEditorHighlightRanges(parsed.text, parsed.config), [parsed, ranGen]);
  const [form, setFormState] = useState(() => clampForm(formOf(parsed.config)));
  const formRef = useRef(form);
  const [status, setStatus] = useState<
    { kind: 'idle' } | { kind: 'searching' } | { kind: 'no-workspace' } | { kind: 'error'; message: string }
  >({ kind: 'idle' });
  const queryRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  /** 本视图最后写进 tab 的内容:内容变化不是它 → 外部来的(另一编辑器组 / 外部修改重读 / 还原),表单随之重置。 */
  const lastWrittenRef = useRef(content);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const runRef = useRef<SearchEditorRun | null>(null);
  const slotRef = useRef('');
  if (slotRef.current === '') {
    viewSeq += 1;
    slotRef.current = `search-editor-view-${String(viewSeq)}`;
  }
  const textRef = useRef(parsed.text);
  textRef.current = parsed.text;
  const rangesRef = useRef(matchRanges);
  rangesRef.current = matchRanges;
  const themeCompartment = useRef(new Compartment());
  const decoCompartment = useRef(new Compartment());
  const localeCompartment = useRef(new Compartment());
  const locale = useLocale();
  const appliedLocaleRef = useRef(locale);
  // 结果是代码编辑器(VSCode SearchEditor 继承 AbstractTextCodeEditor):跟随 editor.wordWrap(变化时 reconfigure)、
  // editor.lineHeight、字号与字体缩放;行号不显示(VSCode search-result 扩展的语言默认 `[search-result]: editor.lineNumbers: off`,
  // 语言默认优先于全局 editor.lineNumbers)。
  const wrapCompartment = useRef(new Compartment());
  const wordWrap = useSettingValue(EDITOR_WORD_WRAP.id, EDITOR_WORD_WRAP.default);
  const wordWrapRef = useRef(wordWrap);
  wordWrapRef.current = wordWrap;
  // editor.scrollBeyondLastLine(同 CodeEditor;VSCode 搜索编辑器结果区沿用 editor.*):变化时 reconfigure
  const pastEndCompartment = useRef(new Compartment());
  const scrollBeyondLastLine = useSettingValue(EDITOR_SCROLL_BEYOND_LAST_LINE.id, EDITOR_SCROLL_BEYOND_LAST_LINE.default);
  const appliedScrollBeyondRef = useRef(scrollBeyondLastLine);
  // 光标样式 / 宽度 / 闪烁与制表符宽度(editor.cursor* / editor.tabSize)同代码编辑器,变化时 reconfigure
  //(BDD: src/__tests__/editor-cursor-options/、src/__tests__/search-editor/)
  const cursorCompartment = useRef(new Compartment());
  const cursorOptions = useEditorCursorOptions();
  const appliedCursorRef = useRef(cursorOptions);
  const tabSizeCompartment = useRef(new Compartment());
  const tabSize = clampTabSize(useSettingValue(EDITOR_TAB_SIZE.id, EDITOR_TAB_SIZE.default), EDITOR_TAB_SIZE.default);
  const appliedTabSizeRef = useRef(tabSize);
  // 缩进参考线与光标处单词的其它出现处高亮(editor.guides.indentation / editor.occurrencesHighlight)同代码编辑器、冲突比较
  //(VSCode SearchEditor 的结果编辑器带 WordHighlighterContribution),变化时 reconfigure
  const guidesCompartment = useRef(new Compartment());
  const guideIndentation = useSettingValue(EDITOR_GUIDES_INDENTATION.id, EDITOR_GUIDES_INDENTATION.default);
  const guideOccurrences = useSettingValue(EDITOR_OCCURRENCES_HIGHLIGHT.id, EDITOR_OCCURRENCES_HIGHLIGHT.default) !== 'off';
  const appliedGuidesRef = useRef({ indentation: guideIndentation, occurrences: guideOccurrences });
  const fontSize = useEditorFontSize();
  const fontStyle = useEditorFontStyle();
  const fontFamily = useSettingValue(EDITOR_FONT_FAMILY.id, EDITOR_FONT_FAMILY.default);
  const lineHeight = useSettingValue(EDITOR_LINE_HEIGHT.id, EDITOR_LINE_HEIGHT.default);
  useEditorMouseWheelZoom(resultsRef);

  const setForm = (raw: Form) => {
    const next = clampForm(raw);
    formRef.current = next;
    setFormState(next);
  };

  // 外部改了内容(不是本视图写的)→ 表单按新头部重置。例外:未保存的搜索编辑器只换了结果、头部未变(还原清空结果)→ 表单保持
  // 当前输入(VSCode SearchEditorInput.revert 无 backingUri 只清结果,不动配置;挂起的输入去抖照常按当前输入搜)。
  useEffect(() => {
    if (content === lastWrittenRef.current) return;
    const prev = parseSearchEditorContent(lastWrittenRef.current).config;
    lastWrittenRef.current = content;
    if (isUntitledPath(filePath) && JSON.stringify(prev) === JSON.stringify(parsed.config)) return;
    setForm(formOf(parsed.config));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);

  const runSearch = (resetCursor: boolean) => {
    clearTimeout(timerRef.current);
    timerRef.current = undefined;
    // VSCode doRunSearch:先取消在途搜索(进度随之停止),再看查询
    if (runRef.current !== null) {
      runRef.current.cancel();
      runRef.current = null;
      setStatus({ kind: 'idle' });
    }
    const f = formRef.current;
    const config = configOf(f);
    // 查询为空不搜、结果不动;非法正则不搜(查询框标红)
    if (config.query === '' || regexErrorOf(f) !== null) return;
    const root = useWorkspaceStore.getState().root;
    if (root === null) {
      setStatus({ kind: 'no-workspace' });
      return;
    }
    setStatus({ kind: 'searching' });
    const run = runSearchEditorSearch(config, root, slotRef.current);
    runRef.current = run;
    void run.done.then((outcome) => {
      if (runRef.current !== run) return;
      runRef.current = null;
      // 本视图当前在途的搜索结束 → 进度停止(VSCode finally searchOperation.stop);迟到的旧搜索在上面已返回
      setStatus({ kind: 'idle' });
      // 搜索期间输入又变了(VSCode onSearchComplete 比对配置)→ 丢弃,等新的搜索
      if (JSON.stringify(configOf(formRef.current)) !== JSON.stringify(config)) return;
      // 搜索期间换了文件夹 → 丢弃(旧根的结果写进来后,点结果按新根解析相对路径:打开新根下的同名文件或报不存在)
      if (useWorkspaceStore.getState().root !== root) return;
      if (outcome.kind === 'error') {
        setStatus({ kind: 'error', message: localizeErrorByCode(outcome.code, outcome.message) });
        return;
      }
      const text = serializeSearchResultForEditor(
        outcome.files,
        {
          results: (n) => translateCount('panels.search.result_count', n),
          files: (n) => translateCount('panels.search.file_count', n),
          noResults: translate('search_editor.no_results'),
          limitHit: translate('search_editor.limit_hit'),
        },
        outcome.limitHit,
      );
      const next = serializeSearchEditor(config, text);
      noteSearchEditorRun(config);
      setRanGen((g) => g + 1);
      const view = viewRef.current;
      const keepAt = view?.state.selection.main.head ?? 0;
      lastWrittenRef.current = next;
      const store = useEditorStore.getState();
      store.updateContent(tabId, next);
      // 未保存的搜索编辑器:写入结果不算修改(VSCode setDirty(!untitled))
      if (isUntitledPath(filePath)) store.markSaved(tabId, next);
      // 光标:新查询回到开头并滚到顶(VSCode resetCursor),改选项 / 上下文行保持原位
      requestAnimationFrame(() => {
        const v = viewRef.current;
        if (!v) return;
        const at = resetCursor ? 0 : Math.min(keepAt, v.state.doc.length);
        v.dispatch({ selection: EditorSelection.cursor(at) });
        if (resetCursor) v.scrollDOM.scrollTop = 0;
      });
    });
  };

  const schedule = (delay: number, resetCursor: boolean) => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => runSearch(resetCursor), delay);
  };

  const update = (patch: Partial<Form>, search: 'now' | 'debounced' | 'none', resetCursor = false) => {
    setForm({ ...formRef.current, ...patch });
    if (search === 'now') runSearch(resetCursor);
    else if (search === 'debounced') schedule(SEARCH_EDITOR_DEBOUNCE_MS, resetCursor);
  };

  const toggleContextLines = () => update({ contextOn: !formRef.current.contextOn }, 'now');
  const modifyContextLines = (increase: boolean) => {
    const current = Math.floor(Number(formRef.current.contextValue)) || 0;
    const modified = Math.max(0, Math.min(SEARCH_CONTEXT_LINES_MAX, current + (increase ? 1 : -1)));
    update({ contextOn: modified !== 0, contextValue: String(modified) }, 'now');
  };

  const openLocation = (loc: SearchEditorLocation, toSide: boolean) => {
    const target = toSide ? takeSideEditorGroup() : groupId;
    const name = basename(loc.path);
    const openOpts = target === undefined ? { preview: false } : { preview: false, groupId: target };
    // 无标题编辑器(`/Untitled-N`):切到该 tab 再定位(同搜索视图结果);已关闭 → 按「未找到」提示。手写的 `/Untitled-0` /
    // `/Untitled-01` / `/Untitled-` 等 VSCode relativePathToUri 同样认作无标题资源,但不会是任何已打开的无标题 → 同已关闭
    if (loc.path.startsWith(UNTITLED_PREFIX)) {
      const at = loc.line === undefined ? undefined : { line: loc.line, column: loc.column ?? 1 };
      void openFileOrNotify(
        () => (isUntitledPath(loc.path) ? openUntitledInEditor(loc.path, at, openOpts, { clampToDocument: true }) : Promise.resolve(UNTITLED_NOT_FOUND)),
        loc.path.slice('untitled:'.length),
      );
      return;
    }
    // 失败处理同资源管理器打开(不是 UTF-8 → 编码选择器;二进制 / 过大按界面语言提示)
    void openFileInEditorOrNotify(
      [
        loc.path,
        loc.line === undefined ? undefined : { line: loc.line, column: loc.column ?? 1 },
        openOpts,
        { clampToDocument: true },
      ],
      name,
    );
  };

  const locationAt = (view: EditorView, pos: number): SearchEditorLocation | null => {
    const line = view.state.doc.lineAt(pos);
    return searchEditorLocationAt(textRef.current, line.number - 1, pos - line.from, useWorkspaceStore.getState().root);
  };

  const focusNextResult = (reverse: boolean) => {
    const view = viewRef.current;
    if (!view) return;
    const range = nextMatchRange(rangesRef.current, view.state.selection.main.from, reverse);
    if (!range) return;
    view.dispatch({ selection: EditorSelection.range(range.from, range.to), effects: EditorView.scrollIntoView(range.from, { y: 'center' }) });
    view.focus();
    // VSCode iterateThroughMatches 的读屏提示:命中文本、所在行、文件
    const doc = view.state.doc;
    const line = doc.lineAt(range.from);
    let file = '';
    for (let n = line.number; n >= 1; n -= 1) {
      const text = doc.line(n).text;
      if (text !== '' && text[0] !== ' ') {
        file = text.slice(0, -1);
        break;
      }
    }
    announce(translate('search_editor.matched', { match: doc.sliceString(range.from, range.to), line: line.text, file }));
  };
  const handleRef = useRef({ focusNextResult, toggleContextLines, modifyContextLines, openLocation, locationAt });
  handleRef.current = { focusNextResult, toggleContextLines, modifyContextLines, openLocation, locationAt };

  // 结果视图:创建一次(tab 换了父组件按 key 重挂)
  useEffect(() => {
    const parent = resultsRef.current;
    if (!parent) return;
    const isMac = isMacRuntime();
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: textRef.current,
        extensions: [
          codeEditorBasicSetup,
          // 文本编辑器(VSCode 搜索编辑器是完整编辑器):查找 ⌘F / ⌘G、⌘D / ⌘L / 折叠等经命令注册表作用于获焦的结果视图
          //(codeEditorBasicSetup 已去掉这些键;只读 → 编辑类命令不执行)。查找面板同代码编辑器。
          textCommandTarget(),
          codeEditorFind,
          EditorState.readOnly.of(true),
          // 右键 = VSCode 编辑器右键菜单(只读:复制 / 命令面板;BDD: src/__tests__/edit-context-menu/)
          codeEditorContextMenuMarker,
          themeCompartment.current.of(codeEditorTheme(resolved)),
          RESULTS_THEME,
          EDITOR_LINE_LAYOUT_THEME,
          editorLineNumbersAttrs(false),
          wrapCompartment.current.of(editorWordWrap(wordWrapRef.current)),
          pastEndCompartment.current.of(editorScrollPastEnd(appliedScrollBeyondRef.current)),
          cursorCompartment.current.of(editorCursor(appliedCursorRef.current)),
          tabSizeCompartment.current.of(EditorState.tabSize.of(appliedTabSizeRef.current)),
          guidesCompartment.current.of(editorGuides(appliedGuidesRef.current)),
          stableViewport,
          // 内建文案 / 名称随界面语言重配(同 CodeEditor)
          localeCompartment.current.of(resultsLocaleExtensions()),
          decoCompartment.current.of(EditorView.decorations.of(decorationsOf(textRef.current, rangesRef.current))),
          // 状态栏「行 X，列 Y」取结果区(VSCode 状态栏取搜索编辑器的结果代码编辑器;结果一律 `\n` 换行)。BDD: src/__tests__/search-editor/
          EditorView.updateListener.of((update) => {
            if (update.selectionSet || update.docChanged) setEditorSelectionStatus(tabId, groupId, selectionStatusOf(update.state, 1));
          }),
          // Esc → 查询框(VSCode search.action.focusQueryEditorWidget,优先于取消选区;查找面板开着时 Esc 先关面板)
          Prec.high(
            keymap.of([
              {
                key: 'Escape',
                run: (v) => {
                  if (searchPanelOpen(v.state) || !queryRef.current) return false;
                  queryRef.current.focus();
                  return true;
                },
              },
            ]),
          ),
          EditorView.domEventHandlers({
            mousedown: (e, v) => {
              // ⌘ / Ctrl 单击 = 转到位置(VSCode 结果行转到定义、文件行打开链接)
              if (e.button !== 0 || !(isMac ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return false;
              const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
              const loc = pos === null ? null : handleRef.current.locationAt(v, pos);
              if (!loc) return false;
              e.preventDefault();
              handleRef.current.openLocation(loc, false);
              return true;
            },
            dblclick: (e, v) => {
              const behaviour = getStoredSettingValue(SEARCH_EDITOR_DOUBLE_CLICK.id) ?? SEARCH_EDITOR_DOUBLE_CLICK.default;
              if (behaviour === 'selectWord') return false;
              const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
              const loc = pos === null ? null : handleRef.current.locationAt(v, pos);
              if (!loc || pos === null) return false;
              v.dispatch({ selection: EditorSelection.cursor(pos) });
              handleRef.current.openLocation(loc, behaviour === 'openLocationToSide');
              return true;
            },
          }),
        ],
      }),
    });
    viewRef.current = view;
    setEditorSelectionStatus(tabId, groupId, selectionStatusOf(view.state, 1));
    // popout 弹出 / 收回只移 DOM:按所在文档重绑 root(同 CodeEditor;BDD: src/__tests__/editor-popout-root/)
    const rebindRoot = () => rebindCodeMirrorRoots(view.dom);
    rebindRoot();
    const unregisterRoot = registerEditorRootRebind(rebindRoot);
    return () => {
      unregisterRoot();
      clearEditorSelectionStatus(tabId, groupId);
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: themeCompartment.current.reconfigure(codeEditorTheme(resolved)) });
  }, [resolved]);

  // 界面语言切换 → 热替换内建文案与结果区名称(已打开的查找面板保持原文,关闭重开即新语言;同 CodeEditor)
  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedLocaleRef.current === locale) return;
    appliedLocaleRef.current = locale;
    view.dispatch({ effects: localeCompartment.current.reconfigure(resultsLocaleExtensions()) });
  }, [locale]);

  // 换行 / 字体 / 字号 / 行高变化前后视口顶部那一视觉行不动(同 CodeEditor;BDD: src/__tests__/editor-word-wrap-viewport/)
  const appliedWrapRef = useRef(wordWrap);
  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedWrapRef.current === wordWrap) return;
    appliedWrapRef.current = wordWrap;
    reconfigureKeepingViewport(view, wrapCompartment.current.reconfigure(editorWordWrap(wordWrap)));
  }, [wordWrap]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedScrollBeyondRef.current === scrollBeyondLastLine) return;
    appliedScrollBeyondRef.current = scrollBeyondLastLine;
    view.dispatch({ effects: pastEndCompartment.current.reconfigure(editorScrollPastEnd(scrollBeyondLastLine)) });
  }, [scrollBeyondLastLine]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedCursorRef.current === cursorOptions) return;
    appliedCursorRef.current = cursorOptions;
    view.dispatch({ effects: cursorCompartment.current.reconfigure(editorCursor(cursorOptions)) });
  }, [cursorOptions]);

  // 制表符宽度变了,含 tab 的行换行位置跟着变 → 保持视口顶部那一视觉行(同换行)
  useEffect(() => {
    const view = viewRef.current;
    if (!view || appliedTabSizeRef.current === tabSize) return;
    appliedTabSizeRef.current = tabSize;
    reconfigureKeepingViewport(view, tabSizeCompartment.current.reconfigure(EditorState.tabSize.of(tabSize)));
  }, [tabSize]);

  useEffect(() => {
    const view = viewRef.current;
    const applied = appliedGuidesRef.current;
    if (!view || (applied.indentation === guideIndentation && applied.occurrences === guideOccurrences)) return;
    appliedGuidesRef.current = { indentation: guideIndentation, occurrences: guideOccurrences };
    // 带上原选区:单词高亮只在选区 / 文档 / 视口变化时重算(同 CodeEditor)
    view.dispatch({
      effects: guidesCompartment.current.reconfigure(editorGuides(appliedGuidesRef.current)),
      selection: view.state.selection,
    });
  }, [guideIndentation, guideOccurrences]);

  // 字体族 / 行高 / 字号经 CSS 变量变化,CodeMirror 不一定察觉 → 重新量(同 CodeEditor)
  const appliedFontRef = useRef({ fontSize, fontFamily, lineHeight });
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const applied = appliedFontRef.current;
    appliedFontRef.current = { fontSize, fontFamily, lineHeight };
    if (applied.fontSize !== fontSize || applied.fontFamily !== fontFamily || applied.lineHeight !== lineHeight) {
      restoreTrackedViewport(view);
    }
    view.requestMeasure();
  }, [fontSize, fontFamily, lineHeight]);

  // 结果文本 / 高亮随 tab 内容更新
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const cur = view.state.doc.toString();
    view.dispatch({
      ...(cur === parsed.text ? {} : { changes: { from: 0, to: cur.length, insert: parsed.text } }),
      effects: decoCompartment.current.reconfigure(EditorView.decorations.of(decorationsOf(parsed.text, matchRanges))),
    });
  }, [parsed, matchRanges]);

  // 聚焦登记(打开后聚焦查询框;VSCode SearchEditor.focus)与 F4 句柄
  useEffect(() => {
    const offFocus = registerEditorFocus(tabId, () => queryRef.current?.focus(), groupId);
    const offHandle = registerSearchEditorHandle(tabId, groupId, {
      focusNextResult: (reverse) => handleRef.current.focusNextResult(reverse),
      resultView: () => viewRef.current,
    });
    return () => {
      offFocus();
      offHandle();
    };
  }, [tabId, groupId]);

  // 新开的搜索编辑器带查询 → 立即搜索;卸载取消在途搜索
  useEffect(() => {
    if (takeInitialSearch(tabId)) runSearch(true);
    return () => {
      clearTimeout(timerRef.current);
      runRef.current?.cancel();
      runRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onViewKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isImeComposing(e.nativeEvent)) return;
    const n = e.nativeEvent;
    const mac = isMacRuntime();
    // ⌥⌘L(mac)/ Alt+L:切换上下文行;Alt+= / Alt+-:增减行数
    const toggleKey = mac ? n.altKey && n.metaKey && !n.ctrlKey && !n.shiftKey : n.altKey && !n.ctrlKey && !n.metaKey && !n.shiftKey;
    const altOnly = n.altKey && !n.ctrlKey && !n.metaKey && !n.shiftKey;
    let handled = true;
    if (toggleKey && n.code === 'KeyL') handleRef.current.toggleContextLines();
    else if (altOnly && n.code === 'Equal') handleRef.current.modifyContextLines(true);
    else if (altOnly && n.code === 'Minus') handleRef.current.modifyContextLines(false);
    else {
      const option = e.target instanceof HTMLInputElement ? matchFindOptionHotkey(n) : null;
      if (option) update({ [STORE_OPTION[option]]: !formRef.current[STORE_OPTION[option]] } as Partial<Form>, 'now');
      else handled = false;
    }
    if (!handled) return;
    e.preventDefault();
    // 截住冒泡:同键的全局命令不再执行(焦点在搜索编辑器内时归它)
    e.stopPropagation();
  };

  const regexError = regexErrorOf(form);
  const searching = status.kind === 'searching';
  const message =
    regexError !== null
      ? t('editor.find.invalid_regex')
      : status.kind === 'no-workspace'
        ? t('quick_open.no_workspace')
        : status.kind === 'error'
          ? t('panels.search.failed', { reason: status.message })
          : null;
  // VSCode toggleRunAgainMessage:有查询而结果为空(新打开的、或存的文件没有结果)→「运行搜索」
  const showRunSearch = message === null && !searching && parsed.text === '' && form.query !== '';
  // a11y:错误行与内容同次出现(外层容器条件渲染,自身作 live region 多数读屏不播)→ 只静态显示,经常驻播报区 assertive
  // 播一次(VSCode 正则无效:InputBox 校验消息 showMessage → aria.alert;同一消息不重播)。每次搜索失败(新状态)再播。
  useAnnounceText(message, {
    politeness: 'assertive',
    docRef: queryRef,
    trigger: status.kind === 'error' ? status : undefined,
  });
  const detailsId = `${idPrefix}-details`;

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col bg-canvas text-fg" data-search-editor="" onKeyDown={onViewKeyDown}>
      <ProgressBar
        active={searching}
        delayMs={PROGRESS_DELAY_MS}
        aria-label={t('panels.search.searching')}
        className="absolute inset-x-0 top-0 z-10"
      />
      <div className="flex flex-col gap-1.5 border-b border-line px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <Input
            ref={queryRef}
            size="sm"
            value={form.query}
            // 打字到上限由输入框拒绝(同搜索视图);否则满额时在中间插字,存储值截断吞掉末尾字符、光标跳到末尾
            maxLength={MAX_SEARCH_QUERY_LEN}
            onChange={(e) => update({ query: e.target.value }, 'debounced', true)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || isImeComposing(e.nativeEvent) || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
              e.preventDefault();
              runSearch(true);
            }}
            placeholder={t('panels.search.query_label')}
            aria-label={t('panels.search.query_label')}
            aria-invalid={regexError !== null ? true : undefined}
            title={regexError ?? undefined}
            data-search-editor-query=""
            className="min-w-24 flex-1"
          />
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <FindOptionToggles
              values={{ caseSensitive: form.isCaseSensitive, wholeWord: form.matchWholeWord, regex: form.isRegexp }}
              onToggle={(option) => update({ [STORE_OPTION[option]]: !form[STORE_OPTION[option]] } as Partial<Form>, 'now')}
            />
            <Input
              size="sm"
              type="number"
              min={0}
              max={SEARCH_CONTEXT_LINES_MAX}
              value={form.contextValue}
              // VSCode:改行数(非 0)即打开开关;负数 → 0
              onChange={(e) => {
                const v = e.target.value.includes('-') ? '0' : e.target.value;
                update(v !== '0' && v !== '' ? { contextValue: v, contextOn: true } : { contextValue: v }, 'now');
              }}
              aria-label={t('search_editor.context_lines')}
              title={t('search_editor.context_lines')}
              data-search-editor-context=""
              className="w-12 shrink-0"
            />
            <IconButton
              size="xs"
              aria-label={t('search_editor.toggle_context_lines')}
              title={`${t('search_editor.toggle_context_lines')} (${isMacRuntime() ? '⌥⌘L' : 'Alt+L'})`}
              aria-pressed={form.contextOn}
              onClick={toggleContextLines}
              className="shrink-0"
            >
              <ContextLinesIcon size={14} />
            </IconButton>
            <IconButton
              size="xs"
              aria-label={t('panels.search.toggle_details')}
              title={t('panels.search.toggle_details')}
              aria-expanded={form.showDetails}
              aria-controls={form.showDetails ? detailsId : undefined}
              onClick={() => update({ showDetails: !form.showDetails }, 'none')}
              className="shrink-0"
            >
              <MoreActionsIcon size={14} />
            </IconButton>
          </div>
        </div>
        {form.showDetails && (
          <div id={detailsId} className="flex flex-col gap-1.5">
            <Input
              size="sm"
              value={form.filesToInclude}
              onChange={(e) => update({ filesToInclude: e.target.value }, 'debounced')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isImeComposing(e.nativeEvent)) runSearch(false);
              }}
              placeholder={t('panels.search.include_placeholder')}
              aria-label={t('panels.search.include_label')}
              title={t('panels.search.include_placeholder')}
            />
            <div className="flex min-w-0 items-center gap-1">
              <Input
                size="sm"
                value={form.filesToExclude}
                onChange={(e) => update({ filesToExclude: e.target.value }, 'debounced')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isImeComposing(e.nativeEvent)) runSearch(false);
                }}
                placeholder={t('panels.search.exclude_placeholder')}
                aria-label={t('panels.search.exclude_label')}
                title={t('panels.search.exclude_placeholder')}
                className="min-w-0 flex-1"
              />
              <IconButton
                size="xs"
                aria-label={t('panels.search.use_excludes_and_ignore_files')}
                title={t('panels.search.use_excludes_and_ignore_files')}
                aria-pressed={form.useExcludeSettingsAndIgnoreFiles}
                onClick={() => update({ useExcludeSettingsAndIgnoreFiles: !form.useExcludeSettingsAndIgnoreFiles }, 'now')}
                className="shrink-0"
              >
                <ExcludeIcon size={14} />
              </IconButton>
            </div>
          </div>
        )}
        {(message !== null || showRunSearch) && (
          <div className={`min-h-4 break-words text-xs ${message !== null ? 'text-error' : 'text-fg-dim'}`}>
            <span data-search-editor-message="">{message}</span>
            {showRunSearch && (
              // native:行内文字链接(VSCode「Run Search」链接),design Button 的内边距 / 底色不适用;复用语义 token(同搜索视图状态行)。
              <button
                type="button"
                className="cursor-pointer rounded-sm text-accent underline-offset-2 hover:underline"
                onClick={() => {
                  runSearch(true);
                  viewRef.current?.focus();
                }}
              >
                {t('search_editor.run_search')}
              </button>
            )}
          </div>
        )}
      </div>
      <div
        ref={resultsRef}
        aria-busy={searching || undefined}
        className="min-h-0 flex-1 overflow-hidden [&_.cm-editor]:h-full"
        style={fontStyle}
      />
    </div>
  );
}
