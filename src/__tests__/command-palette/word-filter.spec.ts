import { describe, it, expect } from 'vitest';
import { matchesWordFilter } from '../../plugins/command-palette/word-filter';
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
