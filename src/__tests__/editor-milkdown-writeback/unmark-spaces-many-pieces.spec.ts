// BDD: editor-milkdown-writeback / 一段里十几万个带标记片段时块比较不栈溢出(边界审计第 164 轮)
// BDD: editor-milkdown-writeback / 一段里带标记的词极多(十几万个片段)时,块比较不抛错(边界审计第 164 轮 A 线)
// 现状:milkdown-source-blocks.ts unmarkSpaces 末尾 `kids.splice(0, kids.length, ...out)` 把按空白切出的片段展开成实参;
// 整段加粗的 6.5 万个词(13 万个片段)→ RangeError: Maximum call stack size exceeded(flowKids / equivalentBlock 的调用方跟着抛)。
import { describe, expect, it } from 'vitest';
import { Schema } from '@milkdown/kit/prose/model';
import { flowKids } from '../../panels/Editor/milkdown-source-blocks';

describe('块比较:一段里带标记的片段极多', () => {
  it('整段加粗的 6.5 万个词:flowKids 不抛错', () => {
    const schema = new Schema({
      nodes: { doc: { content: 'block+' }, paragraph: { group: 'block', content: 'inline*' }, text: { group: 'inline' } },
      marks: { strong: {} },
    });
    const text = 'a '.repeat(65_000).trim();
    const p = schema.nodes.paragraph!.create(null, schema.text(text, [schema.marks.strong!.create()]));
    expect(flowKids([p])).toHaveLength(1);
  }, 60_000);
});
