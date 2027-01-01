// BDD: file-name-invisible-chars / 关窗 / 退出确认框(main 原生对话框)里的文件名同 tab 一样可见化双向控制 / 控制字符。
// 此前原样显示:`invoice‮fdp.js` 显示成 `invoicesj.pdf`;文件名里的换行让多文件列表看起来多出一个文件。
import { describe, expect, it } from 'vitest';
import { buildDirtyCloseDialog } from '../../../electron/main/dirty-close-confirm';
import type { MainT } from '../../../electron/main/i18n';
import { formatWindowTitle } from '../../shell/window-title';

describe('关窗确认框的文件名', () => {
  // 只看文件名怎么进标题 / 列表:key + 参数原样拼出
  const mt: MainT = (key, params) => (params ? `${key}${JSON.stringify(params)}` : key);

  it('单个文件:标题里的文件名把 U+202E 换成「�」', () => {
    const d = buildDirtyCloseDialog({ dirty: 1, ids: ['/w/invoice\u202Efdp.js#1'] }, mt);
    expect(d.message).toBe(mt('panels.editor.save_changes_title', { name: 'invoice\uFFFDfdp.js' }));
  });

  it('多个文件:列表里文件名中的换行换成「�」,一个文件占一行', () => {
    const d = buildDirtyCloseDialog({ dirty: 2, ids: ['/w/a\nb.ts#1', '/w/c.ts#2'] }, mt);
    expect(d.detail.split('\n').slice(0, 2)).toEqual(['a\uFFFDb.ts', 'c.ts']);
  });
});

// 窗口原生标题(Dock / 窗口菜单 / ⌘` 切换里显示):工作区文件夹名 / 文件名同标题栏 DOM 一样可见化。此前 document.title 原样带 RLO / 换行
describe('窗口原生标题', () => {
  it('文件夹名里的 U+202E / 换行换成「�」;ZWJ 保留', () => {
    expect(formatWindowTitle('a\u202Eb.ts', true, 'invoice\u202Efdp.js\nfake')).toBe('a\uFFFDb.ts ● · invoice\uFFFDfdp.js\uFFFDfake');
    expect(formatWindowTitle(null, false, '\u{1F469}\u200D\u{1F4BB}')).toBe('\u{1F469}\u200D\u{1F4BB}');
  });
});
