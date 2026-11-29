// @vitest-environment jsdom
// Diff / Patch 文件的语法高亮(对齐 VSCode 内置 diff 语言 extensions/diff;BDD: README.md)。
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { highlightingFor, language } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { CodeEditor, languageDescriptionFor } from '../../panels/Editor/CodeEditor';
import { tokenizeDiffLine, type DiffToken } from '../../panels/Editor/codemirror-diff-language';
import { diffTags } from '../../panels/Editor/codemirror-diff-tags';
import { codeEditorTheme } from '../../panels/Editor/code-editor-theme';
import { ThemeContext } from '../../theme/ThemeProvider';

vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => cleanup());

/** 整行只有一个 token 时的 scope(行内分段时取第一段)。 */
const scopeOf = (line: string): DiffToken | null => tokenizeDiffLine(line)[0]![1];

const PATCH = [
  'From 1234567 Mon Sep 17 00:00:00 2001',
  'From: A <a@example.com>',
  'Subject: [PATCH] fix',
  '---',
  'diff --git a/src/x.ts b/src/x.ts',
  'index 1234567..89abcde 100644',
  '--- a/src/x.ts',
  '+++ b/src/x.ts',
  '@@ -1,2 +1,2 @@ function f() {',
  ' context',
  '-old line',
  '+new line',
  '',
].join('\n');

describe('Diff 语言(VSCode extensions/diff:.diff / .patch / .rej)', () => {
  it.each(['change.diff', 'fix.patch', 'a.rej', 'FIX.PATCH', '/w/0001-x.patch'])('%s → diff(本仓移植的语法)', async (file) => {
    const desc = languageDescriptionFor(file);
    expect(desc?.name).toBe('diff');
    const support = await desc!.load();
    // 不是语言表里只看行首字符的旧式 diff 模式
    const state = EditorState.create({ doc: '--- a/x\n', extensions: [support] });
    expect(state.facet(language)?.name).toBe('diff');
    expect(scopeOf('--- a/x')).toBe('header');
  });

  it('文件头(meta.diff.header):diff --git / diff 命令行 / --- a/x / +++ b/x / *** a/x;不再被当成删除 / 新增', () => {
    for (const line of ['diff --git a/x b/x', 'diff -u a/x b/x', '--- a/x\t2026-01-01', '+++ b/x', '*** a/x']) {
      expect(scopeOf(line), line).toBe('header');
    }
    // `==== a#1 - b ====`(Perforce):两段都是文件头
    expect(tokenizeDiffLine('==== //d/a#1 - /l/a ====').map(([, s]) => s)).toEqual(['header', 'header']);
  });

  it('新增 / 删除 / 改动 / 注释行', () => {
    expect(scopeOf('+new')).toBe('inserted');
    expect(scopeOf('> new')).toBe('inserted');
    expect(scopeOf('+++')).toBe('inserted'); // 没有路径的 +++ 不是文件头
    expect(scopeOf('-old')).toBe('deleted');
    expect(scopeOf('< old')).toBe('deleted');
    expect(scopeOf('! changed')).toBe('changed');
    expect(scopeOf('# comment')).toBe('comment');
  });

  it('@@ 区间 / index / 分隔线 / Only in 有 scope 但 VSCode 默认主题不着色;邮件头与上下文行无 scope', () => {
    expect(tokenizeDiffLine('@@ -1,2 +1,2 @@ function f() {')).toEqual([
      ['@@ -1,2 +1,2 @@', 'range'],
      [' function f() {', null],
    ]);
    expect(scopeOf('12,14c12,14')).toBe('range');
    expect(scopeOf('--- 1,4 ----')).toBe('range');
    expect(scopeOf('index 1234567..89abcde 100644')).toBe('index');
    expect(scopeOf('---')).toBe('separator');
    expect(scopeOf('Only in a: b')).toBe('onlyIn');
    for (const line of ['From: A <a@example.com>', 'Subject: [PATCH] fix', ' context']) expect(scopeOf(line), line).toBeNull();
  });

  it.each(['dark', 'light', 'hcDark', 'hcLight'] as const)(
    '%s:渲染出的文件头 span 带文件头高亮类(不是删除 / 新增类),- / + 行分别带删除 / 新增类,@@ 与邮件头不着色',
    async (resolved) => {
      const utils = render(
        <ThemeContext.Provider value={{ mode: resolved, resolved, setMode: () => {} }}>
          <CodeEditor tabId={`/${resolved}.patch`} value={PATCH} fileName="x.patch" />
        </ThemeContext.Provider>,
      );
      await act(async () => {});
      const view = EditorView.findFromDOM(utils.container.querySelector<HTMLElement>('.cm-editor')!)!;
      await waitFor(() => expect(view.state.facet(language)?.name).toBe('diff'));
      const lineEl = (text: string): HTMLElement =>
        [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-line')].find((e) => e.textContent === text)!;
      const classesIn = (text: string): string[] =>
        [...lineEl(text).querySelectorAll('span')].flatMap((s) => [...s.classList]);
      const header = highlightingFor(view.state, [diffTags.header])!;
      const inserted = highlightingFor(view.state, [tags.inserted])!;
      const deleted = highlightingFor(view.state, [tags.deleted])!;
      expect(header).toBeTruthy();
      expect(new Set([header, inserted, deleted]).size).toBe(3);
      await waitFor(() => expect(classesIn('--- a/src/x.ts')).toContain(header));
      for (const text of ['diff --git a/src/x.ts b/src/x.ts', '--- a/src/x.ts', '+++ b/src/x.ts']) {
        expect(classesIn(text), text).toContain(header);
        expect(classesIn(text), text).not.toContain(deleted);
        expect(classesIn(text), text).not.toContain(inserted);
      }
      expect(classesIn('-old line')).toContain(deleted);
      expect(classesIn('+new line')).toContain(inserted);
      for (const text of ['@@ -1,2 +1,2 @@ function f() {', 'Subject: [PATCH] fix', 'index 1234567..89abcde 100644']) {
        // 行内别的装饰(括号配色等)不管,只看没有 diff 的三种着色
        for (const cls of [header, inserted, deleted]) expect(classesIn(text), text).not.toContain(cls);
      }
    },
  );

  it('文件头颜色取 --md-syntax-diff-header(四套主题各有值)', () => {
    for (const resolved of ['dark', 'light', 'hcDark', 'hcLight'] as const) {
      const state = EditorState.create({ extensions: [codeEditorTheme(resolved)] });
      expect(highlightingFor(state, [diffTags.header]), resolved).toBeTruthy();
      expect(highlightingFor(state, [diffTags.header])).not.toBe(highlightingFor(state, [tags.meta]));
    }
  });
});
