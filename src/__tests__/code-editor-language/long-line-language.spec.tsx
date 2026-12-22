// @vitest-environment jsdom
// 含超长行(≥ 20000 字符,VSCode editor.maxTokenizationLineLength 默认值)的文档不做语法解析 / 着色:
// 6MB 单行 minified JS 每键 ~45ms 全花在语法解析上(同内容 .txt ~2ms)。BDD: README.md「超长行」。
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { language } from '@codemirror/language';
import { CodeEditor, pickLanguage } from '../../panels/Editor/CodeEditor';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { formatDocument, languageIdOf } from '../../panels/Editor/codemirror-language-commands';
import { editorContextMenuKind } from '../../panels/Editor/codemirror-context-menu';
import { editorCopyData } from '../../panels/Editor/codemirror-clipboard';
import { toggleLineComment } from '../../panels/Editor/codemirror-comment-commands';
import {
  MAX_TOKENIZATION_LINE_LENGTH,
  hasLongLine,
  longLineStarts,
  textHasLongLine,
} from '../../panels/Editor/codemirror-long-line';
import { ThemeContext } from '../../theme/ThemeProvider';
import { clearEditorViewStates, renameEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
  getStoredSettingValue: () => undefined,
  useSettingsValuesStore: { subscribe: () => () => {} },
}));

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearEditorViewStates();
});

const MAX = MAX_TOKENIZATION_LINE_LENGTH;
const long = (n = MAX) => 'a'.repeat(n);

function Editor({ fileName, value }: { fileName: string; value: string }) {
  return (
    <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
      <CodeEditor tabId="/tab" value={value} fileName={fileName} />
    </ThemeContext.Provider>
  );
}

async function mount(fileName: string, value: string) {
  const utils = render(<Editor fileName={fileName} value={value} />);
  await act(async () => {});
  const el = utils.container.querySelector<HTMLElement>('.cm-editor')!;
  return { ...utils, view: EditorView.findFromDOM(el)! };
}

const languageName = (view: EditorView): string | undefined => view.state.facet(language)?.name;

describe('超长行判定', () => {
  it('上限同 VSCode editor.maxTokenizationLineLength 默认 20000', () => {
    expect(MAX).toBe(20000);
  });

  it('textHasLongLine:任一行(不含换行符)达到上限即为真;LF / CRLF / CR 都按行分', () => {
    expect(textHasLongLine('')).toBe(false);
    expect(textHasLongLine(long(MAX - 1))).toBe(false);
    expect(textHasLongLine(long())).toBe(true);
    expect(textHasLongLine(`x\n${long(MAX - 1)}\r\ny`)).toBe(false);
    expect(textHasLongLine(`x\r\n${long()}\r\ny`)).toBe(true);
    expect(textHasLongLine(`${long(MAX - 1)}\r${long(MAX - 1)}`)).toBe(false);
    expect(textHasLongLine(`a\n\n${long()}`)).toBe(true);
  });

  it('状态字段随编辑增量更新:新长出 / 删掉 / 合并成长行都跟上,另一处长行还在时仍为真', () => {
    let s = EditorState.create({ doc: `a\n${long(MAX - 1)}\nb\n${long()}`, extensions: longLineStarts });
    expect(hasLongLine(s)).toBe(true);
    // 删掉第 4 行的长行
    s = s.update({ changes: { from: s.doc.line(4).from, to: s.doc.line(4).to } }).state;
    expect(hasLongLine(s)).toBe(false);
    // 第 2 行再长一个字符
    s = s.update({ changes: { from: s.doc.line(2).to, insert: 'z' } }).state;
    expect(hasLongLine(s)).toBe(true);
    // 另一处也变长,再删掉第一处 → 仍为真
    s = s.update({ changes: { from: s.doc.line(3).to, insert: long() } }).state;
    s = s.update({ changes: { from: s.doc.line(2).from, to: s.doc.line(2).to } }).state;
    expect(hasLongLine(s)).toBe(true);
    s = s.update({ changes: { from: s.doc.line(3).from, to: s.doc.line(3).to } }).state;
    expect(hasLongLine(s)).toBe(false);
    // 两行各一半,删掉中间的换行合并成长行
    s = EditorState.create({ doc: `${long(MAX / 2)}\n${long(MAX / 2)}`, extensions: longLineStarts });
    expect(hasLongLine(s)).toBe(false);
    s = s.update({ changes: { from: MAX / 2, to: MAX / 2 + 1 } }).state;
    expect(hasLongLine(s)).toBe(true);
  });
});

