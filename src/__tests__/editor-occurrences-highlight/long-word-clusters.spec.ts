// BDD: editor-occurrences-highlight / 代理对 / 带组合符字符组成的超长「单词」同样不做光标处单词高亮(边界审计第 168 轮)
// BDD: editor-occurrences-highlight / 超长「单词」由代理对或带组合符的字符组成时,单词边界仍只在光标两侧有限范围内找
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { boundedWordAt } from '../../panels/Editor/codemirror-selection-match';

describe('光标处单词:超长单词的上限按码元 / 字素都生效', () => {
  it.each([
    ['扩展区汉字(代理对)', '𠀀'],
    ['NFD 带组合符的字母', 'e\u0301'],
    ['泰文辅音 + 声调', 'ก่'],
  ])('20MB 无分隔的一行 %s:光标在行中不应扫完整行(现约 1.2–1.6 秒,每次光标移动一遍)', (_name, unit) => {
    const state = EditorState.create({ doc: unit.repeat(10_000_000) });
    const start = performance.now();
    const word = boundedWordAt(state, 10_000_000);
    expect(performance.now() - start).toBeLessThan(300);
    expect(word).toBeNull();
  }, 60_000);
});
