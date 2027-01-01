// @vitest-environment jsdom
// BDD: editor-language-config / 大文件里 `// #region` … `// #endregion` 完整包在类体(括号块)里、区域跨过语法树已解析到的位置
// (CodeMirror 后台解析只到视口后约 10 万字符就停)。期望:标记行照样可折叠成整个区域 —— 未解析完的语法树里类体节点被截在解析
// 前沿,不是真的在 endregion 之前结束,不能据此判定交叉而丢掉区域。VSCode:标记区域与语法折叠按完整文件计算,包在类体里的区域
// 始终可折叠;CodeMirror 自己的 syntaxFolding 也不信任止于解析前沿的未完成节点。(边界审计第 299 轮,2b92b7ef1 引入)
import { describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { foldable, forceParsing, syntaxTree } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, pickLanguage } from '../../panels/Editor/CodeEditor';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

describe('editor-language-config / 语法树未解析完时的标记折叠', () => {
  it.each(['a.ts', 'a.css', 'a.json'])('%s:类体 / 块里的大区域在语法树只解析了前一段时仍可折叠', async (file) => {
    await languageDescriptionFor(file)?.load();
    const lines =
      file === 'a.css'
        ? ['a {', '  /* #region */', ...Array.from({ length: 3000 }, (_, i) => `  --c${i}: red;`), '  /* #endregion */', '}']
        : file === 'a.json'
          ? ['{', '  // region', ...Array.from({ length: 3000 }, (_, i) => `  "k${i}": 1,`), '  "z": 2', '  // endregion', '}']
          : ['class Big {', '  // #region', ...Array.from({ length: 3000 }, (_, i) => `  m${i}(): number { return ${i}; }`), '  // #endregion', '}'];
    const doc = lines.join('\n');
    const view = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: EditorState.create({ doc, extensions: [codeEditorBasicSetup, pickLanguage(file)] }),
    });
    // 模拟后台解析停在中途:只解析前 8000 字符
    forceParsing(view, 8000, 5000);
    expect(syntaxTree(view.state).length).toBeLessThan(doc.length);
    const start = view.state.doc.line(2);
    const end = view.state.doc.line(view.state.doc.lines - 1);
    expect(foldable(view.state, start.from, start.to)).toEqual({ from: start.to, to: end.to });
    view.destroy();
  });
});
