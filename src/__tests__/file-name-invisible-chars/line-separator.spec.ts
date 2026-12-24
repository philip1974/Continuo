// BDD: file-name-invisible-chars / 行分隔符 U+2028 与段分隔符 U+2029 同样可见化(边界审计第 172 轮)
// 文件名里的 U+2028(行分隔符)/ U+2029(段分隔符)是换行字符(类别 Zl / Zp,不在 \p{Cc} 里):可见化漏掉它们,
// 原生标题 / 原生确认框(NSAlert 按它折行)里照样多出一行,两个只差它的文件名显示相同。
import { describe, it, expect } from 'vitest';
import { revealInvisibleChars } from '../../../electron/shared/reveal-invisible-chars';
import { formatWindowTitle } from '../../shell/window-title';

describe('文件名里的 U+2028 / U+2029 同其它换行一样可见化', () => {
  for (const ch of ['\u2028', '\u2029']) {
    const hex = `U+${ch.charCodeAt(0).toString(16).toUpperCase()}`;
    it(`${hex}:revealInvisibleChars 等长替换成「�」`, () => {
      expect(revealInvisibleChars(`a.txt${ch}b.txt`)).toBe('a.txt\uFFFDb.txt');
    });
    it(`${hex}:窗口原生标题不带它`, () => {
      expect(formatWindowTitle(`a${ch}b.md`, false, `w${ch}s`)).not.toContain(ch);
    });
  }
  it('对照:U+0085(NEL)与 \\n 已替换', () => {
    expect(revealInvisibleChars('a\u0085b\nc')).toBe('a\uFFFDb\uFFFDc');
  });
});
