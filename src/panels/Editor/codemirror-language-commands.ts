// 语言功能类编辑器命令的 CodeMirror 实现(引擎 chunk;命令表见 editor-text-commands,经 codemirror-text-commands 的 RUNNERS 登记):
// - 格式化文档(editor.action.formatDocument,⇧⌥F):JSON(含 jsonc)按当前缩进单位(indentUnit)重排空白,一次撤销;语法错误 →
//   提示且不改文档;其它语言 → 提示「没有格式化程序」(VSCode formatDocument.none 的文案)。
// - 转到定义(F12):TS / JS 文件接语言服务(见 codemirror-go-to-definition;BDD: src/__tests__/editor-go-to-definition/);
//   其它文件没有语言服务 → 按 VSCode 无结果时的文案提示,不再静默。
// - 重命名 / 快速修复(F2 / ⌘.):本项目没有对应的语言服务功能 → 按 VSCode 无结果时的文案提示。
// - 下一个问题(F8):跳到下一个诊断(CodeMirror lint 的 nextDiagnostic,⇧⌘M 的面板同源);没有诊断 → 提示。
// - 触发建议(⌃Space / ⌘I):CodeMirror 补全的 startCompletion(⌃Space 同时仍在补全扩展自带的键表里,同一命令;只读视图里两处都不弹,
//   见 codemirror-basic-setup 的 readOnlyCompletionTriggerGuard 与 codemirror-text-commands 的 WRITABLE_ONLY)。
//   这两个 CodeMirror 命令按键从 basicSetup 键表里取(@codemirror/lint 不是本项目的直接依赖;autocomplete 后来为 Emmet 片段成了直接依赖,
//   这里仍沿用取法)。
// - 扩展 / 收缩选区(VSCode smartSelect,mac ⌃⇧⌘→ / ⌃⇧⌘←):第一次扩展时按光标算出候选序列(子词 → 单词 → 字符串内部 /
//   括号内部 → 连括号 / 语法父节点 …,见 codemirror-smart-select),之后扩展 / 收缩在序列里前后移动(中间有别的选区变化 /
//   编辑 → 序列作废,同 VSCode)。
// BDD: src/__tests__/editor-language-commands/

import { basicSetup } from 'codemirror';
import { keymap, type Command, type EditorView } from '@codemirror/view';
import { Annotation, EditorSelection, EditorState, StateField, type Extension, type SelectionRange } from '@codemirror/state';
import { indentUnit } from '@codemirror/language';
import { languageIdentity } from './codemirror-long-line';
import { notify } from '@/notifications/notify';
import { t } from '@/i18n';
import { formatJson, jsonTooDeepToFormat } from './json-format';
import { documentChanges, minimalChange } from './minimal-change';
import { revealDefinitionWithService } from './codemirror-go-to-definition';
import { moveInChain, selectionChains } from './codemirror-smart-select';

/** 语言名(VSCode languageId 的近似):Markdown 源码模式的 frontmatter 包装语言按 markdown;纯文本 plaintext。 */
export function languageIdOf(view: EditorView): string {
  const name = languageIdentity(view.state)?.name;
  if (!name) return 'plaintext';
  return name === 'yaml-frontmatter' ? 'markdown' : name;
}

// 格式化结果按细粒度差异(行级差异后行内细化到字符)多段套用,一次派发一个撤销步:各段之间的光标 / 选区、同一文档其它编辑器组的
// 光标与视口都按段映射、留在原内容处(VSCode formatDocumentWithProvider 先经 computeMoreMinimalEdits 求更小的编辑再
// FormattingEdit.execute;单段「去公共前后缀」在几乎每行都改时覆盖全文,光标被甩到首个改动处 / 别组被甩到末尾,第 262 轮审计)。
// 原文或格式化结果超过 FORMAT_DIFF_LIMIT → 不求差异,单段套用(第 263 轮:2.3 MB JSON 每行都改约 22 万段,格式化 / 撤销明显变慢)。

/**
 * 格式化求细粒度差异的上限(字符数)。
 * Ported from microsoft/vscode src/vs/editor/common/services/editorWebWorker.ts(`EditorWorker._diffLimit` 与
 * `$computeMoreMinimalEdits`:编辑的原文或新文长于它 → 原样套用,不再求更小的编辑)。
 */
export const FORMAT_DIFF_LIMIT = 100_000;

