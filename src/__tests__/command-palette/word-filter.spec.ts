import { describe, it, expect } from 'vitest';
import { matchesWordFilter, wordFilterIndices } from '../../plugins/command-palette/word-filter';
import { cpuMs } from '../_helpers/cpu-time';

// VSCode commandsQuickAccess WORD_FILTER = or(matchesBaseContiguousSubString, matchesWords)(用例取自 filters.test.ts 的 matchesWords 段)。
describe('matchesWordFilter(连续子串或按词首匹配;入参均已小写)', () => {
  it('连续子串命中', () => {
    expect(matchesWordFilter('save', 'file: save as…')).toBe(true);
    expect(matchesWordFilter('ave', 'file: save')).toBe(true);
    expect(matchesWordFilter('', 'anything')).toBe(true);
  });

  it('按词:每段是某个词的开头,词按序(「gp」/「g p」/「pul」→ Git: Pull)', () => {
    expect(matchesWordFilter('gp', 'git: pull')).toBe(true);
    expect(matchesWordFilter('g p', 'git: pull')).toBe(true);
    expect(matchesWordFilter('pul', 'git: pull')).toBe(true);
    expect(matchesWordFilter('fsa', 'file: save all')).toBe(true);
    expect(matchesWordFilter('f s a', 'file: save all')).toBe(true);
    expect(matchesWordFilter('alpha beta', 'alpha beta gamma')).toBe(true);
    expect(matchesWordFilter('foo bar', 'foo-bar')).toBe(true);
  });

  it('只是宽松子序列(字符散落在词中间)→ 不命中', () => {
    expect(matchesWordFilter('save', 'add cursor above')).toBe(false);
    expect(matchesWordFilter('save', 'insert line above')).toBe(false);
    expect(matchesWordFilter('gl', 'git: pull')).toBe(false);
    expect(matchesWordFilter('ab', 'xaxb')).toBe(false);
  });

  it('分隔符密集的目标不会指数爆炸', () => {
    const target = 'a.'.repeat(200) + 'z';
    expect(cpuMs(() => expect(matchesWordFilter('a.a.a.a.a.a.a.a.a.a.a.q', target)).toBe(false))).toBeLessThan(1000);
  });
});

describe('wordFilterIndices(高亮下标)', () => {
  it('连续子串 → 那一段;按词 → 各词首起的命中位置(分隔符与分隔符对应);未命中 → null', () => {
    expect(wordFilterIndices('ave', 'file: save')).toEqual([7, 8, 9]);
    expect(wordFilterIndices('gp', 'git: pull')).toEqual([0, 5]);
    expect(wordFilterIndices('file-save', 'file: save')).toEqual([0, 1, 2, 3, 4, 6, 7, 8, 9]);
    expect(wordFilterIndices('xyz', 'file: save')).toBeNull();
  });
  it('每个下标与命中判定一致:随机查询下有下标 ⇔ 命中', () => {
    const target = 'view: toggle word wrap';
    for (const q of ['tww', 'v t', 'word-wrap', 'wrap', 'vtw', 'zz', 'ww']) {
      const idx = wordFilterIndices(q, target);
      expect(idx !== null, q).toBe(matchesWordFilter(q, target));
      if (idx) expect(idx).toHaveLength(q.length);
    }
  });
});
