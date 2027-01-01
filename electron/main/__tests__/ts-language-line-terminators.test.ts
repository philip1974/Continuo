// 模块级 TDD(BDD 主题 src/__tests__/editor-go-to-definition/):行列按编辑器的行算,U+2028 / U+2029 不算换行(边界审计第 170 轮)
// 第 170 轮 B 线:编辑器(CodeMirror)只按 \r\n / \r / \n 切行,TypeScript 的 getLineStarts 还把 U+2028 / U+2029 当换行 ——
// 文件里(字符串 / 注释)含这两个字符时,其后的行号在请求与应答两个方向都错一行。
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTsLanguageCore, type TsLanguageCore } from '../ts-language/ts-language-core';

let dir: string;
let core: TsLanguageCore;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'r170b-')));
  writeFileSync(path.join(dir, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}');
  core = createTsLanguageCore({ root: dir });
});
afterEach(() => {
  core.dispose();
  rmSync(dir, { recursive: true, force: true });
});

for (const [name, ch] of [
  ['U+2028', '\u2028'],
  ['U+2029', '\u2029'],
] as const) {
  it(`已保存文件含 ${name}:其后的行列仍按编辑器的行(只认 CR / LF)`, () => {
    // 编辑器里:第 1 行 const…,第 2 行 function target,第 3 行 target();
    const a = path.join(dir, 'a.ts');
    writeFileSync(a, `const s = "x${ch}y";\nfunction target() {}\ntarget();\n`);
    const r = core.definition(a, 3, 2);
    expect(r.origin).toEqual({ line: 3, column: 1, endLine: 3, endColumn: 7 });
    expect(r.definitions).toHaveLength(1);
    expect(r.definitions[0]).toMatchObject({ line: 2, column: 10, endLine: 2, endColumn: 16, preview: 'function target() {}' });
  });

  it(`未保存内容含 ${name}:同上`, () => {
    const a = path.join(dir, 'b.ts');
    writeFileSync(a, 'export {};\n');
    core.applyChanges([{ path: a, text: `// a${ch}b\nfunction target() {}\ntarget();\n` }]);
    const r = core.definition(a, 3, 2);
    expect(r.definitions).toHaveLength(1);
    expect(r.definitions[0]).toMatchObject({ line: 2, column: 10 });
  });
}
