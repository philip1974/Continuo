// @vitest-environment jsdom
// 含超长行(≥ 20000 字符,VSCode editor.maxTokenizationLineLength 默认值)的文档不做语法解析 / 着色:
// 6MB 单行 minified JS 每键 ~45ms 全花在语法解析上(同内容 .txt ~2ms)。BDD: README.md「超长行」。
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { language } from '@codemirror/language';
import { CodeEditor, languageDescriptionFor } from '../../panels/Editor/CodeEditor';
import {
  MAX_TOKENIZATION_LINE_LENGTH,
  hasLongLine,
  longLineStarts,
  textHasLongLine,
} from '../../panels/Editor/codemirror-long-line';
import { ThemeContext } from '../../theme/ThemeProvider';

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

  it('懒加载语言含超长行 → 不加载语言包;删掉长行后才加载并换上高亮', async () => {
    const desc = languageDescriptionFor('a.rb')!;
    const load = vi.spyOn(desc, 'load');
    const { view } = await mount('a.rb', `x = 1\n${long()}`);
    await act(async () => {});
    expect(load).not.toHaveBeenCalled();
    expect(languageName(view)).toBeUndefined();
    await act(async () => {
      view.dispatch({ changes: { from: view.state.doc.line(2).from, to: view.state.doc.length } });
    });
    await waitFor(() => expect(languageName(view)).toBe('ruby'));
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

  it('含超长行时改名换语言 → 仍为纯文本', async () => {
    const { view, rerender } = await mount('a.js', `${long()}\n`);
    rerender(<Editor fileName="a.ts" value={`${long()}\n`} />);
    await act(async () => {});
    expect(languageName(view)).toBeUndefined();
  });
});
