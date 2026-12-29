// @vitest-environment jsdom
// BDD: editor-language-config / 语言给不出缩进(纯文本 / Shell)时,光标在一对括号之间、光标后隔着空白才是右括号(`f(  |  )`、
//   `a { |  }`)回车 → 同样拆成三行,右括号单独一行、保持本行缩进(JS 有语法树时 `f(  |  )` 已拆成三行)。VSCode OnEnterSupport 括号规则:
//   beforeEnterText 匹配 `\(\s*$`、afterEnterText 匹配 `^\s*\)` → IndentAction.IndentOutdent
//  (src/vs/editor/common/languages/supports/onEnter.ts)。须加入 vitest.config.ts CODEMIRROR_PATCHED_INCLUDE。(边界审计第 305 轮)
import { describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { ensureSyntaxTree, indentUnit } from '@codemirror/language';
import { insertNewlineAndIndent } from '@codemirror/commands';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';
import { firstLineOf } from '../../panels/Editor/vscode-language-config';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
}));

async function enter(file: string, marked: string): Promise<string[]> {
  const at = marked.indexOf('|');
  const doc = marked.slice(0, at) + marked.slice(at + 1);
  const firstLine = firstLineOf(doc);
  await languageDescriptionFor(file, firstLine)?.load();
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(at),
    extensions: [pickLanguage(file, undefined, firstLine), indentUnit.of('    '), codeEditorBasicSetup],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const view = new EditorView({ state, parent: document.body });
  expect(insertNewlineAndIndent(view)).toBe(true);
  const out = view.state.doc.toString().split('\n');
  view.destroy();
  return out;
}

describe('语言无缩进时,光标后隔着空白才是右括号:回车拆成三行', () => {
  it.each([
    ['a.txt', 'f(  |  )', ')'],
    ['a.sh', '  a { |  }', '  }'],
  ])('%s %j', async (file, marked, closing) => {
    const lines = await enter(file, marked);
    expect(lines).toHaveLength(3);
    expect(lines[1]!.trim()).toBe('');
    expect(lines[2]).toBe(closing);
  });
});