export const formatDocument: Command = (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  const lang = languageIdOf(view);
  if (lang !== 'json') {
    notify.info(t('editor.format.no_formatter', { name: lang }));
    return false;
  }
  const doc = state.doc.toString();
  const formatted = formatJson(doc, state.facet(indentUnit));
  if (formatted === null) {
    notify.warn(t(jsonTooDeepToFormat(doc, state.facet(indentUnit)) ? 'editor.format.json_too_deep' : 'editor.format.json_syntax_error'));
    return false;
  }
  if (formatted === doc) return true;
  const changes =
    Math.max(doc.length, formatted.length) > FORMAT_DIFF_LIMIT
      ? [minimalChange(doc, formatted) ?? { from: 0, to: doc.length, insert: formatted }]
      : documentChanges(doc, formatted);
  view.dispatch({ changes, userEvent: 'input.format', scrollIntoView: true });
  return true;
};

/** 光标处的单词(VSCode「No definition found for 'foo'」里的 foo);不在单词上 → undefined。 */
function wordAtCursor(view: EditorView): string | undefined {
  const range = view.state.wordAt(view.state.selection.main.head);
  return range ? view.state.sliceDoc(range.from, range.to) : undefined;
}

export const renameSymbol: Command = () => {
  notify.info(t('editor.rename.no_result'));
  return false;
};

export const revealDefinition: Command = (view) => {
  if (revealDefinitionWithService(view)) return true;
  const word = wordAtCursor(view);
  notify.info(word === undefined ? t('editor.definition.none') : t('editor.definition.none_for', { name: word }));
  return false;
};

export const quickFix: Command = () => {
  notify.info(t('editor.quick_fix.none'));
  return false;
};

/** basicSetup 键表里某键的命令(CodeMirror 自带;找不到 → 抛错,升级 codemirror 包时由规范发现)。 */
function basicSetupCommand(key: string): Command {
  const run = EditorState.create({ extensions: basicSetup })
    .facet(keymap)
    .flat()
    .find((b) => b.key === key)?.run;
  if (!run) throw new Error(`basicSetup has no ${key} binding`);
  return run;
}

/** CodeMirror lint 的 nextDiagnostic(basicSetup 的 F8)。 */
export const nextDiagnosticCommand: Command = basicSetupCommand('F8');
/** CodeMirror 补全的 startCompletion(basicSetup 的 Ctrl-Space)。 */
export const startCompletionCommand: Command = basicSetupCommand('Ctrl-Space');

export const nextProblem: Command = (view) => {
  if (nextDiagnosticCommand(view)) return true;
  notify.info(t('editor.problems.none'));
  return false;
};

// ---- 扩展 / 收缩选区 ----

/** 各选区的扩展链与当前位置(VSCode SmartSelectController._state)。 */
interface SmartSelectState {
  readonly chains: readonly (readonly SelectionRange[])[];
  readonly index: readonly number[];
  /** 开始时主选区是第几条链:合并后的选区下标与链的下标对不上,每一步都按它定主选区。 */
  readonly main: number;
}

const smartSelectStep = Annotation.define<SmartSelectState>();

/** 扩展 / 收缩期间的状态;其它选区变化 / 文档修改 → 作废(VSCode 监听光标变化丢弃 _state)。 */
const smartSelectState = StateField.define<SmartSelectState | null>({
  create: () => null,
  update(value, tr) {
    const step = tr.annotation(smartSelectStep);
    if (step) return step;
    return tr.docChanged || tr.selection ? null : value;
  },
});

function runSmartSelect(view: EditorView, forward: boolean): boolean {
  const { state } = view;
  const current =
    state.field(smartSelectState, false) ??
    ({
      chains: selectionChains(state, state.selection.ranges),
      index: state.selection.ranges.map(() => 0),
      main: state.selection.mainIndex,
    } as const);
  const index = current.chains.map((chain, i) => moveInChain(chain, current.index[i]!, forward));
  // 主选区跟着开始时那条链(合并后 state.selection.mainIndex 是合并后的下标,不能拿来指链:此前缩回后主光标换成了第一个)
  const selection = EditorSelection.create(
    current.chains.map((chain, i) => chain[index[i]!]!),
    Math.min(current.main, current.chains.length - 1),
  );
  if (selection.eq(state.selection)) return false;
  view.dispatch({
    selection,
    annotations: smartSelectStep.of({ chains: current.chains, index, main: current.main }),
    scrollIntoView: true,
    userEvent: 'select',
  });
  return true;
}

export const expandSelection: Command = (view) => runSmartSelect(view, true);
export const shrinkSelection: Command = (view) => runSmartSelect(view, false);

/** CodeEditor 的扩展:扩展 / 收缩选区的状态。 */
export const languageCommandsExtension: Extension = smartSelectState;
