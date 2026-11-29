// 单元:保留大小写的替换文本改写(VSCode src/vs/base/common/search.ts buildReplaceStringWithCasePreserved 的规则)。
import { describe, expect, it } from 'vitest';
import { buildReplaceStringWithCasePreserved as build } from '../../panels/Editor/find-preserve-case';

describe('buildReplaceStringWithCasePreserved', () => {
  it('全大写 / 全小写 / 首字母大写 / 首字母小写', () => {
    expect(build(['abc'], 'Def')).toBe('def');
    expect(build(['Abc'], 'Def')).toBe('Def');
    expect(build(['ABC'], 'Def')).toBe('DEF');
    expect(build(['abc', 'Abc'], 'Def')).toBe('def');
    expect(build(['Abc', 'abc'], 'Def')).toBe('Def');
    expect(build(['ABC', 'abc'], 'Def')).toBe('DEF');
    expect(build(['aBc', 'abc'], 'Def')).toBe('def');
    expect(build(['AbC'], 'Def')).toBe('Def');
    expect(build(['aBC'], 'Def')).toBe('def');
    expect(build(['Foo'], 'qux')).toBe('Qux');
    expect(build(['FooBar'], 'quxBar')).toBe('QuxBar');
  });

  it('连字符 / 下划线分段数相同时逐段套用;两者都有或段数不同按整体', () => {
    expect(build(['Foo-Bar'], 'newfoo-newbar')).toBe('Newfoo-Newbar');
    expect(build(['Foo-Bar-Abc'], 'newfoo-newbar-newabc')).toBe('Newfoo-Newbar-Newabc');
    expect(build(['Foo-Bar-abc'], 'newfoo-newbar')).toBe('Newfoo-newbar');
    expect(build(['foo-Bar'], 'newfoo-newbar')).toBe('newfoo-Newbar');
    expect(build(['foo-BAR'], 'newfoo-newbar')).toBe('newfoo-NEWBAR');
    expect(build(['Foo_Bar'], 'newfoo_newbar')).toBe('Newfoo_Newbar');
    expect(build(['Foo_Bar_Abc'], 'newfoo_newbar_newabc')).toBe('Newfoo_Newbar_Newabc');
    expect(build(['Foo_Bar_abc'], 'newfoo_newbar')).toBe('Newfoo_newbar');
    expect(build(['Foo_Bar-abc'], 'newfoo_newbar-abc')).toBe('Newfoo_newbar-abc');
    expect(build(['foo_Bar'], 'newfoo_newbar')).toBe('newfoo_Newbar');
    expect(build(['Foo_BAR'], 'newfoo_newbar')).toBe('Newfoo_NEWBAR');
  });

  it('没有匹配 / 匹配为空串:原样', () => {
    expect(build(null, 'Def')).toBe('Def');
    expect(build([''], 'Def')).toBe('Def');
    expect(build(['abc'], '')).toBe('');
  });
});
