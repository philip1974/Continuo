// BDD: code-editor-language / .log:连字符后的点分名字照常着色,同 VSCode(边界审计第 152 轮)
import { describe, expect, it } from 'vitest';
import { tokenizeLogLine } from '../../panels/Editor/codemirror-log-language';

describe('.log 点分名字', () => {
  it.each([
    ['path/to-file.txt', 'file.txt'],
    ['2026-12-25-app.log', 'app.log'],
    ['1.2.3-rc.1', 'rc.1'],
  ])('%s 里的 %s 仍按常量着色(VSCode 同)', (line, name) => {
    expect(tokenizeLogLine(line)).toContainEqual([name, 'constant']);
  });
});
