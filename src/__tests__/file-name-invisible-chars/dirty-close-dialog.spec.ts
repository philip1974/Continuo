// BDD: file-name-invisible-chars / 关窗 / 退出确认框(main 原生对话框)里的文件名同 tab 一样可见化双向控制 / 控制字符。
// 此前原样显示:`invoice‮fdp.js` 显示成 `invoicesj.pdf`;文件名里的换行让多文件列表看起来多出一个文件。
import { describe, expect, it } from 'vitest';
import { buildDirtyCloseDialog } from '../../../electron/main/dirty-close-confirm';
import type { MainT } from '../../../electron/main/i18n';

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
