// TDD:查找控件的纯逻辑(历史导航、计数文案)—— CodeMirror 查找面板用,Markdown 编辑模式的查找也可复用。
import { afterEach, describe, expect, it } from 'vitest';
import { FindHistory, FIND_MATCH_LIMIT, formatFindCount } from '../../panels/Editor/find-widget-model';
import { getLocale, setLocale, t } from '../../i18n';
import { regexSyntaxError } from '../../lib/search-query';
import { en } from '../../../electron/shared/i18n-locales/en';
import { zh } from '../../../electron/shared/i18n-locales/zh';
import { ko } from '../../../electron/shared/i18n-locales/ko';

describe('FindHistory', () => {
  it('去重:再次加入已有词移到最新,空串不收', () => {
    const h = new FindHistory();
    h.add('a');
    h.add('b');
    h.add('a');
    h.add('');
    expect(h.entries()).toEqual(['b', 'a']);
  });

  it('上限 50 条,超出丢最旧', () => {
    const h = new FindHistory();
    for (let i = 0; i < 60; i++) h.add(`t${i}`);
    expect(h.entries()).toHaveLength(50);
    expect(h.entries()[0]).toBe('t10');
    expect(h.entries()[49]).toBe('t59');
  });

  it('↑ 先把当前输入记入历史再往前翻;到最旧停住;↓ 往回,越过最新回到空', () => {
    const h = new FindHistory();
    h.add('a');
    h.add('b');
    expect(h.previous('draft')).toBe('b');
    expect(h.entries()).toEqual(['a', 'b', 'draft']);
    expect(h.previous('b')).toBe('a');
    expect(h.previous('a')).toBeUndefined();
    expect(h.next()).toBe('b');
    expect(h.next()).toBe('draft');
    expect(h.next()).toBe('');
    expect(h.next()).toBeUndefined();
  });

  it('当前输入就是最新一条时 ↑ 直接到上一条;resetCursor 后从最新重新开始', () => {
    const h = new FindHistory();
    h.add('a');
    h.add('b');
    expect(h.previous('b')).toBe('a');
    h.resetCursor();
    expect(h.previous('b')).toBe('a');
    h.resetCursor();
    expect(h.previous('')).toBe('b');
  });

  // VSCode HistoryInputBox.addToHistory:值等于当前导航到的条目时不记入,导航位置保持(Enter / 延迟记入 / 关闭查找框
  // 都经 add;否则翻到的旧词被挪到最新,下一次 ↑ 在两条之间来回跳)
  it('翻历史停在某条时再记入同一个词:不挪到最新,下一次 ↑ 继续往更早翻', () => {
    const h = new FindHistory();
    for (const w of ['a', 'b', 'c']) h.add(w);
    expect(h.previous('')).toBe('c');
    expect(h.previous('c')).toBe('b');
    h.add('b');
    expect(h.entries()).toEqual(['a', 'b', 'c']);
    expect(h.previous('b')).toBe('a');
    // 不同的词照常记入最新、导航复位
    h.add('z');
    expect(h.entries()).toEqual(['a', 'b', 'c', 'z']);
    expect(h.previous('z')).toBe('c');
  });
});

describe('formatFindCount', () => {
  const locale = getLocale();
  afterEach(() => setLocale(locale));

  it('空查询无文案;0 → 无结果;无当前 → 总数(单复数);有当前 → 当前 / 总数;封顶显示 1000+', () => {
    setLocale('en');
    expect(formatFindCount({ total: 0, current: 0, capped: false, empty: true })).toBe('');
    expect(formatFindCount({ total: 0, current: 0, capped: false, empty: false })).toBe(t('editor.find.no_results'));
    expect(formatFindCount({ total: 1, current: 0, capped: false, empty: false })).toBe('1 match');
    expect(formatFindCount({ total: 7, current: 0, capped: false, empty: false })).toBe('7 matches');
    expect(formatFindCount({ total: 7, current: 3, capped: false, empty: false })).toBe('3 / 7');
    expect(formatFindCount({ total: FIND_MATCH_LIMIT, current: 0, capped: true, empty: false })).toBe('1000+ matches');
    expect(formatFindCount({ total: FIND_MATCH_LIMIT, current: 2, capped: true, empty: false })).toBe('2 / 1000+');
  });

  it('计数进行中(大文档分片扫描):已数到的部分加「+」,一个没数到显示「…」而非「无结果」;封顶优先', () => {
    setLocale('en');
    expect(formatFindCount({ total: 0, current: 0, capped: false, empty: false, pending: true })).toBe('…');
    expect(formatFindCount({ total: 12, current: 0, capped: false, empty: false, pending: true })).toBe('12+ matches');
    expect(formatFindCount({ total: 1, current: 0, capped: false, empty: false, pending: true })).toBe('1+ matches');
    expect(formatFindCount({ total: 12, current: 3, capped: false, empty: false, pending: true })).toBe('3 / 12+');
    expect(formatFindCount({ total: 0, current: 0, capped: false, empty: true, pending: true })).toBe('');
  });

  it('非法正则(VSCode 查找框弹出正则错误):显示「正则表达式无效」(三语),优先于「无结果」;空查询仍无文案', () => {
    setLocale('zh');
    expect(formatFindCount({ total: 0, current: 0, capped: false, empty: false, invalid: true })).toBe('正则表达式无效');
    expect(formatFindCount({ total: 0, current: 0, capped: false, empty: true, invalid: true })).toBe('');
    expect(en['editor.find.invalid_regex']).toBe('Invalid regular expression');
    expect(zh['editor.find.invalid_regex']).toBe('正则表达式无效');
    expect(ko['editor.find.invalid_regex']).toBe('잘못된 정규식');
  });
});

describe('regexSyntaxError', () => {
  it('合法 → null;非法 → new RegExp 抛出的错误信息;按 flags 校验(u 下 \\- 非法)', () => {
    expect(regexSyntaxError('a\\d+')).toBeNull();
    expect(regexSyntaxError('foo(')).toMatch(/Invalid regular expression/);
    expect(regexSyntaxError('foo(')).toMatch(/foo\(/);
    expect(regexSyntaxError('\\-')).toBeNull();
    expect(regexSyntaxError('\\-', 'u')).not.toBeNull();
  });
});
