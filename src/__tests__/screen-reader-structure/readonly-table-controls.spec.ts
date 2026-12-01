// BDD: screen-reader-structure 第 3 条 —— Markdown 只读预览里表格的编辑控件(行列句柄:选中 / 拖动 / 对齐 / 删除,
// 「添加行 / 添加列」按钮)不显示、不可聚焦、不进无障碍树;代码块「复制」保留。jsdom 不做层叠计算,这里钉声明契约,
// 真实效果(Tab 顺序 / AX 树)由 e2e screen-reader-structure.spec.ts 核对。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/styles/milkdown-font-override.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');

/** 选择器列表里含 `selector` 的规则块内容。 */
function blocksWith(selector: string): string {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    if (m[1]!.split(',').map((x) => x.trim()).includes(selector)) out.push(m[2]!);
  }
  return out.join('\n');
}

describe('只读预览的表格编辑控件', () => {
  it('只读(ProseMirror contenteditable=false)下表格句柄与加行列按钮 display: none', () => {
    expect(blocksWith(".milkdown .ProseMirror[contenteditable='false'] .milkdown-table-block .handle")).toMatch(
      /display:\s*none/,
    );
  });

  it('编辑模式不受影响:没有不带只读条件就隐藏句柄的规则', () => {
    expect(blocksWith('.milkdown .milkdown-table-block .handle')).not.toMatch(/display:\s*none/);
  });
});