describe('含超长行的代码文件不挂语法解析', () => {
  it('打开时含 ≥ 20000 字符的行 → 纯文本(无语言);19999 字符照常 TypeScript', async () => {
    const a = await mount('a.ts', `const x = 1;\n${long()}\n`);
    expect(languageName(a.view)).toBeUndefined();
    cleanup();
    const b = await mount('b.ts', `const x = 1;\n${long(MAX - 1)}\n`);
    expect(languageName(b.view)).toBe('typescript');
  });

  it('懒加载语言含超长行 → 加载语言包只取语言身份与语言数据(注释符等),不挂解析;删掉长行后换上高亮', async () => {
    const { view } = await mount('a.go', `x := 1\n${long()}`);
    await waitFor(() => expect(languageIdOf(view)).toBe('go'));
    expect(languageName(view)).toBeUndefined();
    view.dispatch({ selection: { anchor: 0 } });
    toggleLineComment(view);
    expect(view.state.doc.line(1).text).toBe('// x := 1');
    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.line(2).from, to: view.state.doc.length } });
    });
    await waitFor(() => expect(languageName(view)).toBe('go'));
    expect(languageIdOf(view)).toBe('go');
  });

  it('编辑中粘贴出超长行 → 去掉语法解析;删到上限以下 → 恢复', async () => {
    const { view } = await mount('a.js', 'let a = 1;\n');
    expect(languageName(view)).toBe('javascript');
    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: long() } });
    });
    expect(languageName(view)).toBeUndefined();
    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.length - 1, to: view.state.doc.length } });
    });
    expect(languageName(view)).toBe('javascript');
  });

  // 认语言的第一行是打开时内容的(VSCode 模型的语言在创建时定下):此前超长行出现 / 消失时按此刻文档的第一行重认,删掉 shebang 后语言丢了
  it('按 shebang 认出的语言:删掉 shebang 后出现 / 删掉超长行,语言身份不变', async () => {
    const { view } = await mount('/p/run', '#!/bin/bash\necho hi\n');
    await waitFor(() => expect(languageIdOf(view)).toBe('shell'));
    await act(async () => {
      view.dispatch({ changes: { from: 0, to: view.state.doc.line(2).from } });
    });
    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: long() } });
    });
    await waitFor(() => expect(languageIdOf(view)).toBe('shell'));
    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.length - MAX, to: view.state.doc.length } });
    });
    await waitFor(() => expect(languageName(view)).toBe('shell'));
    expect(languageIdOf(view)).toBe('shell');
  });

  // 切 tab = 重挂载(EditorPanel key={tab id}):语言沿用 tab 首次挂载时认的,不按此刻内容的第一行重认
  it('按 shebang 认出的语言:删掉 shebang、切走再切回 → 语言不变;无语言的补上 shebang 切回 → 仍纯文本', async () => {
    const a = await mount('/p/run', '#!/usr/bin/env node\nconsole.log(1)\n');
    await waitFor(() => expect(languageIdOf(a.view)).toBe('javascript'));
    a.view.dispatch({ changes: { from: 0, to: a.view.state.doc.line(2).from } });
    const now = a.view.state.doc.toString();
    a.unmount();
    const b = await mount('/p/run', now);
    await act(async () => {});
    expect(languageIdOf(b.view)).toBe('javascript');
    b.unmount();
    clearEditorViewStates();
    const c = await mount('/p/run', 'echo hi\n');
    expect(languageIdOf(c.view)).toBe('plaintext');
    c.unmount();
    const d = await mount('/p/run', '#!/bin/bash\necho hi\n');
    await act(async () => {});
    expect(languageIdOf(d.view)).toBe('plaintext');
  });

  // 改名 / 另存为:按新文件名与此刻内容重认(VSCode 按新资源新建模型),不沿用旧 id 记的首行
  it('a.py 顶部补上 shebang 后改名为无扩展名的 a → 按此刻首行认成 Shell', async () => {
    const mountAs = async (path: string, value: string) => {
      const utils = render(
        <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
          <CodeEditor tabId={path} value={value} fileName={path} />
        </ThemeContext.Provider>,
      );
      await act(async () => {});
      return { ...utils, view: EditorView.findFromDOM(utils.container.querySelector<HTMLElement>('.cm-editor')!)! };
    };
    const a = await mountAs('/p/a.py', 'import os\n');
    a.view.dispatch({ changes: { from: 0, insert: '#!/bin/bash\n' } });
    const now = a.view.state.doc.toString();
    a.unmount();
    renameEditorViewStates([['/p/a.py', '/p/a']], () => []);
    const b = await mountAs('/p/a', now);
    await waitFor(() => expect(languageIdOf(b.view)).toBe('shell'));
  });

  // VSCode textFileEditorModelManager 的 move:新名字(非 .txt)认成纯文本、改名前不是 → 沿用改名前的语言(上轮改名不再沿用首行后,
  // 删掉 shebang 的 /p/run 改名为 run2 成了纯文本)
  it('改名后新名字认成纯文本 → 沿用改名前的语言;改成 .txt 不沿用', async () => {
    const mountAs = async (path: string, value: string) => {
      const utils = render(
        <ThemeContext.Provider value={{ mode: 'dark', resolved: 'dark', setMode: () => {} }}>
          <CodeEditor tabId={path} value={value} fileName={path} />
        </ThemeContext.Provider>,
      );
      await act(async () => {});
      return { ...utils, view: EditorView.findFromDOM(utils.container.querySelector<HTMLElement>('.cm-editor')!)! };
    };
    const run = await mountAs('/p/run', '#!/bin/bash\necho hi\n');
    await waitFor(() => expect(languageIdOf(run.view)).toBe('shell'));
    run.view.dispatch({ changes: { from: 0, to: '#!/bin/bash\n'.length } });
    const now = run.view.state.doc.toString();
    run.unmount();
    renameEditorViewStates([['/p/run', '/p/run2']], () => []);
    const run2 = await mountAs('/p/run2', now);
    await waitFor(() => expect(languageIdOf(run2.view)).toBe('shell'));
    run2.unmount();
    // 再改一次名仍沿用
    renameEditorViewStates([['/p/run2', '/p/run3']], () => []);
    const run3 = await mountAs('/p/run3', now);
    await waitFor(() => expect(languageIdOf(run3.view)).toBe('shell'));
    run3.unmount();
    renameEditorViewStates([['/p/run3', '/p/run.txt']], () => []);
    const txt = await mountAs('/p/run.txt', now);
    await act(async () => {});
    expect(languageIdOf(txt.view)).toBe('plaintext');
    txt.unmount();
    // 后台连改两次名(中间没挂载):run3 → run.py → run4 取中间名字认出的 Python(VSCode 第一次 move 后模型已是 Python)
    renameEditorViewStates([['/p/run.txt', '/p/r']], () => []);
    const r = await mountAs('/p/r', '#!/bin/bash\n');
    await waitFor(() => expect(languageIdOf(r.view)).toBe('shell'));
    r.view.dispatch({ changes: { from: 0, to: r.view.state.doc.length, insert: 'x\n' } });
    r.unmount();
    renameEditorViewStates([['/p/r', '/p/r.py']], () => []);
    renameEditorViewStates([['/p/r.py', '/p/r4']], () => []);
    const r4 = await mountAs('/p/r4', 'x\n');
    await waitFor(() => expect(languageIdOf(r4.view)).toBe('python'));
    r4.unmount();
    // 另存为(只换发起组,「任意组」条目留给原 tab):新名字认成纯文本 → 沿用源的语言(VSCode doSaveAsTextFile)
    renameEditorViewStates([['/p/r4', '/p/r5']], () => [], () => true, true);
    const r5 = await mountAs('/p/r5', 'x\n');
    await waitFor(() => expect(languageIdOf(r5.view)).toBe('python'));
    r5.unmount();
    // 另存成 .txt 同样沿用(.txt 例外只属于改名)
    renameEditorViewStates([['/p/r5', '/p/r5.txt']], () => [], undefined, true);
    const r6 = await mountAs('/p/r5.txt', 'x\n');
    await waitFor(() => expect(languageIdOf(r6.view)).toBe('python'));
    r6.unmount();
    const py = await mountAs('/p/b.py', 'import os\n');
    py.unmount();
    renameEditorViewStates([['/p/b.py', '/p/b']], () => []);
    const b = await mountAs('/p/b', 'import os\n');
    await waitFor(() => expect(languageIdOf(b.view)).toBe('python'));
  });

  it('含超长行时改名换语言 → 仍为纯文本', async () => {
    const { view, rerender } = await mount('a.js', `${long()}\n`);
    rerender(<Editor fileName="a.ts" value={`${long()}\n`} />);
    await act(async () => {});
    expect(languageName(view)).toBeUndefined();
    expect(languageIdOf(view)).toBe('typescript');
  });
});

