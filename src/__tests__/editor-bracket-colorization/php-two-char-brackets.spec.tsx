// @vitest-environment jsdom
// BDD: editor-bracket-colorization / PHP 的两字符左括号(属性 `#[`、字符串插值 `${`)与其右括号同色,不把右括号标成配不上。
//   场景:PHP 8 属性 `#[Attr(1)]`、双引号字符串 `"${b}"`(都是合法代码)。期望:`]` / `}` 不用 cm-bracket-unexpected;
//   `#[` 里的 `[` 与 `]` 是一对(VSCode php 括号表含 `[`,`#[` 是 meta.attribute 记号、括号按记号文本找到 `[`,与 `]` 配对着色,
//   属性参数的 `( )` 深一层);`"${b}"` 的 `}` 在 VSCode 里要么随 `{` 配对、要么整段是字符串不着色,不会单独标错。
//   现状:Lezer PHP 把 `#[` / `${` 解析成两字符记号,着色只认单字符括号,右括号找不到左括号 → 红色。(边界审计第 346 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { ensureSyntaxTree } from '@codemirror/language';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { useIndentationStore } from '../../panels/Editor/editor-indentation';

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
  useSettingsValuesStore.setState({ values: {} });
  useIndentationStore.setState({ byTab: new Map() });
});
afterEach(() => {
  useEditorStore.setState({ tabs: [] });
  cleanup();
});

const rendered = (view: EditorView): string[] =>
  [...view.contentDOM.querySelectorAll('[class*="cm-bracket-"]')].map(
    (el) => `${el.textContent}:${[...el.classList].find((c) => c.startsWith('cm-bracket-'))}`,
  );

async function open(p: string, content: string): Promise<EditorView> {
  useEditorStore.getState().openTab(createTab(p, content));
  render(<CodeEditor tabId={p} value={content} fileName={p.slice(p.lastIndexOf('/') + 1)} />);
  const view = useEditorStore.getState().viewRefs.get(p) as EditorView;
  // PHP 语言包异步加载:等到语法树里出现 PHP 节点再断言
  await waitFor(() => {
    ensureSyntaxTree(view.state, view.state.doc.length, 5000);
    act(() => view.dispatch({}));
    expect(rendered(view).length).toBeGreaterThan(0);
  });
  return view;
}

describe('PHP 两字符左括号', () => {
  it('属性 #[Attr(1)]:`]` 与 `#[` 的 `[` 配对,不标错;参数括号深一层', async () => {
    const view = await open('/w/a.php', '<?php\n#[Attr(1)]\nfunction f() {}\n');
    expect(rendered(view)).not.toContain(']:cm-bracket-unexpected');
    expect(rendered(view)).toContain('(:cm-bracket-2');
  });

  it('字符串插值 "${b}":`}` 不单独标错', async () => {
    const view = await open('/w/b.php', '<?php\n$s = "${b}";\nf(1);\n');
    expect(rendered(view)).not.toContain('}:cm-bracket-unexpected');
  });
});