// 第一百八十四轮 A1 复审:超长行模式曾整篇换成空语言,语言身份一起丢了 —— 格式化 / ⌘/ / 同形字都按纯文本处理
describe('含超长行时只去掉语法解析,语言身份与语言包的语言数据照留', () => {
  const plainView = (fileName: string, doc: string, longLine = true) => {
    const parent = document.body.appendChild(document.createElement('div'));
    return new EditorView({
      state: EditorState.create({ doc, extensions: [codeEditorBasicSetup, pickLanguage(fileName, undefined, undefined, longLine)] }),
      parent,
    });
  };

  it('JSON:语言仍是 json —— 右键有「格式化文档」,格式化可用;复制元数据带语言名', async () => {
    const { view } = await mount('a.json', `{"a":[${'1,'.repeat(MAX / 2)}1]}`);
    expect(languageName(view)).toBeUndefined();
    expect(languageIdOf(view)).toBe('json');
    expect(editorContextMenuKind(view)).toBe('code-format');
    expect(editorCopyData(view.state).meta.mode).toBe('json');
    expect(formatDocument(view)).toBe(true);
    expect(view.state.doc.line(2).text.trim()).toBe('"a": [');
  });

  it.each([
    ['a.js', 'let a = 1;', '// let a = 1;'],
    ['a.ts', 'let a = 1;', '// let a = 1;'],
    ['a.css', 'a {}', '/* a {} */'],
    ['a.html', '<p></p>', '<!-- <p></p> -->'],
  ])('⌘/ 按该语言的注释符:%s', (fileName, line, commented) => {
    const view = plainView(fileName, `${line}\n${long()}`);
    expect(view.state.facet(language)).toBeNull();
    expect(toggleLineComment(view)).toBe(true);
    expect(view.state.doc.line(1).text).toBe(commented);
    view.destroy();
  });

  it('代码文件照样给同形字加框、显示 LRM / RLM 占位;纯文本 / Markdown 仍不标', () => {
    const boxes = (v: EditorView) => [...v.contentDOM.querySelectorAll('.cm-ambiguousChar')].map((e) => e.textContent);
    const js = plainView('a.js', `const pаssword = "‏";\n${long()}`); // а = U+0430
    expect(boxes(js)).toEqual(['а']);
    expect(js.contentDOM.querySelectorAll('.cm-specialChar')).toHaveLength(1);
    js.destroy();
    for (const name of ['a.txt', 'a.md']) {
      const prose = plainView(name, `pаssword‏\n${long()}`);
      expect(boxes(prose)).toEqual([]);
      expect(prose.contentDOM.querySelectorAll('.cm-specialChar')).toHaveLength(0);
      prose.destroy();
    }
  });

  it('正常文件不变:语言身份取自挂着的语言', () => {
    const view = plainView('a.json', '{}', false);
    expect(view.state.facet(language)?.name).toBe('json');
    expect(languageIdOf(view)).toBe('json');
    view.destroy();
    const txt = plainView('a.txt', 'x', false);
    expect(languageIdOf(txt)).toBe('plaintext');
    txt.destroy();
  });
});
